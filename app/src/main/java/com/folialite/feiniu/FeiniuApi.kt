package com.folialite.feiniu

import android.provider.Settings
import com.folialite.util.Http
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder
import java.security.MessageDigest

/**
 * 飞牛（fnOS）音乐服务的接口层，照 Folia 里那套已经跑通的实现搬过来。
 *
 * 要点（都是踩过的坑）：
 *   1. 接口前缀是 `/music/api/v1`，挂在 fnOS 的 Web 网关 5666 端口下；
 *      用户从浏览器复制来的地址多半带 `/music/`，必须剥掉，否则拼成 `/music/music/…` 直接 404。
 *   2. 密码不是明文传，服务端要 `sha256(password)` 的十六进制。
 *   3. 登录后所有请求靠 Cookie `music-token=<userToken>`；走 FN Connect 中继（*.fnos.net）
 *      时还要再加一个 `mode=relay`。
 *   4. 响应统一是 `{ code, msg, data }`，`code=0` 才算成功；`120001` 是账号或密码不对。
 *   5. 没有「取单个歌单详情」的接口，歌单信息只能从列表接口带过来。
 */
object FeiniuApi {
    private const val API_PREFIX = "/music/api/v1"
    private const val DEFAULT_PORT = 5666
    /** FN Connect 中继域名：飞牛 ID → `https://<ID>.fnos.net`。 */
    private const val FNID_HOST_SUFFIX = "fnos.net"
    private const val CODE_INVALID_CREDENTIALS = 120001
    private const val MAX_PAGE_SIZE = 300
    /** WebView 的资源域（见 MainActivity 的 WebViewAssetLoader）。 */
    const val ASSET_ORIGIN = "https://appassets.androidplatform.net"

    /** 歌单 id → 补出来的封面 id（内存缓存，进程重启就重来）。 */
    private val playlistCoverCache = java.util.concurrent.ConcurrentHashMap<String, String>()

    data class Playlist(
        val id: String,
        val name: String,
        val coverId: String,
        val trackCount: Int,
    )

    data class Artist(
        val id: String,
        val name: String,
        val coverId: String,
    )

    data class Album(
        val id: String,
        val name: String,
        val artist: String,
        val coverId: String,
        val trackCount: Int,
    )

    data class Track(
        val guid: String,
        val title: String,
        val artist: String,
        val album: String,
        val coverId: String,
        val durationMs: Long,
        val unavailable: Boolean,
        /** 加入曲库的时间（「最近添加」排序用）。飞牛不同版本字段名不一样，取不到就是 0。 */
        val addedAt: Long = 0L,
    )

    class ApiException(message: String) : Exception(message)

    /**
     * 洗地址：三种写法都认。
     *   - `baixiao`（没有点的一串）→ 飞牛 ID，拼成 `https://baixiao.fnos.net`（FN Connect 中继，443）。
     *   - `192.168.1.10`（IP）→ `http://192.168.1.10:5666`。
     *   - `nas.example.com` / `https://xxx` → 域名按 https，自带端口的照抄。
     */
    fun normalizeServer(raw: String): String {
        var value = raw.trim()
            .replace(Regex("\\s+"), "")
            .replace('：', ':')
        value = value.replace(Regex("/music/api/v1/*$", RegexOption.IGNORE_CASE), "")
            .replace(Regex("/music/*$", RegexOption.IGNORE_CASE), "")
            .trimEnd('/')
        if (value.isEmpty()) return ""
        val hasScheme = value.startsWith("http://", true) || value.startsWith("https://", true)
        val bare = value.replace(Regex("^https?://", RegexOption.IGNORE_CASE), "")
        val host = bare.substringBefore('/').substringBefore(':')
        if (host.isEmpty()) return ""
        // 没有点、也不是 localhost —— 这就是飞牛 ID（FN ID），走飞牛自己的中继域名。
        if (!host.contains('.') && !host.equals("localhost", true)) {
            return "https://${host.lowercase()}.$FNID_HOST_SUFFIX"
        }
        val isIp = Regex("^\\d{1,3}(\\.\\d{1,3}){3}$").matches(host)
        if (!hasScheme) {
            // 域名多半是反代/中继，挂 443 的 https；纯 IP 是局域网，飞牛网关在 5666。
            return if (isIp) {
                val port = bare.substringBefore('/').substringAfter(':', "").replace(Regex("[^0-9]"), "")
                "http://$host:${port.ifEmpty { "$DEFAULT_PORT" }}" + bare.substringAfter('/', "").let { if (it.isEmpty()) "" else "/$it" }
            } else {
                "https://${bare.lowercase()}"
            }
        }
        if (value.startsWith("https://", true)) return value
        // 明写了 http：只写 IP 的补 5666，写了端口的照抄
        val hostPart = bare.substringBefore('/')
        return if (hostPart.contains(':')) value else "http://$hostPart:$DEFAULT_PORT" + bare.substring(hostPart.length)
    }

    /** 当前生效的服务器地址（不带前缀、不带尾斜杠）。 */
    fun assetBase(): String = normalizeServer(FeiniuStore.server)

    /** 是不是走 FN Connect 中继：这种地址要带 `mode=relay`。 */
    private fun isRelayBase(base: String): Boolean {
        val host = base.replace(Regex("^https?://", RegexOption.IGNORE_CASE), "")
            .substringBefore('/').substringBefore(':').lowercase()
        return host.endsWith(".fnos.net") || host.endsWith(".5ddd.com")
    }

    /** 请求要带的 Cookie。没登录返回空串。 */
    fun cookieHeader(): String {
        val token = FeiniuStore.token
        if (token.isBlank()) return ""
        return if (isRelayBase(assetBase())) "music-token=$token; mode=relay" else "music-token=$token"
    }

    /** 密码登录。成功返回 token 并落盘。 */
    fun login(server: String, username: String, password: String): String {
        val base = normalizeServer(server)
        if (base.isEmpty()) throw ApiException("请先填飞牛 ID 或 NAS 地址，例如 baixiao 或 192.168.1.10")
        if (username.isBlank()) throw ApiException("请填飞牛账号")
        if (password.isEmpty()) throw ApiException("请填密码")
        val body = JSONObject().apply {
            put("username", username.trim())
            put("password", sha256Hex(password))
            put("deviceId", deviceId())
        }
        val data = requestAt(base, "/user/password-login", emptyMap(), body, anonymous = true)
        val token = data.optString("userToken")
        if (token.isBlank()) throw ApiException("飞牛没返回登录凭证")
        FeiniuStore.server = base
        FeiniuStore.token = token
        data.optJSONObject("user")?.optString("name")?.takeIf { it.isNotBlank() }?.let { FeiniuStore.nickname = it }
        return token
    }

    /**
     * 我的歌单（飞牛的歌单接口一次最多 300 条，够用）。
     *
     * 飞牛的歌单对象经常不带 `coverId`（用户在客户端建的空歌单、或老版本建的都是这样），
     * 界面上的卡片就成了纯色块。这里对没有封面的歌单补一次：取这个歌单的第一首歌的封面。
     * 补到的结果按歌单 id 记在内存里，翻页/切页签不会再问一遍 NAS。
     */
    fun playlists(): List<Playlist> {
        val data = request(assetBase(), "/playlist/list", mapOf("page" to "1", "size" to "$MAX_PAGE_SIZE"))
        val list = objects(data).mapNotNull { toPlaylist(it) }
        return list.map { playlist ->
            if (playlist.coverId.isNotBlank() || playlist.trackCount <= 0) playlist
            else playlist.copy(coverId = playlistCoverCache.getOrPut(playlist.id) { playlistFirstCover(playlist.id) })
        }
    }

    /** 歌单第一首歌的封面 id；取不到就空（界面显示占位，不算错误）。 */
    private fun playlistFirstCover(playlistGuid: String): String = try {
        val data = request(
            assetBase(),
            "/track/playlist-detail/list",
            mapOf("playlistGUID" to playlistGuid, "page" to "1", "size" to "1"),
        )
        objects(data).firstOrNull()?.let { item ->
            coverIdOf(item).ifBlank {
                // 曲目自己没封面时用专辑的
                item.optJSONObject("album")?.let { coverIdOf(it) }.orEmpty()
            }
        }.orEmpty()
    } catch (_: Exception) {
        ""
    }

    /**
     * 封面 id 在各家返回里长得不一样：`coverId`、`cover`（字符串或对象）、`image`、`imageId`。
     * 逐个认，认不出返回空串。
     */
    private fun coverIdOf(item: JSONObject): String {
        val direct = listOf("coverId", "coverGuid", "imageId", "imageGuid", "posterId", "artId")
        direct.forEach { key ->
            item.optString(key).takeIf { it.isNotBlank() }?.let { return it }
        }
        listOf("cover", "image", "poster", "artwork").forEach { key ->
            item.optString(key).takeIf { it.isNotBlank() && !it.startsWith("http") }?.let { return it }
            item.optJSONObject(key)?.let { nested ->
                listOf("id", "guid", "coverId").forEach { inner ->
                    nested.optString(inner).takeIf { it.isNotBlank() }?.let { return it }
                }
            }
        }
        return ""
    }

    /** 某个歌单里的曲目（多页拉完）。 */
    fun playlistTracks(playlistGuid: String): List<Track> =
        paged("/track/playlist-detail/list", mapOf("playlistGUID" to playlistGuid))

    /** 「全部歌曲」。 */
    fun allTracks(): List<Track> = paged("/track/list", emptyMap())

    /**
     * 「最近播放」。
     *
     * 飞牛的 `/play-history/list` 有两种返回形态（试过的服务端版本不一样）：
     * 一种是直接给曲目对象，一种是 `{ playedAt, track: {...} }` 的播放记录。两种都认，
     * 认不出来的整条跳过——首页这一栏宁可少几首，也不能因为一条脏数据整栏报错。
     */
    fun recentTracks(limit: Int = 20): List<Track> {
        val data = request(assetBase(), "/play-history/list", mapOf("page" to "1", "size" to "$limit"))
        return objects(data).mapNotNull { item ->
            val raw = item.optJSONObject("track")
                ?: item.optJSONObject("music")
                ?: item.optJSONObject("song")
                ?: item
            toTrack(raw)
        }
    }

    /** 「最近添加专辑」：`/album/list` 默认就是新的在前。 */
    fun albums(limit: Int = 12): List<Album> {
        val data = request(assetBase(), "/album/list", mapOf("page" to "1", "size" to "$limit"))
        return objects(data).mapNotNull { toAlbum(it) }
    }

    /**
     * 播放上报。飞牛自己的「最近播放」和播放次数都靠这个接口记，不上报的话
     * 在飞牛客户端/网页里看不到我们这边放过的歌。
     */
    fun reportPlay(guid: String) {
        if (guid.isBlank()) return
        val body = JSONObject().put(
            "events",
            org.json.JSONArray().put(
                JSONObject().apply {
                    put("eventType", "track_play")
                    put("occurredAt", System.currentTimeMillis())
                    put("payload", JSONObject().put("trackGUID", guid))
                },
            ),
        )
        requestAt(assetBase(), "/event/report", emptyMap(), body, anonymous = false)
    }

    /** 我喜欢的（收藏）。 */
    fun favoriteTracks(): List<Track> = paged("/favorite-track/list", emptyMap())

    /** 把一首歌加进歌单（飞牛：POST /playlist/add-track，body 里是 guid + trackGUIDs）。 */
    fun addToPlaylist(playlistGuid: String, trackGuid: String) {
        if (playlistGuid.isBlank() || trackGuid.isBlank()) throw ApiException("歌单或歌曲为空")
        val body = JSONObject().apply {
            put("guid", playlistGuid)
            put("trackGUIDs", org.json.JSONArray().put(trackGuid))
        }
        requestAt(assetBase(), "/playlist/add-track", emptyMap(), body, anonymous = false)
    }

    /** 收藏 / 取消收藏一首。飞牛用 POST + JSON body 的 `trackGUID`。 */
    fun setFavorite(guid: String, liked: Boolean) {
        if (guid.isBlank()) throw ApiException("这首没有 guid，收藏不了")
        requestAt(
            assetBase(),
            if (liked) "/favorite-track/create" else "/favorite-track/delete",
            emptyMap(),
            JSONObject().put("trackGUID", guid),
            anonymous = false,
        )
    }

    /** 全库搜索：`/search/track?q=`。 */
    fun search(keyword: String, limit: Int = 60): List<Track> {
        if (keyword.isBlank()) return emptyList()
        val data = request(
            assetBase(),
            "/search/track",
            mapOf("q" to keyword, "page" to "1", "size" to "${limit.coerceAtMost(MAX_PAGE_SIZE)}"),
        )
        return objects(data).mapNotNull { toTrack(it) }
    }

    /** 某个专辑里的曲目。 */
    /** 艺术家列表（首页横滑用）。接口没开就返回空，不算错。 */
    fun artists(limit: Int = 24): List<Artist> = try {
        val data = request(assetBase(), "/artist/list", mapOf("page" to "1", "size" to "$limit"))
        objects(data).mapNotNull { toArtist(it) }
    } catch (_: Exception) {
        emptyList()
    }

    /** 某个艺术家的全部歌。 */
    fun artistTracks(artistGuid: String): List<Track> =
        paged("/track/artist-detail/list", mapOf("artistGUID" to artistGuid))

    fun albumTracks(albumGuid: String): List<Track> =
        paged("/track/album-detail/list", mapOf("albumGUID" to albumGuid))

    /** 曲目流地址（真实 NAS 地址，交给 LoopbackProxy 补 Cookie）。 */
    fun streamUrl(guid: String): String =
        "${assetBase()}$API_PREFIX/track/stream?guid=${enc(guid)}"

    /**
     * WebView 里用的封面地址。
     *
     * 页面是从 `https://appassets.androidplatform.net` 加载的，直接写 `http://NAS:5666/...`
     * 会被当成混合内容拦掉（图全空），所以走本地 https 网关 `/fncover/`，
     * 由 FeiniuCoverHandler 带着 Cookie 去 NAS 取图。
     */
    fun webCoverUrl(coverId: String, size: Int = 480): String {
        if (coverId.isBlank()) return ""
        return "$ASSET_ORIGIN/fncover/?coverId=${enc(coverId)}&size=$size"
    }

    /** 取封面字节。给本地网关用，失败返回 null。 */
    fun fetchCover(coverId: String, size: Int): ByteArray? {
        if (coverId.isBlank()) return null
        val base = assetBase()
        if (base.isEmpty()) return null
        val url = "$base$API_PREFIX/static/cover?coverId=${enc(coverId)}&size=$size"
        val headers = mutableMapOf<String, String>()
        cookieHeader().takeIf { it.isNotEmpty() }?.let { headers["Cookie"] = it }
        return Http.bytes(url, headers, 15000)
    }

    /** 封面地址（同样要带 Cookie，所以要过代理）。 */
    fun coverUrl(coverId: String, size: Int = 480): String {
        if (coverId.isBlank()) return ""
        return "${assetBase()}$API_PREFIX/static/cover?coverId=${enc(coverId)}&size=$size"
    }

    // ---------------- 内部 ----------------

    private fun paged(path: String, query: Map<String, String>): List<Track> {
        val result = ArrayList<Track>()
        var page = 1
        repeat(20) {
            val data = request(
                assetBase(),
                path,
                query + mapOf("page" to "$page", "size" to "$MAX_PAGE_SIZE"),
            )
            val items = objects(data)
            if (items.isEmpty()) return result
            items.mapNotNullTo(result) { toTrack(it) }
            val total = totalOf(data)
            // 服务端不给 total 时按「这一页取满了就还有下一页」推进
            if (total > 0) {
                if (result.size >= total) return result
            } else if (items.size < MAX_PAGE_SIZE) {
                return result
            }
            page += 1
        }
        return result
    }

    private fun request(
        base: String,
        path: String,
        query: Map<String, String> = emptyMap(),
    ): JSONObject = requestAt(base, path, query, null, anonymous = false)

    private fun requestAt(
        base: String,
        path: String,
        query: Map<String, String>,
        body: JSONObject?,
        anonymous: Boolean,
    ): JSONObject {
        if (base.isEmpty()) throw ApiException("还没配置飞牛地址")
        val url = buildString {
            append(base).append(API_PREFIX).append(path)
            if (query.isNotEmpty()) {
                append('?')
                append(query.entries.joinToString("&") { "${enc(it.key)}=${enc(it.value)}" })
            }
        }
        val headers = mutableMapOf("Accept" to "application/json")
        // 中继网关（FN ID）连未登录的登录请求也要 `mode=relay`，否则只回一页 HTML。
        val cookie = if (anonymous) {
            if (isRelayBase(base)) "mode=relay" else ""
        } else {
            cookieHeader()
        }
        cookie.takeIf { it.isNotEmpty() }?.let { headers["Cookie"] = it }
        val text = if (body != null) {
            Http.request("POST", url, body.toString().toByteArray(), headers, 15000)
        } else {
            Http.get(url, headers, 15000)
        } ?: throw ApiException("连不上飞牛：$base（检查地址、端口和网络）")

        val json = try {
            JSONObject(text)
        } catch (_: Exception) {
            throw ApiException(
                if (text.contains("FN Connect", true) || text.contains("fnnas.com/connect", true)) {
                    "飞牛的中继网关没放行：确认这台 NAS 开了 FN Connect 远程访问，或改用局域网 IP 登录"
                } else {
                    "这个地址返回的不是飞牛音乐的接口：接口在 http://NAS:5666/music/api/v1，并确认 NAS 上装了「音乐」应用"
                },
            )
        }
        val code = json.optInt("code", -1)
        if (code != 0) {
            val msg = json.optString("msg")
            if (code == CODE_INVALID_CREDENTIALS) throw ApiException("账号或密码不正确")
            throw ApiException(msg.ifBlank { "飞牛返回错误码 $code" })
        }
        return json.optJSONObject("data") ?: JSONObject()
    }

    private val LIST_KEYS = listOf("list", "tracks", "items", "songs", "records", "rows", "data")
    private val TOTAL_KEYS = listOf("total", "totalCount", "count", "totalSize")

    /** 列表字段各家版本不统一，按候选名逐个试，先取非空的。 */
    private fun objects(data: JSONObject): List<JSONObject> {
        val arrays = ArrayList<JSONArray>()
        LIST_KEYS.forEach { key -> data.optJSONArray(key)?.let { arrays.add(it) } }
        val chosen = arrays.firstOrNull { it.length() > 0 } ?: arrays.firstOrNull() ?: return emptyList()
        return (0 until chosen.length()).mapNotNull { chosen.optJSONObject(it) }
    }

    private fun totalOf(data: JSONObject): Int {
        TOTAL_KEYS.forEach { key ->
            val value = data.optInt(key, 0)
            if (value > 0) return value
        }
        return 0
    }

    private fun toAlbum(item: JSONObject): Album? {
        val id = item.optString("guid").ifBlank { item.optString("id") }
        if (id.isBlank()) return null
        val artists = item.optJSONArray("artists")?.let { array ->
            (0 until array.length()).mapNotNull { index ->
                array.optJSONObject(index)?.optString("name")?.takeIf { it.isNotBlank() }
            }
        } ?: emptyList()
        return Album(
            id = id,
            name = item.optString("name").ifBlank { "未知专辑" },
            artist = artists.joinToString("/").ifBlank { item.optString("artist") }.ifBlank { "未知歌手" },
            coverId = coverIdOf(item),
            trackCount = item.optInt("trackCount", 0),
        )
    }

    private fun toArtist(item: JSONObject): Artist? {
        val id = item.optString("guid").ifBlank { item.optString("id") }
        if (id.isBlank()) return null
        return Artist(
            id = id,
            name = item.optString("name").ifBlank { "未知歌手" },
            coverId = coverIdOf(item),
        )
    }

    private fun toPlaylist(item: JSONObject): Playlist? {
        val id = item.optString("guid").ifBlank { item.optString("id") }
        if (id.isBlank()) return null
        return Playlist(
            id = id,
            name = item.optString("name").ifBlank { "未命名歌单" },
            coverId = coverIdOf(item),
            trackCount = item.optInt("trackCount", 0),
        )
    }

    private fun toTrack(item: JSONObject): Track? {
        val guid = item.optString("guid")
        if (guid.isBlank()) return null
        val album = item.optJSONObject("album") ?: JSONObject()
        val artists = item.optJSONArray("artists")?.let { array ->
            (0 until array.length()).mapNotNull { index ->
                array.optJSONObject(index)?.optString("name")?.takeIf { it.isNotBlank() }
            }
        } ?: emptyList()
        return Track(
            guid = guid,
            title = item.optString("title").ifBlank { item.optString("name") }.ifBlank { "未知标题" },
            artist = artists.joinToString("/").ifBlank { "未知歌手" },
            album = album.optString("name").ifBlank { "未知专辑" },
            coverId = coverIdOf(item).ifBlank { coverIdOf(album) },
            durationMs = item.optLong("duration", 0L),
            unavailable = item.optInt("accessStatus", 0) == 3 || item.optBoolean("isAudioFileDeleted", false),
            addedAt = longOf(item, "createdAt", "addedAt", "addTime", "createTime", "fileCreatedAt"),
        )
    }

    /** 一串候选字段名里取第一个非 0 的时间戳；毫秒/秒都认。 */
    private fun longOf(item: JSONObject, vararg keys: String): Long {
        for (key in keys) {
            val value = item.optLong(key, 0L)
            if (value > 0L) return if (value < 100000000000L) value * 1000 else value
        }
        return 0L
    }

    private fun deviceId(): String = try {
        Settings.Secure.getString(
            com.folialite.App.instance.contentResolver,
            Settings.Secure.ANDROID_ID,
        ) ?: "folia-lite"
    } catch (_: Exception) {
        "folia-lite"
    }

    private fun enc(value: String): String = URLEncoder.encode(value, "UTF-8")

    fun sha256Hex(text: String): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(text.toByteArray())
        return digest.joinToString("") { "%02x".format(it) }
    }
}
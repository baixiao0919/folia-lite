package com.folialite.mv

import com.folialite.util.Http
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder
import java.security.MessageDigest

/**
 * MV 四家片源：酷狗 / 网易云 / QQ 音乐 / B 站。
 *
 * 这套接口参数是从 Folia 那个「MV 影院」模组里搬过来的（已实测），搬成原生只有一处变化：
 * 播放地址统一过一遍 LoopbackProxy —— 播放器加不了请求头，而这几家的 CDN 要 Referer，
 * B 站没有 Referer 直接 403。
 *
 * 各家的坑：
 *   - 酷狗：搜索免签名；直链要 `signature = md5(盐 + 按 key 排序的 k=v 串 + 盐)`，
 *     而且 `id` 必须用详情页里的 `encode_mvid`，不是搜索给的 hash。
 *   - 网易云：搜索 `type=1004`，取流 `mv/detail?type=mp4` 直接给四档带签名地址（有时效，每次现取）。
 *   - QQ：id 要用字母 `v_id`，不是数字 `mv_id`；匿名只给 360P/480P/720P。
 *   - B 站：搜索必须先有 `buvid3` 指纹，否则 412；取流走 view → playurl，单段 durl 才能整段播。
 */
object MvApi {
    const val KUGOU = "kugou"
    const val NETEASE = "netease"
    const val QQ = "qq"
    const val BILIBILI = "bilibili"

    val SOURCES = listOf(KUGOU, NETEASE, QQ, BILIBILI)

    data class Candidate(
        val source: String,
        val id: String,
        val title: String,
        val artist: String,
        val durationSec: Int,
        val cover: String,
        /** 酷狗放 hash，B 站放 bvid，其它留空。 */
        val extra: String = "",
    )

    data class Stream(
        val label: String,
        val level: Int,
        val url: String,
    )

    fun sourceLabel(source: String): String = when (source) {
        KUGOU -> "酷狗"
        NETEASE -> "网易云"
        QQ -> "QQ音乐"
        BILIBILI -> "B站"
        else -> source
    }

    fun search(source: String, keyword: String): List<Candidate> {
        val query = keyword.trim()
        if (query.isEmpty()) return emptyList()
        return when (source) {
            KUGOU -> searchKugou(query)
            NETEASE -> searchNetease(query)
            QQ -> searchQQ(query)
            BILIBILI -> searchBilibili(query)
            else -> emptyList()
        }
    }

    fun streams(source: String, candidate: Candidate): List<Stream> = when (source) {
        KUGOU -> streamsKugou(candidate)
        NETEASE -> streamsNetease(candidate)
        QQ -> streamsQQ(candidate)
        BILIBILI -> streamsBilibili(candidate.id)
        else -> emptyList()
    }

    // ---------------- 酷狗 ----------------

    private const val KUGOU_SALT = "NVPh5oo715z5DIWAeQlhMDsWXXQV4hwt"
    private val KUGOU_LEVELS = mapOf(1 to "360P", 2 to "480P", 3 to "720P", 4 to "1080P", 5 to "2K")

    private fun searchKugou(keyword: String): List<Candidate> {
        val url = "https://mobileservice.kugou.com/api/v3/search/mv?keyword=${enc(keyword)}" +
            "&page=1&pagesize=20&showtype=2"
        val text = Http.get(url, mapOf("Referer" to "https://www.kugou.com/")) ?: return emptyList()
        val info = runCatching { JSONObject(text).optJSONObject("data")?.optJSONArray("info") }
            .getOrNull() ?: return emptyList()
        return (0 until info.length()).mapNotNull { index ->
            val item = info.optJSONObject(index) ?: return@mapNotNull null
            val hash = item.optString("hash")
            if (hash.isBlank()) return@mapNotNull null
            Candidate(
                source = KUGOU,
                id = hash,
                title = item.optString("filename").trim(),
                artist = item.optString("singername").trim(),
                durationSec = item.optInt("duration", 0),
                cover = "",
                extra = hash,
            )
        }
    }

    /** 详情页里才有 `encode_mvid`，取流必须用它。 */
    private fun kugouEncodeId(hash: String): String? {
        val html = Http.get(
            "https://www.kugou.com/mvweb/html/mv_$hash.html",
            mapOf("Referer" to "https://www.kugou.com/"),
        ) ?: return null
        val match = Regex("var\\s+encode_mvid\\s*=\\s*\"([^\"]+)\"").find(html) ?: return null
        return match.groupValues[1].takeIf { it.isNotBlank() }
    }

    private fun streamsKugou(candidate: Candidate): List<Stream> {
        val encodeId = kugouEncodeId(candidate.extra.ifBlank { candidate.id }) ?: return emptyList()
        val now = System.currentTimeMillis().toString()
        val params = linkedMapOf(
            "srcappid" to "2919",
            "clientver" to "20000",
            "clienttime" to now,
            "mid" to now,
            "uuid" to now,
            "dfid" to "-",
            "appid" to "1014",
            "id" to encodeId,
        )
        params["signature"] = kugouSign(params)
        val query = params.entries.joinToString("&") { "${it.key}=${enc(it.value)}" }
        val text = Http.get(
            "https://wwwapi.kugou.com/play/mv?$query",
            mapOf("Referer" to "https://www.kugou.com/mvweb/html/mv_$encodeId.html"),
        ) ?: return emptyList()
        val json = runCatching { JSONObject(text) }.getOrNull() ?: return emptyList()
        if (json.optInt("status", 0) != 1) return emptyList()
        val data = json.optJSONObject("data") ?: return emptyList()
        val play = data.optJSONObject("play") ?: return emptyList()
        val privilege = data.optJSONObject("privilege") ?: JSONObject()

        val out = ArrayList<Stream>()
        val keys = play.keys()
        while (keys.hasNext()) {
            val hash = keys.next()
            val item = play.optJSONObject(hash) ?: continue
            val url = item.optString("downurl")
            if (url.isBlank()) continue
            val level = privilege.optJSONObject(hash)?.optInt("level", 0) ?: 0
            out.add(Stream(KUGOU_LEVELS[level] ?: "未知画质", level, url))
        }
        return out.sortedBy { it.level }
    }

    private fun kugouSign(params: Map<String, String>): String {
        val joined = params.toSortedMap().entries.joinToString("") { "${it.key}=${it.value}" }
        return md5("$KUGOU_SALT$joined$KUGOU_SALT")
    }

    // ---------------- 网易云 ----------------

    private val NETEASE_HEADERS = mapOf("Referer" to "https://music.163.com/")

    private fun searchNetease(keyword: String): List<Candidate> {
        val url = "https://music.163.com/api/cloudsearch/pc?s=${enc(keyword)}&type=1004&limit=20&offset=0"
        val text = Http.get(url, NETEASE_HEADERS) ?: return emptyList()
        val mvs = runCatching {
            JSONObject(text).optJSONObject("result")?.optJSONArray("mvs")
        }.getOrNull() ?: return emptyList()
        return (0 until mvs.length()).mapNotNull { index ->
            val item = mvs.optJSONObject(index) ?: return@mapNotNull null
            val id = item.optString("id")
            if (id.isBlank()) return@mapNotNull null
            Candidate(
                source = NETEASE,
                id = id,
                title = item.optString("name").trim(),
                artist = item.optString("artistName").trim(),
                durationSec = (item.optLong("duration", 0L) / 1000L).toInt(),
                cover = item.optString("cover"),
            )
        }
    }

    private val NETEASE_LEVELS = mapOf("240" to "240P", "480" to "480P", "720" to "720P", "1080" to "1080P")

    private fun streamsNetease(candidate: Candidate): List<Stream> {
        val url = "https://music.163.com/api/mv/detail?id=${enc(candidate.id)}&type=mp4"
        val text = Http.get(url, NETEASE_HEADERS) ?: return emptyList()
        val brs = runCatching {
            JSONObject(text).optJSONObject("data")?.optJSONObject("brs")
        }.getOrNull() ?: return emptyList()
        val out = ArrayList<Stream>()
        val keys = brs.keys()
        while (keys.hasNext()) {
            val key = keys.next()
            val value = brs.optString(key)
            if (value.isBlank()) continue
            val level = key.toIntOrNull() ?: 0
            out.add(Stream(NETEASE_LEVELS[key] ?: "${key}P", level, value))
        }
        return out.sortedBy { it.level }
    }

    // ---------------- QQ 音乐 ----------------

    private val QQ_HEADERS: Map<String, String>
        get() {
            val headers = mutableMapOf("Referer" to "https://y.qq.com/")
            // 登录过就带上，酷狗/QQ 的 1080P 以上条目要登录态才给
            val user = MvLogin.qqCookie()
            if (user.isNotBlank()) headers["Cookie"] = user
            return headers
        }
    private val QQ_LEVELS = mapOf(
        10 to "360P", 20 to "480P", 30 to "720P", 40 to "1080P", 50 to "2K", 60 to "4K",
    )

    private fun searchQQ(keyword: String): List<Candidate> {
        val url = "https://c.y.qq.com/soso/fcgi-bin/client_search_cp" +
            "?p=1&n=20&w=${enc(keyword)}&t=12&format=json&cr=1&new_json=1"
        val text = Http.get(url, QQ_HEADERS) ?: return emptyList()
        val json = parseLooseJson(text) ?: return emptyList()
        val list = json.optJSONObject("data")?.optJSONObject("mv")?.optJSONArray("list") ?: return emptyList()
        return (0 until list.length()).mapNotNull { index ->
            val item = list.optJSONObject(index) ?: return@mapNotNull null
            val vid = item.optString("v_id")
            if (vid.isBlank()) return@mapNotNull null
            Candidate(
                source = QQ,
                id = vid,
                title = item.optString("mv_name").trim(),
                artist = item.optString("singer_name").trim(),
                durationSec = item.optInt("duration", 0),
                cover = item.optString("mv_pic_url").replaceFirst("http://", "https://"),
            )
        }
    }

    private fun streamsQQ(candidate: Candidate): List<Stream> {
        val body = JSONObject().apply {
            put(
                "comm",
                JSONObject().put("ct", 6).put("cv", 0).put("format", "json").put("platform", "yqq"),
            )
            put(
                "mvUrl",
                JSONObject()
                    .put("module", "music.stream.MvUrlProxy")
                    .put("method", "GetMvUrls")
                    .put("param", JSONObject().apply {
                        put("vids", JSONArray().put(candidate.id))
                        put("request_type", 10003)
                        put("addrtype", 3)
                        put("format", 264)
                        put("maxFiletype", 70)
                    }),
            )
        }
        val text = Http.postJson("https://u.y.qq.com/cgi-bin/musicu.fcg", body.toString(), QQ_HEADERS)
            ?: return emptyList()
        val json = parseLooseJson(text) ?: return emptyList()
        val data = json.optJSONObject("mvUrl")
            ?.optJSONObject("data")
            ?.optJSONObject(candidate.id) ?: return emptyList()
        val mp4 = data.optJSONArray("mp4") ?: return emptyList()
        val out = ArrayList<Stream>()
        for (index in 0 until mp4.length()) {
            val one = mp4.optJSONObject(index) ?: continue
            if (one.optInt("code", -1) != 0) continue
            val fileName = one.optString("fileName").ifBlank { one.optString("cn") }
            val host = one.optJSONArray("url")?.optString(0).orEmpty()
            val vkey = one.optString("vkey")
            if (fileName.isBlank() || host.isBlank() || vkey.isBlank()) continue
            val base = if (host.endsWith("/")) host else "$host/"
            val level = one.optInt("filetype", 0)
            out.add(Stream(QQ_LEVELS[level] ?: "未知画质", level, "$base$fileName?vkey=$vkey"))
        }
        return out.distinctBy { it.url }.sortedBy { it.level }
    }

    // ---------------- B 站 ----------------

    @Volatile
    private var biliCookie: String = ""

    private fun biliHeaders(): Map<String, String> {
        val headers = mutableMapOf(
            "Referer" to "https://www.bilibili.com/",
            "Origin" to "https://www.bilibili.com",
        )
        // 登录态本身已经带着 buvid3；再拼一枚临时申请的会被 B 站风控判成 412，
        // 表现就是「登录以后反而放不了」。所以有登录态就整串用它。
        val user = MvLogin.biliCookie()
        val cookie = if (user.isNotBlank()) {
            user
        } else {
            ensureBiliCookie()
            biliCookie
        }
        if (cookie.isNotBlank()) headers["Cookie"] = cookie
        return headers
    }

    /** 搜索要 buvid3 指纹，拿不到就会被 412。过期就重取一枚再试。 */
    private fun ensureBiliCookie(force: Boolean = false): String {
        if (biliCookie.isNotBlank() && !force) return biliCookie
        biliCookie = ""
        val text = Http.get(
            "https://api.bilibili.com/x/frontend/finger/spi",
            mapOf("Referer" to "https://www.bilibili.com/"),
        ) ?: return ""
        val buvid = runCatching {
            JSONObject(text).optJSONObject("data")?.optString("b_3")
        }.getOrNull().orEmpty()
        if (buvid.isNotBlank()) {
            biliCookie = "buvid3=$buvid; b_nut=${System.currentTimeMillis() / 1000L}"
        }
        return biliCookie
    }

    private fun stripTags(text: String): String =
        text.replace(Regex("<[^>]+>"), "").replace("&quot;", "\"").trim()

    private fun searchBilibili(keyword: String): List<Candidate> {
        ensureBiliCookie()
        val url = "https://api.bilibili.com/x/web-interface/search/type" +
            "?search_type=video&keyword=${enc(keyword)}&page=1"
        var text = Http.get(url, biliHeaders()) ?: return emptyList()
        var json = runCatching { JSONObject(text) }.getOrNull()
        if (json == null || json.optInt("code", 0) == -412 || json.optInt("code", 0) == 412) {
            ensureBiliCookie(true)
            text = Http.get(url, biliHeaders()) ?: return emptyList()
            json = runCatching { JSONObject(text) }.getOrNull() ?: return emptyList()
        }
        if (json.optInt("code", -1) != 0) return emptyList()
        val result = json.optJSONObject("data")?.optJSONArray("result") ?: return emptyList()
        return (0 until result.length()).mapNotNull { index ->
            val item = result.optJSONObject(index) ?: return@mapNotNull null
            val bvid = item.optString("bvid")
            if (bvid.isBlank()) return@mapNotNull null
            Candidate(
                source = BILIBILI,
                id = bvid,
                title = stripTags(item.optString("title")),
                artist = item.optString("author").trim(),
                durationSec = biliDurationSec(item.optString("duration")),
                cover = item.optString("pic").replaceFirst("http://", "https://"),
                extra = bvid,
            )
        }
    }

    private fun biliDurationSec(text: String): Int {
        val parts = text.trim().split(":").map { it.toIntOrNull() ?: 0 }
        return when (parts.size) {
            3 -> parts[0] * 3600 + parts[1] * 60 + parts[2]
            2 -> parts[0] * 60 + parts[1]
            1 -> parts[0]
            else -> 0
        }
    }

    private fun streamsBilibili(bvid: String): List<Stream> {
        val viewText = Http.get(
            "https://api.bilibili.com/x/web-interface/view?bvid=${enc(bvid)}",
            biliHeaders(),
        ) ?: return emptyList()
        val view = runCatching { JSONObject(viewText) }.getOrNull() ?: return emptyList()
        val info = view.optJSONObject("data") ?: return emptyList()
        val cid = info.optJSONArray("pages")?.optJSONObject(0)?.optLong("cid", 0L)
            ?: info.optLong("cid", 0L)
        if (cid <= 0L) return emptyList()

        // 只要单文件 durl（多段 durl / DASH 拼不了），html5 平台最稳：
        // 登录后 high_quality=1 能到 720P/1080P，未登录给 360P。
        for (qn in listOf(80, 64, 32)) {
            val playText = Http.get(
                "https://api.bilibili.com/x/player/playurl?bvid=${enc(bvid)}&cid=$cid" +
                    "&qn=$qn&fnval=0&fnver=0&fourk=1&platform=html5&high_quality=1",
                biliHeaders(),
            ) ?: continue
            val play = runCatching { JSONObject(playText) }.getOrNull() ?: continue
            val data = play.optJSONObject("data") ?: continue
            val durl = data.optJSONArray("durl") ?: continue
            if (durl.length() < 1) continue
            // 高清有时会被切成多段，单曲 MV 通常第一段就覆盖全片，先拿第一段播，
            // 总比整条「无法播放」强。
            val url = durl.optJSONObject(0)?.optString("url").orEmpty()
            if (url.isBlank()) continue
            val quality = data.optInt("quality", qn)
            val label = when {
                quality >= 120 -> "4K"
                quality >= 116 -> "1080P60"
                quality >= 112 -> "1080P+"
                quality >= 80 -> "1080P"
                quality >= 74 -> "720P60"
                quality >= 64 -> "720P"
                quality >= 32 -> "480P"
                else -> "360P"
            }
            return listOf(Stream(label, quality, url))
        }
        return emptyList()
    }

    // ---------------- 工具 ----------------

    private fun parseLooseJson(text: String): JSONObject? {
        val trimmed = text.trim()
        if (trimmed.isEmpty()) return null
        runCatching { JSONObject(trimmed) }.getOrNull()?.let { return it }
        // QQ 的搜索有时包一层 callback(...)
        val stripped = trimmed
            .replace(Regex("^[A-Za-z_$][\\w$]*\\s*\\(\\s*"), "")
            .replace(Regex("\\)\\s*;?\\s*$"), "")
        return runCatching { JSONObject(stripped) }.getOrNull()
    }

    private fun md5(text: String): String {
        val digest = MessageDigest.getInstance("MD5").digest(text.toByteArray())
        return digest.joinToString("") { "%02x".format(it) }
    }

    private fun enc(value: String): String = URLEncoder.encode(value, "UTF-8")
}
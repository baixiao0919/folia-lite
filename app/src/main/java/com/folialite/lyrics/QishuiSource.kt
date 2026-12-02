package com.folialite.lyrics

import com.folialite.Prefs
import com.folialite.util.Http
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder
import java.security.SecureRandom
import java.util.UUID
import java.util.concurrent.atomic.AtomicReference
import kotlin.math.abs

/**
 * 汽水车机协议里只取歌词需要的两个公开读接口：
 * `/search/` 找歌，`/media/mget/` 拿 `display_info.lyric_info`。
 *
 * 汽水音乐这垃圾源一首歌能拆出十几个版本、时长全不一样，普通时长匹配直接被它坑死；
 * 只有它自己的歌词源能对上，真他妈折腾。匿名 client_token 足够读公开歌词，不需要登录。
 */
class QishuiSource : OnlineLyricSource {
    override val id = "qishui"
    override val label = "汽水音乐"

    override fun search(query: String, durationMs: Long): List<LyricCandidate> {
        if (query.isBlank()) return emptyList()
        val data = QishuiApi.post("/search/", searchBody(query)) ?: return emptyList()
        val groups = data.optJSONObject("data")?.optJSONArray("result_groups") ?: return emptyList()
        var group: JSONObject? = null
        for (index in 0 until groups.length()) {
            val item = groups.optJSONObject(index) ?: continue
            if (item.optString("id") == "tracks") { group = item; break }
        }
        group ?: run {
            if (groups.length() > 0) group = groups.optJSONObject(0)
        }
        val items = group?.optJSONArray("data") ?: return emptyList()
        val out = ArrayList<LyricCandidate>()
        for (index in 0 until items.length()) {
            val entity = items.optJSONObject(index)?.optJSONObject("entity") ?: continue
            val track = entity.optJSONObject("track")
                ?: entity.optJSONObject("track_entity")
                ?: entity
            val base = track.optJSONObject("base_info") ?: continue
            val trackId = base.optString("id")
            if (!trackId.matches(Regex("^\\d{1,30}$"))) continue
            val related = track.optJSONObject("related_info")
            val artists = related?.optJSONArray("artist_links")?.let { links ->
                (0 until links.length()).mapNotNull { links.optJSONObject(it)?.optString("name")?.takeIf(String::isNotBlank) }
            }.orEmpty()
            out.add(
                LyricCandidate(
                    id = "qishui:$trackId",
                    source = label,
                    title = base.optString("name"),
                    artist = artists.joinToString("/"),
                    album = related?.optJSONObject("album_link")?.optString("name").orEmpty(),
                    durationMs = base.optLong("duration_ms"),
                    wordLevel = true,
                    extra = trackId,
                ),
            )
        }
        return out.sortedBy { score(it, query, durationMs) }
    }

    override fun fetch(candidate: LyricCandidate): LyricDoc? {
        val trackId = candidate.extra.ifBlank { candidate.id.substringAfter(':') }
        val mediaBody = JSONObject()
            .put("media_list", JSONArray().put(JSONObject().put("id", trackId).put("type", "track")))
            .put("card_context", JSONObject())
        val data = QishuiApi.post("/media/mget/", mediaBody) ?: return null
        val mediaList = data.optJSONObject("data")?.optJSONArray("media_list") ?: return null
        var track: JSONObject? = null
        for (index in 0 until mediaList.length()) {
            val item = mediaList.optJSONObject(index) ?: continue
            val entity = item.optJSONObject("track_entity") ?: item.optJSONObject("track") ?: continue
            if (entity.optJSONObject("base_info")?.optString("id") == trackId) {
                track = entity
                break
            }
            if (track == null) track = entity
        }
        val lyricInfo = track?.optJSONObject("display_info")?.optJSONObject("lyric_info") ?: return null
        val lyric = lyricInfo.optJSONObject("lyric_entity") ?: return null
        val content = lyric.optString("content").replace("\u0000", "")
        if (content.isBlank()) return null
        val isKrc = lyric.optString("type") == "krc" || content.contains('<')
        var lines = if (isKrc) {
            LyricParser.parseKrc(content)
        } else {
            LyricParser.parseLrc(content)
        }
        if (lines.isEmpty() && isKrc) lines = LyricParser.parseLrc(content)
        if (lines.isEmpty()) return null

        val translations = lyricInfo.optJSONObject("lang_translations")
        if (translations != null && translations.length() > 0) {
            val translated = translations.optJSONObject("zh-CN")
                ?: translations.optJSONObject("ZH-HANS-CN")
                ?: translations.keys().asSequence().mapNotNull { translations.optJSONObject(it) }.firstOrNull()
            val translationContent = translated?.optString("content").orEmpty()
            if (translationContent.isNotBlank()) {
                val translationLines = if (translated?.optString("type") == "krc" || translationContent.contains('<')) {
                    LyricParser.parseKrc(translationContent)
                } else {
                    LyricParser.parseLrc(translationContent)
                }
                lines = lines.map { line ->
                    line.copy(
                        translation = translationLines.firstOrNull { abs(it.startMs - line.startMs) < 1000 }?.text,
                    )
                }
            }
        }
        return LyricDoc(label, candidate.title, candidate.artist, lines)
    }

    private fun searchBody(query: String): JSONObject {
        val searchId = UUID.randomUUID().toString()
        return JSONObject()
            .put("q", query)
            .put("cursor", "0")
            .put("search_id", searchId)
            .put("from_search_id", searchId)
            .put("search_method", "input")
            .put("search_type", "track")
            .put("search_scene", "normal")
            .put("scene_name", "search")
            .put("ab_param", "")
            .put("last_viewed_media", JSONObject())
            .put("common_params", JSONObject())
    }
}

/** 汽水车机协议的最小匿名客户端：设备号、client token、带签名的公共读请求。 */
private object QishuiApi {
    private const val PREFIX = "/api/luna/v1/platform"
    private const val UA = "LunaOpenSDK/1.0.10"
    private val token = AtomicReference<String?>(null)
    private val random = SecureRandom()

    private val common = mapOf(
        "aid" to "765213",
        "app_id" to "765213",
        "app_name" to "byte_autoservice_lite",
        "version_code" to "100010",
        "version_name" to "1.0.10",
        "channel" to "bydSong",
        "sdk_aid" to "753999",
        "caller_name" to "luna_open_sdk",
        "sdk_version_code" to "100000100",
        "sdk_version_name" to "0.0.1",
        "sdk_channel" to "Test",
        "vehicle_type" to "BYD",
        "device_brand" to "BYD",
        "device_type" to "BYD",
        "device_platform" to "android",
        "resolution" to "1920x1080",
        "os_version" to "13",
        "ac" to "wifi",
    )

    private fun deviceId(): String {
        Prefs.qishuiDeviceId?.takeIf { it.matches(Regex("^\\d{19}$")) }?.let { return it }
        val first = ('1'.code + random.nextInt(9)).toChar()
        val rest = buildString { repeat(18) { append(random.nextInt(10)) } }
        val id = first + rest
        Prefs.qishuiDeviceId = id
        return id
    }

    private fun queryParams(): String {
        val device = deviceId()
        val values = LinkedHashMap(common).apply {
            put("device_id", device)
            put("did", device)
            put("iid", device)
            put("vehicle_id", "qishui-$device")
            put("_timestamp", (System.currentTimeMillis() / 1000).toString())
            put("_nonce", random.nextInt(65536).toString())
        }
        return values.entries.joinToString("&") { (key, value) -> "$key=${URLEncoder.encode(value, "UTF-8")}" }
    }

    private fun ensureToken(): String? {
        token.get()?.let { return it }
        val url = "https://open.qishui.com$PREFIX/client/token/get/?${queryParams()}"
        val text = Http.get(url, mapOf("User-Agent" to UA)) ?: return null
        val json = runCatching { JSONObject(text) }.getOrNull() ?: return null
        val value = json.optString("client_token").ifBlank {
            json.optJSONObject("data")?.optString("client_token").orEmpty()
        }
        if (value.isBlank()) return null
        token.set(value)
        return value
    }

    fun post(path: String, body: JSONObject): JSONObject? {
        val accessToken = ensureToken() ?: return null
        val url = "https://open.douyin.com$PREFIX$path?${queryParams()}"
        val text = Http.postJson(
            url,
            body.toString(),
            mapOf(
                "User-Agent" to UA,
                "access-token" to accessToken,
            ),
        ) ?: return null
        val json = runCatching { JSONObject(text) }.getOrNull() ?: return null
        val error = json.optInt("err_no", 0)
        if (error != 0) return null
        return json
    }
}

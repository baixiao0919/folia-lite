package com.folialite.lyrics

import com.folialite.util.Http
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder

/**
 * 三个音乐平台的歌词搜索与下载，全部 Kotlin 原生实现
 * （原 Folia 的 netease / qq / kugou 搜索走的是渲染进程里的 TS，这里只保留接口形状）。
 */
interface OnlineLyricSource {
    val id: String
    val label: String
    fun search(query: String, durationMs: Long): List<LyricCandidate>
    fun fetch(candidate: LyricCandidate): LyricDoc?
}

class NeteaseSource : OnlineLyricSource {
    override val id = "netease"
    override val label = "网易云音乐"

    override fun search(query: String, durationMs: Long): List<LyricCandidate> {
        val url = "https://music.163.com/api/search/get/web?s=${enc(query)}&type=1&limit=15&offset=0"
        val text = Http.get(url, mapOf("Referer" to "https://music.163.com/")) ?: return emptyList()
        val json = runCatching { JSONObject(text) }.getOrNull() ?: return emptyList()
        val songs = json.optJSONObject("result")?.optJSONArray("songs") ?: return emptyList()
        val out = ArrayList<LyricCandidate>()
        for (index in 0 until songs.length()) {
            val song = songs.optJSONObject(index) ?: continue
            val id = song.optLong("id")
            if (id <= 0) continue
            val artists = song.optJSONArray("artists")
            val artist = buildArtist(artists)
            out.add(
                LyricCandidate(
                    id = "netease:$id",
                    source = label,
                    title = song.optString("name"),
                    artist = artist,
                    album = song.optJSONObject("album")?.optString("name").orEmpty(),
                    durationMs = song.optLong("duration"),
                    extra = id.toString(),
                ),
            )
        }
        return out.sortedBy { score(it, query, durationMs) }
    }

    override fun fetch(candidate: LyricCandidate): LyricDoc? {
        val songId = candidate.extra.ifBlank { candidate.id.substringAfter(':') }
        val url = "https://music.163.com/api/song/lyric?id=$songId&lv=-1&kv=-1&tv=-1&rv=-1"
        val text = Http.get(url, mapOf("Referer" to "https://music.163.com/")) ?: return null
        val json = runCatching { JSONObject(text) }.getOrNull() ?: return null
        val lrc = json.optJSONObject("lrc")?.optString("lyric").orEmpty()
        val klyric = json.optJSONObject("klyric")?.optString("lyric").orEmpty()
        val trans = json.optJSONObject("tlyric")?.optString("lyric").orEmpty()
        val roman = json.optJSONObject("romalrc")?.optString("lyric").orEmpty()
        var lines = emptyList<LyricLine>()
        // klyric 有时是 KRC 风格的 [start,duration]<offset,duration,0> 逐字格式，不只 LRC。
        val krcLines = if (klyric.contains('<')) CipherLyric.parseKrcText(klyric) else null
        if (krcLines != null && krcLines.any { it.words.size > 1 }) {
            lines = mergeSides(krcLines, trans, roman)
        }
        if (lines.isEmpty() && klyric.isNotBlank()) lines = LyricParser.parseLrc(klyric)
        if (lines.none { it.words.size > 1 } && lrc.isNotBlank()) {
            lines = LyricParser.parseLrc(lrc, trans, roman)
        } else if (lines.isNotEmpty()) {
            lines = mergeSides(lines, trans, roman)
        }
        if (lines.isEmpty()) return null
        return LyricDoc(label, candidate.title, candidate.artist, lines)
    }

    private fun mergeSides(lines: List<LyricLine>, trans: String, roman: String): List<LyricLine> {
        if (trans.isBlank() && roman.isBlank()) return lines
        val t = LyricParser.parseLrc(trans)
        val r = LyricParser.parseLrc(roman)
        return lines.map { line ->
            line.copy(
                translation = t.firstOrNull { kotlin.math.abs(it.startMs - line.startMs) < 350 }?.text,
                romanization = r.firstOrNull { kotlin.math.abs(it.startMs - line.startMs) < 350 }?.text,
            )
        }
    }

    private fun buildArtist(artists: JSONArray?): String {
        if (artists == null) return ""
        val names = ArrayList<String>()
        for (index in 0 until artists.length()) {
            artists.optJSONObject(index)?.optString("name")?.takeIf { it.isNotBlank() }?.let(names::add)
        }
        return names.joinToString("/")
    }
}

class QqSource : OnlineLyricSource {
    override val id = "qq"
    override val label = "QQ 音乐"

    override fun search(query: String, durationMs: Long): List<LyricCandidate> {
        // QQ 的 web 搜索接口现在对匿名请求经常回空；smartbox 仍会给歌曲 id/mid/歌名/歌手，
        // 歌词只需 mid，先用它；拿不到再退回原来的完整搜索。
        val smart = searchSmartbox(query)
        if (smart.isNotEmpty()) return smart.sortedBy { score(it, query, durationMs) }
        val url = "https://c.y.qq.com/soso/fcgi-bin/client_search_cp?format=json&n=15&p=1" +
            "&w=${enc(query)}&new_json=1&cr=1&catZhida=0&t=0&flag_qc=0&aggr=1&lossless=0" +
            "&inCharset=utf8&outCharset=utf-8&platform=yqq.json"
        val text = Http.get(url, mapOf("Referer" to "https://y.qq.com/")) ?: return emptyList()
        val json = runCatching { JSONObject(text) }.getOrNull() ?: return emptyList()
        val list = json.optJSONObject("data")
            ?.optJSONObject("song")
            ?.optJSONArray("list") ?: return emptyList()
        val out = ArrayList<LyricCandidate>()
        for (index in 0 until list.length()) {
            val song = list.optJSONObject(index) ?: continue
            val mid = song.optString("mid").ifBlank {
                song.optString("songmid")
            }
            if (mid.isBlank()) continue
            val singers = song.optJSONArray("singer")
            val artist = if (singers == null) "" else (0 until singers.length())
                .mapNotNull { singers.optJSONObject(it)?.optString("name") }
                .joinToString("/")
            out.add(
                LyricCandidate(
                    id = "qq:$mid",
                    source = label,
                    title = song.optString("name").ifBlank { song.optString("title") },
                    artist = artist,
                    album = song.optJSONObject("album")?.optString("name").orEmpty(),
                    durationMs = song.optLong("interval").times(1000),
                    extra = "$mid|${song.optString("id")}",
                ),
            )
        }
        return out.sortedBy { score(it, query, durationMs) }
    }

    private fun searchSmartbox(query: String): List<LyricCandidate> {
        val url = "https://c.y.qq.com/splcloud/fcgi-bin/smartbox_new.fcg?key=${enc(query)}" +
            "&format=json&inCharset=utf8&outCharset=utf-8"
        val text = Http.get(url, mapOf("Referer" to "https://y.qq.com/")) ?: return emptyList()
        val json = runCatching { JSONObject(text) }.getOrNull() ?: return emptyList()
        val list = json.optJSONObject("data")?.optJSONObject("song")?.optJSONArray("itemlist")
            ?: return emptyList()
        val out = ArrayList<LyricCandidate>()
        for (index in 0 until list.length()) {
            val song = list.optJSONObject(index) ?: continue
            val mid = song.optString("mid")
            if (mid.isBlank()) continue
            out.add(
                LyricCandidate(
                    id = "qq:$mid",
                    source = label,
                    title = song.optString("name"),
                    artist = song.optString("singer"),
                    durationMs = 0,
                    extra = "$mid|${song.optString("id")}",
                ),
            )
        }
        return out
    }

    override fun fetch(candidate: LyricCandidate): LyricDoc? {
        val mid = candidate.extra.substringBefore('|').ifBlank { candidate.id.substringAfter(':') }
        val url = "https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=$mid&format=json&nobase64=1&g_tk=5381"
        val text = Http.get(
            url,
            mapOf(
                "Referer" to "https://y.qq.com/portal/player.html",
                "Host" to "c.y.qq.com",
            ),
        ) ?: return null
        val cleaned = text.trim().removePrefix("callback(").removeSuffix(")")
        val json = runCatching { JSONObject(cleaned) }.getOrNull() ?: return null
        val lyric = json.optString("lyric").orEmpty()
        val trans = json.optString("trans").orEmpty()
        if (lyric.isBlank()) return null
        var lines = LyricParser.parseLrc(lyric, trans)
        if (lines.isEmpty()) return null
        if (trans.isNotBlank()) {
            val t = LyricParser.parseLrc(trans)
            lines = lines.map { line ->
                line.copy(translation = t.firstOrNull { kotlin.math.abs(it.startMs - line.startMs) < 350 }?.text)
            }
        }
        return LyricDoc(label, candidate.title, candidate.artist, lines)
    }
}

class KugouSource : OnlineLyricSource {
    override val id = "kugou"
    override val label = "酷狗音乐"

    override fun search(query: String, durationMs: Long): List<LyricCandidate> {
        val url = "http://mobilecdn.kugou.com/api/v3/search/song?format=json&keyword=${enc(query)}" +
            "&page=1&pagesize=15&showtype=1"
        val text = Http.get(url) ?: return emptyList()
        val json = runCatching { JSONObject(text) }.getOrNull() ?: return emptyList()
        val info = json.optJSONObject("data")?.optJSONArray("info") ?: return emptyList()
        val out = ArrayList<LyricCandidate>()
        for (index in 0 until info.length()) {
            val song = info.optJSONObject(index) ?: continue
            val hash = song.optString("hash")
            if (hash.isBlank()) continue
            out.add(
                LyricCandidate(
                    id = "kugou:$hash",
                    source = label,
                    title = song.optString("songname"),
                    artist = song.optString("singername"),
                    album = song.optString("album_name"),
                    durationMs = song.optLong("duration").times(1000),
                    extra = hash,
                ),
            )
        }
        return out.sortedBy { score(it, query, durationMs) }
    }

    override fun fetch(candidate: LyricCandidate): LyricDoc? {
        val hash = candidate.extra.ifBlank { candidate.id.substringAfter(':') }
        val keyword = enc("${candidate.title} ${candidate.artist}".trim())
        val durationSec = if (candidate.durationMs > 0) candidate.durationMs / 1000 else 0
        val searchUrl = "http://krcs.kugou.com/search?ver=1&man=yes&client=mobi" +
            "&keyword=$keyword&duration=$durationSec&hash=$hash"
        val searchText = Http.get(searchUrl) ?: return null
        val searchJson = runCatching { JSONObject(searchText) }.getOrNull() ?: return null
        val candidates = searchJson.optJSONArray("candidates") ?: return null
        val first = candidates.optJSONObject(0) ?: return null
        val id = first.optString("id")
        val accessKey = first.optString("accesskey")
        if (id.isBlank() || accessKey.isBlank()) return null

        val download = Http.get(
            "http://lyrics.kugou.com/download?ver=1&client=pc&id=$id&accesskey=$accessKey&fmt=krc&charset=utf8",
        ) ?: return null
        val downloadJson = runCatching { JSONObject(download) }.getOrNull() ?: return null
        val content = downloadJson.optString("content")
        if (content.isBlank()) return null
        val krc = CipherLyric.decodeKrc(content)
        if (krc != null && krc.isNotEmpty()) {
            return LyricDoc(label, candidate.title, candidate.artist, krc)
        }
        // 有些歌只有 lrc
        val lrc = Http.get(
            "http://lyrics.kugou.com/download?ver=1&client=pc&id=$id&accesskey=$accessKey&fmt=lrc&charset=utf8",
        )
        val lrcText = runCatching {
            String(android.util.Base64.decode(JSONObject(lrc.orEmpty()).optString("content"), android.util.Base64.DEFAULT))
        }.getOrNull() ?: return null
        val lines = LyricParser.parseLrc(lrcText)
        return lines.takeIf { it.isNotEmpty() }?.let { LyricDoc(label, candidate.title, candidate.artist, it) }
    }
}

/**
 * AMLL TTML DB 不是搜索源，而是给网易云 / QQ 候选补一份逐字歌词的兜底：
 * 平台自己只有 LRC 时，用它按平台 id 取 TTML（带 <span> 逐字时间）。
 */
object AmllSource {
    fun fetch(candidate: LyricCandidate): LyricDoc? {
        val idPart = candidate.extra.substringBefore('|')
        val numericPart = candidate.extra.substringAfter('|', "")
        val query = when {
            candidate.id.startsWith("netease:") -> "ncmMusicId=${enc(candidate.id.substringAfter(':'))}"
            candidate.id.startsWith("qq:") -> {
                val qqId = numericPart.ifBlank { idPart }
                "qqMusicId=${enc(qqId)}"
            }
            else -> return null
        }
        val text = Http.get("https://api.amll.dev/v1/lyrics/get?$query") ?: return null
        val json = runCatching { JSONObject(text) }.getOrNull() ?: return null
        if (json.optInt("status") != 200) return null
        val lyrics = json.optJSONObject("data")?.optString("lyrics").orEmpty()
        if (!lyrics.contains("<tt")) return null
        val lines = LyricParser.parseTtml(lyrics)
        if (lines.isEmpty()) return null
        return LyricDoc("AMLL DB", candidate.title, candidate.artist, lines)
    }
}

class LrclibSource : OnlineLyricSource {
    override val id = "lrclib"
    override val label = "LRCLIB"

    override fun search(query: String, durationMs: Long): List<LyricCandidate> {
        if (query.isBlank()) return emptyList()
        val text = Http.get(
            "https://lrclib.net/api/search?q=${enc(query)}",
            mapOf("User-Agent" to "Folia-Lite"),
        ) ?: return emptyList()
        val array = runCatching { JSONArray(text) }.getOrNull() ?: return emptyList()
        val out = ArrayList<LyricCandidate>()
        for (index in 0 until array.length()) {
            val item = array.optJSONObject(index) ?: continue
            val id = item.optLong("id")
            if (id <= 0) continue
            val duration = (item.optDouble("duration", 0.0) * 1000).toLong()
            if (durationMs > 0 && duration > 0 && kotlin.math.abs(duration - durationMs) > 45_000) continue
            out.add(
                LyricCandidate(
                    id = "lrclib:$id",
                    source = label,
                    title = item.optString("trackName"),
                    artist = item.optString("artistName"),
                    album = item.optString("albumName"),
                    durationMs = duration,
                    extra = id.toString(),
                ),
            )
        }
        return out
    }

    override fun fetch(candidate: LyricCandidate): LyricDoc? {
        val id = candidate.extra.ifBlank { candidate.id.substringAfter(':') }
        val text = Http.get(
            "https://lrclib.net/api/get/$id",
            mapOf("User-Agent" to "Folia-Lite"),
        ) ?: return null
        val json = runCatching { JSONObject(text) }.getOrNull() ?: return null
        val lrc = json.optString("syncedLyrics")
        if (lrc.isBlank()) return null
        val lines = LyricParser.parseLrc(lrc)
        if (lines.size < 2) return null
        return LyricDoc(label, candidate.title, candidate.artist, lines)
    }
}

internal fun enc(value: String): String = URLEncoder.encode(value, "UTF-8")

internal fun score(candidate: LyricCandidate, query: String, durationMs: Long): Int {
    val needle = query.lowercase().replace(" ", "")
    val hay = (candidate.title + candidate.artist).lowercase().replace(" ", "")
    var score = 0
    if (hay.contains(needle)) score -= 50
    if (needle.contains(candidate.title.lowercase().replace(" ", ""))) score -= 30
    if (durationMs > 0 && candidate.durationMs > 0) {
        score += (kotlin.math.abs(durationMs - candidate.durationMs) / 1000).toInt()
    }
    return score
}

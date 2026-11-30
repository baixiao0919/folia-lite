package com.folialite.lyrics

import org.json.JSONArray
import org.json.JSONObject
import java.util.regex.Pattern
import kotlin.math.abs

/**
 * 歌词解析：LRC / 逐字 LRC / LyricInfo / SuperLyric / Lyricon（JSON） / TTML。
 * 全部在原生侧完成，WebView 只拿到解析好的行。
 */
object LyricParser {
    private val TIME_TAG = Pattern.compile("\\[(\\d{1,3}):(\\d{1,2})(?:[.:](\\d{1,3}))?]")
    private val WORD_TAG = Pattern.compile("<(\\d{1,3}):(\\d{1,2})(?:[.:](\\d{1,3}))?>")

    fun parseLrc(raw: String, translation: String? = null, romanization: String? = null): List<LyricLine> {
        data class Pending(val timeMs: Long, val text: String, val words: List<LyricWord>)

        val pending = ArrayList<Pending>()
        val translations = HashMap<Long, String>()
        val romans = HashMap<Long, String>()

        for (sourceLine in raw.lineSequence()) {
            val line = sourceLine.trim()
            if (line.isEmpty()) continue
            val matcher = TIME_TAG.matcher(line)
            val stamps = ArrayList<Long>()
            var contentStart = 0
            while (matcher.find()) {
                stamps.add(toMs(matcher.group(1), matcher.group(2), matcher.group(3)))
                contentStart = matcher.end()
            }
            if (stamps.isEmpty()) continue
            val content = line.substring(contentStart).trim()
            if (content.isEmpty()) continue
            val words = parseWords(content)
            val plain = if (words.isEmpty()) stripWordTags(content) else words.joinToString("") { it.text }
            if (plain.isBlank()) continue
            for (stamp in stamps) pending.add(Pending(stamp, plain, words))
        }

        parseSideLines(translation, translations)
        parseSideLines(romanization, romans)

        val merged = pending
            .groupBy { it.timeMs }
            .map { (time, group) -> group.first().copy(timeMs = time) }
            .sortedBy { it.timeMs }

        return merged.mapIndexed { index, entry ->
            val next = merged.getOrNull(index + 1)?.timeMs ?: (entry.timeMs + maxOf(4000, entry.words.lastOrNull()?.endMs?.minus(entry.timeMs) ?: 4000))
            val words = entry.words.mapIndexed { wordIndex, word ->
                val end = if (wordIndex + 1 < entry.words.size) entry.words[wordIndex + 1].startMs else next
                word.copy(endMs = maxOf(word.startMs + 60, end))
            }
            LyricLine(
                text = entry.text,
                startMs = entry.timeMs,
                endMs = maxOf(entry.timeMs + 300, words.lastOrNull()?.endMs ?: next),
                translation = translations[entry.timeMs]?.takeIf { it.isNotBlank() },
                romanization = romans[entry.timeMs]?.takeIf { it.isNotBlank() },
                words = words,
            )
        }
    }

    /** LRC 的逐字标记 <mm:ss.xx>，以及 krc/qrc 解出来的 <offset,duration,0>。 */
    fun parseWords(content: String): List<LyricWord> {
        if (!content.contains('<')) return emptyList()
        val matcher = WORD_TAG.matcher(content)
        data class Tag(val time: Long, val start: Int, val end: Int)
        val tags = ArrayList<Tag>()
        while (matcher.find()) {
            tags.add(Tag(toMs(matcher.group(1), matcher.group(2), matcher.group(3)), matcher.start(), matcher.end()))
        }
        if (tags.isEmpty()) return emptyList()
        val result = ArrayList<LyricWord>()
        for (index in tags.indices) {
            val tag = tags[index]
            val textEnd = tags.getOrNull(index + 1)?.start ?: content.length
            if (tag.end > textEnd) continue
            val text = content.substring(tag.end, textEnd)
            if (text.isEmpty()) continue
            val end = tags.getOrNull(index + 1)?.time ?: (tag.time + 2000)
            result.add(LyricWord(text, tag.time, maxOf(tag.time + 60, end)))
        }
        return result
    }

    /**
     * YRC：行头 [startMs,durationMs]，每字 (startMs,durationMs,flags)text，时间都是绝对毫秒。
     * 移植自原版 parserCore 的 parseYRC。
     */
    fun parseYrc(raw: String, translation: String = "", romanization: String = ""): List<LyricLine> =
        parseWordTimed(raw, '(', false, translation, romanization)

    /** QRC：行头和字标签都是绝对毫秒，文本在标签后面。 */
    fun parseQrc(raw: String, translation: String = "", romanization: String = ""): List<LyricLine> =
        parseWordTimed(raw, '(', false, translation, romanization)

    /** KRC：每字 <offsetMs,durationMs[,flags]>text，offset 相对行首；这是和 QRC/YRC 的关键差异。 */
    fun parseKrc(raw: String, translation: String = "", romanization: String = ""): List<LyricLine> =
        parseWordTimed(raw, '<', true, translation, romanization)

    private fun parseWordTimed(
        raw: String,
        tagOpen: Char,
        relative: Boolean,
        translation: String,
        romanization: String,
    ): List<LyricLine> {
        if (raw.isBlank()) return emptyList()
        val lineRegex = Regex("^\\[(\\d+),(\\d+)](.*)$")
        val tagRegex = if (tagOpen == '(') {
            Regex("\\((\\d+),(\\d+)(?:,\\d+)?\\)")
        } else {
            Regex("<(\\d+),(\\d+)(?:,\\d+)?>")
        }
        val lines = ArrayList<LyricLine>()
        for (sourceLine in raw.replace("\uFEFF", "").lineSequence()) {
            val line = sourceLine.trim()
            val head = lineRegex.find(line) ?: continue
            val lineStart = head.groupValues[1].toLongOrNull() ?: continue
            val lineDuration = head.groupValues[2].toLongOrNull() ?: 0L
            val body = head.groupValues[3]
            val tags = tagRegex.findAll(body).toList()
            if (tags.isEmpty()) continue
            val words = ArrayList<LyricWord>()
            var fullText = ""
            for (index in tags.indices) {
                val tag = tags[index]
                val offset = tag.groupValues[1].toLongOrNull() ?: continue
                val duration = tag.groupValues[2].toLongOrNull() ?: 0L
                val textStart = tag.range.last + 1
                val textEnd = tags.getOrNull(index + 1)?.range?.first ?: body.length
                if (textStart > textEnd) continue
                val text = body.substring(textStart, textEnd)
                if (text.isEmpty()) continue
                val start = if (relative) lineStart + offset else offset
                words.add(LyricWord(text, start, start + maxOf(duration, 60)))
                fullText += text
            }
            if (words.isEmpty() || fullText.isBlank()) continue
            val end = lineStart + maxOf(lineDuration, words.last().endMs - lineStart, 500)
            lines.add(LyricLine(fullText.trim(), lineStart, end, words = words))
        }
        if (lines.isEmpty()) return emptyList()
        val translations = parseLrc(translation).associateBy { it.startMs }
        val romans = parseLrc(romanization).associateBy { it.startMs }
        val withSides = lines.map { line ->
            line.copy(
                translation = translations.values.firstOrNull { abs(it.startMs - line.startMs) < 1000 }?.text,
                romanization = romans.values.firstOrNull { abs(it.startMs - line.startMs) < 1000 }?.text,
            )
        }
        return normalize(withSides)
    }

    /**
     * 推送源（LyricInfo / SuperLyric / Lyricon）的 raw 格式不固定：可能是 JSON、TTML、增强 LRC、
     * KRC、YRC 或 QRC。按原版 formatDetection 的思路统一识别后再解析。
     */
    fun parseAuto(raw: String): List<LyricLine> {
        val text = raw.trim().removePrefix("\uFEFF")
        if (text.isEmpty()) return emptyList()
        if (text.startsWith("{") || text.startsWith("[")) {
            val jsonLines = runCatching { parseJson(text) }.getOrDefault(emptyList())
            if (jsonLines.isNotEmpty()) return jsonLines
            val obj = runCatching { JSONObject(text) }.getOrNull() ?: return emptyList()
            val translation = firstString(obj, "translation", "trans", "tlyric", "transText")
            val romanization = firstString(obj, "romanization", "roman", "roma", "tlyricRoman")
            for (key in listOf("lyric", "lrc", "qrc", "yrc", "krc", "ttml", "content", "text", "data")) {
                val value = obj.optString(key).takeIf { it.isNotBlank() } ?: continue
                val nested = parseAuto(value)
                if (nested.isNotEmpty()) return attachSides(nested, translation, romanization)
            }
            return emptyList()
        }
        if (text.contains("<tt") && text.contains("</tt")) return parseTtml(text)
        if (Regex("(?m)^\\[\\d+,\\d+]").containsMatchIn(text)) {
            if (text.contains('<')) return parseKrc(text)
            if (text.contains('(')) return parseYrc(text)
        }
        if (text.contains("<") && Regex("<\\d{1,3}:\\d{1,2}").containsMatchIn(text)) {
            return parseLrc(text)
        }
        return parseLrc(text)
    }

    private fun attachSides(lines: List<LyricLine>, translation: String?, romanization: String?): List<LyricLine> {
        val trans = translation?.takeIf { it.isNotBlank() }?.let { parseAuto(it) }.orEmpty()
        val romans = romanization?.takeIf { it.isNotBlank() }?.let { parseAuto(it) }.orEmpty()
        if (trans.isEmpty() && romans.isEmpty()) return lines
        return lines.map { line ->
            line.copy(
                translation = line.translation ?: trans.firstOrNull { abs(it.startMs - line.startMs) < 1000 }?.text,
                romanization = line.romanization ?: romans.firstOrNull { abs(it.startMs - line.startMs) < 1000 }?.text,
            )
        }
    }

    private fun stripWordTags(content: String): String =
        content.replace(Regex("<\\d{1,3}:\\d{1,2}(?:[.:]\\d{1,3})?>"), "")

    private fun parseSideLines(raw: String?, into: MutableMap<Long, String>) {
        if (raw.isNullOrBlank()) return
        for (line in raw.lineSequence()) {
            val matcher = TIME_TAG.matcher(line)
            if (!matcher.find()) continue
            val time = toMs(matcher.group(1), matcher.group(2), matcher.group(3))
            val text = line.substring(matcher.end()).trim()
            if (text.isNotEmpty()) into[time] = text
        }
    }

    fun toMs(minute: String?, second: String?, fraction: String?): Long {
        val m = minute?.toLongOrNull() ?: 0
        val s = second?.toLongOrNull() ?: 0
        val frac = fraction ?: "0"
        val millis = when (frac.length) {
            1 -> frac.toLong() * 100
            2 -> frac.toLong() * 10
            else -> frac.padEnd(3, '0').take(3).toLong()
        }
        return m * 60_000 + s * 1000 + millis
    }

    /**
     * LyricInfo / SuperLyric / Lyricon 三家给的 JSON 字段名各不相同，
     * 这里按「时间 + 文本 + 可选逐字」的通用形状吃下来。
     */
    fun parseJson(raw: String, fallbackTitle: String = "", fallbackArtist: String = ""): List<LyricLine> {
        val json = try {
            JSONObject(raw)
        } catch (_: Exception) {
            try {
                JSONObject("{\"lines\":$raw}")
            } catch (_: Exception) {
                return emptyList()
            }
        }
        val title = json.optString("title", fallbackTitle)
        val artist = json.optString("artist", fallbackArtist)
        val array = firstArray(json) ?: return emptyList()
        val lines = ArrayList<LyricLine>()
        for (index in 0 until array.length()) {
            val item = array.optJSONObject(index) ?: continue
            val text = firstString(item, "text", "t", "content", "line", "lyric", "words") ?: ""
            val start = firstLong(item, "startTime", "start", "s", "time", "from") ?: continue
            val end = firstLong(item, "endTime", "end", "e", "to") ?: (start + 3500)
            val wordsArray = item.optJSONArray("words")
                ?: item.optJSONArray("w")
                ?: item.optJSONArray("chars")
            val words = ArrayList<LyricWord>()
            if (wordsArray != null) {
                for (wordIndex in 0 until wordsArray.length()) {
                    val word = wordsArray.optJSONObject(wordIndex) ?: continue
                    val wordText = firstString(word, "text", "t", "content", "char") ?: ""
                    val wordStart = firstLong(word, "startTime", "start", "s", "time") ?: start
                    val wordEnd = firstLong(word, "endTime", "end", "e") ?: (wordStart + 200)
                    if (wordText.isNotEmpty()) words.add(LyricWord(wordText, wordStart, wordEnd))
                }
            }
            val plain = text.ifBlank { words.joinToString("") { it.text } }
            if (plain.isBlank()) continue
            lines.add(
                LyricLine(
                    text = plain,
                    startMs = start,
                    endMs = maxOf(start + 200, end),
                    translation = firstString(item, "translation", "tr", "translate"),
                    romanization = firstString(item, "romanization", "ro", "roman", "pronunciation"),
                    words = words,
                ),
            )
        }
        return normalize(lines)
    }

    private fun firstArray(json: JSONObject): JSONArray? {
        for (key in listOf("lines", "lyrics", "lyric", "data", "sentences", "content")) {
            json.optJSONArray(key)?.let { return it }
            val nested = json.optJSONObject(key)
            if (nested != null) {
                for (inner in listOf("lines", "lyrics", "data", "sentences")) {
                    nested.optJSONArray(inner)?.let { return it }
                }
            }
        }
        return null
    }

    private fun firstString(json: JSONObject, vararg keys: String): String? {
        for (key in keys) {
            if (json.has(key) && !json.isNull(key)) {
                val value = json.optString(key, "")
                if (value.isNotBlank()) return value
            }
        }
        return null
    }

    private fun firstLong(json: JSONObject, vararg keys: String): Long? {
        for (key in keys) {
            if (json.has(key) && !json.isNull(key)) {
                val value = json.optDouble(key, Double.NaN)
                if (!value.isNaN()) return value.toLong()
            }
        }
        return null
    }

    fun normalize(lines: List<LyricLine>): List<LyricLine> {
        val sorted = lines.filter { it.text.isNotBlank() }.sortedBy { it.startMs }
        return sorted.mapIndexed { index, line ->
            val next = sorted.getOrNull(index + 1)?.startMs
            val end = if (next != null && next > line.startMs) next else maxOf(line.endMs, line.startMs + 3200)
            line.copy(endMs = maxOf(line.startMs + 200, end))
        }
    }

    /** AMLL 的 TTML：只取 <p begin end> 与其中的 <span begin end>。 */
    fun parseTtml(raw: String): List<LyricLine> {
        val lines = ArrayList<LyricLine>()
        val pPattern = Regex("<p\\b([^>]*)>(.*?)</p>", RegexOption.DOT_MATCHES_ALL)
        val spanPattern = Regex("<span\\b([^>]*)>(.*?)</span>", RegexOption.DOT_MATCHES_ALL)
        for (match in pPattern.findAll(raw)) {
            val attrs = match.groupValues[1]
            val begin = attr(attrs, "begin")?.let(::ttmlTime) ?: continue
            val end = attr(attrs, "end")?.let(::ttmlTime) ?: (begin + 3000)
            val body = match.groupValues[2]
            val words = ArrayList<LyricWord>()
            for (span in spanPattern.findAll(body)) {
                val spanBegin = attr(span.groupValues[1], "begin")?.let(::ttmlTime) ?: begin
                val spanEnd = attr(span.groupValues[1], "end")?.let(::ttmlTime) ?: (spanBegin + 200)
                val text = clean(span.groupValues[2])
                if (text.isNotEmpty()) words.add(LyricWord(text, spanBegin, spanEnd))
            }
            val text = if (words.isEmpty()) clean(body) else words.joinToString("") { it.text }
            if (text.isBlank()) continue
            lines.add(LyricLine(text, begin, maxOf(end, begin + 200), words = words))
        }
        return normalize(lines)
    }

    private fun clean(text: String) = text
        .replace(Regex("<[^>]+>"), "")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .trim()

    private fun attr(attrs: String, name: String): String? =
        Regex("$name\\s*=\\s*\"([^\"]*)\"").find(attrs)?.groupValues?.get(1)

    private fun ttmlTime(value: String): Long? {
        val trimmed = value.trim()
        if (trimmed.endsWith("ms")) return trimmed.dropLast(2).toDoubleOrNull()?.toLong()
        if (trimmed.endsWith("s")) return (trimmed.dropLast(1).toDoubleOrNull() ?: return null).times(1000).toLong()
        val parts = trimmed.split(":")
        return when (parts.size) {
            3 -> {
                val h = parts[0].toDoubleOrNull() ?: 0.0
                val m = parts[1].toDoubleOrNull() ?: 0.0
                val s = parts[2].toDoubleOrNull() ?: 0.0
                ((h * 3600 + m * 60 + s) * 1000).toLong()
            }
            2 -> {
                val m = parts[0].toDoubleOrNull() ?: 0.0
                val s = parts[1].toDoubleOrNull() ?: 0.0
                ((m * 60 + s) * 1000).toLong()
            }
            else -> trimmed.toDoubleOrNull()?.times(1000)?.toLong()
        }
    }
}

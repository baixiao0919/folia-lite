package com.folialite.lyrics

import java.util.regex.Pattern
import kotlin.math.abs

/**
 * 歌词解析：LRC / 逐字 LRC / KRC / YRC / QRC / TTML。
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
            val content = decodeEntities(line.substring(contentStart).trim())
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
                val decoded = decodeEntities(text)
                val start = if (relative) lineStart + offset else offset
                words.add(LyricWord(decoded, start, start + maxOf(duration, 60)))
                fullText += decoded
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

    private fun stripWordTags(content: String): String =
        content.replace(Regex("<\\d{1,3}:\\d{1,2}(?:[.:]\\d{1,3})?>"), "")

    private fun parseSideLines(raw: String?, into: MutableMap<Long, String>) {
        if (raw.isNullOrBlank()) return
        for (line in raw.lineSequence()) {
            val matcher = TIME_TAG.matcher(line)
            if (!matcher.find()) continue
            val time = toMs(matcher.group(1), matcher.group(2), matcher.group(3))
            val text = line.substring(matcher.end()).trim()
            if (text.isNotEmpty()) into[time] = decodeEntities(text)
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
        // AMLL 的角色名是 ttm:role="x-translation" / "x-roman"；Apple 的导出偶尔写 x-romanization。
        // 以前只认 x-romanization，把整行拼音当成正文拼进歌词（给你呀 / for ya 就是这样）。
        val translationPattern = Regex(
            "<span\\b[^>]*(?:ttm:)?role\\s*=\\s*[\"']x-translation[\"'][^>]*>(.*?)</span>",
            RegexOption.DOT_MATCHES_ALL,
        )
        val romanPattern = Regex(
            "<span\\b[^>]*(?:ttm:)?role\\s*=\\s*[\"']x-roman(?:ization)?[\"'][^>]*>(.*?)</span>",
            RegexOption.DOT_MATCHES_ALL,
        )
        // 任何带 role 的 span（x-translation / x-roman / x-bg …）都不是主歌词正文，整段从 body 里去掉。
        val roleSpanPattern = Regex(
            "<span\\b[^>]*(?:ttm:)?role\\s*=\\s*[\"'][^\"']+[\"'][^>]*>.*?</span>",
            RegexOption.DOT_MATCHES_ALL,
        )
        for (match in pPattern.findAll(raw)) {
            val attrs = match.groupValues[1]
            val begin = attr(attrs, "begin")?.let(::ttmlTime) ?: continue
            val end = attr(attrs, "end")?.let(::ttmlTime) ?: (begin + 3000)
            val fullBody = match.groupValues[2]
            // TTML 把翻译/音译放在同级 span 里；它们不是歌词正文，不能拼进主歌词。
            val translation = translationPattern.find(fullBody)?.groupValues?.get(1)?.let(::clean)
                ?.takeIf { it.isNotBlank() }
            val romanization = romanPattern.find(fullBody)?.groupValues?.get(1)?.let(::clean)
                ?.takeIf { it.isNotBlank() }
            val body = roleSpanPattern.replace(fullBody, "")
            val words = ArrayList<LyricWord>()
            for (span in spanPattern.findAll(body)) {
                val spanAttrs = span.groupValues[1]
                if (spanAttrs.contains("x-translation") || spanAttrs.contains("x-roman")) continue
                val spanBegin = attr(spanAttrs, "begin")?.let(::ttmlTime) ?: begin
                val spanEnd = attr(spanAttrs, "end")?.let(::ttmlTime) ?: (spanBegin + 200)
                val text = clean(span.groupValues[2], trim = false)
                if (text.isNotEmpty()) words.add(LyricWord(text, spanBegin, spanEnd))
            }
            val text = clean(body).ifBlank { words.joinToString("") { it.text }.trim() }
            if (text.isBlank()) continue
            lines.add(
                LyricLine(
                    text = text,
                    startMs = begin,
                    endMs = maxOf(end, begin + 200),
                    translation = translation,
                    romanization = romanization,
                    words = words,
                ),
            )
        }
        return normalize(lines)
    }

    /** TTML/XML 的 &apos;、&#39; 等实体必须还原，否则歌词里会原样出现。 */
    fun decodeEntities(text: String): String {
        var out = text
            .replace("&quot;", "\"")
            .replace("&apos;", "'")
            .replace("&#39;", "'")
            .replace("&#x27;", "'", ignoreCase = true)
            .replace("&nbsp;", " ")
        out = Regex("&#(\\d+);").replace(out) { match ->
            match.groupValues[1].toIntOrNull()?.let { code -> String(Character.toChars(code)) } ?: match.value
        }
        out = Regex("&#x([0-9a-fA-F]+);").replace(out) { match ->
            match.groupValues[1].toIntOrNull(16)?.let { code -> String(Character.toChars(code)) } ?: match.value
        }
        return out
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&amp;", "&")
    }

    private fun clean(text: String, trim: Boolean = true): String {
        val cleaned = decodeEntities(text.replace(Regex("<[^>]+>"), ""))
        return if (trim) cleaned.trim() else cleaned
    }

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

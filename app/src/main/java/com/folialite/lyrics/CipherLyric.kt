package com.folialite.lyrics

import android.util.Base64
import com.folialite.util.Http
import org.json.JSONObject
import javax.crypto.Cipher
import javax.crypto.spec.SecretKeySpec

/**
 * 酷狗 krc / QQ qrc：两种加密逐字歌词。解不开时返回 null，由上层退回 LRC。
 */
object CipherLyric {
    private val KRC_KEY = byteArrayOf(
        0x40, 0x47, 0x61, 0x77, 0x5E, 0x32, 0x74, 0x47,
        0x51, 0x36, 0x31, 0x2D, 0xCE.toByte(), 0xD2.toByte(),
        0x6E, 0x69,
    )

    fun isKrc(raw: String) = raw.trimStart().startsWith("krc1")

    fun isQrc(raw: String) = raw.trimStart().startsWith("[ti:") || raw.trimStart().startsWith("<")

    fun decodeKrc(base64: String?): List<LyricLine>? {
        val raw = base64?.trim()?.takeIf { it.isNotEmpty() } ?: return null
        val bytes = try {
            Base64.decode(raw, Base64.DEFAULT)
        } catch (_: Exception) {
            return null
        }
        // KRC 以 4 字节 "krc1" 开头，密钥只作用于头后面的正文。
        val payload = if (bytes.size > 4 && String(bytes, 0, 4, Charsets.US_ASCII) == "krc1") {
            bytes.copyOfRange(4, bytes.size)
        } else {
            bytes
        }
        val plain = ByteArray(payload.size)
        for (index in payload.indices) {
            plain[index] = (payload[index].toInt() xor KRC_KEY[index % KRC_KEY.size].toInt()).toByte()
        }
        val inflated = Http.inflate(plain) ?: return null
        return parseKrcText(String(inflated, Charsets.UTF_8))
    }

    private data class KrcSides(val translations: List<String>, val romanizations: List<String>)

    /**
     * KRC 的翻译/罗马音放在 [language:base64(JSON)] 里，JSON 的 content 数组按 type 分轨
     * （原版：0 罗马音、1 翻译），lyricContent 是每一行的分片。解析失败就当作没有。
     */
    private fun parseKrcLanguage(text: String): KrcSides {
        val match = Regex("\\[language:([^\\]]*)]").find(text) ?: return KrcSides(emptyList(), emptyList())
        return runCatching {
            val bytes = Base64.decode(match.groupValues[1], Base64.DEFAULT)
            val json = JSONObject(String(bytes, Charsets.UTF_8))
            val content = json.optJSONArray("content") ?: return KrcSides(emptyList(), emptyList())
            val translations = ArrayList<String>()
            val romanizations = ArrayList<String>()
            for (index in 0 until content.length()) {
                val track = content.optJSONObject(index) ?: continue
                val target = when (track.optInt("type", -1)) {
                    1 -> translations
                    0 -> romanizations
                    else -> continue
                }
                val rows = track.optJSONArray("lyricContent") ?: continue
                for (row in 0 until rows.length()) {
                    val parts = rows.optJSONArray(row) ?: continue
                    val line = buildString {
                        for (part in 0 until parts.length()) append(parts.optString(part))
                    }
                    target.add(line)
                }
            }
            KrcSides(translations, romanizations)
        }.getOrDefault(KrcSides(emptyList(), emptyList()))
    }

    fun parseKrcText(text: String): List<LyricLine>? {
        if (!text.contains('[')) return null
        val lines = ArrayList<LyricLine>()
        val sides = parseKrcLanguage(text)
        val linePattern = Regex("\\[(\\d+),(\\d+)]")
        for (line in text.lineSequence()) {
            if (line.startsWith("krc1") || line.startsWith("[id:") || line.startsWith("[ar:") ||
                line.startsWith("[ti:") || line.startsWith("[al:") || line.startsWith("[by:") ||
                line.startsWith("[offset:") || line.startsWith("[hash:")
            ) continue
            val head = linePattern.find(line) ?: continue
            val start = head.groupValues[1].toLongOrNull() ?: continue
            val duration = head.groupValues[2].toLongOrNull() ?: 0
            val body = line.substring(head.range.last + 1)
            val text2 = body.replace(Regex("<[^>]*>"), "")
            if (text2.isBlank()) continue
            val words = ArrayList<LyricWord>()
            val wordPattern = Regex("<(\\d+),(\\d+),\\d+>")
            val matches = wordPattern.findAll(body).toList()
            for (index in matches.indices) {
                val match = matches[index]
                val wordStart = (match.groupValues[1].toLongOrNull() ?: 0) + start
                val wordDuration = match.groupValues[2].toLongOrNull() ?: 0
                val endIndex = matches.getOrNull(index + 1)?.range?.first ?: body.length
                val text3 = body.substring(match.range.last + 1, endIndex)
                if (text3.isNotBlank()) {
                    words.add(LyricWord(text3, wordStart, wordStart + maxOf(wordDuration, 60)))
                }
            }
            lines.add(
                LyricLine(
                    text = text2.trim(),
                    startMs = start,
                    endMs = start + maxOf(duration, 500),
                    translation = sides.translations.getOrNull(lines.size)?.takeIf { it.isNotBlank() },
                    romanization = sides.romanizations.getOrNull(lines.size)?.takeIf { it.isNotBlank() },
                    words = words,
                ),
            )
        }
        return lines.takeIf { it.isNotEmpty() }?.let(LyricParser::normalize)
    }

    fun decodeQrc(base64: String?): List<LyricLine>? {
        val raw = base64?.trim()?.takeIf { it.isNotEmpty() } ?: return null
        val bytes = try {
            Base64.decode(raw, Base64.DEFAULT)
        } catch (_: Exception) {
            return null
        }
        val plain = decryptQrc(bytes) ?: return null
        return parseQrcText(String(plain, Charsets.UTF_8))
    }

    private fun decryptQrc(bytes: ByteArray): ByteArray? {
        val keys = listOf(
            "!@#)(*$%123ZXC!@!@#)(*$%" to "DESede",
            "!@#)(*$%123ZXC!@" to "DES",
            "1234567890123456" to "DES",
        )
        for ((keyText, algorithm) in keys) {
            try {
                val cipher = Cipher.getInstance("$algorithm/ECB/PKCS5Padding")
                val keyBytes = when (algorithm) {
                    "DESede" -> keyText.toByteArray().copyOf(24)
                    else -> keyText.toByteArray().copyOf(8)
                }
                cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(keyBytes, algorithm))
                return cipher.doFinal(bytes)
            } catch (_: Exception) {
            }
        }
        return null
    }

    fun parseQrcText(text: String): List<LyricLine>? {
        if (!text.contains('[')) return null
        val lines = ArrayList<LyricLine>()
        val linePattern = Regex("\\[(\\d+),(\\d+)]")
        for (line in text.lineSequence()) {
            if (line.startsWith("[ti:") || line.startsWith("[ar:") || line.startsWith("[al:") ||
                line.startsWith("[by:") || line.startsWith("[offset:") || line.startsWith("[language:")
            ) continue
            val head = linePattern.find(line) ?: continue
            val start = head.groupValues[1].toLongOrNull() ?: continue
            val duration = head.groupValues[2].toLongOrNull() ?: 0
            val body = line.substring(head.range.last + 1)
            val plain = body.replace(Regex("<[^>]*>"), "").trim()
            if (plain.isBlank()) continue
            val words = ArrayList<LyricWord>()
            val wordPattern = Regex("<(\\d+),(\\d+),\\d+>")
            val matches = wordPattern.findAll(body).toList()
            for (index in matches.indices) {
                val match = matches[index]
                val wordStart = match.groupValues[1].toLongOrNull() ?: start
                val wordDuration = match.groupValues[2].toLongOrNull() ?: 0
                val endIndex = matches.getOrNull(index + 1)?.range?.first ?: body.length
                val wordText = body.substring(match.range.last + 1, endIndex)
                if (wordText.isNotBlank()) {
                    words.add(LyricWord(wordText, wordStart, wordStart + maxOf(wordDuration, 60)))
                }
            }
            lines.add(
                LyricLine(
                    text = plain,
                    startMs = start,
                    endMs = start + maxOf(duration, 500),
                    words = words,
                ),
            )
        }
        return lines.takeIf { it.isNotEmpty() }?.let(LyricParser::normalize)
    }
}

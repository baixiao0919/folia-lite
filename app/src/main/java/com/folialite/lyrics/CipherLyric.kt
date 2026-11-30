package com.folialite.lyrics

import android.util.Base64
import com.folialite.util.Http
import javax.crypto.Cipher
import javax.crypto.spec.SecretKeySpec

/**
 * 酷狗 krc / QQ qrc：两种加密逐字歌词。解不开时返回 null，由上层退回 LRC。
 */
object CipherLyric {
    private val KRC_KEY = byteArrayOf(
        0x40, 0x47, 0x61, 0x77, 0x5E, 0x32, 0x74, 0x47,
        0x51, 0x36, 0x31, 0x2D, 0x2A, 0x34, 0x2D, 0x6B,
        0x45, 0x3D,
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
        val plain = ByteArray(bytes.size)
        for (index in bytes.indices) {
            plain[index] = (bytes[index].toInt() xor KRC_KEY[index % KRC_KEY.size].toInt()).toByte()
        }
        val inflated = Http.inflate(plain) ?: return null
        return parseKrcText(String(inflated, Charsets.UTF_8))
    }

    fun parseKrcText(text: String): List<LyricLine>? {
        if (!text.contains('[')) return null
        val lines = ArrayList<LyricLine>()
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
                val wordStart = match.groupValues[1].toLongOrNull() ?: start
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

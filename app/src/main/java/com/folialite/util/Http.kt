package com.folialite.util

import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.zip.GZIPInputStream
import java.util.zip.InflaterInputStream

object Http {
    private const val UA =
        "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36"

    fun get(url: String, headers: Map<String, String> = emptyMap(), timeoutMs: Int = 12000): String? =
        request("GET", url, null, headers, timeoutMs)

    fun postJson(url: String, body: String, headers: Map<String, String> = emptyMap()): String? =
        request(
            "POST",
            url,
            body.toByteArray(),
            headers + mapOf("Content-Type" to "application/json"),
            12000,
        )

    fun request(
        method: String,
        url: String,
        body: ByteArray?,
        headers: Map<String, String>,
        timeoutMs: Int,
    ): String? {
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL(url).openConnection() as HttpURLConnection).apply {
                requestMethod = method
                connectTimeout = timeoutMs
                readTimeout = timeoutMs
                instanceFollowRedirects = true
                setRequestProperty("User-Agent", UA)
                setRequestProperty("Accept", "*/*")
                headers.forEach { (key, value) -> setRequestProperty(key, value) }
                if (body != null) {
                    doOutput = true
                    outputStream.use { it.write(body) }
                }
            }
            val code = conn.responseCode
            if (code !in 200..299) return null
            val raw = conn.inputStream
            val stream = when {
                conn.contentEncoding?.contains("gzip", true) == true -> GZIPInputStream(raw)
                else -> raw
            }
            stream.bufferedReader(Charsets.UTF_8).use { it.readText() }
        } catch (_: Exception) {
            null
        } finally {
            conn?.disconnect()
        }
    }

    /** 直接取二进制（封面图之类），失败返回 null。 */
    fun bytes(url: String, headers: Map<String, String> = emptyMap(), timeoutMs: Int = 15000): ByteArray? {
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL(url).openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = timeoutMs
                readTimeout = timeoutMs
                instanceFollowRedirects = true
                setRequestProperty("User-Agent", UA)
                setRequestProperty("Accept", "image/*,*/*")
                headers.forEach { (key, value) -> setRequestProperty(key, value) }
            }
            if (conn.responseCode !in 200..299) return null
            conn.inputStream.use { it.readBytes() }
        } catch (_: Exception) {
            null
        } finally {
            conn?.disconnect()
        }
    }

    /** 酷狗的 krc 是 zlib 压过的，歌词接口偶尔也直接给 deflate。 */
    fun inflate(bytes: ByteArray): ByteArray? = try {
        val out = ByteArrayOutputStream()
        InflaterInputStream(bytes.inputStream()).use { input ->
            val buffer = ByteArray(8192)
            while (true) {
                val read = input.read(buffer)
                if (read <= 0) break
                out.write(buffer, 0, read)
            }
        }
        out.toByteArray()
    } catch (_: Exception) {
        null
    }
}

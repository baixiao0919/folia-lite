package com.folialite.net

import android.util.Log
import com.folialite.feiniu.FeiniuApi
import java.io.BufferedInputStream
import java.io.InputStream
import java.io.OutputStream
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URL
import java.net.URLDecoder
import java.net.URLEncoder
import java.security.SecureRandom
import java.util.concurrent.Executors

/**
 * 本地回环转发：127.0.0.1 上起一个只活在本机的 HTTP 服务，替播放器去取「带凭据的地址」。
 *
 * 要它只有一个原因：播放器（ExoPlayer / `<audio>`）取流时加不了请求头。
 *   - 飞牛的音频与封面只认 `Cookie: music-token=…`；
 *   - B 站、QQ、酷狗、网易云的 CDN 要 `Referer`，直连要么 403 要么回一张错误图。
 * 所以把「真实地址」包一层交给播放器，由这里补头再转发。地址里带每次启动随机生成的口令，
 * 本机别的网页扫到端口也借不走（路径对不上一律 404）。
 *
 * 只做 GET + Range：视频拖动全靠 206 + Content-Range 原样透传。
 */
object LoopbackProxy {
    private const val TAG = "LoopbackProxy"
    private const val UA =
        "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36"

    @Volatile
    private var serverSocket: ServerSocket? = null
    private val acceptPool = Executors.newSingleThreadExecutor()
    private val workerPool = Executors.newCachedThreadPool()

    /** 每次启动现生成，不落盘、不写日志。 */
    private val pathToken: String by lazy {
        val bytes = ByteArray(16)
        SecureRandom().nextBytes(bytes)
        bytes.joinToString("") { "%02x".format(it) }
    }

    @Volatile
    var port: Int = 0
        private set

    /** 起服务（幂等）。返回端口；起不来返回 0，调用方退回直连。 */
    fun ensureStarted(): Int {
        serverSocket?.let { return port }
        synchronized(this) {
            serverSocket?.let { return port }
            return try {
                // 只监听回环，别让局域网里别的机器连上来
                val socket = ServerSocket(0, 16, InetAddress.getByName("127.0.0.1"))
                serverSocket = socket
                port = socket.localPort
                acceptPool.execute { acceptLoop(socket) }
                Log.i(TAG, "loopback proxy on 127.0.0.1:$port")
                port
            } catch (e: Exception) {
                Log.w(TAG, "proxy start failed", e)
                0
            }
        }
    }

    /** 把真实地址包成本机地址；服务没起来就原样返回。 */
    fun wrap(target: String): String {
        if (target.isBlank()) return target
        if (target.startsWith("http://127.0.0.1:")) return target
        val p = ensureStarted()
        if (p == 0) return target
        return "http://127.0.0.1:$p/p/$pathToken?u=" + URLEncoder.encode(target, "UTF-8")
    }

    private fun acceptLoop(socket: ServerSocket) {
        while (!socket.isClosed) {
            try {
                val client = socket.accept()
                workerPool.execute { handle(client) }
            } catch (e: Exception) {
                if (socket.isClosed) return
                Log.w(TAG, "accept failed", e)
            }
        }
    }

    private fun handle(client: Socket) {
        try {
            client.soTimeout = 20000
            val input = BufferedInputStream(client.getInputStream())
            val requestLine = readLine(input) ?: return
            val parts = requestLine.split(' ')
            if (parts.size < 2) return

            var range: String? = null
            while (true) {
                val line = readLine(input) ?: break
                if (line.isEmpty()) break
                val colon = line.indexOf(':')
                if (colon <= 0) continue
                if (line.substring(0, colon).trim().equals("Range", ignoreCase = true)) {
                    range = line.substring(colon + 1).trim()
                }
            }

            val path = parts[1]
            val marker = "/p/$pathToken"
            if (!path.startsWith(marker)) {
                writeSimple(client.getOutputStream(), 404, "not found")
                return
            }
            val query = path.substringAfter('?', "")
            val encoded = query.removePrefix("u=").substringBefore('&')
            if (encoded.isBlank()) {
                writeSimple(client.getOutputStream(), 400, "missing target")
                return
            }
            val target = try {
                URLDecoder.decode(encoded, "UTF-8")
            } catch (_: Exception) {
                writeSimple(client.getOutputStream(), 400, "bad target")
                return
            }
            forward(client, target, range)
        } catch (e: Exception) {
            Log.w(TAG, "handle failed", e)
        } finally {
            runCatching { client.close() }
        }
    }

    private fun forward(client: Socket, target: String, range: String?) {
        val url = URL(target)
        val conn = (url.openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            connectTimeout = 15000
            readTimeout = 20000
            instanceFollowRedirects = true
            headersFor(url, range).forEach { (key, value) -> setRequestProperty(key, value) }
        }
        try {
            val code = conn.responseCode
            val out = client.getOutputStream()
            val statusText = when {
                code == 206 -> "206 Partial Content"
                code in 200..299 -> "200 OK"
                code == 404 -> "404 Not Found"
                else -> "$code Error"
            }
            val head = StringBuilder("HTTP/1.1 $statusText\r\n")
            listOf("Content-Type", "Content-Length", "Content-Range", "Accept-Ranges", "Last-Modified").forEach { name ->
                conn.getHeaderField(name)?.let { head.append(name).append(": ").append(it).append("\r\n") }
            }
            if (conn.getHeaderField("Content-Type") == null) {
                head.append("Content-Type: application/octet-stream\r\n")
            }
            head.append("Connection: close\r\n\r\n")
            out.write(head.toString().toByteArray())
            val stream: InputStream? = if (code in 200..299) conn.inputStream else conn.errorStream
            stream?.use { copy(it, out) }
            out.flush()
        } finally {
            conn.disconnect()
        }
    }

    /** 按目标站点补该带的那几个头。认不出来的站点原样转发。 */
    private fun headersFor(target: URL, range: String?): Map<String, String> {
        val host = target.host.lowercase()
        val headers = mutableMapOf(
            "User-Agent" to UA,
            "Accept" to "*/*",
            // Range 与 gzip 混在一起会拿到半截，明确别压缩
            "Accept-Encoding" to "identity",
        )
        if (range != null) headers["Range"] = range

        val feiniuHost = runCatching { URL(FeiniuApi.assetBase()).host.lowercase() }.getOrNull()
        when {
            feiniuHost != null && host == feiniuHost -> {
                val cookie = FeiniuApi.cookieHeader()
                if (cookie.isNotEmpty()) headers["Cookie"] = cookie
            }
            host.endsWith("bilivideo.com") || host.endsWith("bilibili.com") -> {
                headers["Referer"] = "https://www.bilibili.com/"
                headers["Origin"] = "https://www.bilibili.com"
            }
            host.endsWith("kugou.com") -> headers["Referer"] = "https://www.kugou.com/"
            host.endsWith("qq.com") -> headers["Referer"] = "https://y.qq.com/"
            host.endsWith("126.net") || host.endsWith("127.net") || host == "music.163.com" ->
                headers["Referer"] = "https://music.163.com/"
        }
        return headers
    }

    private fun writeSimple(out: OutputStream, code: Int, body: String) {
        val bytes = body.toByteArray()
        val head = "HTTP/1.1 $code Error\r\nContent-Type: text/plain; charset=utf-8\r\n" +
            "Content-Length: ${bytes.size}\r\nConnection: close\r\n\r\n"
        out.write(head.toByteArray())
        out.write(bytes)
        out.flush()
    }

    private fun copy(input: InputStream, out: OutputStream) {
        val buffer = ByteArray(64 * 1024)
        while (true) {
            val read = input.read(buffer)
            if (read <= 0) break
            out.write(buffer, 0, read)
        }
    }

    private fun readLine(input: BufferedInputStream): String? {
        val builder = StringBuilder()
        while (true) {
            val b = input.read()
            if (b == -1) return if (builder.isEmpty()) null else builder.toString()
            if (b == '\n'.code) return builder.toString().trimEnd('\r')
            builder.append(b.toChar())
            if (builder.length > 8192) return builder.toString()
        }
    }
}
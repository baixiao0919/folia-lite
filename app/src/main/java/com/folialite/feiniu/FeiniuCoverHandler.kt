package com.folialite.feiniu

import android.util.LruCache
import android.webkit.WebResourceResponse
import androidx.webkit.WebViewAssetLoader
import java.io.ByteArrayInputStream
import java.net.URLDecoder

/**
 * 封面图的本地网关：`https://appassets.androidplatform.net/fncover/?coverId=…&size=…`
 *
 * 为何要多这一层：
 *   1. 页面跑在 `https://appassets…`，NAS 的封面是 `http://…`，WebView 会按混合内容拦掉，
 *      所以 `<img src>` 一张都出不来（音频是 ExoPlayer 原生播的，不受这个限制，容易误判）。
 *   2. 封面接口认 `Cookie: music-token=…`，裸链接也取不到图。
 * 这里在同一个安全域下把请求接住，补 Cookie 去 NAS 取图再回给页面，顺便做一层内存缓存。
 */
class FeiniuCoverHandler : WebViewAssetLoader.PathHandler {
    private val cache = LruCache<String, ByteArray>(64)

    override fun handle(path: String): WebResourceResponse? {
        val query = path.substringAfter('?', "")
        if (query.isEmpty()) return null
        val params = query.split('&').mapNotNull { pair ->
            val key = pair.substringBefore('=')
            if (key.isEmpty()) null else key to URLDecoder.decode(pair.substringAfter('=', ""), "UTF-8")
        }.toMap()
        val coverId = params["coverId"].orEmpty()
        if (coverId.isBlank()) return null
        val size = params["size"]?.toIntOrNull() ?: 480
        val key = "$coverId@$size"
        val hit = cache.get(key)
        val bytes = hit ?: FeiniuApi.fetchCover(coverId, size)?.also { cache.put(key, it) }
            ?: return WebResourceResponse("image/png", null, ByteArrayInputStream(ByteArray(0)))
        return WebResourceResponse(
            mimeOf(bytes),
            null,
            ByteArrayInputStream(bytes),
        )
    }

    /** 看前几个字节猜格式，猜不出就按 jpeg 给（WebView 其实也认）。 */
    private fun mimeOf(bytes: ByteArray): String = when {
        bytes.size > 8 && bytes[0] == 0x89.toByte() && bytes[1] == 0x50.toByte() -> "image/png"
        bytes.size > 12 && bytes[0] == 'R'.code.toByte() && bytes[8] == 'W'.code.toByte() -> "image/webp"
        bytes.size > 4 && bytes[0] == 'G'.code.toByte() && bytes[1] == 'I'.code.toByte() -> "image/gif"
        else -> "image/jpeg"
    }
}
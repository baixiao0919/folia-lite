package com.folialite

import android.webkit.MimeTypeMap
import android.webkit.WebResourceResponse
import androidx.webkit.WebViewAssetLoader
import java.io.File

/** Serves installed mod files; .mjs must be JavaScript or the WebView refuses the module import. */
class ModAssetHandler(private val root: File) : WebViewAssetLoader.PathHandler {
    override fun handle(path: String): WebResourceResponse? {
        val clean = path.trimStart('/')
        if (clean.isBlank()) return null
        val rootPath = root.canonicalFile
        val file = File(rootPath, clean).canonicalFile
        if (!file.path.startsWith(rootPath.path + File.separator) || !file.isFile) return null
        val extension = file.extension.lowercase()
        val mime = when (extension) {
            "mjs", "js" -> "text/javascript"
            "json" -> "application/json"
            "css" -> "text/css"
            "html" -> "text/html"
            "svg" -> "image/svg+xml"
            else -> MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension)
                ?: "application/octet-stream"
        }
        return WebResourceResponse(
            mime,
            "UTF-8",
            file.inputStream(),
        ).apply {
            responseHeaders = mapOf(
                "Cache-Control" to "no-cache",
                "Access-Control-Allow-Origin" to "*",
            )
        }
    }
}

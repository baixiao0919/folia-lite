package com.folialite

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import android.webkit.MimeTypeMap
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.UUID

/**
 * Cappella custom avatars/emoji are copied into the app's private files directory instead of
 * being kept as WebView File blobs / IndexedDB records. The files are served to both the player
 * and the overlay through WebViewAssetLoader's /user/ path, so they survive restarts and work in
 * the separate overlay WebView without sharing browser storage.
 */
object CappellaStore {
    const val ROOT_DIR = "cappella"

    fun root(context: Context): File = File(context.filesDir, ROOT_DIR).apply { mkdirs() }

    fun dir(context: Context, kind: String): File =
        File(root(context), sanitizeKind(kind)).apply { mkdirs() }

    fun list(context: Context, kind: String): JSONArray {
        val dir = dir(context, kind)
        val files = dir.listFiles()
            ?.filter { it.isFile && !it.name.endsWith(".name") }
            ?.sortedBy { it.name }
            ?: emptyList()
        return JSONArray().apply {
            files.forEach { file ->
                val label = File(dir, "${file.name}.name")
                    .takeIf { it.isFile }
                    ?.readText()
                    ?.takeIf { it.isNotBlank() }
                    ?: file.name
                put(JSONObject().apply {
                    put("name", label)
                    put("path", "${sanitizeKind(kind)}/${file.name}")
                })
            }
        }
    }

    fun clear(context: Context, kind: String) {
        dir(context, kind).listFiles()?.forEach { it.delete() }
    }

    fun importUris(context: Context, kind: String, uris: List<Uri>): JSONArray {
        val targetDir = dir(context, kind)
        uris.forEach { uri ->
            runCatching {
                val type = context.contentResolver.getType(uri).orEmpty()
                if (type.isNotEmpty() && !type.startsWith("image/")) return@runCatching
                val extension = MimeTypeMap.getSingleton()
                    .getExtensionFromMimeType(type)
                    ?.lowercase()
                    ?.takeIf { it in setOf("png", "jpg", "jpeg", "gif", "webp", "svg") }
                    ?: "png"
                val displayName = queryDisplayName(context, uri)
                    ?.substringAfterLast('/')
                    ?.substringAfterLast('.')
                    ?.take(40)
                    ?.ifBlank { null }
                    ?: "image"
                val file = File(targetDir, "${UUID.randomUUID()}.$extension")
                context.contentResolver.openInputStream(uri)?.use { input ->
                    file.outputStream().use { output -> input.copyTo(output) }
                } ?: return@runCatching
                // A sidecar with the user-facing name, so the preview can still show it.
                File(targetDir, "${file.name}.name").writeText(displayName)
            }
        }
        return list(context, kind)
    }

    private fun queryDisplayName(context: Context, uri: Uri): String? {
        return runCatching {
            context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
                ?.use { cursor ->
                    if (cursor.moveToFirst()) cursor.getString(0) else null
                }
        }.getOrNull()
    }

    private fun sanitizeKind(kind: String): String =
        if (kind == "emoji") "emoji" else "avatars"
}

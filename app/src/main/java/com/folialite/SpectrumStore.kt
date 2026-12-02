package com.folialite

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import android.webkit.MimeTypeMap
import com.folialite.LockScreenActivity
import com.folialite.overlay.OverlayService
import com.folialite.remote.RemoteWindowService
import org.json.JSONObject
import java.io.File

/**
 * 频谱设置与音频文件都放在原生侧：设置进 SharedPreferences，音频进 filesDir/spectrum。
 * 网页只读原生广播的 JSON，不写 localStorage/IndexedDB。改了设置由这里统一广播给所有 WebView。
 */
object SpectrumStore {
    private const val PREFS = "folia_lite_spectrum"
    private const val DIR = "spectrum"
    private val LOCK = Any()

    fun root(context: Context): File = File(context.filesDir, DIR).apply { if (!exists()) mkdirs() }

    private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun settingsJson(context: Context): String {
        val sp = prefs(context)
        val audioFile = sp.getString("audio_name", null)
        val hasAudio = audioFile != null && File(root(context), audioFile).isFile
        val storedSource = sp.getString("source", "random")
        val source = if (storedSource == "file" && !hasAudio) "random" else storedSource
        return JSONObject()
            .put("enabled", sp.getBoolean("enabled", false))
            .put("source", source)
            .put("fileName", if (hasAudio) sp.getString("file_name", "") else "")
            .put("audioName", if (hasAudio) audioFile else "")
            .put("updatedAt", sp.getLong("updated_at", 0L))
            .put("gain", sp.getFloat("gain", 1f).coerceIn(0.5f, 3f))
            .toString()
    }

    fun applyJson(context: Context, raw: String): String = synchronized(LOCK) {
        runCatching {
            val json = JSONObject(raw)
            val source = json.optString("source", "random").let {
                if (it == "file" || it == "mic" || it == "system" || it == "random") it else "random"
            }
            val sp = prefs(context)
            val hasAudio = sp.getString("audio_name", null)?.let { File(root(context), it).isFile } == true
            val effectiveSource = if (source == "file" && !hasAudio) "random" else source
            sp.edit()
                .putBoolean("enabled", json.optBoolean("enabled", false))
                .putString("source", effectiveSource)
                .putFloat("gain", json.optDouble("gain", 1.0).toFloat().coerceIn(0.5f, 3f))
                .apply()
        }
        val json = settingsJson(context)
        broadcast(context, json)
        json
    }

    /** 原生文件选择器选完后调用：把 URI 复制进 filesDir/spectrum，返回新设置的 JSON。 */
    fun savePickedAudio(context: Context, uri: Uri): String = synchronized(LOCK) {
        val name = displayName(context, uri)
        val mime = context.contentResolver.getType(uri)
        val extension = MimeTypeMap.getSingleton().getExtensionFromMimeType(mime)
            ?: name.substringAfterLast('.', "").takeIf { it.length in 1..6 }
            ?: "audio"
        val file = File(root(context), if (extension == "audio") "audio.bin" else "audio.$extension")
        context.contentResolver.openInputStream(uri)?.use { input ->
            file.outputStream().use { output -> input.copyTo(output) }
        } ?: return@synchronized settingsJson(context)

        // 只保留一个音频文件，避免旧文件一直占空间。
        root(context).listFiles()?.forEach { candidate ->
            if (candidate != file) candidate.delete()
        }
        prefs(context).edit()
            .putBoolean("enabled", true)
            .putString("source", "file")
            .putString("file_name", name)
            .putString("audio_name", file.name)
            .putLong("updated_at", System.currentTimeMillis())
            .apply()
        val json = settingsJson(context)
        broadcast(context, json)
        json
    }

    fun broadcast(context: Context, json: String) {
        val code = "window.__foliaSpectrumSettings&&window.__foliaSpectrumSettings(${JSONObject.quote(json)})"
        MainActivity.evaluateJsGlobal(code)
        runCatching { OverlayService.evaluateJs(code) }
        runCatching { com.folialite.remote.RemoteWindowService.evaluateJs(code) }
        runCatching { LockScreenActivity.evaluateJs(code) }
    }

    private fun displayName(context: Context, uri: Uri): String {
        runCatching {
            context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
                if (cursor.moveToFirst()) {
                    val index = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    if (index >= 0) return cursor.getString(index) ?: "音频文件"
                }
            }
        }
        return uri.lastPathSegment?.substringAfterLast('/') ?: "音频文件"
    }
}

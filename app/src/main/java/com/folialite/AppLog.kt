package com.folialite

import android.util.Log
import org.json.JSONArray
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** Small in-memory log ring shown in the app's Log tab. */
object AppLog {
    private const val MAX_LINES = 600
    private val lines = ArrayDeque<String>(MAX_LINES)
    private val format = SimpleDateFormat("HH:mm:ss.SSS", Locale.US)

    @Synchronized
    fun add(tag: String, message: String) {
        val line = "${format.format(Date())} [$tag] $message"
        lines.addLast(line)
        while (lines.size > MAX_LINES) lines.removeFirst()
        Log.d("FoliaLite", line)
    }

    @Synchronized
    fun json(): String = JSONArray(lines.toList()).toString()

    @Synchronized
    fun clear() {
        lines.clear()
    }
}

package com.folialite

import org.json.JSONObject

/** Native AI-theme cache, keyed by song key, so every WebView sees the same generated theme. */
object AiThemeStore {
    private const val PREFIX = "ai_theme_"

    fun get(songKey: String): String =
        Prefs.sp.getString(PREFIX + songKey, null).orEmpty()

    fun save(songKey: String, json: String) {
        if (songKey.isBlank() || json.isBlank()) return
        runCatching { JSONObject(json) }.onSuccess {
            Prefs.sp.edit().putString(PREFIX + songKey, json).apply()
        }
    }
}

object ThemePush {
    const val ACTION = "com.folialite.THEME_PUSH"
    const val EXTRA_JSON = "json"

    fun push(context: android.content.Context, json: String) {
        if (json.isBlank()) return
        Prefs.activeThemeJson = json
        context.sendBroadcast(
            android.content.Intent(ACTION).setPackage(context.packageName).putExtra(EXTRA_JSON, json),
        )
    }
}

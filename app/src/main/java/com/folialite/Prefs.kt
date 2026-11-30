package com.folialite

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray

/**
 * Lite 自己的少量偏好：面板里的歌词时间轴偏移、手动匹配的歌词来源。
 * 界面和动画设置都存在网页的原版 store 里，不在这里。
 */
object Prefs {
    private const val FILE = "folia_lite"

    lateinit var sp: SharedPreferences
        private set

    fun init(context: Context) {
        sp = context.getSharedPreferences(FILE, Context.MODE_PRIVATE)
    }

    var lyricOffsetMs: Int
        get() = sp.getInt("lyric_offset", 0)
        set(value) = sp.edit().putInt("lyric_offset", value.coerceIn(-15000, 15000)).apply()

    var keepScreenOn: Boolean
        get() = sp.getBoolean("keep_screen_on", false)
        set(value) = sp.edit().putBoolean("keep_screen_on", value).apply()

    var manualMatch: String?
        get() = sp.getString("manual_match", null)
        set(value) = sp.edit().putString("manual_match", value).apply()

    /** 上一次真正在放歌的 App；没有活动 MediaSession 时用它把 App 拉起来。 */
    var lastMusicPackage: String?
        get() = sp.getString("last_music_package", null)
        set(value) = sp.edit().putString("last_music_package", value).apply()

    /** 记录过播放通知/媒体会话的 App，按最近一次出现排序。 */
    fun knownMusicApps(): JSONArray = try {
        JSONArray(sp.getString("known_music_apps", "[]") ?: "[]")
    } catch (_: Exception) {
        JSONArray()
    }

    fun saveKnownMusicApps(apps: JSONArray) {
        sp.edit().putString("known_music_apps", apps.toString()).apply()
    }

    /** 固定唤醒：只拉这个平台；关掉就沿用最近播放。 */
    var fixedWakeEnabled: Boolean
        get() = sp.getBoolean("fixed_wake_enabled", false)
        set(value) = sp.edit().putBoolean("fixed_wake_enabled", value).apply()

    var fixedWakePackage: String?
        get() = sp.getString("fixed_wake_package", null)
        set(value) = sp.edit().putString("fixed_wake_package", value).apply()

    /** 悬浮窗：只显示可视化舞台，触摸穿透。 */
    var overlayEnabled: Boolean
        get() = sp.getBoolean("overlay_enabled", false)
        set(value) = sp.edit().putBoolean("overlay_enabled", value).apply()

    /** 关：只在桌面显示；开：所有应用都显示（本应用前台仍隐藏）。 */
    var overlayAllApps: Boolean
        get() = sp.getBoolean("overlay_all_apps", false)
        set(value) = sp.edit().putBoolean("overlay_all_apps", value).apply()

    /** 整层透明度 0.1–1。 */
    var overlayOpacity: Float
        get() = sp.getFloat("overlay_opacity", 1f)
        set(value) = sp.edit().putFloat("overlay_opacity", value.coerceIn(0.1f, 1f)).apply()

    /** 「此版本不再提示」：只忽略这一个版本，下一个版本还会提示。 */
    var ignoredUpdateVersion: String?
        get() = sp.getString("ignored_update_version", null)
        set(value) = sp.edit().putString("ignored_update_version", value).apply()
}

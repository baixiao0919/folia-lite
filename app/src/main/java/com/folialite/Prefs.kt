package com.folialite

import android.content.Context
import android.content.SharedPreferences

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
}

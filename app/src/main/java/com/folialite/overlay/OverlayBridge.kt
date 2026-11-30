package com.folialite.overlay

import android.content.Context
import android.webkit.JavascriptInterface
import com.folialite.StateJson
import com.folialite.lyrics.LyricRepo
import com.folialite.media.MediaRepo

/** 悬浮窗 WebView 只需要读状态和歌词；不挂 Activity，也不做面板/权限操作。 */
class OverlayBridge(private val context: Context) {
    @JavascriptInterface
    fun state(): String = StateJson.build(context)

    @JavascriptInterface
    fun lyric(): String = LyricRepo.docJson()

    @JavascriptInterface
    fun control(action: String, position: Long) {
        MediaRepo.control(action, position)
    }

    /** 舞台页面首帧已经画好，原生这时才淡入，避免先闪一下空舞台。 */
    @JavascriptInterface
    fun notifyOverlayReady() {
        OverlayService.markContentReady()
    }
}

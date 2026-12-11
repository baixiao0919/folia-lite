package com.folialite

import android.app.Application
import com.folialite.lyrics.LyricRepo
import com.folialite.media.MediaRepo
import com.folialite.net.LoopbackProxy

class App : Application() {
    companion object {
        /** 极少数需要 Context、又不方便层层传的地方（比如飞牛的 deviceId）。 */
        lateinit var instance: App
            private set
    }

    override fun onCreate() {
        super.onCreate()
        instance = this
        Prefs.init(this)
        // 飞牛的音频 / 封面只认 Cookie，B 站 / QQ / 酷狗 / 网易云的 CDN 要 Referer，
        // 播放器自己加不了请求头，所以进程一起来就把本机回环转发备好。
        LoopbackProxy.ensureStarted()
        MediaRepo.start(this)
        LyricRepo.start(this)
        UpdateChecker.check(false)
    }
}
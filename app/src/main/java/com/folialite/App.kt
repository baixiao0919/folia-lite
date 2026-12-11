package com.folialite

import android.app.Application
import com.folialite.lyrics.LyricRepo
import com.folialite.media.BeatClock
import com.folialite.media.FoliaClient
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
        // 智能动感的数据源：跟着系统媒体会话换曲，向同一台手机上的 Folia 反查拍点/鼓点/
        // 人声能量，并给出连续播放位置。网页那侧只负责把这些交给原版表现层
        // （见 media/BeatClock.kt 的头注释）。
        BeatClock.setEnabled(Prefs.smartBeatEnabled)
        MediaRepo.addListener { BeatClock.onMediaStateChanged(this) }
        // 联动的 Provider 观察者：只在开关打开且真装着 Folia 时注册。
        // 它只把队列缓存标脏；前端那 700ms 的 state() 轮询要的是播放位置，躲不开，
        // 但队列/特征不必每次都跨进程重查（见 FoliaClient.syncObserver）。
        if (Prefs.foliaLinkEnabled && FoliaClient.isInstalled(this)) {
            FoliaClient.syncObserver(this, true)
        }
        UpdateChecker.check(false)
    }
}
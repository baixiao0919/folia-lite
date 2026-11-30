package com.folialite.media

import android.content.ComponentName
import android.service.notification.NotificationListenerService

/**
 * 只为拿到「通知使用权」：有了它，MediaSessionManager.getActiveSessions 才允许
 * 读取当前正在播放的媒体（歌名、进度、封面），以及发送上一首/下一首/暂停。
 */
class MediaNotificationListener : NotificationListenerService() {
    override fun onListenerConnected() {
        super.onListenerConnected()
        MediaRepo.onNotificationAccessChanged(true)
    }

    override fun onListenerDisconnected() {
        super.onListenerDisconnected()
        MediaRepo.onNotificationAccessChanged(false)
    }

    companion object {
        fun component(context: android.content.Context) =
            ComponentName(context, MediaNotificationListener::class.java)
    }
}

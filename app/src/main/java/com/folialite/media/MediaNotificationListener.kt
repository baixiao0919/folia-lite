package com.folialite.media

import android.app.Notification
import android.content.ComponentName
import android.content.Context
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification

/**
 * 拿「通知使用权」：MediaSessionManager.getActiveSessions 需要它；同时把发过播放通知的
 * 音乐 App 记下来，设置里的「固定唤醒平台」列表就靠这些记录自动增长。
 */
class MediaNotificationListener : NotificationListenerService() {
    override fun onListenerConnected() {
        super.onListenerConnected()
        MediaRepo.onNotificationAccessChanged(true)
        runCatching {
            activeNotifications?.forEach { recordIfMedia(it) }
        }
    }

    override fun onListenerDisconnected() {
        super.onListenerDisconnected()
        MediaRepo.onNotificationAccessChanged(false)
    }

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        super.onNotificationPosted(sbn)
        if (sbn != null) recordIfMedia(sbn)
    }

    private fun recordIfMedia(sbn: StatusBarNotification) {
        val notification = sbn.notification ?: return
        val isMedia = notification.category == Notification.CATEGORY_TRANSPORT ||
            notification.extras?.containsKey(Notification.EXTRA_MEDIA_SESSION) == true
        if (isMedia) MediaRepo.rememberMusicApp(this, sbn.packageName)
    }

    companion object {
        fun component(context: Context) =
            ComponentName(context, MediaNotificationListener::class.java)
    }
}

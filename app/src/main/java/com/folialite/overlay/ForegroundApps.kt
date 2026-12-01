package com.folialite.overlay

import android.app.AppOpsManager
import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Process

/** 前台应用识别：仅用于「悬浮窗只在桌面/指定应用显示」；没有使用情况访问权限时返回 null。 */
object ForegroundApps {
    /**
     * 查询 UsageStats 有系统调用成本，悬浮窗/妙控窗的 900ms tick 都问一次会重复扫描。
     * 500ms 的进程内缓存让同一次 tick 里的两处判断拿到同一个答案，也让检测保持在原生侧：
     * 后台 WebView 被冻结不影响这里。
     */
    private const val CACHE_MS = 500L
    private var cachedAt = 0L
    private var cachedPackage: String? = null

    fun hasUsageAccess(context: Context): Boolean {
        val appOps = context.getSystemService(Context.APP_OPS_SERVICE) as? AppOpsManager ?: return false
        val mode = if (Build.VERSION.SDK_INT >= 29) {
            appOps.unsafeCheckOpNoThrow(
                AppOpsManager.OPSTR_GET_USAGE_STATS,
                Process.myUid(),
                context.packageName,
            )
        } else {
            @Suppress("DEPRECATION")
            appOps.checkOpNoThrow(
                AppOpsManager.OPSTR_GET_USAGE_STATS,
                Process.myUid(),
                context.packageName,
            )
        }
        return mode == AppOpsManager.MODE_ALLOWED
    }

    fun currentPackage(context: Context): String? {
        if (!hasUsageAccess(context)) return null
        val now = System.currentTimeMillis()
        if (now - cachedAt < CACHE_MS) return cachedPackage
        val resolved = queryCurrentPackage(context)
        cachedAt = now
        cachedPackage = resolved
        return resolved
    }

    private fun queryCurrentPackage(context: Context): String? {
        val manager = context.getSystemService(Context.USAGE_STATS_SERVICE) as? UsageStatsManager ?: return null
        val now = System.currentTimeMillis()
        val events = manager.queryEvents(now - 15_000, now)
        var lastPackage: String? = null
        val event = UsageEvents.Event()
        while (events.hasNextEvent()) {
            events.getNextEvent(event)
            if (event.eventType == if (Build.VERSION.SDK_INT >= 29) {
                    UsageEvents.Event.ACTIVITY_RESUMED
                } else {
                    @Suppress("DEPRECATION")
                    UsageEvents.Event.MOVE_TO_FOREGROUND
                }
            ) {
                lastPackage = event.packageName
            }
        }
        if (lastPackage != null) return lastPackage
        return manager.queryUsageStats(UsageStatsManager.INTERVAL_DAILY, now - 60_000, now)
            ?.filter { it.lastTimeUsed > 0 }
            ?.maxByOrNull { it.lastTimeUsed }
            ?.packageName
    }

    fun isLauncher(context: Context, packageName: String): Boolean {
        val home = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
        val resolved = context.packageManager.resolveActivity(home, 0)?.activityInfo?.packageName
        if (resolved == packageName) return true
        return context.packageManager.queryIntentActivities(home, 0)
            .any { it.activityInfo.packageName == packageName }
    }
}

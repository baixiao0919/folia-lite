package com.folialite

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import org.json.JSONArray
import org.json.JSONObject

/** Per-kind allow-lists for the floating overlay and the magic window. */
object AppVisibility {
    const val OVERLAY = "overlay"
    const val REMOTE = "remote"

    fun listJson(context: Context): String {
        val manager = context.packageManager
        val intent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        val apps = manager.queryIntentActivities(intent, 0)
            .mapNotNull { info ->
                val pkg = info.activityInfo?.packageName ?: return@mapNotNull null
                if (pkg == context.packageName) return@mapNotNull null
                JSONObject().apply {
                    put("package", pkg)
                    put("label", info.loadLabel(manager).toString())
                }
            }
            .distinctBy { it.optString("package") }
            .sortedBy { it.optString("label") }
        return JSONArray(apps).toString()
    }

    fun get(context: Context, kind: String): String {
        val enabled = if (kind == REMOTE) Prefs.remoteOnlyApps else Prefs.overlayOnlyApps
        val packages = if (kind == REMOTE) Prefs.remoteApps else Prefs.overlayApps
        return JSONObject().apply {
            put("enabled", enabled)
            put("packages", packages)
        }.toString()
    }

    fun set(context: Context, kind: String, enabled: Boolean, packages: String) {
        if (kind == REMOTE) {
            Prefs.remoteOnlyApps = enabled
            Prefs.remoteApps = packages
        } else {
            Prefs.overlayOnlyApps = enabled
            Prefs.overlayApps = packages
        }
        // 悬浮窗与妙控窗都删了，白名单只剩记忆位，不再有人读它。
    }

    fun isAllowed(kind: String, packageName: String?): Boolean {
        val enabled = if (kind == REMOTE) Prefs.remoteOnlyApps else Prefs.overlayOnlyApps
        if (!enabled) return true
        // 「仅在指定应用显示」开着时，识别不到前台包（UsageStats 返回 null）不能当成允许：
        // 以前这里返回 true，会在不该出现的 App 上闪一下窗口。
        if (packageName.isNullOrBlank()) return false
        val raw = if (kind == REMOTE) Prefs.remoteApps else Prefs.overlayApps
        return raw.split(',').map { it.trim() }.filter { it.isNotEmpty() }.contains(packageName)
    }
}

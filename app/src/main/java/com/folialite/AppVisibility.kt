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
        com.folialite.overlay.OverlayService.refreshVisibility()
        com.folialite.remote.RemoteWindowService.refreshVisibility()
        // 开关一开就要有常驻检测器；关掉才停。
        com.folialite.overlay.AppFilterWatchService.sync(context)
    }

    fun isAllowed(kind: String, packageName: String?): Boolean {
        if (packageName.isNullOrBlank()) return true
        val enabled = if (kind == REMOTE) Prefs.remoteOnlyApps else Prefs.overlayOnlyApps
        if (!enabled) return true
        val raw = if (kind == REMOTE) Prefs.remoteApps else Prefs.overlayApps
        return raw.split(',').map { it.trim() }.filter { it.isNotEmpty() }.contains(packageName)
    }
}

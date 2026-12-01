package com.folialite.remote

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.PixelFormat
import android.os.Build
import android.os.IBinder
import android.provider.Settings
import android.view.Gravity
import android.view.WindowManager
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebViewAssetLoader
import com.folialite.CappellaStore
import com.folialite.FontStore
import com.folialite.MainActivity
import com.folialite.Prefs
import com.folialite.R
import com.folialite.VideoStore
import com.folialite.overlay.OverlayBridge

/**
 * 妙控窗：把上游的远端控制卡做成一个小尺寸悬浮窗。
 * 窗口宽度按屏幕比例收缩并封顶，设计稿是桌面大窗，手机上不会铺满整屏。
 */
class RemoteWindowService : Service() {
    private var webView: WebView? = null
    private lateinit var windowManager: WindowManager

    override fun onCreate() {
        super.onCreate()
        windowManager = getSystemService(Context.WINDOW_SERVICE) as WindowManager
        createChannel()
        startForegroundCompat()
        createWindow()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int = START_STICKY

    override fun onDestroy() {
        webView?.let { view ->
            runCatching { windowManager.removeView(view) }
            view.destroy()
        }
        webView = null
        running = false
        instance = null
        stopForeground(STOP_FOREGROUND_REMOVE)
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun createWindow() {
        val view = WebView(this).apply {
            setBackgroundColor(Color.TRANSPARENT)
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            setBackgroundColor(Color.TRANSPARENT)
            isVerticalScrollBarEnabled = false
            isHorizontalScrollBarEnabled = false
            webChromeClient = WebChromeClient()
            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(
                    view: WebView,
                    request: android.webkit.WebResourceRequest,
                ): android.webkit.WebResourceResponse? =
                    assetLoader.shouldInterceptRequest(request.url)
                        ?: super.shouldInterceptRequest(view, request)
            }
            addJavascriptInterface(
                OverlayBridge(
                    this@RemoteWindowService,
                    onCloseRemoteWindow = {
                        Prefs.remoteWindowEnabled = false
                        stopSelf()
                    },
                ),
                "FoliaNative",
            )
            loadUrl("https://appassets.androidplatform.net/assets/webui/index.html?page=remote")
        }
        val metrics = resources.displayMetrics
        val density = metrics.density
        val width = minOf((metrics.widthPixels * 0.9f).toInt(), (760 * density).toInt())
        val height = (width * 0.46f).toInt().coerceAtLeast((170 * density).toInt())
        val params = WindowManager.LayoutParams(
            width,
            height,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
                WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL
            y = (28 * density).toInt()
        }
        webView = view
        runCatching { windowManager.addView(view, params) }
        instance = this
        running = true
    }

    private val assetLoader by lazy {
        WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .addPathHandler("/user/", WebViewAssetLoader.InternalStoragePathHandler(this, CappellaStore.root(this)))
            .addPathHandler("/video/", WebViewAssetLoader.InternalStoragePathHandler(this, VideoStore.root(this)))
            .addPathHandler("/font/", WebViewAssetLoader.InternalStoragePathHandler(this, FontStore.root(this)))
            .build()
    }

    private fun createChannel() {
        if (Build.VERSION.SDK_INT >= 26) {
            getSystemService(NotificationManager::class.java).createNotificationChannel(
                NotificationChannel(CHANNEL, "妙控窗", NotificationManager.IMPORTANCE_LOW).apply {
                    setShowBadge(false)
                },
            )
        }
    }

    private fun startForegroundCompat() {
        val pending = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val notification = Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("Folia-Lite 妙控窗")
            .setContentText("播放控制小窗")
            .setContentIntent(pending)
            .setOngoing(true)
            .build()
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE,
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    companion object {
        private const val CHANNEL = "folia_remote_window"
        private const val NOTIFICATION_ID = 1002
        @Volatile var running = false
            private set
        private var instance: RemoteWindowService? = null

        fun start(context: Context) {
            if (!Settings.canDrawOverlays(context)) return
            val intent = Intent(context, RemoteWindowService::class.java)
            if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent) else context.startService(intent)
        }

        fun stop(context: Context) {
            context.stopService(Intent(context, RemoteWindowService::class.java))
        }
    }
}

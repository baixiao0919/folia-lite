package com.folialite.remote

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.provider.Settings
import android.view.Gravity
import android.view.WindowManager
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebViewAssetLoader
import androidx.core.content.ContextCompat
import com.folialite.CappellaStore
import com.folialite.FontStore
import com.folialite.MainActivity
import com.folialite.ModAssetHandler
import com.folialite.ModStore
import com.folialite.Prefs
import com.folialite.R
import com.folialite.SpectrumStore
import com.folialite.ThemePush
import com.folialite.VideoStore
import com.folialite.overlay.OverlayBridge
import org.json.JSONObject

/**
 * 妙控窗：把上游的远端控制卡做成一个小尺寸悬浮窗。
 * 窗口宽度按屏幕比例收缩并封顶，设计稿是桌面大窗，手机上不会铺满整屏。
 */
class RemoteWindowService : Service() {
    private val handler = Handler(Looper.getMainLooper())
    private var webView: WebView? = null
    private var visibilityAnimator: android.animation.ValueAnimator? = null
    private val appFilterListener: () -> Unit = {
        handler.post { updateFilterVisibility() }
    }
    /** Last answer of the foreground-app filter; the tick only animates when it changes. */
    private var lastAllowed: Boolean? = null
    /**
     * 前台应用检测全在原生侧跑（UsageStats），不依赖 WebView；900ms 一次，切到别的 App
     * 后妙控窗立即淡出，切回名单里的 App 又淡入。以前只在媒体事件时判断，切 App 后会一直停在
     * 上一个状态。
     */
    private val visibilityTick = object : Runnable {
        override fun run() {
            updateFilterVisibility()
            handler.postDelayed(this, 900L)
        }
    }

    private fun updateFilterVisibility(force: Boolean = false) {
        if (!Prefs.remoteOnlyApps) {
            if (force || lastAllowed != true) {
                lastAllowed = true
                animateWindowVisible(true)
            }
            return
        }
        val allowed = com.folialite.AppVisibility.isAllowed(
            com.folialite.AppVisibility.REMOTE,
            com.folialite.overlay.ForegroundApps.currentPackage(this),
        )
        if (allowed) {
            if (force || lastAllowed != true) {
                lastAllowed = true
                animateWindowVisible(true)
            }
            return
        }
        // 不在白名单就立刻收：检测已经常驻，切换 App 后最多差一个 tick；不能再留缓冲，
        // 否则窗口会短暂停在不该出现的 App 上。
        if (force || lastAllowed != false) {
            lastAllowed = false
            animateWindowVisible(false)
        }
    }

    private fun animateWindowVisible(show: Boolean) {
        val view = webView ?: return
        val target = if (show) 1f else 0f
        if (show) {
            view.visibility = android.view.View.VISIBLE
            // 后台 WebView 可能被冻结：拉起窗口时恢复渲染并让页面重新拉一次状态。
            runCatching {
                view.onResume()
                view.resumeTimers()
                view.postInvalidate()
                view.evaluateJavascript(
                    "window.__foliaRemoteRefresh && window.__foliaRemoteRefresh();",
                    null,
                )
            }
        }
        visibilityAnimator?.cancel()
        visibilityAnimator = android.animation.ValueAnimator.ofFloat(view.alpha, target).apply {
            duration = 260L
            addUpdateListener { view.alpha = it.animatedValue as Float }
            addListener(object : android.animation.AnimatorListenerAdapter() {
                override fun onAnimationEnd(animation: android.animation.Animator) {
                    if (!show) view.visibility = android.view.View.GONE
                }
            })
            start()
        }
    }
    private var params: WindowManager.LayoutParams? = null
    private var unlockView: android.view.View? = null
    private var unlockParams: WindowManager.LayoutParams? = null
    private var widthAnimator: android.animation.ValueAnimator? = null
    @Volatile private var dragBlocked = false
    private lateinit var windowManager: WindowManager
    private val themeReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            val json = intent?.getStringExtra(ThemePush.EXTRA_JSON) ?: return
            webView?.evaluateJavascript(
                "window.__foliaThemePushed && window.__foliaThemePushed(${JSONObject.quote(json)})",
                null,
            )
        }
    }

    override fun onCreate() {
        com.folialite.lyrics.LyricRepo.start(this)
        super.onCreate()
        windowManager = getSystemService(Context.WINDOW_SERVICE) as WindowManager
        createChannel()
        startForegroundCompat()
        com.folialite.media.MediaRepo.addListener(appFilterListener)
        ContextCompat.registerReceiver(
            this,
            themeReceiver,
            IntentFilter(ThemePush.ACTION),
            ContextCompat.RECEIVER_NOT_EXPORTED,
        )
        createWindow()
        handler.post(visibilityTick)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int = START_STICKY

    override fun onConfigurationChanged(newConfig: android.content.res.Configuration) {
        super.onConfigurationChanged(newConfig)
        handler.post {
            applyScale()
            clampWindow()
        }
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        runCatching { unregisterReceiver(themeReceiver) }
        widthAnimator?.cancel()
        unlockView?.let { runCatching { windowManager.removeView(it) } }
        unlockView = null
        webView?.let { view ->
            runCatching { windowManager.removeView(view) }
            view.destroy()
        }
        webView = null
        running = false
        instance = null
        com.folialite.media.MediaRepo.removeListener(appFilterListener)
        stopForeground(STOP_FOREGROUND_REMOVE)
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun createWindow() {
        val view = WebView(this).apply {
            setBackgroundColor(Color.TRANSPARENT)
            setLayerType(android.view.View.LAYER_TYPE_HARDWARE, null)
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.loadWithOverviewMode = false
            settings.useWideViewPort = true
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
        val baseWidth = minOf((metrics.widthPixels * 0.9f).toInt(), (760 * density).toInt())
        val width = (baseWidth * Prefs.remoteWindowScale * (if (Prefs.remoteWindowLocked) 0.75f else 1f))
            .toInt().coerceAtMost((metrics.widthPixels * 0.98f).toInt())
        val height = (width * 176f / 594f)
            .toInt().coerceAtLeast((48 * density).toInt())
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
        this.params = params
        webView = view
        runCatching { windowManager.addView(view, params) }
        installDrag(view, params, density)
        applyLockState()
        instance = this
        running = true
        updateFilterVisibility(force = true)
    }

    /** 锁定时整个小窗触摸穿透，只保留右上角一个可点的解锁块。 */
    private fun applyLockState() {
        val view = webView ?: return
        val params = params ?: return
        val locked = Prefs.remoteWindowLocked
        params.flags = if (locked) {
            params.flags or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
        } else {
            params.flags and WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE.inv()
        }
        val ratio = 176f
        val baseWidth = minOf((resources.displayMetrics.widthPixels * 0.9f).toInt(), (760 * resources.displayMetrics.density).toInt())
        params.width = (baseWidth * Prefs.remoteWindowScale * (if (locked) 0.75f else 1f)).toInt()
        params.height = (params.width * ratio / 594f).toInt()
        runCatching { windowManager.updateViewLayout(view, params) }
        if (locked) {
            // 锁定后整窗穿透；不再放任何解锁触控块，统一回 App 设置里解锁。
            unlockView?.let { runCatching { windowManager.removeView(it) } }
            unlockView = null
            unlockParams = null
        } else {
            unlockView?.let { runCatching { windowManager.removeView(it) } }
            unlockView = null
            unlockParams = null
        }
        clampWindow()
        updateUnlockPosition()
    }

    private fun ensureUnlockView() {
        if (unlockView != null) return
        val density = resources.displayMetrics.density
        val size = (48 * density).toInt()
        // 透明触控块正好盖在页面里锁按钮的位置：界面还是原按钮，只有这块吃触摸。
        val button = android.view.View(this).apply {
            setBackgroundColor(Color.TRANSPARENT)
            contentDescription = "解锁妙控窗"
            setOnClickListener {
                Prefs.remoteWindowLocked = false
                applyLockState()
            }
        }
        val lp = WindowManager.LayoutParams(
            size,
            size,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.TOP or Gravity.START
        }
        runCatching { windowManager.addView(button, lp) }
        unlockView = button
        unlockParams = lp
    }

    private fun updateUnlockPosition() {
        val params = params ?: return
        val lp = unlockParams ?: return
        val button = unlockView ?: return
        val metrics = resources.displayMetrics
        val density = metrics.density
        val right = metrics.widthPixels / 2 + params.x + params.width / 2
        val top = metrics.heightPixels - params.y - params.height
        // 覆盖页面右上角锁定按钮；向上留一点余量，避免视觉上落到按钮下面。
        lp.x = (right - lp.width).coerceIn(0, metrics.widthPixels - lp.width)
        lp.y = (top - (6 * density).toInt()).coerceIn(0, metrics.heightPixels - lp.height)
        runCatching { windowManager.updateViewLayout(button, lp) }
    }

    /** 歌词/标题长度变化时，宽度也做过渡，不留下大片透明空白。 */
    private fun animateContentWidth(designWidth: Float, designHeight: Float) {
        val view = webView ?: return
        val params = params ?: return
        if (designWidth <= 0f || designHeight <= 0f) return
        val target = (params.height * designWidth / designHeight)
            .toInt()
            .coerceIn((220 * resources.displayMetrics.density).toInt(), resources.displayMetrics.widthPixels)
        widthAnimator?.cancel()
        widthAnimator = android.animation.ValueAnimator.ofInt(params.width, target).apply {
            duration = 260L
            addUpdateListener { animation ->
                params.width = animation.animatedValue as Int
                runCatching { windowManager.updateViewLayout(view, params) }
                updateUnlockPosition()
            }
            start()
        }
    }

    private fun applyScale() {
        val view = webView ?: return
        val params = params ?: return
        val metrics = resources.displayMetrics
        val density = metrics.density
        val baseWidth = minOf((metrics.widthPixels * 0.9f).toInt(), (760 * density).toInt())
        val width = (baseWidth * Prefs.remoteWindowScale * (if (Prefs.remoteWindowLocked) 0.75f else 1f))
            .toInt().coerceAtMost((metrics.widthPixels * 0.98f).toInt())
        val height = (width * 176f / 594f)
            .toInt().coerceAtLeast((48 * density).toInt())
        params.width = width
        params.height = height
        clampWindow()
        runCatching { windowManager.updateViewLayout(view, params) }
        updateUnlockPosition()
    }

    private fun clampWindow() {
        val view = webView ?: return
        val params = params ?: return
        if (params.width <= 0 || params.height <= 0) return
        val metrics = resources.displayMetrics
        val maxX = ((metrics.widthPixels - params.width) / 2).coerceAtLeast(0)
        val maxY = (metrics.heightPixels - params.height).coerceAtLeast(0)
        params.x = params.x.coerceIn(-maxX, maxX)
        // gravity=bottom: y is the gap from the bottom edge.
        params.y = params.y.coerceIn(0, maxY)
        runCatching { windowManager.updateViewLayout(view, params) }
        updateUnlockPosition()
    }

    /** 拖动卡片移动悬浮窗；点击仍然交给 WebView，不影响播放按钮。 */
    private fun installDrag(
        view: WebView,
        params: WindowManager.LayoutParams,
        density: Float,
    ) {
        var startX = 0
        var startY = 0
        var downRawX = 0f
        var downRawY = 0f
        var dragging = false
        var dragAllowed = false
        val threshold = 10 * density
        view.setOnTouchListener { _, event ->
            when (event.actionMasked) {
                android.view.MotionEvent.ACTION_DOWN -> {
                    // 控制条已隐藏；整张卡片都可以拖动，空白区也能拖。
                    dragAllowed = true
                    startX = params.x
                    startY = params.y
                    downRawX = event.rawX
                    downRawY = event.rawY
                    dragging = false
                }
                android.view.MotionEvent.ACTION_MOVE -> {
                    if (!dragAllowed) return@setOnTouchListener false
                    if (Prefs.remoteWindowLocked || dragBlocked) return@setOnTouchListener false
                    val dx = event.rawX - downRawX
                    val dy = event.rawY - downRawY
                    if (!dragging && kotlin.math.hypot(dx, dy) > threshold) dragging = true
                    if (dragging) {
                        val metrics = resources.displayMetrics
                        val maxX = ((metrics.widthPixels - params.width) / 2).coerceAtLeast(0)
                        val maxY = (metrics.heightPixels - params.height).coerceAtLeast(0)
                        params.x = (startX + dx.toInt()).coerceIn(-maxX, maxX)
                        params.y = (startY - dy.toInt()).coerceIn(0, maxY)
                        runCatching { windowManager.updateViewLayout(view, params) }
                        updateUnlockPosition()
                    }
                }
                android.view.MotionEvent.ACTION_UP,
                android.view.MotionEvent.ACTION_CANCEL -> dragging = false
            }
            false
        }
    }

    private val assetLoader by lazy {
        WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .addPathHandler("/user/", WebViewAssetLoader.InternalStoragePathHandler(this, CappellaStore.root(this)))
            .addPathHandler("/video/", WebViewAssetLoader.InternalStoragePathHandler(this, VideoStore.root(this)))
            .addPathHandler("/font/", WebViewAssetLoader.InternalStoragePathHandler(this, FontStore.root(this)))
            .addPathHandler("/spectrum/", WebViewAssetLoader.InternalStoragePathHandler(this, SpectrumStore.root(this)))
            .addPathHandler("/mods/", ModAssetHandler(ModStore.root(this)))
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

        fun refreshVisibility() {
            instance?.appFilterListener?.invoke()
        }

        /** 全局帧率上限变化时，把新值推给妙控窗页面。 */
        fun evaluateJs(script: String) {
            instance?.handler?.post {
                runCatching { instance?.webView?.evaluateJavascript(script, null) }
            }
        }

        fun refreshStyle(context: Context) {
            instance?.handler?.post {
                instance?.applyScale()
            }
        }

        fun applyLockState(context: Context) {
            instance?.handler?.post {
                instance?.applyLockState()
            }
        }

        fun setContentWidth(context: Context, designWidth: Float, designHeight: Float) {
            instance?.handler?.post {
                instance?.animateContentWidth(designWidth, designHeight)
            }
        }

        fun setDragBlocked(context: Context, blocked: Boolean) {
            instance?.dragBlocked = blocked
        }
    }
}

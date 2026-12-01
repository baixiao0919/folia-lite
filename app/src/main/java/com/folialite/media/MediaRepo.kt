package com.folialite.media

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.media.AudioManager
import android.media.MediaMetadata
import android.media.session.MediaController
import android.media.session.MediaSessionManager
import android.media.session.PlaybackState
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Base64
import android.util.LruCache
import android.view.KeyEvent
import androidx.core.app.NotificationManagerCompat
import com.folialite.AppLog
import com.folialite.Prefs
import com.folialite.media.MediaNotificationListener.Companion.component
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.util.concurrent.CopyOnWriteArraySet

/**
 * 当前播放的唯一事实来源：用通知使用权读 MediaSession，进度来自 PlaybackState。
 * 这里不做任何歌词匹配，只对外广播「换歌 / 播放状态变化」。
 */
object MediaRepo {
    private val main = Handler(Looper.getMainLooper())
    private val listeners = CopyOnWriteArraySet<() -> Unit>()
    private val coverCache = LruCache<String, String>(8)

    @Volatile var current: Track? = null
        private set
    @Volatile var previous: Track? = null
        private set
    @Volatile var playing: Boolean = false
        private set
    @Volatile var buffering: Boolean = false
        private set
    @Volatile var positionMs: Long = 0L
        private set
    @Volatile var durationMs: Long = 0L
        private set
    @Volatile var playbackSpeed: Float = 1f
        private set
    @Volatile var notificationAccess: Boolean = false
        private set

    private val speedEstimator = PlaybackSpeedEstimator()

    private var context: Context? = null
    private var controller: MediaController? = null
    private var started = false
    private var stickyPackage: String? = null
    private var lastSessionQuery = 0L
    private var lastTrackKey = ""

    fun addListener(listener: () -> Unit) {
        listeners.add(listener)
        listener()
    }

    fun removeListener(listener: () -> Unit) {
        listeners.remove(listener)
    }

    fun start(ctx: Context) {
        val app = ctx.applicationContext
        context = app
        if (!started) {
            started = true
            main.post(poll)
        }
        // 立刻抓一次，别让首屏空着
        main.post { pollOnce() }
    }

    fun stop() {
        started = false
        main.removeCallbacks(poll)
        controller = null
    }

    fun onNotificationAccessChanged(granted: Boolean) {
        notificationAccess = granted
        notifyListeners()
        if (granted) refreshNow()
    }

    /**
     * 同步读系统里的通知使用权，给 state() 用：不用等下一次 getActiveSessions 轮询，
     * 首屏和从系统设置回来时不会先闪一下未授权提示。
     */
    fun hasNotificationAccess(ctx: Context): Boolean =
        NotificationManagerCompat.getEnabledListenerPackages(ctx).contains(ctx.packageName)

    fun refreshNow() {
        lastSessionQuery = 0
        main.post { pollOnce() }
    }

    /**
     * 没有歌曲在播时，让系统恢复「上一次」的播放：有活动 MediaSession 就按系统的排序拿最近的那个
     * 按播放（相当于点通知中心里那颗播放），一个都没有时退回系统媒体键，让系统自己路由。
     */
    fun resumeSystemPlayback(): Boolean {
        val ctx = context ?: return false
        val manager = ctx.getSystemService(Context.MEDIA_SESSION_SERVICE) as? MediaSessionManager
        val active = try {
            manager?.getActiveSessions(component(ctx)).orEmpty()
        } catch (_: Exception) {
            emptyList()
        }
        val fixed = Prefs.fixedWakeEnabled
        val preferred = (if (fixed) Prefs.fixedWakePackage else null)
            ?.takeIf { it.isNotBlank() }
            ?: Prefs.lastMusicPackage?.takeIf { it.isNotBlank() }
        val target = if (fixed && preferred != null) {
            active.firstOrNull { it.packageName == preferred && isPlayable(it) }
        } else {
            active.firstOrNull { it.playbackState?.state == PlaybackState.STATE_PAUSED }
                ?: active.firstOrNull { it.playbackState?.state == PlaybackState.STATE_BUFFERING }
                ?: active.firstOrNull { it.playbackState?.state == PlaybackState.STATE_PLAYING }
                ?: active.firstOrNull()
        }
        if (target != null) {
            runCatching { target.transportControls.play() }
            main.postDelayed({ pollOnce() }, 150)
            return true
        }

        // 没有活动会话：先发系统媒体键；再把目标 App 拉到前台，
        // 让它的播放服务/界面自己恢复（Android 不允许直接启动后台 Service）。
        val audio = ctx.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
        runCatching {
            audio?.dispatchMediaKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_MEDIA_PLAY))
            audio?.dispatchMediaKeyEvent(KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_MEDIA_PLAY))
        }
        val launched = launchMusicApp(preferred)
        main.postDelayed({
            playActiveSession(if (fixed) preferred else null)
            pollOnce()
        }, if (launched) 1400 else 800)
        return true
    }

    private fun isPlayable(controller: MediaController): Boolean {
        val state = controller.playbackState?.state ?: return false
        return state == PlaybackState.STATE_PAUSED ||
            state == PlaybackState.STATE_BUFFERING ||
            state == PlaybackState.STATE_PLAYING
    }

    /** 把目标（或上一次）放歌的 App 从桌面入口拉起来；没有记录 / 没有启动入口就返回 false。 */
    private fun launchMusicApp(packageName: String?): Boolean {
        val ctx = context ?: return false
        val pkg = (packageName ?: Prefs.lastMusicPackage)?.takeIf { it.isNotBlank() } ?: return false
        if (pkg == ctx.packageName) return false
        val intent = runCatching { ctx.packageManager.getLaunchIntentForPackage(pkg) }.getOrNull() ?: return false
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        return runCatching {
            ctx.startActivity(intent)
            true
        }.getOrDefault(false)
    }

    private fun playActiveSession(packageName: String? = null): Boolean {
        val ctx = context ?: return false
        val manager = ctx.getSystemService(Context.MEDIA_SESSION_SERVICE) as? MediaSessionManager ?: return false
        val active = runCatching { manager.getActiveSessions(component(ctx)) }.getOrDefault(emptyList())
        val pool = if (packageName.isNullOrBlank()) active else active.filter { it.packageName == packageName }
        val target = pool.firstOrNull { it.playbackState?.state == PlaybackState.STATE_PAUSED }
            ?: pool.firstOrNull { it.playbackState?.state == PlaybackState.STATE_BUFFERING }
            ?: pool.firstOrNull()
        if (target == null) return false
        runCatching { target.transportControls.play() }
        return true
    }

    /** 记录发过播放通知 / 媒体会话的 App，新的排最前；供设置里的固定唤醒列表用。 */
    fun rememberMusicApp(ctx: Context, packageName: String) {
        if (packageName.isBlank() || packageName == ctx.packageName) return
        synchronized(appRegistryLock) {
            val apps = Prefs.knownMusicApps()
            val first = apps.optJSONObject(0)
            val label = runCatching {
                val pm = ctx.packageManager
                pm.getApplicationLabel(pm.getApplicationInfo(packageName, 0)).toString()
            }.getOrDefault(packageName)
            if (first != null && first.optString("package") == packageName &&
                first.optString("label") == label
            ) return
            val entries = ArrayList<Pair<String, String>>()
            for (index in 0 until apps.length()) {
                val item = apps.optJSONObject(index) ?: continue
                val pkg = item.optString("package")
                if (pkg.isBlank() || pkg == packageName) continue
                entries.add(pkg to item.optString("label", pkg))
            }
            entries.add(0, packageName to label)
            val updated = JSONArray()
            for ((pkg, name) in entries.take(20)) {
                updated.put(JSONObject().put("package", pkg).put("label", name))
            }
            Prefs.saveKnownMusicApps(updated)
        }
    }

    private val appRegistryLock = Any()

    private fun notifyListeners() {
        main.post { listeners.forEach { it() } }
    }

    private val poll = object : Runnable {
        override fun run() {
            if (!started) return
            pollOnce()
            main.postDelayed(this, 500)
        }
    }

    private fun pollOnce() {
        val ctx = context ?: return
        val manager = ctx.getSystemService(Context.MEDIA_SESSION_SERVICE) as? MediaSessionManager
            ?: return
        if (manager == null) return
        val comp = component(ctx)
        val active = try {
            notificationAccess = true
            manager.getActiveSessions(comp)
        } catch (_: SecurityException) {
            notificationAccess = false
            null
        } catch (_: Exception) {
            null
        }

        if (active == null) {
            if (current != null) {
                current = null
                lastTrackKey = ""
                playing = false
                buffering = false
                positionMs = 0
                speedEstimator.reset()
                notifyListeners()
            } else {
                notifyListeners()
            }
            return
        }

        val chosen = choose(active)
        controller = chosen
        if (chosen == null) {
            if (current != null) {
                current = null
                lastTrackKey = ""
                playing = false
                buffering = false
                positionMs = 0
                speedEstimator.reset()
                notifyListeners()
            }
            return
        }
        stickyPackage = chosen.packageName
        Prefs.lastMusicPackage = chosen.packageName
        rememberMusicApp(ctx, chosen.packageName)

        val meta = chosen.metadata
        val state = chosen.playbackState
        val title = meta?.getString(MediaMetadata.METADATA_KEY_TITLE)
            ?: meta?.getString(MediaMetadata.METADATA_KEY_DISPLAY_TITLE)
            ?: ""
        val artist = meta?.getString(MediaMetadata.METADATA_KEY_ARTIST)
            ?: meta?.getString(MediaMetadata.METADATA_KEY_ALBUM_ARTIST)
            ?: meta?.getString(MediaMetadata.METADATA_KEY_DISPLAY_SUBTITLE)
            ?: ""
        val album = meta?.getString(MediaMetadata.METADATA_KEY_ALBUM) ?: ""
        val duration = meta?.getLong(MediaMetadata.METADATA_KEY_DURATION)?.takeIf { it > 0 } ?: 0L

        if (title.isBlank()) {
            if (current != null) {
                current = null
                lastTrackKey = ""
                playing = false
                buffering = false
                positionMs = 0L
                speedEstimator.reset()
                notifyListeners()
            }
            return
        }

        // 网易云等会把「当前歌词行」写进 METADATA_KEY_TITLE，标题每换一句就变。
        // 因此身份不能再看标题：优先用包名 + 歌手 + 专辑 + 时长桶，标题只做显示。
        val normalizedArtist = artist.trim().lowercase()
        val normalizedAlbum = album.trim().lowercase()
        val durationBucket = if (duration > 0) duration / 5000 else 0L
        val key = when {
            normalizedArtist.isNotBlank() ->
                "${chosen.packageName}|a:$normalizedArtist|b:$normalizedAlbum|d:$durationBucket"
            normalizedAlbum.isNotBlank() ->
                "${chosen.packageName}|b:$normalizedAlbum|d:$durationBucket"
            else -> "${chosen.packageName}|t:${title.trim().lowercase()}"
        }
        // 网易云的 artist 字段常是「真实歌名 - 歌手」；标题只是歌词行时用它恢复显示歌名。
        val displayTitle = if (
            chosen.packageName == "com.netease.cloudmusic" &&
            artist.contains(" - ") &&
            title.trim() != artist.substringBefore(" - ").trim()
        ) {
            artist.substringBefore(" - ").trim()
        } else {
            title
        }
        AppLog.add(
            "media",
            "meta title=$title display=$displayTitle artist=$artist album=$album duration=$duration key=$key",
        )
        // 同一首歌从暂停/无会话状态恢复时 current 是空的，但 lastTrackKey 可能还留着上一轮的 key：
        // 只比 key 会把它当成「同一首」而不重建 current，界面就一直显示没有播放。
        if (key != lastTrackKey || current == null) {
            val old = current
            if (old != null && old.key != key) previous = old
            lastTrackKey = key
            coverCache.get(key)
            current = Track(
                key = key,
                title = displayTitle,
                artist = artist,
                album = album,
                durationMs = duration,
                coverUrl = coverFor(key, meta),
                packageName = chosen.packageName,
            )
            durationMs = duration
            notifyListeners()
        } else {
            // 同一首歌里标题可能被歌词行替换：保持 key 不变，只更新显示字段，绝不重新匹配。
            val track = current
            if (track != null) {
                val lateCover = if (track.coverUrl == null) coverFor(key, meta) else null
                current = track.copy(
                    title = if (displayTitle.isNotBlank()) displayTitle else track.title,
                    artist = artist.ifBlank { track.artist },
                    album = album.ifBlank { track.album },
                    durationMs = if (duration > 0) duration else track.durationMs,
                    coverUrl = lateCover ?: track.coverUrl,
                )
            }
            durationMs = duration
        }

        playing = state?.state == PlaybackState.STATE_PLAYING ||
            state?.state == PlaybackState.STATE_BUFFERING
        buffering = state?.state == PlaybackState.STATE_BUFFERING
        playbackSpeed = speedEstimator.observe(
            key = key,
            wallMs = SystemClock.elapsedRealtime(),
            positionMs = state?.position ?: 0L,
            // 暂停/缓冲/关闭时不计入倍速样本；恢复播放后重新采样。
            playing = state?.state == PlaybackState.STATE_PLAYING,
            reportedSpeed = state?.playbackSpeed ?: 1f,
        )
        positionMs = resolvePosition(state, duration, playbackSpeed)
        notifyListeners()
    }

    private fun resolvePosition(state: PlaybackState?, duration: Long, speed: Float): Long {
        if (state == null) return 0
        var pos = state.position
        if (state.state == PlaybackState.STATE_PLAYING) {
            val elapsed = SystemClock.elapsedRealtime() - state.lastPositionUpdateTime
            pos += (elapsed * speed.toDouble()).toLong()
        }
        if (duration > 0) pos = pos.coerceIn(0, duration)
        return pos.coerceAtLeast(0)
    }

    private fun choose(active: List<MediaController>): MediaController? {
        if (active.isEmpty()) return null
        val sticky = active.firstOrNull { it.packageName == stickyPackage }
        val playing = active.filter {
            it.playbackState?.state == PlaybackState.STATE_PLAYING
        }
        if (playing.isNotEmpty()) {
            return playing.firstOrNull { it.packageName == stickyPackage } ?: playing.first()
        }
        val paused = active.filter {
            val s = it.playbackState?.state
            s == PlaybackState.STATE_PAUSED || s == PlaybackState.STATE_BUFFERING
        }
        if (paused.isNotEmpty()) {
            return paused.firstOrNull { it.packageName == stickyPackage } ?: paused.first()
        }
        return sticky ?: active.first()
    }

    private fun coverFor(key: String, meta: MediaMetadata?): String? {
        coverCache.get(key)?.let { return it }
        val bitmap = meta?.getBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART)
            ?: meta?.getBitmap(MediaMetadata.METADATA_KEY_ART)
            ?: meta?.getBitmap(MediaMetadata.METADATA_KEY_DISPLAY_ICON)
            ?: return null
        val scaled = scale(bitmap, 360)
        val bytes = ByteArrayOutputStream().also {
            scaled.compress(Bitmap.CompressFormat.JPEG, 82, it)
        }.toByteArray()
        val url = "data:image/jpeg;base64," + Base64.encodeToString(bytes, Base64.NO_WRAP)
        coverCache.put(key, url)
        return url
    }

    private fun scale(bitmap: Bitmap, max: Int): Bitmap {
        val side = maxOf(bitmap.width, bitmap.height)
        if (side <= max) return bitmap
        val ratio = max.toFloat() / side
        return Bitmap.createScaledBitmap(
            bitmap,
            (bitmap.width * ratio).toInt().coerceAtLeast(1),
            (bitmap.height * ratio).toInt().coerceAtLeast(1),
            true,
        )
    }

    fun control(action: String, seekMs: Long = -1) {
        val c = controller ?: return
        try {
            when (action) {
                "prev" -> c.transportControls.skipToPrevious()
                "next" -> c.transportControls.skipToNext()
                "toggle" -> if (playing) c.transportControls.pause() else c.transportControls.play()
                "play" -> c.transportControls.play()
                "pause" -> c.transportControls.pause()
                "seek" -> if (seekMs >= 0) c.transportControls.seekTo(seekMs)
            }
        } catch (_: Exception) {
        }
        main.postDelayed({ pollOnce() }, 120)
    }
}

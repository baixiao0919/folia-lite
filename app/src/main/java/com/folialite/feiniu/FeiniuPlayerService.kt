package com.folialite.feiniu

import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.net.Uri
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService
import com.folialite.media.Track
import com.folialite.net.LoopbackProxy

/**
 * 飞牛音乐的播放服务。
 *
 * 关键点：它发布的是一个**系统级 MediaSession**。Lite 的主界面本来就是读系统正在播放的那一档
 * （通知 / MediaSession），所以飞牛这边一开始放，电台墙、播放页、歌词、可视化、悬浮窗
 * 全都自动跟上来 —— 界面一行都不用改。
 */
class FeiniuPlayerService : MediaSessionService() {
    private var player: ExoPlayer? = null
    private var session: MediaSession? = null

    override fun onCreate() {
        super.onCreate()
        val exo = ExoPlayer.Builder(this).build().apply {
            setAudioAttributes(
                AudioAttributes.Builder()
                    .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
                    .setUsage(C.USAGE_MEDIA)
                    .build(),
                true,
            )
        }
        player = exo
        session = MediaSession.Builder(this, exo).build()
        FeiniuPlayer.attach(this)
        // 状态栏/锁屏的媒体通知：media3 自带的通知样式，带封面、歌名和三颗键。
        runCatching {
            setMediaNotificationProvider(
                androidx.media3.session.DefaultMediaNotificationProvider.Builder(this)
                    .build(),
            )
        }
        main.post(ticker)
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaSession? = session

    /** 给 FeiniuPlayer.now() / control() 用的播放器本体。 */
    internal val exo: ExoPlayer? get() = player

    private val main = Handler(Looper.getMainLooper())
    private var lastKey = ""

    private val ticker = object : Runnable {
        override fun run() {
            val now = snapshotNow()
            FeiniuPlayer.publish(now)
            val key = now?.key ?: ""
            if (key != lastKey) {
                lastKey = key
                // 换歌：让歌词那套按新的歌名/歌手去匹配（它监听的是系统媒体，读不到自家播放器）。
                com.folialite.lyrics.LyricRepo.reconsider()
            }
            main.postDelayed(this, 500)
        }
    }

    /** 主线程上算一份当前状态，交给 FeiniuPlayer 缓存。 */
    private fun snapshotNow(): FeiniuPlayer.Now? {
        val exo = player ?: return null
        if (exo.mediaItemCount == 0) return null
        val item = exo.currentMediaItem ?: return null
        val meta = item.mediaMetadata
        val known = FeiniuPlayer.knownTrack(item.mediaId)
        val duration = exo.duration.takeIf { it > 0 } ?: known?.durationMs ?: 0L
        return FeiniuPlayer.Now(
            key = item.mediaId,
            title = meta.title?.toString().orEmpty().ifBlank { known?.title.orEmpty() },
            artist = meta.artist?.toString().orEmpty().ifBlank { known?.artist.orEmpty() },
            album = meta.albumTitle?.toString().orEmpty(),
            durationMs = duration,
            positionMs = exo.currentPosition.coerceAtLeast(0L),
            playing = exo.playWhenReady && exo.playbackState != Player.STATE_ENDED,
            buffering = exo.playbackState == Player.STATE_BUFFERING,
            // 给页面看的大封面：走本地 https 网关（http 直链会被混合内容拦掉）
            cover = FeiniuApi.webCoverUrl(known?.coverId ?: "", 640),
        )
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        FeiniuPlayer.consume()?.let { (tracks, index) -> playQueue(tracks, index) }
        return super.onStartCommand(intent, flags, startId)
    }

    /** 整张歌单塞进队列，从 index 开始放。 */
    fun playQueue(tracks: List<FeiniuApi.Track>, index: Int) {
        val exo = player ?: return
        val playable = tracks.filter { !it.unavailable }
        if (playable.isEmpty()) return
        val items = playable.map { it.toMediaItem() }
        val start = index.coerceIn(0, playable.lastIndex)
        FeiniuPlayer.remember(playable, start)
        exo.setMediaItems(items, start, 0L)
        exo.prepare()
        exo.playWhenReady = true
        // 报一次播放：飞牛自己的「最近播放」「播放次数」靠这个接口，不报就像没在这里放过。
        reportPlayed(playable[start].guid)
    }

    /** 从队列里拿掉第 index 首；拿掉的是正在放的就顺带跳下一首。 */
    internal fun removeAt(index: Int) {
        val exo = player ?: return
        if (index !in 0 until exo.mediaItemCount) return
        exo.removeMediaItem(index)
        FeiniuPlayer.dropAt(index)
    }

    /** 插到当前这首后面，马上能听到。 */
    internal fun playNext(track: FeiniuApi.Track) {
        val exo = player ?: return
        val at = (exo.currentMediaItemIndex + 1).coerceAtMost(exo.mediaItemCount)
        exo.addMediaItem(at, track.toMediaItem())
        FeiniuPlayer.insertAt(at, track)
    }

    /** 跳到队列第 index 首（队列页点一行）。 */
    internal fun jumpTo(index: Int) {
        val exo = player ?: return
        if (index !in 0 until exo.mediaItemCount) return
        exo.seekTo(index, 0L)
        exo.playWhenReady = true
    }

    /** 上报放一边去，失败了也不影响播放。 */
    private fun reportPlayed(guid: String) {
        Thread {
            runCatching { FeiniuApi.reportPlay(guid) }
        }.start()
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        val exo = player
        if (exo == null || !exo.playWhenReady || exo.mediaItemCount == 0) {
            stopSelf()
        }
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        main.removeCallbacks(ticker)
        FeiniuPlayer.publish(null)
        FeiniuPlayer.detach(this)
        runCatching { session?.player?.release() }
        runCatching { session?.release() }
        session = null
        player = null
        super.onDestroy()
    }

    private fun FeiniuApi.Track.toMediaItem(): MediaItem {
        val stream = LoopbackProxy.wrap(FeiniuApi.streamUrl(guid))
        val cover = FeiniuApi.coverUrl(coverId).let { if (it.isBlank()) "" else LoopbackProxy.wrap(it) }
        val metadata = MediaMetadata.Builder()
            .setTitle(title)
            .setArtist(artist)
            .setAlbumTitle(album)
            .apply { if (cover.isNotBlank()) setArtworkUri(Uri.parse(cover)) }
            .build()
        return MediaItem.Builder()
            .setMediaId(guid)
            .setUri(stream)
            .setMediaMetadata(metadata)
            .build()
    }
}

/** 播放请求的交接处：Activity 把队列放到这里，服务起来后取走。 */
object FeiniuPlayer {
    private var pending: Pair<List<FeiniuApi.Track>, Int>? = null

    @Volatile
    private var service: FeiniuPlayerService? = null

    fun attach(target: FeiniuPlayerService) {
        service = target
    }

    fun detach(target: FeiniuPlayerService) {
        if (service === target) service = null
    }

    fun consume(): Pair<List<FeiniuApi.Track>, Int>? {
        val value = pending
        pending = null
        return value
    }

    /** 队列与当前下标：界面上的歌名、封面、总长从这里取，不依赖系统媒体会话。 */
    @Volatile private var tracks: List<FeiniuApi.Track> = emptyList()

    /** 当前在队列里的下标（showQueue 里跳播用）。 */
    @Volatile private var index: Int = 0

    /**
     * 播放器状态快照。
     *
     * ExoPlayer 只能在主线程碰，而 `state()` 是从 WebView 的桥线程同步调的——直接在桥线程里读
     * 会抛 IllegalStateException（表现就是网页拿不到状态、退回演示数据，歌名一直不更新）。
     * 所以由服务里的心跳在主线程算好放这儿，桥线程只读这份不可变快照。
     */
    @Volatile private var snapshot: Now? = null

    private val main = Handler(Looper.getMainLooper())

    internal fun remember(list: List<FeiniuApi.Track>, start: Int) {
        tracks = list
        index = start
    }

    /** 队列里去掉一首，保持界面那份队列和播放器一致。 */
    internal fun dropAt(index: Int) {
        if (index in tracks.indices) tracks = tracks.filterIndexed { i, _ -> i != index }
    }

    internal fun insertAt(index: Int, track: FeiniuApi.Track) {
        val list = tracks.toMutableList()
        list.add(index.coerceIn(0, list.size), track)
        tracks = list
    }

    internal fun knownTrack(guid: String): FeiniuApi.Track? = tracks.firstOrNull { it.guid == guid }

    internal fun publish(now: Now?) {
        snapshot = now
    }

    /** 当前队列（不可变快照，桥线程直接读）。 */
    fun queue(): List<FeiniuApi.Track> = tracks

    /** 跳到队列第 index 首。 */
    fun jump(index: Int) {
        main.post { service?.jumpTo(index) }
    }

    /** 从队列里移除一首。 */
    fun removeAt(index: Int) {
        main.post { service?.removeAt(index) }
    }

    /** 下一首播放。 */
    fun playNext(track: FeiniuApi.Track) {
        main.post { service?.playNext(track) }
    }

    /** 正在放的那一首（不是飞牛在放就返回 null，交回系统媒体那一套）。 */
    fun now(): Now? = snapshot

    /** 给「正在播放」用的曲目：歌词匹配、状态 JSON 都走它。 */
    fun track(): Track? {
        val now = snapshot ?: return null
        return Track(
            key = "feiniu:${now.key}",
            title = now.title,
            artist = now.artist,
            album = now.album,
            durationMs = now.durationMs,
            coverUrl = now.cover.takeIf { it.isNotBlank() },
            packageName = runCatching { com.folialite.App.instance.packageName }.getOrDefault("com.folialite"),
            lookupTitle = now.title,
        )
    }

    /** 播放页上的按钮：飞牛在放就由这里接，别去指挥系统里别的 App。 */
    fun control(action: String, seekMs: Long = -1): Boolean {
        if (snapshot == null) return false
        main.post {
            val exo = service?.exo ?: return@post
            when (action) {
                "prev" -> if (exo.hasPreviousMediaItem()) exo.seekToPreviousMediaItem()
                "next" -> if (exo.hasNextMediaItem()) exo.seekToNextMediaItem()
                "toggle" -> if (exo.isPlaying) exo.pause() else exo.play()
                "play" -> exo.play()
                "pause" -> exo.pause()
                "seek" -> if (seekMs >= 0) exo.seekTo(seekMs)
            }
        }
        return true
    }

    /** 退出登录：连播放一起停，别让「已退出」的界面还在响。 */
    fun stop() {
        snapshot = null
        tracks = emptyList()
        main.post {
            val exo = service?.exo ?: return@post
            runCatching {
                exo.stop()
                exo.clearMediaItems()
            }
        }
    }

    /** 看 MV 之前把歌停住；返回「本来在放」，MV 关掉之后再接着放。 */
    fun pauseForOverlay(): Boolean {
        val now = snapshot ?: return false
        if (!now.playing) return false
        control("pause")
        return true
    }

    fun resumeAfterOverlay() {
        control("play")
    }

    /** 从界面上点一首歌：起服务并把队列交过去。 */
    fun play(context: Context, tracks: List<FeiniuApi.Track>, index: Int) {
        if (tracks.isEmpty()) return
        LoopbackProxy.ensureStarted()
        val intent = Intent(context, FeiniuPlayerService::class.java)
        context.startService(intent)
        val live = service
        if (live != null) {
            live.playQueue(tracks, index)
        } else {
            pending = tracks to index
        }
    }

    data class Now(
        val key: String,
        val title: String,
        val artist: String,
        val album: String,
        val durationMs: Long,
        val positionMs: Long,
        val playing: Boolean,
        val buffering: Boolean,
        val cover: String,
    )
}

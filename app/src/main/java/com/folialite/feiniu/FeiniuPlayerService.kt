package com.folialite.feiniu

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService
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
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaSession? = session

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
        exo.setMediaItems(items, start, 0L)
        exo.prepare()
        exo.playWhenReady = true
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        val exo = player
        if (exo == null || !exo.playWhenReady || exo.mediaItemCount == 0) {
            stopSelf()
        }
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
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
}
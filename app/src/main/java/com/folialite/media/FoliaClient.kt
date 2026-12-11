package com.folialite.media

import android.content.Context
import org.json.JSONObject

/**
 * Folia 联动（专属遥控器 / 频谱旁路）的占位实现。
 *
 * 这个版本只放 NAS 上的歌，联动那套是给同时装了 Folia 主程序、两端同签名的人用的：
 * 它要跨进程 query Provider、注册 ContentObserver、读 DSP 旁路频谱，拿不到就一路降级。
 * 我们用不上，整块删掉了，只留同名同签名的空壳，让上层的调用点少改。
 *
 * 所有方法都返回「没有联动」：没装、没开、没数据。
 */
object FoliaClient {

    const val PACKAGE = "dev.folia.player"
    const val AUTHORITY = "dev.folia.provider"

    data class Status(
        val installed: Boolean = false,
        val switchOn: Boolean = false,
        val foliaSwitchOn: Boolean = false,
        val signatureOk: Boolean = false,
        val version: String = "",
        val error: String = "",
    ) {
        val exclusive: Boolean get() = false

        val label: String get() = "不支持联动"
    }

    data class RealtimeSpectrum(
        val bands: FloatArray,
        val bass: Float,
        val mid: Float,
        val treble: Float,
        val rms: Float,
        val beatEnvelope: Float,
        val sectionLevel: Float,
        val beat: Boolean,
        val playing: Boolean,
        val positionMs: Long,
    )

    fun revision(): Long = 0L

    fun syncObserver(ctx: Context, enabled: Boolean) = Unit

    fun isInstalled(ctx: Context): Boolean = false

    fun invalidateStatus() = Unit

    fun status(ctx: Context): Status = Status()

    fun realtimeSpectrum(ctx: Context): RealtimeSpectrum? = null

    fun queueSnapshot(ctx: Context): JSONObject? = null

    fun featuresJson(ctx: Context, trackId: String): String? = null

    fun beatsJson(ctx: Context, title: String, artist: String, album: String, durationMs: Long): String? = null

    fun selectTrack(ctx: Context, trackId: String): Boolean = false

    fun shuffleQueue(ctx: Context): Boolean = false
}

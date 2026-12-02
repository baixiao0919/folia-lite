package com.folialite.audio

import android.Manifest
import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioPlaybackCaptureConfiguration
import android.media.AudioRecord
import android.media.MediaRecorder
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import androidx.core.content.ContextCompat
import com.folialite.LockScreenActivity
import com.folialite.MainActivity
import com.folialite.R
import com.folialite.overlay.OverlayService
import com.folialite.remote.RemoteWindowService
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.ln
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * 系统音频频谱：MediaProjection + AudioPlaybackCapture 录播放音频，在原生侧做 FFT，
 * 把 5 个频段 + 64 根频谱推给所有 WebView。Android 10 以下或应用禁止捕获时只会读到静音。
 */
class SystemAudioService : Service() {
    companion object {
        private const val CHANNEL_ID = "folia_lite_system_audio"
        private const val NOTIFICATION_ID = 4403
        private const val EXTRA_RESULT_CODE = "resultCode"
        private const val EXTRA_DATA = "data"
        private const val EXTRA_MODE = "mode"
        private const val MODE_SYSTEM = "system"
        private const val MODE_MIC = "mic"
        private const val SAMPLE_RATE = 44100
        private const val FFT_SIZE = 2048

        fun start(context: Context, resultCode: Int, data: Intent) {
            val intent = Intent(context, SystemAudioService::class.java)
                .putExtra(EXTRA_RESULT_CODE, resultCode)
                .putExtra(EXTRA_DATA, data)
                .putExtra(EXTRA_MODE, MODE_SYSTEM)
            if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent) else context.startService(intent)
        }

        fun startMicrophone(context: Context) {
            val intent = Intent(context, SystemAudioService::class.java).putExtra(EXTRA_MODE, MODE_MIC)
            if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent) else context.startService(intent)
        }

        fun stop(context: Context) {
            context.stopService(Intent(context, SystemAudioService::class.java))
        }
    }

    private var projection: MediaProjection? = null
    private var record: AudioRecord? = null
    private var worker: Thread? = null
    private var channelCount = 1
    private var inputLabel = "系统音频"

    @Volatile
    private var running = false

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        if (Build.VERSION.SDK_INT >= 26) {
            getSystemService(NotificationManager::class.java).createNotificationChannel(
                NotificationChannel(CHANNEL_ID, "系统音频频谱", NotificationManager.IMPORTANCE_LOW).apply {
                    setShowBadge(false)
                },
            )
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val mode = intent?.getStringExtra(EXTRA_MODE) ?: MODE_SYSTEM
        if (mode == MODE_MIC) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                pushState("error", "没有麦克风权限")
                stopSelf()
                return START_NOT_STICKY
            }
            runCatching { startForegroundWithNotification(isMicrophone = true) }
                .onFailure { error ->
                    pushState("error", "麦克风前台服务启动失败：${error.message}")
                    stopSelf()
                    return START_NOT_STICKY
                }
            runCatching { startMicrophoneCapture() }
                .onFailure { error ->
                    pushState("error", error.message ?: "麦克风启动失败")
                    stopSelf()
                }
            return START_NOT_STICKY
        }
        val resultCode = intent?.getIntExtra(EXTRA_RESULT_CODE, Activity.RESULT_CANCELED) ?: Activity.RESULT_CANCELED
        @Suppress("DEPRECATION")
        val data = intent?.getParcelableExtra<Intent>(EXTRA_DATA)
        if (resultCode != Activity.RESULT_OK || data == null) {
            pushState("error", "没有拿到系统音频授权")
            stopSelf()
            return START_NOT_STICKY
        }
        runCatching { startForegroundWithNotification() }
            .onFailure { error ->
                pushState("error", "系统音频前台服务启动失败：${error.message}")
                stopSelf()
                return START_NOT_STICKY
            }
        if (Build.VERSION.SDK_INT < 29) {
            pushState("error", "系统音频需要 Android 10 及以上")
            stopSelf()
            return START_NOT_STICKY
        }
        runCatching { startCapture(resultCode, data) }
            .onFailure { error ->
                pushState("error", error.message ?: "系统音频启动失败")
                stopSelf()
            }
        return START_NOT_STICKY
    }

    private fun startForegroundWithNotification(isMicrophone: Boolean = false) {
        val channelId = CHANNEL_ID
        val pending = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val notification: Notification = Notification.Builder(this, channelId)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("Folia-Lite 频谱")
            .setContentText(if (isMicrophone) "正在分析麦克风" else "正在分析系统音频")
            .setContentIntent(pending)
            .setOngoing(true)
            .build()
        if (isMicrophone) {
            if (Build.VERSION.SDK_INT >= 30) {
                startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
            } else {
                startForeground(NOTIFICATION_ID, notification)
            }
        } else if (Build.VERSION.SDK_INT >= 29) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun startMicrophoneCapture() {
        var audioRecord: AudioRecord? = null
        var channels = 1
        for (candidate in intArrayOf(AudioFormat.CHANNEL_IN_STEREO, AudioFormat.CHANNEL_IN_MONO)) {
            val channelCount = if (candidate == AudioFormat.CHANNEL_IN_STEREO) 2 else 1
            val format = AudioFormat.Builder()
                .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                .setSampleRate(SAMPLE_RATE)
                .setChannelMask(candidate)
                .build()
            val minBuffer = AudioRecord.getMinBufferSize(SAMPLE_RATE, candidate, AudioFormat.ENCODING_PCM_16BIT)
            val candidateRecord = runCatching {
                AudioRecord.Builder()
                    .setAudioSource(MediaRecorder.AudioSource.MIC)
                    .setAudioFormat(format)
                    .setBufferSizeInBytes(maxOf(minBuffer * 2, FFT_SIZE * 4 * channelCount))
                    .build()
            }.getOrNull()
            if (candidateRecord != null && candidateRecord.state == AudioRecord.STATE_INITIALIZED) {
                audioRecord = candidateRecord
                channels = channelCount
                break
            }
            candidateRecord?.release()
        }
        val record = audioRecord ?: throw IllegalStateException("麦克风不可用")
        this.record = record
        runCatching { record.startRecording() }
            .onFailure { error ->
                record.release()
                this.record = null
                throw IllegalStateException("麦克风启动失败：${error.message}")
            }
        running = true
        channelCount = channels
        inputLabel = "麦克风"
        pushState("running", "正在分析麦克风")
        worker = Thread({ captureLoop(record) }, "folia-microphone-spectrum").apply {
            isDaemon = true
            start()
        }
    }

    private fun startCapture(resultCode: Int, data: Intent) {
        val manager = getSystemService(MediaProjectionManager::class.java)
        val mediaProjection = manager.getMediaProjection(resultCode, data)
            ?: throw IllegalStateException("MediaProjection 为空")
        projection = mediaProjection
        mediaProjection.registerCallback(object : MediaProjection.Callback() {
            override fun onStop() {
                pushState("stopped", "")
                stopSelf()
            }
        }, Handler(Looper.getMainLooper()))

        val captureConfig = AudioPlaybackCaptureConfiguration.Builder(mediaProjection)
            .addMatchingUsage(AudioAttributes.USAGE_MEDIA)
            .addMatchingUsage(AudioAttributes.USAGE_GAME)
            .addMatchingUsage(AudioAttributes.USAGE_UNKNOWN)
            .build()
        var audioRecord: AudioRecord? = null
        var channels = 1
        // 有些设备只接受立体声采集；单声道失败时换立体声再试。
        for (candidate in intArrayOf(AudioFormat.CHANNEL_IN_STEREO, AudioFormat.CHANNEL_IN_MONO)) {
            val channelCount = if (candidate == AudioFormat.CHANNEL_IN_STEREO) 2 else 1
            val format = AudioFormat.Builder()
                .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                .setSampleRate(SAMPLE_RATE)
                .setChannelMask(candidate)
                .build()
            val minBuffer = AudioRecord.getMinBufferSize(SAMPLE_RATE, candidate, AudioFormat.ENCODING_PCM_16BIT)
            val candidateRecord = runCatching {
                AudioRecord.Builder()
                    .setAudioFormat(format)
                    .setAudioPlaybackCaptureConfig(captureConfig)
                    .setBufferSizeInBytes(maxOf(minBuffer * 2, FFT_SIZE * 4 * channelCount))
                    .build()
            }.getOrNull()
            if (candidateRecord != null && candidateRecord.state == AudioRecord.STATE_INITIALIZED) {
                audioRecord = candidateRecord
                channels = channelCount
                break
            }
            candidateRecord?.release()
        }
        val record = audioRecord ?: throw IllegalStateException("无法初始化系统音频采集")
        this.record = record
        runCatching { record.startRecording() }
            .onFailure { error ->
                record.release()
                this.record = null
                throw IllegalStateException("系统音频采集启动失败：${error.message}")
            }
        running = true
        channelCount = channels
        inputLabel = "系统音频"
        pushState("running", "正在分析系统音频")
        worker = Thread({ captureLoop(record) }, "folia-system-audio").apply {
            isDaemon = true
            start()
        }
    }

    private fun captureLoop(audioRecord: AudioRecord) {
        val samples = ShortArray(FFT_SIZE * channelCount)
        val re = DoubleArray(FFT_SIZE)
        val im = DoubleArray(FFT_SIZE)
        var lastPush = 0L
        val startedAt = System.currentTimeMillis()
        var peakSeen = 0
        var silenceReported = false
        while (running) {
            val read = audioRecord.read(samples, 0, samples.size)
            if (read <= 0) {
                Thread.sleep(10)
                continue
            }
            val frames = read / channelCount
            var localPeak = 0
            for (frame in 0 until frames) {
                val sample = samples[frame * channelCount]
                localPeak = maxOf(localPeak, kotlin.math.abs(sample.toInt()))
                val window = 0.5 - 0.5 * cos(2.0 * PI * frame / (frames - 1).coerceAtLeast(1))
                re[frame] = sample / 32768.0 * window
                im[frame] = 0.0
            }
            peakSeen = maxOf(peakSeen, localPeak)
            if (localPeak > 500) {
                if (silenceReported) {
                    silenceReported = false
                    pushState("running", "正在分析$inputLabel")
                }
                peakSeen = maxOf(peakSeen, localPeak)
            }
            for (index in frames until FFT_SIZE) {
                re[index] = 0.0
                im[index] = 0.0
            }
            fft(re, im)
            val now = System.currentTimeMillis()
            if (now - lastPush < 45) continue
            lastPush = now
            pushSpectrum(re, im)
            if (!silenceReported && now - startedAt > 8000 && peakSeen < 300) {
                silenceReported = true
                pushState("error", "$inputLabel 没有信号：请确认权限和音频来源")
            }
        }
    }

    private fun pushSpectrum(re: DoubleArray, im: DoubleArray) {
        val magnitudes = DoubleArray(FFT_SIZE / 2)
        for (index in 1 until magnitudes.size) {
            val magnitude = sqrt(re[index] * re[index] + im[index] * im[index]) / (FFT_SIZE / 4.0)
            magnitudes[index] = magnitude.coerceIn(0.0, 1.0)
        }
        val binHz = SAMPLE_RATE.toDouble() / FFT_SIZE
        fun energy(minHz: Double, maxHz: Double): Double {
            val start = maxOf(1, (minHz / binHz).toInt())
            val end = minOf(magnitudes.size - 1, (maxHz / binHz).toInt())
            if (end < start) return 0.0
            var sum = 0.0
            for (index in start..end) sum += magnitudes[index]
            return sum / (end - start + 1)
        }
        fun process(value: Double, boost: Double): Double = Math.pow(value, boost) * 255.0
        val bass = process(energy(20.0, 150.0), 1.8)
        val lowMid = process(energy(150.0, 400.0), 2.0)
        val mid = process(energy(400.0, 1200.0), 2.0)
        val vocal = process(energy(1000.0, 3500.0), 1.5)
        val treble = process(energy(3500.0, 12000.0), 2.0)
        val power = process((energy(20.0, 150.0) + energy(150.0, 400.0)) / 2.0, 3.0)

        val spectrum = JSONArray()
        val minBin = maxOf(2, (40.0 / binHz).toInt())
        val maxBin = minOf(magnitudes.size - 1, (16000.0 / binHz).toInt())
        for (index in 0 until 64) {
            val ratio = index / 63.0
            val from = (minBin * exp(ln(maxBin.toDouble() / minBin) * ratio)).toInt()
            val to = (minBin * exp(ln(maxBin.toDouble() / minBin) * ((index + 1) / 63.0))).toInt()
            var peak = 0.0
            for (bin in from..to.coerceAtMost(magnitudes.size - 1)) peak = maxOf(peak, magnitudes[bin])
            spectrum.put((255.0 * sqrt(peak)).toInt().coerceIn(0, 255))
        }

        val payload = JSONObject()
            .put("power", power)
            .put("bass", bass)
            .put("lowMid", lowMid)
            .put("mid", mid)
            .put("vocal", vocal)
            .put("treble", treble)
            .put("spectrum", spectrum)
            .toString()
        SystemAudioBus.pushSpectrum(payload)
    }

    private fun fft(re: DoubleArray, im: DoubleArray) {
        val n = re.size
        var j = 0
        for (index in 1 until n) {
            var bit = n shr 1
            while (j and bit != 0) {
                j = j xor bit
                bit = bit shr 1
            }
            j = j xor bit
            if (index < j) {
                val tr = re[index]; re[index] = re[j]; re[j] = tr
                val ti = im[index]; im[index] = im[j]; im[j] = ti
            }
        }
        var length = 2
        while (length <= n) {
            val angle = -2.0 * PI / length
            val wLengthRe = cos(angle)
            val wLengthIm = sin(angle)
            var offset = 0
            while (offset < n) {
                var wRe = 1.0
                var wIm = 0.0
                for (k in 0 until length / 2) {
                    val even = offset + k
                    val odd = even + length / 2
                    val oddRe = re[odd] * wRe - im[odd] * wIm
                    val oddIm = re[odd] * wIm + im[odd] * wRe
                    val evenRe = re[even]
                    val evenIm = im[even]
                    re[even] = evenRe + oddRe
                    im[even] = evenIm + oddIm
                    re[odd] = evenRe - oddRe
                    im[odd] = evenIm - oddIm
                    val nextRe = wRe * wLengthRe - wIm * wLengthIm
                    wIm = wRe * wLengthIm + wIm * wLengthRe
                    wRe = nextRe
                }
                offset += length
            }
            length = length shl 1
        }
    }

    private fun pushState(state: String, message: String) {
        SystemAudioBus.pushState(state, message)
    }

    override fun onDestroy() {
        running = false
        runCatching { worker?.join(300) }
        worker = null
        runCatching { record?.stop() }
        runCatching { record?.release() }
        record = null
        runCatching { projection?.stop() }
        projection = null
        pushState("stopped", "")
        super.onDestroy()
    }
}

/** 把系统音频结果和状态送到各 WebView。 */
object SystemAudioBus {
    fun pushSpectrum(json: String) {
        val quoted = JSONObject.quote(json)
        val code = "window.__foliaSpectrum&&window.__foliaSpectrum($quoted)"
        MainActivity.evaluateJsGlobal(code)
        OverlayService.evaluateJs(code)
        RemoteWindowService.evaluateJs(code)
        LockScreenActivity.evaluateJs(code)
    }

    fun pushState(state: String, message: String) {
        val code = "window.__foliaSystemAudioState&&window.__foliaSystemAudioState(" +
            "${JSONObject.quote(state)},${JSONObject.quote(message)})"
        MainActivity.evaluateJsGlobal(code)
        OverlayService.evaluateJs(code)
        RemoteWindowService.evaluateJs(code)
        LockScreenActivity.evaluateJs(code)
    }
}

package com.folialite.media

import android.content.Context
import android.os.Handler
import android.os.Looper
import org.json.JSONArray
import org.json.JSONObject

/**
 * 原生播放队列。
 *
 * 队列不能放在 WebView 里：主界面进后台后 WebView 会暂停，光靠 JS 记录会在后台切歌时丢状态。
 * 这里在 MediaRepo 每次换歌时记录，切歌命令和落点校验也在原生侧跑，界面只读快照。
 */
object PlaybackQueue {
    private const val MAX_ENTRIES = 500
    private const val STEP_GAP_MS = 100L
    private const val FINAL_WAIT_MS = 2000L
    private const val FILE_NAME = "playback_queue.json"

    private data class Entry(
        val key: String,
        val title: String,
        val artist: String,
        val album: String,
        val durationMs: Long,
        val packageName: String,
        val coverUrl: String?,
    )

    private val main = Handler(Looper.getMainLooper())
    private val entries = ArrayList<Entry>()
    private var cursor = 0
    private var jumpStreak = 0
    private var switching = false
    private var error = ""
    private var context: Context? = null
    private var initialized = false
    private var currentPackage = ""

    fun init(ctx: Context) {
        if (initialized) return
        initialized = true
        context = ctx.applicationContext
        currentPackage = MediaRepo.current?.packageName ?: ""
        load()
    }

    fun onTrackChanged(track: Track?, previousKey: String?) {
        if (track == null) return
        initIfNeeded()
        // 每个音乐 App 一条独立队列；切平台时先存旧的，再读新平台自己的文件。
        if (track.packageName != currentPackage) {
            persist()
            currentPackage = track.packageName
            load()
        }
        val oldCursor = cursor
        val found = entries.indexOfFirst { it.key == track.key }
        val length = entries.size
        val nextIndex = if (oldCursor + 1 < length) oldCursor + 1 else if (length > 1) 0 else -1
        val prevIndex = if (oldCursor > 0) oldCursor - 1 else if (length > 1) length - 1 else -1

        // 同一首歌的补封面/补时长不参与“切歌方向”判断。
        if (found >= 0 && found == oldCursor) {
            entries[found] = track.toEntry()
            persist()
            return
        }

        when {
            entries.isEmpty() -> {
                entries.add(track.toEntry())
                cursor = 0
                jumpStreak = 0
            }
            found >= 0 -> {
                entries[found] = track.toEntry()
                cursor = found
                if (found == nextIndex || found == prevIndex) {
                    jumpStreak = 0
                } else {
                    jumpStreak += 1
                    if (jumpStreak >= 3) {
                        resetTo(track)
                    } else {
                        while (entries.size > found + 1) entries.removeAt(entries.size - 1)
                        cursor = found
                    }
                }
            }
            previousKey != null && previousKey == track.key && oldCursor > 0 -> {
                entries.add(oldCursor, track.toEntry())
                cursor = oldCursor
                jumpStreak = 0
            }
            else -> {
                if (oldCursor < length - 1) jumpStreak += 1 else jumpStreak = 0
                while (entries.size > oldCursor + 1) entries.removeAt(entries.size - 1)
                entries.add(track.toEntry())
                cursor = entries.size - 1
                if (jumpStreak >= 3) resetTo(track)
            }
        }

        if (entries.size > MAX_ENTRIES) {
            val start = (cursor - MAX_ENTRIES + 1).coerceAtLeast(0)
            repeat(start) { entries.removeAt(0) }
            cursor -= start
        }
        persist()
    }

    fun snapshot(): JSONObject = JSONObject().apply {
        put("entries", JSONArray().apply {
            entries.forEach { entry ->
                put(JSONObject().apply {
                    put("key", entry.key)
                    put("title", entry.title)
                    put("artist", entry.artist)
                    put("album", entry.album)
                    put("duration", entry.durationMs)
                    put("packageName", entry.packageName)
                    // 只给当前附近的卡带封面，避免每 700ms 把整条队列的 base64 全推一遍。
                    if (entries.indexOf(entry) in (cursor - 20)..(cursor + 20)) {
                        entry.coverUrl?.let { put("cover", it) }
                    }
                })
            }
        })
        put("cursor", cursor)
        put("error", error)
    }

    /** 用户从队列里点一首：连续发 prev/next，最后只校验落点；失败按实际位置对齐。 */
    fun select(targetKey: String, onDone: (Boolean, String) -> Unit = { _, _ -> }) {
        if (switching) {
            onDone(false, "正在切换")
            return
        }
        val targetIndex = entries.indexOfFirst { it.key == targetKey }
        if (targetIndex < 0) {
            onDone(false, "目标不在队列里")
            return
        }
        val currentKey = MediaRepo.current?.key ?: ""
        val currentIndex = entries.indexOfFirst { it.key == currentKey }
        if (currentIndex < 0) {
            error = "当前歌不在队列里"
            onDone(false, error)
            return
        }
        if (currentIndex == targetIndex) {
            cursor = targetIndex
            onDone(true, "")
            return
        }

        switching = true
        error = ""
        val direction = if (targetIndex > currentIndex) "next" else "prev"
        val steps = kotlin.math.abs(targetIndex - currentIndex)
        sendSteps(direction, steps)
        val startDelay = steps * STEP_GAP_MS + 250L
        main.postDelayed({ validate(targetKey, direction, 0, onDone) }, startDelay)
    }

    private fun sendSteps(direction: String, count: Int) {
        for (index in 0 until count) {
            main.postDelayed({ MediaRepo.control(direction) }, index * STEP_GAP_MS)
        }
    }

    private fun validate(
        targetKey: String,
        direction: String,
        attempt: Int,
        onDone: (Boolean, String) -> Unit,
    ) {
        val deadline = System.currentTimeMillis() + FINAL_WAIT_MS
        pollTarget(targetKey, deadline, direction, attempt, onDone)
    }

    private fun pollTarget(
        targetKey: String,
        deadline: Long,
        direction: String,
        attempt: Int,
        onDone: (Boolean, String) -> Unit,
    ) {
        val actual = MediaRepo.current?.key ?: ""
        if (actual == targetKey) {
            val index = entries.indexOfFirst { it.key == actual }
            cursor = if (index >= 0) index else cursor
            switching = false
            persist()
            onDone(true, "")
            return
        }
        if (System.currentTimeMillis() < deadline) {
            main.postDelayed({ pollTarget(targetKey, deadline, direction, attempt, onDone) }, 120)
            return
        }

        // 第一次落点不对：按实际歌重新算剩余格数补切一次；第二次还不对就抛失败并重建。
        val actualIndex = entries.indexOfFirst { it.key == actual }
        if (actualIndex >= 0) cursor = actualIndex
        if (attempt == 0 && actualIndex >= 0) {
            val targetIndex = entries.indexOfFirst { it.key == targetKey }
            if (targetIndex >= 0 && targetIndex != actualIndex) {
                val nextDirection = if (targetIndex > actualIndex) "next" else "prev"
                val steps = kotlin.math.abs(targetIndex - actualIndex)
                sendSteps(nextDirection, steps)
                main.postDelayed({
                    validate(targetKey, nextDirection, 1, onDone)
                }, steps * STEP_GAP_MS + 250L)
                return
            }
        }

        switching = false
        error = "切换失败，已按实际播放位置对齐"
        val actualTrack = MediaRepo.current
        if (actualTrack != null) resetTo(actualTrack)
        persist()
        onDone(false, error)
    }

    private fun resetTo(track: Track) {
        entries.clear()
        entries.add(track.toEntry())
        cursor = 0
        jumpStreak = 0
    }

    private fun Track.toEntry() = Entry(
        key = key,
        title = title,
        artist = displayArtist,
        album = album,
        durationMs = durationMs,
        packageName = packageName,
        coverUrl = coverUrl,
    )

    private fun initIfNeeded() {
        if (!initialized) {
            // MediaRepo 一定在 App 启动时 init 过 context；这里只是兜底。
            initialized = true
        }
    }

    private fun queueFile(): String {
        val safe = currentPackage.ifBlank { "default" }.replace(Regex("[^A-Za-z0-9._-]"), "_")
        return "playback_queue_$safe.json"
    }

    private fun persist() {
        val ctx = context ?: return
        try {
            ctx.openFileOutput(queueFile(), Context.MODE_PRIVATE).use { it.write(snapshot().toString().toByteArray()) }
        } catch (_: Exception) {
        }
    }

    private fun load() {
        val ctx = context ?: return
        try {
            val text = ctx.openFileInput(queueFile()).bufferedReader().use { it.readText() }
            val json = JSONObject(text)
            val array = json.optJSONArray("entries") ?: return
            entries.clear()
            for (index in 0 until array.length()) {
                val item = array.optJSONObject(index) ?: continue
                entries.add(Entry(
                    key = item.optString("key"),
                    title = item.optString("title"),
                    artist = item.optString("artist"),
                    album = item.optString("album"),
                    durationMs = item.optLong("duration"),
                    packageName = item.optString("packageName"),
                    coverUrl = item.optString("cover").ifBlank { null },
                ))
            }
            cursor = json.optInt("cursor", 0).coerceIn(0, (entries.size - 1).coerceAtLeast(0))
        } catch (_: Exception) {
        }
    }
}

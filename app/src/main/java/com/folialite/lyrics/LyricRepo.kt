package com.folialite.lyrics

import android.content.Context
import com.folialite.Prefs
import com.folialite.media.MediaRepo
import com.folialite.media.Track
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArraySet
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger
import kotlin.math.abs

/**
 * 歌词匹配中枢：换歌触发自动匹配（会话内三种格式优先，其次在线平台），
 * 手动匹配的结果按歌曲记住；解析与缓存都在原生侧。
 */
object LyricRepo {
    private val pool = Executors.newFixedThreadPool(3)
    private val listeners = CopyOnWriteArraySet<() -> Unit>()
    private var appContext: Context? = null
    private var trackListener: (() -> Unit)? = null

    @Volatile var doc: LyricDoc? = null
        private set
    @Volatile var revision: Int = 0
        private set
    @Volatile var status: String = "等待播放"
        private set
    @Volatile var manual: Boolean = false
        private set
    @Volatile var matchedKey: String = ""
        private set
    @Volatile var matching: Boolean = false
        private set
    @Volatile var currentTrack: Track? = null
        private set

    private val candidateCache = HashMap<String, LyricCandidate>()
    private val cacheLock = Any()
    // 匹配窗口右侧预览：按候选 id 异步取一份歌词，不改变当前播放的歌词。
    private val previewSeq = AtomicInteger(1)
    private val previewResults = ConcurrentHashMap<Int, String>()
    private val previewCache = HashMap<String, String>()

    fun start(context: Context) {
        appContext = context.applicationContext
        if (trackListener != null) return
        val listener = {
            val track = MediaRepo.current
            if (track == null) {
                currentTrack = null
                if (doc != null) clear("等待播放")
            } else {
                currentTrack = track
                if (track.key != matchedKey) {
                    matchAuto(track)
                }
            }
        }
        trackListener = listener
        MediaRepo.addListener(listener)
    }

    fun addListener(listener: () -> Unit) {
        listeners.add(listener)
        listener()
    }

    fun removeListener(listener: () -> Unit) {
        listeners.remove(listener)
    }

    private fun notifyListeners() {
        listeners.forEach { runCatching { it() } }
    }

    private fun clear(reason: String) {
        doc = null
        manual = false
        status = reason
        matchedKey = ""
        revision++
        notifyListeners()
    }

    private fun matchAuto(track: Track) {
        val ctx = appContext ?: return
        matchedKey = track.key
        val saved = manualFor(track.key)
        if (saved != null) {
            manual = true
            status = "匹配中…"
            notifyListeners()
            pool.execute {
                val candidate = saved
                val result = fetchCandidate(ctx, candidate)
                if (result != null) {
                    setDoc(ctx, result, track.key, true)
                } else {
                    // 离线时手动匹配的候选抓不到：先用手动匹配写过的那份磁盘缓存。
                    val cached = readCache(ctx, track.key)
                    if (cached != null) {
                        setDoc(ctx, cached, track.key, true)
                    } else {
                        clearManual(ctx)
                        autoSearch(track)
                    }
                }
            }
            return
        }
        autoSearch(track)
    }

    private fun autoSearch(track: Track) {
        val ctx = appContext ?: return
        manual = false
        matching = true
        status = "匹配中…"
        doc = null
        revision++
        notifyListeners()
        pool.execute {
            // 1. 本地缓存：逐字的直接用；逐行的先留着，继续找有没有逐字的在线歌词。
            var fallback: LyricDoc? = null
            readCache(ctx, track.key)?.let { cached ->
                if (cached.wordLevel) {
                    setDoc(ctx, cached, track.key, false)
                    return@execute
                }
                fallback = cached
            }
            // 3. 在线平台：用时长的先试；先拿到的逐字歌词直接胜出，逐行的留作兜底。
            val query = "${track.title} ${track.artist}".trim()
            val results = ArrayList<LyricCandidate>()
            val tasks = listOf<OnlineLyricSource>(NeteaseSource(), QqSource(), KugouSource()).map { source ->
                Thread {
                    runCatching {
                        val found = source.search(query, track.durationMs)
                        synchronized(results) { results.addAll(found) }
                    }
                }.also { it.start() }
            }
            tasks.forEach { it.join(20000) }
            if (results.isEmpty()) {
                // 离线时在线搜索全失败：磁盘里哪怕只有逐行缓存也要用，不能直接当没找到。
                val cached = fallback
                if (cached != null) {
                    setDoc(ctx, cached, track.key, false)
                    return@execute
                }
                status = "未找到歌词"
                matching = false
                revision++
                notifyListeners()
                return@execute
            }
            // 每个来源各取最像的两首：原版是按来源顺序找逐字歌词，不能只按全局分数截前 8，
            // 否则酷狗的 KRC 逐字结果可能因为分数靠后根本没机会被取到。
            val sourceOrder = listOf("网易云音乐", "QQ 音乐", "酷狗音乐")
            val grouped = results.filter { it.title.isNotBlank() }.groupBy { it.source }
            val orderedSources = sourceOrder.filter { grouped.containsKey(it) } +
                grouped.keys.filter { it !in sourceOrder }
            val ranked = orderedSources.flatMap { source ->
                (grouped[source] ?: emptyList())
                    .sortedWith(
                        compareByDescending<LyricCandidate> { it.wordLevel }
                            .thenBy { candidateScore(it, track) },
                    )
                    .take(2)
            }
            for (candidate in ranked) {
                val result = fetchCandidate(ctx, candidate)
                if (result == null || result.lines.size < 2) continue
                if (result.wordLevel) {
                    setDoc(ctx, result, track.key, false)
                    return@execute
                }
                if (fallback == null) fallback = result
            }
            val picked = fallback
            if (picked != null) {
                setDoc(ctx, picked, track.key, false)
                return@execute
            }
            status = "未找到歌词"
            matching = false
            revision++
            notifyListeners()
        }
    }

    private fun candidateScore(candidate: LyricCandidate, track: Track): Int {
        val title = normalize(candidate.title)
        val needle = normalize(track.title)
        var score = when {
            title == needle -> 0
            title.contains(needle) || needle.contains(title) -> 40
            else -> 120
        }
        val artist = normalize(candidate.artist)
        val artistNeedle = normalize(track.artist)
        if (artistNeedle.isNotBlank() && artist.contains(artistNeedle)) score -= 20
        if (track.durationMs > 0 && candidate.durationMs > 0) {
            score += (abs(track.durationMs - candidate.durationMs) / 1000).toInt().coerceAtMost(120)
        }
        return score
    }

    private fun normalize(value: String) = value.lowercase()
        .replace(Regex("[（(\\[].*?[)）\\]]"), "")
        .replace(Regex("[\\s·・\\-—_/]"), "")

    private fun fetchCandidate(ctx: Context, candidate: LyricCandidate): LyricDoc? {
        val primary = runCatching {
            when {
                candidate.id.startsWith("netease:") -> NeteaseSource().fetch(candidate)
                candidate.id.startsWith("qq:") -> QqSource().fetch(candidate)
                candidate.id.startsWith("kugou:") -> KugouSource().fetch(candidate)
                else -> null
            }
        }.getOrNull()
        if (primary?.wordLevel == true) return primary
        // 平台只给逐行时，用 AMLL DB 的 TTML 补一份逐字；没有就用平台自己的。
        val amll = runCatching { AmllSource.fetch(candidate) }.getOrNull()
        if (amll?.wordLevel == true) return amll
        return primary ?: amll
    }

    private fun setDoc(
        ctx: Context,
        result: LyricDoc,
        trackKey: String,
        manualMatch: Boolean,
    ) {
        // 手动匹配是用户明确选的，不让自动结果覆盖。
        if (!manualMatch && manual) return
        doc = result
        manual = manualMatch
        matching = false
        status = buildString {
            append(result.source)
            if (result.wordLevel) append(" · 逐字")
        }
        revision++
        writeCache(ctx, trackKey, result)
        notifyListeners()
    }

    // ---------- 手动匹配 ----------

    fun search(context: Context, query: String): List<LyricCandidate> {
        val ctx = context.applicationContext
        val results = ArrayList<LyricCandidate>()
        val duration = MediaRepo.current?.durationMs ?: 0
        val tasks = listOf<OnlineLyricSource>(NeteaseSource(), QqSource(), KugouSource()).map { source ->
            Thread {
                runCatching {
                    val found = source.search(query.ifBlank {
                        val track = MediaRepo.current
                        if (track == null) "" else "${track.title} ${track.artist}"
                    }, duration)
                    synchronized(results) { results.addAll(found) }
                }
            }.also { it.start() }
        }
        tasks.forEach { it.join(15000) }
        synchronized(candidateCache) {
            results.forEach { candidateCache[it.id] = it }
        }
        return results
    }

    /**
     * 匹配窗口的歌词预览：按候选 id 异步取一份，不写进当前播放的歌词。
     * 返回 token，页面轮询 pollPreview 直到拿到 JSON。
     */
    fun startPreview(candidateId: String): Int {
        val token = previewSeq.getAndIncrement()
        val cached = synchronized(previewCache) { previewCache[candidateId] }
        if (cached != null) {
            previewResults[token] = cached
            return token
        }
        previewResults[token] = ""
        val ctx = appContext ?: return token
        pool.execute {
            val candidate = synchronized(candidateCache) { candidateCache[candidateId] }
            val doc = if (candidate != null) fetchCandidate(ctx, candidate) else null
            val json = doc?.let { previewJson(it) } ?: ""
            if (json.isNotEmpty()) {
                synchronized(previewCache) { previewCache[candidateId] = json }
            }
            previewResults[token] = json
        }
        return token
    }

    fun pollPreview(token: Int): String {
        val value = previewResults[token] ?: ""
        if (value.isNotEmpty()) previewResults.remove(token)
        return value
    }

    private fun previewJson(doc: LyricDoc): String = JSONObject().apply {
        put("wordLevel", doc.wordLevel)
        put("lines", linesToJson(doc.lines))
    }.toString()

    fun applyCandidate(context: Context, candidateId: String): Boolean {
        val ctx = context.applicationContext
        val candidate = synchronized(candidateCache) { candidateCache[candidateId] } ?: return false
        val track = MediaRepo.current ?: return false
        manual = true
        matching = true
        status = "匹配中…"
        notifyListeners()
        pool.execute {
            val result = fetchCandidate(ctx, candidate)
            if (result == null) {
                status = "该来源没有歌词"
                matching = false
                revision++
                notifyListeners()
                return@execute
            }
            saveManual(track.key, candidate)
            matchedKey = track.key
            setDoc(ctx, result, track.key, true)
        }
        return true
    }

    fun clearManual(context: Context) {
        val ctx = context.applicationContext
        val track = MediaRepo.current
        if (track != null) {
            removeManual(track.key)
            // 手动匹配的歌词已经写进磁盘缓存；清掉手动选择时也把那份缓存删掉，
            // 否则 autoSearch 读缓存又把刚清掉的手动结果装回来。
            runCatching { cacheFile(track.key).delete() }
        }
        doc = null
        manual = false
        matchedKey = ""
        revision++
        notifyListeners()
        if (track != null) matchAuto(track)
    }

    fun cacheSizeBytes(): Long = runCatching {
        cacheDir().listFiles()?.filter { it.isFile }?.sumOf { it.length() } ?: 0L
    }.getOrDefault(0L)

    fun cacheFileCount(): Int = runCatching {
        cacheDir().listFiles()?.count { it.isFile } ?: 0
    }.getOrDefault(0)

    fun clearCache() {
        runCatching { cacheDir().listFiles()?.forEach { it.delete() } }
    }

    private fun cacheDir(): File {
        val ctx = appContext ?: return File("")
        return File(ctx.filesDir, "lyrics").apply { mkdirs() }
    }

    private fun manualStore(): JSONObject {
        val raw = Prefs.manualMatch ?: return JSONObject()
        return runCatching { JSONObject(raw) }.getOrDefault(JSONObject())
    }

    private fun saveManual(trackKey: String, candidate: LyricCandidate) {
        val store = manualStore()
        store.put(
            trackKey,
            JSONObject().apply {
                put("id", candidate.id)
                put("source", candidate.source)
                put("title", candidate.title)
                put("artist", candidate.artist)
                put("album", candidate.album)
                put("durationMs", candidate.durationMs)
                put("extra", candidate.extra)
            },
        )
        Prefs.manualMatch = store.toString()
    }

    private fun removeManual(trackKey: String) {
        val store = manualStore()
        store.remove(trackKey)
        Prefs.manualMatch = store.toString()
    }

    private fun manualFor(trackKey: String): LyricCandidate? {
        val entry = manualStore().optJSONObject(trackKey) ?: return null
        return LyricCandidate(
            id = entry.optString("id"),
            source = entry.optString("source"),
            title = entry.optString("title"),
            artist = entry.optString("artist"),
            album = entry.optString("album"),
            durationMs = entry.optLong("durationMs"),
            extra = entry.optString("extra"),
        )
    }

    // ---------- 缓存 ----------

    private fun cacheFile(trackKey: String): File {
        val dir = File(appContext!!.filesDir, "lyrics").apply { mkdirs() }
        val digest = MessageDigest.getInstance("MD5").digest(trackKey.toByteArray())
            .joinToString("") { "%02x".format(it) }
        return File(dir, "$digest.json")
    }

    private fun writeCache(ctx: Context, trackKey: String, result: LyricDoc) {
        runCatching {
            val json = JSONObject().apply {
                put("source", result.source)
                put("title", result.title)
                put("artist", result.artist)
                put("lines", linesToJson(result.lines))
            }
            cacheFile(trackKey).writeText(json.toString())
        }
    }

    private fun readCache(ctx: Context, trackKey: String): LyricDoc? = runCatching {
        val file = cacheFile(trackKey)
        if (!file.exists()) return null
        val json = JSONObject(file.readText())
        LyricDoc(
            json.optString("source"),
            json.optString("title"),
            json.optString("artist"),
            linesFromJson(json.optJSONArray("lines")),
        )
    }.getOrNull()

    // ---------- 序列化 ----------

    fun linesToJson(lines: List<LyricLine>): JSONArray {
        val array = JSONArray()
        lines.forEach { line ->
            array.put(
                JSONObject().apply {
                    put("s", line.startMs)
                    put("e", line.endMs)
                    put("t", line.text)
                    line.translation?.let { put("tr", it) }
                    line.romanization?.let { put("ro", it) }
                    if (line.words.size > 1) {
                        put(
                            "w",
                            JSONArray().apply {
                                line.words.forEach { word ->
                                    put(
                                        JSONObject().apply {
                                            put("t", word.text)
                                            put("s", word.startMs)
                                            put("e", word.endMs)
                                        },
                                    )
                                }
                            },
                        )
                    }
                },
            )
        }
        return array
    }

    private fun linesFromJson(array: JSONArray?): List<LyricLine> {
        if (array == null) return emptyList()
        val lines = ArrayList<LyricLine>()
        for (index in 0 until array.length()) {
            val item = array.optJSONObject(index) ?: continue
            val wordsArray = item.optJSONArray("w")
            val words = ArrayList<LyricWord>()
            if (wordsArray != null) {
                for (wordIndex in 0 until wordsArray.length()) {
                    val word = wordsArray.optJSONObject(wordIndex) ?: continue
                    words.add(
                        LyricWord(
                            word.optString("t"),
                            word.optLong("s"),
                            word.optLong("e"),
                        ),
                    )
                }
            }
            lines.add(
                LyricLine(
                    text = item.optString("t"),
                    startMs = item.optLong("s"),
                    endMs = item.optLong("e"),
                    translation = item.optString("tr").takeIf { it.isNotBlank() },
                    romanization = item.optString("ro").takeIf { it.isNotBlank() },
                    words = words,
                ),
            )
        }
        return lines
    }

    fun hasLyrics(): Boolean = doc?.lines?.isNotEmpty() == true

    fun docJson(): String {
        val currentDoc = doc
        return JSONObject().apply {
            put("rev", revision)
            put("source", status)
            put("manual", manual)
            put("cacheSize", cacheSizeBytes())
            put("cacheCount", cacheFileCount())
            put("matching", matching)
            put("offset", Prefs.lyricOffsetMs)
            put("wordLevel", currentDoc?.wordLevel ?: false)
            put("lines", if (currentDoc == null) JSONArray() else linesToJson(currentDoc.lines))
        }.toString()
    }

    fun hasLyricAt(positionMs: Long): Boolean {
        val currentDoc = doc ?: return false
        return currentDoc.lines.isNotEmpty() && positionMs <= currentDoc.endMs + 5000
    }
}

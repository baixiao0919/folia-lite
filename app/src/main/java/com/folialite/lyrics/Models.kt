package com.folialite.lyrics

data class LyricWord(
    val text: String,
    val startMs: Long,
    val endMs: Long,
)

data class LyricLine(
    val text: String,
    val startMs: Long,
    val endMs: Long,
    val translation: String? = null,
    val romanization: String? = null,
    val words: List<LyricWord> = emptyList(),
)

data class LyricDoc(
    val source: String,
    val title: String = "",
    val artist: String = "",
    val lines: List<LyricLine>,
) {
    val wordLevel: Boolean get() = lines.any { it.words.size > 1 }
    val endMs: Long get() = lines.lastOrNull()?.endMs ?: 0L
}

data class LyricCandidate(
    /** 本地/会话来源没有 id，用 source + 下标。 */
    val id: String,
    val source: String,
    val title: String,
    val artist: String,
    val album: String = "",
    val durationMs: Long = 0,
    val wordLevel: Boolean = false,
    val extra: String = "",
)

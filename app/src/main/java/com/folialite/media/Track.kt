package com.folialite.media

import android.net.Uri

data class Track(
    val key: String,
    val title: String,
    val artist: String,
    val album: String,
    val durationMs: Long,
    val coverUrl: String?,
    val packageName: String,
) {
    val displayArtist: String
        get() = artist.ifBlank { album.ifBlank { "未知歌手" } }
}

data class MediaExtras(
    val metadata: android.os.Bundle?,
    val rawLyricKeys: List<String>,
    val uri: Uri?,
)

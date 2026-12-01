package com.folialite

import org.json.JSONArray
import kotlin.random.Random

/**
 * The per-song random lyric style is decided here, once, and cached in SharedPreferences.
 * The player, overlay and lockscreen each ask the same native store for the same song, so they
 * cannot roll three different styles.
 */
object RandomVisualizerStore {
    @Synchronized
    fun choose(songKey: String, modesJson: String, current: String): String {
        val modes = runCatching {
            val array = JSONArray(modesJson)
            (0 until array.length())
                .mapNotNull { index -> array.optString(index).takeIf { it.isNotBlank() } }
                .distinct()
        }.getOrDefault(emptyList())
        if (modes.isEmpty()) return current

        val signature = "$songKey|${modes.sorted().joinToString(",")}"
        val cached = Prefs.randomVisualizerMode
        if (Prefs.randomVisualizerSignature == signature && cached != null && modes.contains(cached)) {
            return cached
        }

        val alternatives = if (modes.size > 1) modes.filter { it != current } else modes
        val pool = alternatives.ifEmpty { modes }
        val picked = pool[Random.nextInt(pool.size)]
        Prefs.randomVisualizerSong = songKey
        Prefs.randomVisualizerMode = picked
        Prefs.randomVisualizerSignature = signature
        return picked
    }
}

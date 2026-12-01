package com.folialite

import com.folialite.util.Http
import org.json.JSONObject
import java.io.File

/** Mod market HTTP calls are made in Kotlin so the WebView never talks to the market directly. */
object ModMarketClient {
    const val ORIGIN = "https://folium-compound.cielaniska.top"

    fun catalog(context: android.content.Context): String {
        val cache = File(context.filesDir, "mod-market/catalog.json")
        val cached = runCatching { if (cache.exists()) cache.readText() else "" }.getOrDefault("")
        val body = Http.get("$ORIGIN/catalog.json", mapOf("Accept" to "application/json")) ?: cached
        if (body.isNotBlank() && body != cached) {
            runCatching {
                cache.parentFile?.mkdirs()
                cache.writeText(body)
            }
        }
        return JSONObject().apply {
            put("ok", body.isNotBlank())
            put("body", body)
        }.toString()
    }

    fun readme(context: android.content.Context, url: String): String {
        val safe = url.trim()
        if (!safe.startsWith("$ORIGIN/readmes/") || safe.contains("..")) {
            return JSONObject().put("ok", false).put("error", "invalid-readme").toString()
        }
        val file = File(context.filesDir, "mod-market/readme-${safe.hashCode()}.md")
        val cached = runCatching { if (file.exists()) file.readText() else "" }.getOrDefault("")
        val body = Http.get(safe) ?: cached
        if (body.isNotBlank() && body != cached) {
            runCatching {
                file.parentFile?.mkdirs()
                file.writeText(body)
            }
        }
        return JSONObject().apply {
            put("ok", body.isNotBlank())
            put("body", body)
        }.toString()
    }
}

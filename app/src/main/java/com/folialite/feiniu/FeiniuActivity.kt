package com.folialite.feiniu

import android.annotation.SuppressLint
import android.os.Bundle
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import androidx.appcompat.app.AppCompatActivity
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewClientCompat
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.Executors

/**
 * 飞牛账号页：一个本地网页（assets/feiniu/index.html）+ 原生接口。
 *
 * 为什么做成网页而不是原生布局：这个工程的界面本来就全是网页，原生这边没有一套现成的
 * 按钮 / 列表样式可复用；把登录、歌单、曲目做成一个自包含页面，既不用动 web 目录（那里的构建
 * 依赖私有仓库 folia-major），又能和主界面观感一致。
 */
class FeiniuActivity : AppCompatActivity() {
    private lateinit var web: WebView
    private val io = Executors.newSingleThreadExecutor()

    private val assetLoader by lazy {
        WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        web = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false
            settings.mediaPlaybackRequiresUserGesture = false
            setBackgroundColor(0xFF0B0B0F.toInt())
            addJavascriptInterface(Bridge(), "FeiniuBridge")
            webViewClient = object : WebViewClientCompat() {
                override fun shouldInterceptRequest(
                    view: WebView,
                    request: WebResourceRequest,
                ): WebResourceResponse? = assetLoader.shouldInterceptRequest(request.url)
                    ?: super.shouldInterceptRequest(view, request)
            }
            loadUrl("https://appassets.androidplatform.net/assets/feiniu/index.html")
        }
        setContentView(web)
    }

    override fun onDestroy() {
        runCatching { web.destroy() }
        io.shutdownNow()
        super.onDestroy()
    }

    /** 往页面推一条事件：window.__feiniuEvent(type, payloadJsonString)。 */
    private fun emit(type: String, payload: String) {
        runOnUiThread {
            val script = "window.__feiniuEvent && window.__feiniuEvent(" +
                JSONObject.quote(type) + ", " + JSONObject.quote(payload) + ")"
            runCatching { web.evaluateJavascript(script, null) }
        }
    }

    private fun errorJson(message: String): String =
        JSONObject().put("ok", false).put("message", message).toString()

    inner class Bridge {
        @JavascriptInterface
        fun state(): String = JSONObject().apply {
            put("server", FeiniuStore.server)
            put("loggedIn", FeiniuStore.loggedIn)
            put("nickname", FeiniuStore.nickname)
        }.toString()

        @JavascriptInterface
        fun login(server: String, username: String, password: String) {
            io.execute {
                try {
                    val token = FeiniuApi.login(server, username, password)
                    emit(
                        "login",
                        JSONObject().put("ok", true)
                            .put("server", FeiniuStore.server)
                            .put("nickname", FeiniuStore.nickname)
                            .put("token", token.take(6) + "…")
                            .toString(),
                    )
                } catch (e: Exception) {
                    emit("login", errorJson(e.message ?: "登录失败"))
                }
            }
        }

        @JavascriptInterface
        fun playlists() {
            io.execute {
                try {
                    val list = FeiniuApi.playlists()
                    val array = JSONArray()
                    list.forEach { playlist ->
                        array.put(
                            JSONObject().apply {
                                put("id", playlist.id)
                                put("name", playlist.name)
                                put("trackCount", playlist.trackCount)
                                put("cover", FeiniuApi.coverUrl(playlist.coverId, 240))
                            },
                        )
                    }
                    emit("playlists", JSONObject().put("ok", true).put("items", array).toString())
                } catch (e: Exception) {
                    emit("playlists", errorJson(e.message ?: "取歌单失败"))
                }
            }
        }

        @JavascriptInterface
        fun tracks(playlistId: String) {
            io.execute {
                try {
                    val list = loadTracks(playlistId)
                    val array = JSONArray()
                    list.forEachIndexed { index, track ->
                        array.put(
                            JSONObject().apply {
                                put("index", index)
                                put("guid", track.guid)
                                put("title", track.title)
                                put("artist", track.artist)
                                put("album", track.album)
                                put("duration", track.durationMs)
                                put("unavailable", track.unavailable)
                                put("cover", FeiniuApi.coverUrl(track.coverId, 240))
                            },
                        )
                    }
                    emit(
                        "tracks",
                        JSONObject().put("ok", true)
                            .put("playlistId", playlistId)
                            .put("items", array)
                            .toString(),
                    )
                } catch (e: Exception) {
                    emit("tracks", errorJson(e.message ?: "取曲目失败"))
                }
            }
        }

        /** 点某一首：整张歌单进队列，从这首开始放。 */
        @JavascriptInterface
        fun play(playlistId: String, index: Int) {
            io.execute {
                try {
                    val list = loadTracks(playlistId)
                    runOnUiThread {
                        FeiniuPlayer.play(this@FeiniuActivity, list, index)
                        emit("playing", JSONObject().put("ok", true).put("index", index).toString())
                    }
                } catch (e: Exception) {
                    emit("playing", errorJson(e.message ?: "播放失败"))
                }
            }
        }

        @JavascriptInterface
        fun logout() {
            FeiniuStore.clearSession()
            emit("logout", JSONObject().put("ok", true).toString())
        }

        @JavascriptInterface
        fun close() {
            runOnUiThread { finish() }
        }
    }

    private fun loadTracks(playlistId: String): List<FeiniuApi.Track> =
        if (playlistId == "all-tracks") FeiniuApi.allTracks() else FeiniuApi.playlistTracks(playlistId)
}
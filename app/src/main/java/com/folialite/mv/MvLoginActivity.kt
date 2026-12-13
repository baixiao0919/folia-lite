package com.folialite.mv

import android.annotation.SuppressLint
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity

/** 官方登录页套壳：扫完码自动抓 Cookie，抓不到就点「完成」。 */
class MvLoginActivity : AppCompatActivity() {

    companion object {
        const val EXTRA_PLATFORM = "platform"

        fun intent(context: android.content.Context, platform: String): android.content.Intent =
            android.content.Intent(context, MvLoginActivity::class.java)
                .putExtra(EXTRA_PLATFORM, platform)
    }

    private lateinit var platform: String
    private var web: WebView? = null
    private val handler = Handler(Looper.getMainLooper())
    private var done = false

    private val poll = object : Runnable {
        override fun run() {
            if (done) return
            if (MvLogin.capture(this@MvLoginActivity, platform)) {
                finishWith(true)
                return
            }
            handler.postDelayed(this, 1500)
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        platform = intent.getStringExtra(EXTRA_PLATFORM) ?: MvLogin.BILI

        val root = FrameLayout(this).apply { setBackgroundColor(Color.BLACK) }
        val view = WebView(this)
        with(view.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            loadWithOverviewMode = true
            useWideViewPort = true
            mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
            userAgentString = userAgentString.replace("; wv", "")
        }
        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(view, true)
        view.webViewClient = object : WebViewClient() {
            override fun onPageFinished(v: WebView?, url: String?) {
                super.onPageFinished(v, url)
                MvLogin.capture(this@MvLoginActivity, platform)
            }
        }
        root.addView(view, FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT,
        ))

        val bar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(12), dp(8), dp(8), dp(8))
            setBackgroundColor(Color.parseColor("#CC000000"))
        }
        val title = TextView(this).apply {
            text = if (platform == MvLogin.BILI) "登录 B 站（扫码或账号）" else "登录 QQ 音乐（扫码或账号）"
            setTextColor(Color.WHITE)
            textSize = 13f
        }
        bar.addView(title, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        val doneBtn = TextView(this).apply {
            text = "完成"
            setTextColor(Color.WHITE)
            textSize = 13f
            gravity = Gravity.CENTER
            setPadding(dp(14), dp(6), dp(14), dp(6))
            background = GradientDrawable().apply {
                cornerRadius = dp(16).toFloat()
                setColor(Color.parseColor("#0EA5E9"))
            }
            setOnClickListener {
                if (MvLogin.capture(this@MvLoginActivity, platform)) {
                    finishWith(true)
                } else {
                    Toast.makeText(this@MvLoginActivity, "还没检测到登录，请先扫码并确认", Toast.LENGTH_SHORT).show()
                }
            }
        }
        bar.addView(doneBtn)
        val close = TextView(this).apply {
            text = "关闭"
            setTextColor(Color.parseColor("#DDDDDD"))
            textSize = 13f
            gravity = Gravity.CENTER
            setPadding(dp(12), dp(6), dp(6), dp(6))
            setOnClickListener { finishWith(false) }
        }
        bar.addView(close)

        root.addView(bar, FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT,
        ).apply { gravity = Gravity.TOP })

        setContentView(root)
        web = view

        val url = if (platform == MvLogin.BILI) {
            "https://passport.bilibili.com/login"
        } else {
            "https://y.qq.com/portal/profile.html"
        }
        view.loadUrl(url)
        handler.postDelayed(poll, 2000)
    }

    private fun finishWith(success: Boolean) {
        if (done) return
        done = true
        handler.removeCallbacksAndMessages(null)
        if (success) Toast.makeText(this, "登录成功，高清画质已解锁", Toast.LENGTH_SHORT).show()
        setResult(if (success) RESULT_OK else RESULT_CANCELED)
        finish()
    }

    override fun onDestroy() {
        done = true
        handler.removeCallbacksAndMessages(null)
        runCatching {
            web?.stopLoading()
            web?.destroy()
        }
        web = null
        super.onDestroy()
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()
}

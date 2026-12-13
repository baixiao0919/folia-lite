package com.folialite.mv

import android.content.Context
import android.webkit.CookieManager

/**
 * B 站 / QQ 音乐的登录态：不自己造扫码协议，直接开一个登录网页，
 * 用户在里面扫码，登录完把 WebView 的 Cookie 抄下来给播放器用。
 * 这样二维码、验证码、风控全交给官方页面，省得跟着改接口。
 */
object MvLogin {
    const val BILI = "bilibili"
    const val QQ = "qq"

    private const val PREFS = "mv_login"
    private const val KEY_BILI = "bili_cookie"
    private const val KEY_QQ = "qq_cookie"

    @Volatile private var bili: String = ""
    @Volatile private var qq: String = ""
    @Volatile private var loaded = false

    fun load(context: Context) {
        if (loaded) return
        val sp = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        bili = sp.getString(KEY_BILI, "").orEmpty()
        qq = sp.getString(KEY_QQ, "").orEmpty()
        loaded = true
    }

    fun biliCookie(): String { return bili }

    fun qqCookie(): String { return qq }

    fun loggedIn(platform: String): Boolean = when (platform) {
        BILI -> bili.contains("SESSDATA=")
        QQ -> qq.contains("qqmusic_key=") || qq.contains("uin=")
        else -> false
    }

    fun clear(context: Context, platform: String) {
        val sp = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        when (platform) {
            BILI -> { bili = ""; sp.edit().remove(KEY_BILI).apply() }
            QQ -> { qq = ""; sp.edit().remove(KEY_QQ).apply() }
        }
    }

    private val BILI_DOMAINS = listOf(
        "https://www.bilibili.com",
        "https://passport.bilibili.com",
        "https://api.bilibili.com",
        "https://m.bilibili.com",
    )

    private val QQ_DOMAINS = listOf(
        "https://y.qq.com",
        "https://u.y.qq.com",
        "https://c.y.qq.com",
        "https://music.qq.com",
    )

    /** 从 CookieManager 把能用的 cookie 抄出来；关键字段齐了才落盘，返回是否成功。 */
    fun capture(context: Context, platform: String): Boolean {
        load(context)
        val domains = if (platform == BILI) BILI_DOMAINS else QQ_DOMAINS
        val bag = LinkedHashMap<String, String>()
        domains.forEach { domain ->
            val raw = runCatching { CookieManager.getInstance().getCookie(domain) }.getOrNull().orEmpty()
            raw.split(';').forEach { pair ->
                val text = pair.trim()
                val eq = text.indexOf('=')
                if (eq <= 0) return@forEach
                val name = text.substring(0, eq).trim()
                val value = text.substring(eq + 1).trim()
                if (name.isEmpty() || value.isEmpty()) return@forEach
                // 后到的同名字段覆盖前面的，域名越靠后越接近真实登录态
                bag[name] = value
            }
        }
        val cookie = bag.entries.joinToString("; ") { "${it.key}=${it.value}" }
        val ok = if (platform == BILI) {
            bag.containsKey("SESSDATA")
        } else {
            bag.containsKey("qqmusic_key") || bag.containsKey("uin") || bag.containsKey("p_uin")
        }
        if (!ok) return false
        val sp = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        if (platform == BILI) {
            bili = cookie
            sp.edit().putString(KEY_BILI, cookie).apply()
        } else {
            // QQ 音乐接口认 qqmusic_key；老登录态里可能只有 p_skey，拿它兜底
            val key = bag["qqmusic_key"] ?: bag["p_skey"] ?: ""
            val uin = bag["uin"] ?: bag["p_uin"] ?: ""
            val built = buildString {
                if (uin.isNotBlank()) append("uin=").append(uin).append("; ")
                if (key.isNotBlank()) append("qqmusic_key=").append(key)
            }.trim().trimEnd(';').trim()
            qq = if (built.isNotBlank()) built else cookie
            sp.edit().putString(KEY_QQ, qq).apply()
        }
        return true
    }
}

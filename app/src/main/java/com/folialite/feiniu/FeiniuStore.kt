package com.folialite.feiniu

import com.folialite.Prefs

/** 飞牛的登录态与地址。账号只存在本机，跟 Lite 其它偏好一个文件。 */
object FeiniuStore {
    private const val KEY_SERVER = "feiniu_server"
    private const val KEY_TOKEN = "feiniu_token"
    private const val KEY_USER = "feiniu_nickname"

    var server: String
        get() = Prefs.sp.getString(KEY_SERVER, "") ?: ""
        set(value) = Prefs.sp.edit().putString(KEY_SERVER, value).apply()

    var token: String
        get() = Prefs.sp.getString(KEY_TOKEN, "") ?: ""
        set(value) = Prefs.sp.edit().putString(KEY_TOKEN, value).apply()

    var nickname: String
        get() = Prefs.sp.getString(KEY_USER, "") ?: ""
        set(value) = Prefs.sp.edit().putString(KEY_USER, value).apply()

    val loggedIn: Boolean
        get() = token.isNotBlank() && server.isNotBlank()

    /** 界面上给人看的地址：IP 只留前两段，端口和路径都抹掉。 */
    fun maskedServer(): String {
        val raw = server.replace(Regex("^https?://", RegexOption.IGNORE_CASE), "").substringBefore('/')
        if (raw.isBlank()) return ""
        val host = raw.substringBefore(':')
        val ip = Regex("^(\\d{1,3})\\.(\\d{1,3})\\.\\d{1,3}\\.\\d{1,3}$").find(host)
        if (ip != null) return "${ip.groupValues[1]}.${ip.groupValues[2]}.*.*"
        // 域名/飞牛 ID：只留前两段，避免把完整主机名贴在屏幕上
        val parts = host.split('.')
        return if (parts.size >= 2) "${parts[0]}.${parts[1]}.…" else host
    }

    /** 昵称打码：留前两位，其余用 *。 */
    fun maskedNickname(): String {
        val name = nickname
        if (name.isBlank()) return ""
        if (name.length <= 2) return name.first() + "*"
        return name.take(2) + "***"
    }

    /** 登出只丢登录态，地址留着（下次登录少填一项）。 */
    fun clearSession() {
        token = ""
        nickname = ""
    }
}
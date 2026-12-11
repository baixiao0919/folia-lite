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

    /** 登出只丢登录态，地址留着（下次登录少填一项）。 */
    fun clearSession() {
        token = ""
        nickname = ""
    }
}
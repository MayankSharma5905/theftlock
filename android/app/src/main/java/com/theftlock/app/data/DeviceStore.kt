package com.theftlock.app.data

import android.content.Context
import androidx.core.content.edit
import com.theftlock.app.BuildConfig

/** What this phone remembers about its enrollment. */
class DeviceStore(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences("theftlock", Context.MODE_PRIVATE)

    val isEnrolled: Boolean get() = deviceToken != null

    val deviceToken: String?
        get() = prefs.getString(KEY_TOKEN, null)?.let(SecretBox::decrypt)

    val deviceId: String? get() = prefs.getString(KEY_DEVICE_ID, null)
    val deviceName: String? get() = prefs.getString(KEY_DEVICE_NAME, null)

    /** Server address, e.g. "http://192.168.1.20:4000/api/". Always ends with "/". */
    var apiBaseUrl: String
        get() = prefs.getString(KEY_API_BASE_URL, null) ?: BuildConfig.DEFAULT_API_BASE_URL
        set(value) = prefs.edit { putString(KEY_API_BASE_URL, normalizeBaseUrl(value)) }

    /** Latest FCM token Firebase gave us; sent to the server with each heartbeat. */
    var fcmToken: String?
        get() = prefs.getString(KEY_FCM_TOKEN, null)
        set(value) = prefs.edit { putString(KEY_FCM_TOKEN, value) }

    /** Set when the server rejects our device token (e.g. the phone was enrolled again elsewhere). */
    var tokenRejected: Boolean
        get() = prefs.getBoolean(KEY_TOKEN_REJECTED, false)
        set(value) = prefs.edit { putBoolean(KEY_TOKEN_REJECTED, value) }

    var lastHeartbeatAt: Long
        get() = prefs.getLong(KEY_LAST_HEARTBEAT, 0L)
        set(value) = prefs.edit { putLong(KEY_LAST_HEARTBEAT, value) }

    fun saveEnrollment(deviceId: String, deviceName: String, deviceToken: String, apiBaseUrl: String, fcmToken: String) {
        prefs.edit {
            putString(KEY_TOKEN, SecretBox.encrypt(deviceToken))
            putString(KEY_DEVICE_ID, deviceId)
            putString(KEY_DEVICE_NAME, deviceName)
            putString(KEY_API_BASE_URL, normalizeBaseUrl(apiBaseUrl))
            putString(KEY_FCM_TOKEN, fcmToken)
            putBoolean(KEY_TOKEN_REJECTED, false)
            putLong(KEY_LAST_HEARTBEAT, System.currentTimeMillis())
        }
    }

    companion object {
        private const val KEY_TOKEN = "deviceToken"
        private const val KEY_DEVICE_ID = "deviceId"
        private const val KEY_DEVICE_NAME = "deviceName"
        private const val KEY_API_BASE_URL = "apiBaseUrl"
        private const val KEY_FCM_TOKEN = "fcmToken"
        private const val KEY_TOKEN_REJECTED = "tokenRejected"
        private const val KEY_LAST_HEARTBEAT = "lastHeartbeatAt"

        fun normalizeBaseUrl(url: String): String {
            val trimmed = url.trim()
            return if (trimmed.endsWith("/")) trimmed else "$trimmed/"
        }
    }
}

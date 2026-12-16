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

    /**
     * Until this time (epoch ms), send a location on our own as soon as location
     * is switched on: a Locate failed earlier because it was off.
     */
    var watchForLocationUntil: Long
        get() = prefs.getLong(KEY_WATCH_LOCATION, 0L)
        set(value) = prefs.edit { putLong(KEY_WATCH_LOCATION, value) }

    val isWatchingForLocation: Boolean get() = watchForLocationUntil > System.currentTimeMillis()

    /** Live tracking runs until this time (epoch ms); 0 when off. Change it through Tracking. */
    var trackingUntil: Long
        get() = prefs.getLong(KEY_TRACKING_UNTIL, 0L)
        set(value) = prefs.edit { putLong(KEY_TRACKING_UNTIL, value) }

    val isTrackingWanted: Boolean get() = trackingUntil > System.currentTimeMillis()

    /** Set while the owner has the phone locked from the portal; null once it's unlocked. */
    var lockInfo: LockInfo?
        get() {
            val message = prefs.getString(KEY_LOCK_MESSAGE, null) ?: return null
            val phone = prefs.getString(KEY_LOCK_PHONE, null) ?: return null
            return LockInfo(message, phone)
        }
        set(value) = prefs.edit {
            putString(KEY_LOCK_MESSAGE, value?.message)
            putString(KEY_LOCK_PHONE, value?.phone)
        }

    /** The last LOCK command carried out, so a repeated delivery doesn't lock the phone again. */
    var lastLockCommandId: String?
        get() = prefs.getString(KEY_LAST_LOCK_COMMAND, null)
        set(value) = prefs.edit { putString(KEY_LAST_LOCK_COMMAND, value) }

    fun saveEnrollment(deviceId: String, deviceName: String, deviceToken: String, apiBaseUrl: String, fcmToken: String) {
        prefs.edit {
            putString(KEY_TOKEN, SecretBox.encrypt(deviceToken))
            putString(KEY_DEVICE_ID, deviceId)
            putString(KEY_DEVICE_NAME, deviceName)
            putString(KEY_API_BASE_URL, normalizeBaseUrl(apiBaseUrl))
            putString(KEY_FCM_TOKEN, fcmToken)
            putBoolean(KEY_TOKEN_REJECTED, false)
            putLong(KEY_TRACKING_UNTIL, 0L) // the server says at the next check-in if it's on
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
        private const val KEY_WATCH_LOCATION = "watchForLocationUntil"
        private const val KEY_TRACKING_UNTIL = "trackingUntil"
        private const val KEY_LOCK_MESSAGE = "lockMessage"
        private const val KEY_LOCK_PHONE = "lockPhone"
        private const val KEY_LAST_LOCK_COMMAND = "lastLockCommandId"

        fun normalizeBaseUrl(url: String): String {
            val trimmed = url.trim()
            return if (trimmed.endsWith("/")) trimmed else "$trimmed/"
        }
    }
}

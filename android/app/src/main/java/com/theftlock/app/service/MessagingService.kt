package com.theftlock.app.service

import android.util.Log
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import com.theftlock.app.data.DeviceStore
import com.theftlock.app.net.ApiClient
import com.theftlock.app.work.HeartbeatWorker
import kotlinx.coroutines.runBlocking

/** Receives LOCATE / ALARM_START / ALARM_STOP push messages from the server. */
class MessagingService : FirebaseMessagingService() {

    /** Newer Firebase versions report the token here (after FirebaseMessaging.register()). */
    override fun onRegistered(token: String) = tokenChanged(token)

    /** Older callback; still called by firebase-messaging 26. */
    @Suppress("OVERRIDE_DEPRECATION")
    override fun onNewToken(token: String) = tokenChanged(token)

    private fun tokenChanged(token: String) {
        val store = DeviceStore(this)
        if (store.fcmToken == token) return
        store.fcmToken = token
        // Tell the server soon, or it will keep sending to the old token.
        if (store.isEnrolled) HeartbeatWorker.runNow(this)
    }

    override fun onMessageReceived(message: RemoteMessage) {
        val type = message.data["type"] ?: return
        val commandId = message.data["commandId"] ?: return
        val api = ApiClient.forDevice(this) ?: return
        Log.i(TAG, "Command $type $commandId (priority ${message.priority})")

        // A high-priority message lets us start the foreground service from the background.
        if (GuardService.dispatch(this, type, commandId)) return

        // Android didn't allow it (e.g. the message was deprioritized). This method
        // runs on a background thread with a short time budget, so do what we can here.
        runBlocking {
            when (type) {
                "LOCATE" -> Locator.answer(this@MessagingService, api, commandId)
                else -> runCatching { api.ack(commandId, "FAILED", "The phone didn't allow the app to start the alarm") }
            }
        }
    }

    private companion object {
        const val TAG = "TheftLock.FCM"
    }
}

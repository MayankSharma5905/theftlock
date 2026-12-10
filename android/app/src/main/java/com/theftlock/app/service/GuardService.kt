package com.theftlock.app.service

import android.annotation.SuppressLint
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.util.Log
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import com.theftlock.app.Notifications
import com.theftlock.app.Permissions
import com.theftlock.app.data.DeviceStore
import com.theftlock.app.net.ApiClient
import com.theftlock.app.work.HeartbeatWorker
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * The visible foreground service ("TheftLock is protecting this phone").
 * Keeps the app eligible for fresh location fixes and runs Locate / Alarm.
 */
class GuardService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private lateinit var alarm: AlarmPlayer
    private var alarmTimeout: Job? = null
    /** Command ids already handled, so a duplicate push doesn't run a command twice. */
    private val handled = LinkedHashSet<String>()

    override fun onCreate() {
        super.onCreate()
        alarm = AlarmPlayer(this)
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // Any alarm command may run as a media-playback service, so it can always enter the foreground.
        val alarmCommand = intent?.action == ACTION_COMMAND && intent.getStringExtra(EXTRA_TYPE)?.startsWith("ALARM_") == true
        if (!enterForeground(alarmRequested = alarmCommand)) {
            stopSelf()
            return START_NOT_STICKY
        }

        when (intent?.action) {
            ACTION_COMMAND -> {
                val type = intent.getStringExtra(EXTRA_TYPE)
                val commandId = intent.getStringExtra(EXTRA_COMMAND_ID)
                if (type != null && commandId != null) runCommand(type, commandId)
            }
            ACTION_STOP_ALARM_LOCAL -> stopAlarm()
            else -> scope.launch { checkIn() } // ACTION_START, or restarted by the system
        }
        return START_STICKY
    }

    /**
     * Calls startForeground with the types we're allowed to use right now.
     * Returns false if there's nothing valid to run as (no location permission
     * and no alarm), in which case the service stops.
     */
    @SuppressLint("InlinedApi") // ServiceCompat ignores the type flags below Android 10, where they don't exist.
    private fun enterForeground(alarmRequested: Boolean): Boolean {
        var types = 0
        if (Permissions.hasAnyLocation(this)) types = types or ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION
        if (alarmRequested || alarm.isPlaying) types = types or ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
        if (types == 0) return false

        val notification = if (alarmRequested || alarm.isPlaying) Notifications.alarm(this) else Notifications.guard(this)
        return try {
            ServiceCompat.startForeground(this, Notifications.GUARD_ID, notification, types)
            true
        } catch (e: Exception) {
            // e.g. ForegroundServiceStartNotAllowedException when started from the background without an exemption
            Log.w(TAG, "Couldn't enter foreground", e)
            false
        }
    }

    private fun runCommand(type: String, commandId: String) {
        if (!handled.add(commandId)) return
        while (handled.size > 50) handled.remove(handled.first())

        val api = ApiClient.forDevice(this) ?: return
        scope.launch {
            when (type) {
                "LOCATE" -> Locator.answer(this@GuardService, api, commandId)
                "ALARM_START" -> {
                    runCatching { api.ack(commandId, "DELIVERED") }
                    val error = startAlarm()
                    runCatching { if (error == null) api.ack(commandId, "DONE") else api.ack(commandId, "FAILED", error) }
                }
                "ALARM_STOP" -> {
                    runCatching { api.ack(commandId, "DELIVERED") }
                    stopAlarm()
                    runCatching { api.ack(commandId, "DONE") }
                }
                else -> runCatching { api.ack(commandId, "FAILED", "This app version doesn't know the command $type") }
            }
        }
    }

    /** Returns an error message, or null if the alarm started. */
    private fun startAlarm(): String? {
        return try {
            alarm.start()
            enterForeground(alarmRequested = true) // switch to the alarm notification
            alarmTimeout?.cancel()
            alarmTimeout = scope.launch {
                delay(MAX_ALARM_MS)
                stopAlarm()
            }
            null
        } catch (e: Exception) {
            Log.e(TAG, "Alarm failed", e)
            alarm.stop()
            "The phone couldn't play the alarm sound"
        }
    }

    private fun stopAlarm() {
        alarmTimeout?.cancel()
        alarm.stop()
        if (!enterForeground(alarmRequested = false)) stopSelf() // back to the normal notification
    }

    /** On start: report in and pick up any commands whose push message was missed. */
    private suspend fun checkIn() {
        val api = ApiClient.forDevice(this) ?: return
        val store = DeviceStore(this)
        runCatching {
            api.heartbeat(store.fcmToken)
            store.lastHeartbeatAt = System.currentTimeMillis()
        }
        runCatching { api.pendingCommands() }.getOrNull()?.forEach { runCommand(it.type, it.id) }
    }

    override fun onDestroy() {
        alarm.stop()
        scope.cancel()
        super.onDestroy()
    }

    companion object {
        private const val TAG = "TheftLock.Guard"
        const val ACTION_START = "com.theftlock.app.action.START"
        const val ACTION_COMMAND = "com.theftlock.app.action.COMMAND"
        const val ACTION_STOP_ALARM_LOCAL = "com.theftlock.app.action.STOP_ALARM"
        private const val EXTRA_TYPE = "type"
        private const val EXTRA_COMMAND_ID = "commandId"

        /** The alarm stops by itself after this long if no Stop command arrives. */
        private const val MAX_ALARM_MS = 5 * 60_000L

        /** Starts protection. Needs location permission; no-op otherwise. Returns false if Android refused. */
        fun start(context: Context): Boolean {
            if (!DeviceStore(context).isEnrolled || !Permissions.hasAnyLocation(context)) return false
            HeartbeatWorker.schedule(context)
            return launch(context, Intent(context, GuardService::class.java).setAction(ACTION_START))
        }

        /**
         * Hands a command to the service. Returns false if the service can't
         * take it (Android refused the start, or LOCATE without location
         * permission), so the caller answers the command itself.
         */
        fun dispatch(context: Context, type: String, commandId: String): Boolean {
            // Only start when onStartCommand is sure to find a valid foreground type:
            // a service started this way that never calls startForeground crashes the app.
            val canRun = when (type) {
                "LOCATE" -> Permissions.hasAnyLocation(context)
                "ALARM_START", "ALARM_STOP" -> true
                else -> false
            }
            if (!canRun) return false
            return launch(
                context,
                Intent(context, GuardService::class.java)
                    .setAction(ACTION_COMMAND)
                    .putExtra(EXTRA_TYPE, type)
                    .putExtra(EXTRA_COMMAND_ID, commandId),
            )
        }

        private fun launch(context: Context, intent: Intent): Boolean = try {
            ContextCompat.startForegroundService(context, intent)
            true
        } catch (e: Exception) {
            // Android 12+ refuses foreground-service starts from the background without an exemption.
            Log.w(TAG, "Couldn't start GuardService (sdk ${Build.VERSION.SDK_INT})", e)
            false
        }
    }
}

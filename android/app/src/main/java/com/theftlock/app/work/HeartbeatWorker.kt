package com.theftlock.app.work

import android.content.Context
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.theftlock.app.data.DeviceStore
import com.theftlock.app.net.ApiClient
import com.theftlock.app.net.ApiException
import com.theftlock.app.service.GuardService
import com.theftlock.app.service.Locator
import com.theftlock.app.service.LostMode
import com.theftlock.app.service.Tracking
import java.util.concurrent.TimeUnit

/**
 * Every 15 minutes (the shortest WorkManager allows): tell the server the
 * phone is alive and where it is, keep its push token current, and pick up
 * missed commands.
 * WorkManager handles Doze and survives reboots.
 */
class HeartbeatWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {

    override suspend fun doWork(): Result {
        val store = DeviceStore(applicationContext)
        val api = ApiClient.forDevice(applicationContext) ?: return Result.success()

        try {
            api.heartbeat(store.fcmToken)
            store.lastHeartbeatAt = System.currentTimeMillis()
        } catch (e: ApiException) {
            // Network trouble: try again later. A rejected token won't fix itself, so stop.
            return if (e.status == 0 || e.status >= 500) Result.retry() else Result.success()
        }

        // Restart protection if the system stopped it (harmless if it's already running).
        GuardService.start(applicationContext)

        val pending = runCatching { api.pendingCommands() }.getOrDefault(emptyList())
        for (command in pending) {
            if (command.type == "LOCK") {
                LostMode.answer(applicationContext, api, command.id, command.lock)
                continue
            }
            if (command.type == "TRACK_START" || command.type == "TRACK_STOP") {
                Tracking.answer(applicationContext, api, command.id, start = command.type == "TRACK_START")
                continue
            }
            if (GuardService.dispatch(applicationContext, command.type, command.id)) continue
            // Not allowed to start the service from here; LOCATE can still be answered in the background.
            when (command.type) {
                "LOCATE" -> Locator.answer(applicationContext, api, command.id)
                else -> runCatching { api.ack(command.id, "FAILED", "The phone didn't allow the app to start the alarm") }
            }
        }

        // Backup for GuardService's location-switch receiver: location came back on while a failed Locate was waiting for it.
        // Otherwise a routine fix, unless a Locate above or live tracking is already sending them.
        if (store.isWatchingForLocation) Locator.reportUnprompted(applicationContext, api)
        else if (!GuardService.isTracking && pending.none { it.type == "LOCATE" }) Locator.reportRoutine(applicationContext, api)
        return Result.success()
    }

    companion object {
        private const val PERIODIC = "heartbeat"
        private const val NOW = "heartbeat-now"

        private val online = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()

        fun schedule(context: Context) {
            val request = PeriodicWorkRequestBuilder<HeartbeatWorker>(15, TimeUnit.MINUTES)
                .setConstraints(online)
                .build()
            WorkManager.getInstance(context).enqueueUniquePeriodicWork(PERIODIC, ExistingPeriodicWorkPolicy.KEEP, request)
        }

        /**
         * One heartbeat as soon as there's a network, e.g. after the push token changes.
         * Not "expedited": below Android 12 that runs as a foreground service and needs
         * getForegroundInfo(), which this worker doesn't provide (it would crash). A normal
         * one-time request still runs within moments when the phone is online.
         */
        fun runNow(context: Context) {
            val request = OneTimeWorkRequestBuilder<HeartbeatWorker>()
                .setConstraints(online)
                .build()
            WorkManager.getInstance(context).enqueueUniqueWork(NOW, ExistingWorkPolicy.REPLACE, request)
        }
    }
}

package com.theftlock.app.work

import android.content.Context
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.OutOfQuotaPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.theftlock.app.data.DeviceStore
import com.theftlock.app.net.ApiClient
import com.theftlock.app.net.ApiException
import com.theftlock.app.service.GuardService
import com.theftlock.app.service.Locator
import java.util.concurrent.TimeUnit

/**
 * Every 15 minutes (the shortest WorkManager allows): tell the server the
 * phone is alive, keep its push token current, and pick up missed commands.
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
            if (GuardService.dispatch(applicationContext, command.type, command.id)) continue
            // Not allowed to start the service from here; LOCATE can still be answered in the background.
            when (command.type) {
                "LOCATE" -> Locator.answer(applicationContext, api, command.id)
                else -> runCatching { api.ack(command.id, "FAILED", "The phone didn't allow the app to start the alarm") }
            }
        }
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

        /** One heartbeat as soon as there's a network, e.g. after the push token changes. */
        fun runNow(context: Context) {
            val request = OneTimeWorkRequestBuilder<HeartbeatWorker>()
                .setConstraints(online)
                .setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
                .build()
            WorkManager.getInstance(context).enqueueUniqueWork(NOW, ExistingWorkPolicy.REPLACE, request)
        }
    }
}

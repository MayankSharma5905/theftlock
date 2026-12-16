package com.theftlock.app.work

import android.content.Context
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.theftlock.app.data.DeviceStore
import com.theftlock.app.net.ApiClient
import com.theftlock.app.service.Locator

/**
 * Location was switched on while the owner was waiting for it (a Locate had
 * failed because it was off), but GuardService couldn't send a fix right away
 * (e.g. no network): keep trying in the background until it gets through.
 */
class LocationBackWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {

    override suspend fun doWork(): Result {
        if (!DeviceStore(applicationContext).isWatchingForLocation) return Result.success()
        val api = ApiClient.forDevice(applicationContext) ?: return Result.success()
        return if (Locator.reportUnprompted(applicationContext, api)) Result.success() else Result.retry()
    }

    companion object {
        private const val NAME = "location-back"

        fun enqueue(context: Context) {
            val request = OneTimeWorkRequestBuilder<LocationBackWorker>()
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .build()
            WorkManager.getInstance(context).enqueueUniqueWork(NAME, ExistingWorkPolicy.KEEP, request)
        }
    }
}

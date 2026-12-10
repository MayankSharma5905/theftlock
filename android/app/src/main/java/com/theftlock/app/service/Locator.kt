package com.theftlock.app.service

import android.annotation.SuppressLint
import android.content.Context
import android.location.Location
import android.util.Log
import com.google.android.gms.location.CurrentLocationRequest
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import com.google.android.gms.tasks.CancellationTokenSource
import com.theftlock.app.Permissions
import com.theftlock.app.net.ApiClient
import com.theftlock.app.net.ApiException
import kotlinx.coroutines.delay
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withTimeoutOrNull

/** Answers a LOCATE command: get a fix and post it, or report why it couldn't. */
object Locator {
    private const val TAG = "TheftLock.Locator"
    private const val FIX_TIMEOUT_MS = 30_000L

    suspend fun answer(context: Context, api: ApiClient, commandId: String) {
        runCatching { api.ack(commandId, "DELIVERED") }

        if (!Permissions.hasAnyLocation(context)) {
            fail(api, commandId, "Location permission is turned off on the phone")
            return
        }

        val location = currentLocation(context)
        if (location == null) {
            val reason = if (!Permissions.isLocationOn(context)) "Location is turned off on the phone"
            else "The phone couldn't get a location fix"
            fail(api, commandId, reason)
            return
        }

        // Posting the location also marks the command DONE on the server.
        retrying {
            api.postLocation(
                commandId,
                location.latitude,
                location.longitude,
                if (location.hasAccuracy()) location.accuracy else null,
                location.time,
            )
        }
    }

    /** A fresh fix if possible, else the last known one. Null if neither is available. */
    @SuppressLint("MissingPermission") // checked by the caller
    private suspend fun currentLocation(context: Context): Location? {
        val client = LocationServices.getFusedLocationProviderClient(context)
        val priority = if (Permissions.hasPreciseLocation(context)) Priority.PRIORITY_HIGH_ACCURACY
        else Priority.PRIORITY_BALANCED_POWER_ACCURACY
        val request = CurrentLocationRequest.Builder()
            .setPriority(priority)
            .setDurationMillis(FIX_TIMEOUT_MS)
            .setMaxUpdateAgeMillis(15_000)
            .build()
        val cancel = CancellationTokenSource()
        return try {
            withTimeoutOrNull(FIX_TIMEOUT_MS + 5_000) { client.getCurrentLocation(request, cancel.token).await() }
                ?: client.lastLocation.await()
        } catch (e: SecurityException) {
            null
        } catch (e: Exception) {
            Log.w(TAG, "Location request failed", e)
            runCatching { client.lastLocation.await() }.getOrNull()
        } finally {
            cancel.cancel()
        }
    }

    private suspend fun fail(api: ApiClient, commandId: String, reason: String) {
        retrying { api.ack(commandId, "FAILED", reason) }
    }

    /** Up to 3 attempts for network errors; server errors (4xx) aren't retried. */
    private suspend fun retrying(block: suspend () -> Unit) {
        for (attempt in 1..3) {
            try {
                block()
                return
            } catch (e: ApiException) {
                if (e.status != 0 && e.status < 500) {
                    Log.w(TAG, "Server rejected request: ${e.code} ${e.message}")
                    return
                }
                Log.w(TAG, "Attempt $attempt failed: ${e.message}")
                if (attempt < 3) delay(attempt * 3_000L)
            }
        }
    }
}

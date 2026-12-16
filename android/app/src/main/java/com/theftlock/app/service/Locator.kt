package com.theftlock.app.service

import android.annotation.SuppressLint
import android.content.Context
import android.location.Location
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import com.google.android.gms.location.CurrentLocationRequest
import com.google.android.gms.location.LocationCallback
import com.google.android.gms.location.LocationRequest
import com.google.android.gms.location.LocationResult
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import com.theftlock.app.Permissions
import com.theftlock.app.data.DeviceStore
import com.theftlock.app.net.ApiClient
import com.theftlock.app.net.ApiException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withTimeoutOrNull

/**
 * Answers a LOCATE command. Sends a first fix as soon as there is one (often
 * a rough Wi-Fi/cell position within seconds), then keeps listening and sends
 * clearly better fixes as GPS settles, until one is within [GOOD_ACCURACY_M]
 * or the time budget runs out.
 */
object Locator {
    private const val TAG = "TheftLock.Locator"

    /** Stop refining once a fix is this accurate. */
    private const val GOOD_ACCURACY_M = 25f
    /** A refinement is only sent if it is at least this much better than the last one sent. */
    private const val IMPROVEMENT = 0.7f
    private const val MAX_SENDS = 4
    /** A cached fix younger than this is sent straight away. */
    private const val FRESH_CACHED_MS = 2 * 60_000L
    const val DEFAULT_BUDGET_MS = 45_000L

    /** A routine fix rougher than this is worth a short try with GPS. */
    private const val ROUTINE_ROUGH_M = 100f
    private const val ROUTINE_BUDGET_MS = 20_000L
    /** Another app's fix this recent is good enough for a routine report, and costs no battery. */
    private const val ROUTINE_MAX_AGE_MS = 60_000L

    /** After a Locate fails because location is off, report on our own if it comes back on within this time. */
    const val WATCH_FOR_LOCATION_MS = 24 * 60 * 60_000L

    const val REASON_LOCATION_OFF =
        "Location is turned off on the phone. TheftLock will send the location as soon as it is turned on."
    private const val REASON_NO_FIX =
        "The phone couldn't get a location fix. It may be indoors or somewhere with no GPS, Wi-Fi or mobile signal."
    private const val REASON_NOT_SENT =
        "The phone found its location but couldn't send it to the server. Check the phone's internet connection."

    suspend fun answer(context: Context, api: ApiClient, commandId: String, budgetMs: Long = DEFAULT_BUDGET_MS) {
        runCatching { api.ack(commandId, "DELIVERED") }

        if (!Permissions.hasAnyLocation(context)) {
            fail(api, commandId, "Location permission is turned off on the phone")
            return
        }
        if (!Permissions.isLocationOn(context)) {
            // Apps can't switch location on. Remember to report once someone else does.
            DeviceStore(context).watchForLocationUntil = System.currentTimeMillis() + WATCH_FOR_LOCATION_MS
            fail(api, commandId, REASON_LOCATION_OFF)
            return
        }

        // Each post with the command id is stored; the first one also marks the command DONE.
        when (track(context, budgetMs) { send(api, commandId, it) }) {
            Outcome.SENT -> Unit
            Outcome.NOT_SENT -> fail(api, commandId, REASON_NOT_SENT)
            Outcome.NO_FIX -> fail(api, commandId, REASON_NO_FIX)
        }
    }

    /** Location was switched back on after a failed Locate: send a fix without being asked. */
    suspend fun reportUnprompted(context: Context, api: ApiClient): Boolean {
        if (!Permissions.hasAnyLocation(context) || !Permissions.isLocationOn(context)) return false
        val sent = track(context, 30_000L) { send(api, null, it) } == Outcome.SENT
        if (sent) DeviceStore(context).watchForLocationUntil = 0L
        return sent
    }

    /**
     * Sends one fix nobody asked for (with the heartbeat, or when the battery runs
     * low), so the owner has a recent position even after the phone is switched off.
     * Tries Wi-Fi and cell first and uses GPS only if that is rough, to save battery.
     */
    suspend fun reportRoutine(context: Context, api: ApiClient): Boolean {
        if (!Permissions.hasAnyLocation(context) || !Permissions.isLocationOn(context)) return false
        var fix = currentFix(context, Priority.PRIORITY_BALANCED_POWER_ACCURACY)
        if (Permissions.hasPreciseLocation(context) && (fix == null || accuracyOf(fix) > ROUTINE_ROUGH_M)) {
            val precise = currentFix(context, Priority.PRIORITY_HIGH_ACCURACY)
            if (precise != null && (fix == null || accuracyOf(precise) < accuracyOf(fix))) fix = precise
        }
        return fix != null && send(api, null, fix)
    }

    private fun accuracyOf(fix: Location) = if (fix.hasAccuracy()) fix.accuracy else Float.MAX_VALUE

    @SuppressLint("MissingPermission") // checked by the caller
    private suspend fun currentFix(context: Context, priority: Int): Location? = try {
        val request = CurrentLocationRequest.Builder()
            .setPriority(priority)
            .setMaxUpdateAgeMillis(ROUTINE_MAX_AGE_MS)
            .setDurationMillis(ROUTINE_BUDGET_MS)
            .build()
        // The result is null when there's no fix in time; the Java API doesn't say so in its type.
        val fix: Location? = LocationServices.getFusedLocationProviderClient(context).getCurrentLocation(request, null).await()
        fix
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        Log.w(TAG, "Routine fix failed", e)
        null
    }

    /** How [track] ended. */
    private enum class Outcome {
        /** At least one fix reached the server. */
        SENT,
        /** The phone had a fix but none reached the server (no internet, or the server refused it). */
        NOT_SENT,
        /** The phone never got a fix. */
        NO_FIX,
    }

    /** Streams fixes to [send] as described above. */
    @SuppressLint("MissingPermission") // checked by the callers
    private suspend fun track(context: Context, budgetMs: Long, send: suspend (Location) -> Boolean): Outcome {
        val client = LocationServices.getFusedLocationProviderClient(context)
        var lastSent: Location? = null
        var sends = 0
        var gotFix = false

        /** Sends [fix] if it is the first or clearly better. Returns true when no more refining is needed. */
        suspend fun offer(fix: Location): Boolean {
            gotFix = true
            val prev = lastSent
            val better = prev == null ||
                (fix.hasAccuracy() && (!prev.hasAccuracy() || fix.accuracy < prev.accuracy * IMPROVEMENT))
            if (better && send(fix)) {
                lastSent = fix
                sends++
                Log.i(TAG, "Sent fix #$sends, accuracy ${if (fix.hasAccuracy()) "${fix.accuracy.toInt()} m" else "unknown"}")
            }
            val done = lastSent
            return sends >= MAX_SENDS || (done != null && done.hasAccuracy() && done.accuracy <= GOOD_ACCURACY_M)
        }

        // 1. A recent cached fix costs nothing and answers the owner at once.
        val cached = runCatching { client.lastLocation.await() }.getOrNull()
        if (cached != null && ageMs(cached) < FRESH_CACHED_MS && offer(cached)) return Outcome.SENT

        // 2. Live fixes: high accuracy if allowed (GPS + Wi-Fi + cell).
        val priority = if (Permissions.hasPreciseLocation(context)) Priority.PRIORITY_HIGH_ACCURACY
        else Priority.PRIORITY_BALANCED_POWER_ACCURACY
        val request = LocationRequest.Builder(priority, 1_000L)
            .setMinUpdateIntervalMillis(500L)
            .setMaxUpdateAgeMillis(0L)
            .setDurationMillis(budgetMs)
            .build()
        val fixes = Channel<Location>(Channel.CONFLATED)
        val callback = object : LocationCallback() {
            override fun onLocationResult(result: LocationResult) {
                result.lastLocation?.let { fixes.trySend(it) }
            }
        }
        try {
            client.requestLocationUpdates(request, callback, Looper.getMainLooper()).await()
            withTimeoutOrNull(budgetMs) {
                for (fix in fixes) if (offer(fix)) break
            }
        } catch (e: SecurityException) {
            Log.w(TAG, "Location permission was removed", e)
        } catch (e: Exception) {
            Log.w(TAG, "Location updates failed", e)
        } finally {
            client.removeLocationUpdates(callback)
            fixes.close()
        }

        // 3. Nothing live: an older cached fix is better than nothing (its time is sent with it).
        if (sends == 0 && cached != null) offer(cached)
        return when {
            sends > 0 -> Outcome.SENT
            gotFix -> Outcome.NOT_SENT
            else -> Outcome.NO_FIX
        }
    }

    private fun ageMs(fix: Location) = (SystemClock.elapsedRealtimeNanos() - fix.elapsedRealtimeNanos) / 1_000_000

    private suspend fun send(api: ApiClient, commandId: String?, fix: Location) = retrying {
        api.postLocation(
            commandId,
            fix.latitude,
            fix.longitude,
            if (fix.hasAccuracy()) fix.accuracy else null,
            fix.time,
        )
    }

    private suspend fun fail(api: ApiClient, commandId: String, reason: String) {
        retrying { api.ack(commandId, "FAILED", reason) }
    }

    /** Up to 3 attempts for network errors; server errors (4xx) aren't retried. Returns true on success. */
    private suspend fun retrying(block: suspend () -> Unit): Boolean {
        for (attempt in 1..3) {
            try {
                block()
                return true
            } catch (e: ApiException) {
                if (e.status != 0 && e.status < 500) {
                    Log.w(TAG, "Server rejected request: ${e.code} ${e.message}")
                    return false
                }
                Log.w(TAG, "Attempt $attempt failed: ${e.message}")
                if (attempt < 3) delay(attempt * 3_000L)
            }
        }
        return false
    }
}

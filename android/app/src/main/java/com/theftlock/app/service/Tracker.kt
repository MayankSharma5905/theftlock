package com.theftlock.app.service

import android.annotation.SuppressLint
import android.content.Context
import android.location.Location
import android.os.Looper
import android.os.PowerManager
import android.util.Log
import com.google.android.gms.location.LocationCallback
import com.google.android.gms.location.LocationRequest
import com.google.android.gms.location.LocationResult
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import com.theftlock.app.Permissions
import com.theftlock.app.net.ApiClient
import com.theftlock.app.net.ApiException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlin.math.abs
import kotlin.math.max

/**
 * Live tracking: a position about every minute while the phone moves, and every
 * few minutes while it stays put. Positions found without internet are kept (in
 * memory) and sent once it's back, so the route has no gap.
 *
 * Owned by [GuardService]; everything here runs on the main thread.
 */
class Tracker(private val context: Context, private val scope: CoroutineScope, private val until: Long) {
    private val client = LocationServices.getFusedLocationProviderClient(context)
    private val wakeLock = context.getSystemService(PowerManager::class.java)
        .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "TheftLock:Tracker")
        .apply { setReferenceCounted(false) }

    private val unsent = ArrayDeque<Location>()
    private var lastKept: Location? = null
    private var sending: Job? = null

    private val callback = object : LocationCallback() {
        override fun onLocationResult(result: LocationResult) {
            result.locations.forEach(::keepIfUseful)
            send()
        }
    }

    /** True if this tracker already runs until (about) that time. */
    fun covers(time: Long) = abs(time - until) < 60_000L

    @SuppressLint("MissingPermission") // checked by GuardService
    fun start() {
        val priority = if (Permissions.hasPreciseLocation(context)) Priority.PRIORITY_HIGH_ACCURACY
        else Priority.PRIORITY_BALANCED_POWER_ACCURACY
        val request = LocationRequest.Builder(priority, INTERVAL_MS)
            .setMinUpdateIntervalMillis(INTERVAL_MS / 2)
            .setDurationMillis(max(1L, until - System.currentTimeMillis())) // ends by itself, even without internet
            .build()
        try {
            client.requestLocationUpdates(request, callback, Looper.getMainLooper())
                .addOnFailureListener { Log.w(TAG, "Location updates failed", it) }
            Log.i(TAG, "Tracking started")
        } catch (e: SecurityException) {
            Log.w(TAG, "Location permission was removed", e)
        }
    }

    fun stop() {
        client.removeLocationUpdates(callback)
        send() // what was found without internet is still part of the route
        Log.i(TAG, "Tracking stopped")
    }

    /** Skips fixes that only differ by GPS wobble, unless it's time for a sign of life. */
    private fun keepIfUseful(fix: Location) {
        val previous = lastKept
        if (previous != null) {
            val quietMs = (fix.elapsedRealtimeNanos - previous.elapsedRealtimeNanos) / 1_000_000
            val wobble = max(MIN_MOVE_M, if (fix.hasAccuracy()) fix.accuracy else 0f)
            if (fix.distanceTo(previous) <= wobble && quietMs < STILL_INTERVAL_MS) return
        }
        lastKept = fix
        unsent.addLast(fix)
        while (unsent.size > MAX_UNSENT) unsent.removeFirst()
    }

    /** Sends what is waiting, oldest first. What can't be sent now goes along with the next fix. */
    private fun send() {
        if (unsent.isEmpty() || sending?.isActive == true) return
        val api = ApiClient.forDevice(context) ?: return
        wakeLock.acquire(WAKE_MS)
        sending = scope.launch {
            try {
                while (unsent.isNotEmpty()) {
                    val fix = unsent.first()
                    try {
                        api.postLocation(null, fix.latitude, fix.longitude, if (fix.hasAccuracy()) fix.accuracy else null, fix.time)
                    } catch (e: ApiException) {
                        Log.w(TAG, "Position not sent (${unsent.size} waiting): ${e.message}")
                        if (e.status == 0 || e.status >= 500 || e.status == 401) break
                        // Refused for good (e.g. a bad timestamp): drop it, or it would block the rest.
                    }
                    unsent.remove(fix) // not removeFirst(): a new fix may have pushed it out meanwhile
                }
            } finally {
                if (wakeLock.isHeld) wakeLock.release()
            }
        }
    }

    private companion object {
        const val TAG = "TheftLock.Tracker"
        const val INTERVAL_MS = 60_000L
        /** While the phone stays put, still report this often. */
        const val STILL_INTERVAL_MS = 5 * 60_000L
        const val MIN_MOVE_M = 25f
        /** About four hours of movement without internet. */
        const val MAX_UNSENT = 240
        const val WAKE_MS = 60_000L
    }
}

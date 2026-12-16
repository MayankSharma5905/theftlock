package com.theftlock.app.service

import android.content.Context
import android.os.SystemClock
import com.theftlock.app.Permissions
import com.theftlock.app.data.DeviceStore
import com.theftlock.app.net.ApiClient
import kotlinx.coroutines.delay

/**
 * Whether live tracking is on. The server decides: TRACK_START / TRACK_STOP pushes
 * are only the fast path, and every heartbeat and location reply repeats the current
 * state, so a missed push corrects itself. [Tracker] does the actual work.
 */
object Tracking {
    /** Used until the server's own end time arrives with the next reply. */
    private const val DEFAULT_DURATION_MS = 24 * 60 * 60_000L
    private const val START_TIMEOUT_MS = 3_000L

    /** Elapsed time of the last change, to ignore replies to requests sent before it. */
    private var changedAt = 0L

    /** Runs a TRACK_START / TRACK_STOP command and reports the outcome to the server. */
    suspend fun answer(context: Context, api: ApiClient, commandId: String, start: Boolean) {
        set(context, if (start) System.currentTimeMillis() + DEFAULT_DURATION_MS else 0L)
        val error = if (start) problem(context) else null
        runCatching { if (error == null) api.ack(commandId, "DONE") else api.ack(commandId, "FAILED", error) }
        // Start and stop messages can arrive late or out of order: the reply has the current state.
        runCatching { api.heartbeat(DeviceStore(context).fcmToken) }
    }

    /** A server reply said until when tracking is on (0 = off). */
    @Synchronized
    fun onServerState(context: Context, until: Long, requestedAt: Long) {
        if (requestedAt < changedAt || DeviceStore(context).trackingUntil == until) return
        set(context, until)
    }

    @Synchronized
    private fun set(context: Context, until: Long) {
        DeviceStore(context).trackingUntil = until
        changedAt = SystemClock.elapsedRealtime()
        GuardService.trackingChanged(context)
    }

    /** What keeps tracking from running, in words for the owner; null if it's running. */
    private suspend fun problem(context: Context): String? {
        if (!Permissions.hasAnyLocation(context)) return "Location permission is turned off on the phone."
        if (!Permissions.isLocationOn(context)) {
            DeviceStore(context).watchForLocationUntil = System.currentTimeMillis() + Locator.WATCH_FOR_LOCATION_MS
            return "Location is turned off on the phone. Positions arrive as soon as it is turned on."
        }
        var waited = 0L
        while (!GuardService.isTracking && waited < START_TIMEOUT_MS) {
            delay(100L)
            waited += 100L
        }
        return if (GuardService.isTracking) null else "The phone didn't allow the app to start tracking. It tries again at its next check-in."
    }
}

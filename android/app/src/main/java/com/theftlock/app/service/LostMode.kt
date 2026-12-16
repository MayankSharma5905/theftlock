package com.theftlock.app.service

import android.app.KeyguardManager
import android.app.admin.DevicePolicyManager
import android.content.Context
import android.content.Intent
import android.media.AudioManager
import android.util.Log
import com.theftlock.app.Permissions
import com.theftlock.app.data.DeviceStore
import com.theftlock.app.data.LockInfo
import com.theftlock.app.net.ApiClient
import com.theftlock.app.ui.LostModeActivity
import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/**
 * Locks the phone and shows the owner's message and number on top of the lock
 * screen. It ends when the phone is unlocked with its own PIN.
 *
 * Doesn't need GuardService to start, so it works even when Android won't let
 * the service run; GuardService only brings the message back when the screen turns on.
 */
object LostMode {
    private const val TAG = "TheftLock.Lost"

    /** Let the lock screen come up first, so the message opens on top of it. */
    private const val LOCK_SETTLE_MS = 800L
    private const val SHOW_TIMEOUT_MS = 3_000L

    /** The push message and the pending-commands check can deliver the same command at once. */
    private val mutex = Mutex()

    /** Runs a LOCK command and reports the outcome to the server. */
    suspend fun answer(context: Context, api: ApiClient, commandId: String, info: LockInfo?) {
        val error = if (info == null) "The lock request had no message or number" else mutex.withLock { lock(context, commandId, info) }
        runCatching { if (error == null) api.ack(commandId, "DONE") else api.ack(commandId, "FAILED", error) }
    }

    /** Returns what went wrong in words for the owner, or null if everything worked. */
    private suspend fun lock(context: Context, commandId: String, info: LockInfo): String? {
        val store = DeviceStore(context)
        // Seen before (its report got lost): don't lock again, the owner may have unlocked the phone since.
        if (store.lastLockCommandId == commandId) return problems(context, shown = true)

        if (!Permissions.canLock(context)) {
            return "The phone was not locked: \"Lock and uninstall protection\" is turned off in the TheftLock app"
        }
        store.lockInfo = info
        try {
            context.getSystemService(DevicePolicyManager::class.java).lockNow()
        } catch (e: SecurityException) {
            Log.e(TAG, "lockNow refused", e)
            store.lockInfo = null
            return "The phone was not locked: Android refused the request"
        }
        store.lastLockCommandId = commandId

        delay(LOCK_SETTLE_MS)
        show(context)
        var waited = 0L
        while (!LostModeActivity.isShowing && waited < SHOW_TIMEOUT_MS) {
            delay(100L)
            waited += 100L
        }
        return problems(context, LostModeActivity.isShowing)
    }

    private fun problems(context: Context, shown: Boolean): String? {
        val problems = buildList {
            if (!Permissions.hasSecureLock(context)) add("it has no PIN, pattern or password, so anyone can swipe past the lock screen")
            if (!Permissions.canShowOverLock(context)) {
                add("your message can't appear because \"Show over other apps\" is off in the TheftLock app")
            } else if (!shown) {
                add("your message didn't appear; some phones also need \"Show on lock screen\" allowed in the app's settings")
            }
            if (!Permissions.canCall(context)) add("the Call button can't dial because the Phone permission is off")
        }
        return if (problems.isEmpty()) null else "The phone was locked, but ${problems.joinToString("; ")}."
    }

    private fun show(context: Context) {
        try {
            // Allowed from the background because the app may draw over other apps.
            context.startActivity(Intent(context, LostModeActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (e: Exception) {
            Log.w(TAG, "Couldn't show the message", e)
        }
    }

    /** The screen turned on: bring the message back if the phone is still locked and not in a call. */
    fun onScreenOn(context: Context) {
        if (DeviceStore(context).lockInfo == null || !isLocked(context)) return
        if (context.getSystemService(AudioManager::class.java).mode != AudioManager.MODE_NORMAL) return
        show(context)
    }

    /** After a restart of the app or phone: if someone unlocked it meanwhile, the lock is over. */
    fun endIfUnlocked(context: Context) {
        if (!mutex.isLocked && !isLocked(context)) end(context)
    }

    /** The phone was unlocked. */
    fun end(context: Context) {
        val store = DeviceStore(context)
        if (store.lockInfo != null) store.lockInfo = null
        LostModeActivity.close()
    }

    private fun isLocked(context: Context) = context.getSystemService(KeyguardManager::class.java).isKeyguardLocked
}

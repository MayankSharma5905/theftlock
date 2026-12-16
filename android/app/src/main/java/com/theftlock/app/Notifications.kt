package com.theftlock.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import com.theftlock.app.ui.MainActivity

object Notifications {
    const val GUARD_ID = 1
    /**
     * Minimum importance: no status-bar icon, no sound, folded at the bottom of
     * the notification list. Still there for anyone who looks, so the app is never
     * hidden. (A channel's importance can't be changed once created, hence the new id.)
     */
    private const val CHANNEL_GUARD = "guard_quiet"
    private const val OLD_CHANNEL_GUARD = "guard"
    private const val CHANNEL_ALARM = "alarm"

    fun createChannels(context: Context) {
        val manager = context.getSystemService(NotificationManager::class.java)
        manager.deleteNotificationChannel(OLD_CHANNEL_GUARD)
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL_GUARD, context.getString(R.string.channel_guard), NotificationManager.IMPORTANCE_MIN).apply {
                description = context.getString(R.string.channel_guard_description)
                setShowBadge(false)
            },
        )
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL_ALARM, context.getString(R.string.channel_alarm), NotificationManager.IMPORTANCE_HIGH).apply {
                description = context.getString(R.string.channel_alarm_description)
                setSound(null, null) // the alarm sound is played by AlarmPlayer
            },
        )
    }

    private fun openApp(context: Context) = PendingIntent.getActivity(
        context,
        0,
        Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
        PendingIntent.FLAG_IMMUTABLE,
    )

    /** The always-visible notification: TheftLock is not hidden. */
    fun guard(context: Context, tracking: Boolean = false): Notification =
        NotificationCompat.Builder(context, CHANNEL_GUARD)
            .setSmallIcon(R.drawable.ic_shield)
            .setContentTitle(context.getString(if (tracking) R.string.guard_tracking_title else R.string.guard_title))
            .setContentText(context.getString(if (tracking) R.string.guard_tracking_text else R.string.guard_text))
            .setContentIntent(openApp(context))
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_MIN)
            .setSilent(true)
            .setShowWhen(false)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_DEFERRED)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .build()

    fun alarm(context: Context): Notification {
        // Opens the app rather than calling the service directly: from the lock screen
        // Android asks for the PIN first, so whoever has the phone can't just tap Stop.
        val stop = PendingIntent.getActivity(
            context,
            1,
            Intent(context, MainActivity::class.java)
                .setAction(MainActivity.ACTION_STOP_ALARM)
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE,
        )
        return NotificationCompat.Builder(context, CHANNEL_ALARM)
            .setSmallIcon(R.drawable.ic_shield)
            .setContentTitle(context.getString(R.string.alarm_title))
            .setContentText(context.getString(R.string.alarm_text))
            .setContentIntent(openApp(context))
            .addAction(0, context.getString(R.string.alarm_stop), stop)
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .build()
    }
}

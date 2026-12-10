package com.theftlock.app.receiver

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.theftlock.app.data.DeviceStore
import com.theftlock.app.service.GuardService
import com.theftlock.app.work.HeartbeatWorker

/** Restarts protection after a reboot or an app update. */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED && intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        if (!DeviceStore(context).isEnrolled) return
        HeartbeatWorker.schedule(context)
        GuardService.start(context)
        HeartbeatWorker.runNow(context)
    }
}

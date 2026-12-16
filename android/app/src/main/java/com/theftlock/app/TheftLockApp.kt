package com.theftlock.app

import android.app.Application
import com.theftlock.app.data.DeviceStore
import com.theftlock.app.work.HeartbeatWorker

class TheftLockApp : Application() {
    override fun onCreate() {
        super.onCreate()
        Notifications.createChannels(this)
        if (DeviceStore(this).isEnrolled) HeartbeatWorker.schedule(this)
    }
}

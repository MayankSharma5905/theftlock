package com.theftlock.app.admin

import android.app.admin.DeviceAdminReceiver
import android.content.Context
import android.content.Intent
import com.theftlock.app.R

/**
 * Device admin with one policy: locking the screen (see LostMode). It also means
 * Android won't uninstall the app until this is turned off in Settings, which
 * adds a step for a thief.
 */
class AdminReceiver : DeviceAdminReceiver() {
    override fun onDisableRequested(context: Context, intent: Intent): CharSequence =
        context.getString(R.string.admin_disable_warning)
}

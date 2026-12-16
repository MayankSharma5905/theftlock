package com.theftlock.app

import android.Manifest
import android.app.KeyguardManager
import android.app.admin.DeviceAdminInfo
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.pm.PackageManager
import android.location.LocationManager
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import androidx.core.content.ContextCompat
import androidx.core.location.LocationManagerCompat
import com.theftlock.app.admin.AdminReceiver

/** Read-only checks of everything the app needs to protect the phone. */
object Permissions {
    private fun granted(context: Context, permission: String) =
        ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED

    fun hasNotifications(context: Context) =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || granted(context, Manifest.permission.POST_NOTIFICATIONS)

    /** Precise location. Approximate location isn't enough to find a phone. */
    fun hasPreciseLocation(context: Context) = granted(context, Manifest.permission.ACCESS_FINE_LOCATION)

    fun hasAnyLocation(context: Context) =
        hasPreciseLocation(context) || granted(context, Manifest.permission.ACCESS_COARSE_LOCATION)

    /** "Allow all the time". Before Android 10 there was no separate background permission. */
    fun hasBackgroundLocation(context: Context) =
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) hasAnyLocation(context)
        else granted(context, Manifest.permission.ACCESS_BACKGROUND_LOCATION)

    fun isLocationOn(context: Context) =
        LocationManagerCompat.isLocationEnabled(context.getSystemService(LocationManager::class.java))

    fun ignoresBatteryOptimizations(context: Context) =
        context.getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(context.packageName)

    fun adminComponent(context: Context) = ComponentName(context, AdminReceiver::class.java)

    /**
     * Device admin is on and includes locking the screen. Phones that turned it on
     * in an older app version, without the lock policy, have to confirm it again.
     */
    fun canLock(context: Context): Boolean {
        val dpm = context.getSystemService(DevicePolicyManager::class.java)
        val admin = adminComponent(context)
        return dpm.isAdminActive(admin) && dpm.hasGrantedPolicy(admin, DeviceAdminInfo.USES_POLICY_FORCE_LOCK)
    }

    /** "Display over other apps": lets the owner's message open over the lock screen from the background. */
    fun canShowOverLock(context: Context) = Settings.canDrawOverlays(context)

    fun canCall(context: Context) = granted(context, Manifest.permission.CALL_PHONE)

    /** The phone has a PIN, pattern or password. Without one, locking it stops nobody. */
    fun hasSecureLock(context: Context) = context.getSystemService(KeyguardManager::class.java).isDeviceSecure
}

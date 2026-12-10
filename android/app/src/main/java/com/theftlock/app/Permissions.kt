package com.theftlock.app

import android.Manifest
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.pm.PackageManager
import android.location.LocationManager
import android.os.Build
import android.os.PowerManager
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

    fun isDeviceAdmin(context: Context) =
        context.getSystemService(DevicePolicyManager::class.java).isAdminActive(adminComponent(context))
}

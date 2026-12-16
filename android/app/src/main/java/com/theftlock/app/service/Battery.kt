package com.theftlock.app.service

import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.BatteryManager
import androidx.core.content.ContextCompat
import org.json.JSONObject

/** The phone's battery right now, sent with every report so the owner can see it in the portal. */
data class BatteryInfo(val level: Int, /** Plugged in to a charger. */ val charging: Boolean) {
    fun toJson(): JSONObject = JSONObject().put("level", level).put("charging", charging)
}

object Battery {
    /**
     * Reads the sticky ACTION_BATTERY_CHANGED broadcast: no permission and no
     * receiver needed. Null if the system doesn't report a usable level.
     */
    fun read(context: Context): BatteryInfo? {
        val intent: Intent = ContextCompat.registerReceiver(
            context,
            null,
            IntentFilter(Intent.ACTION_BATTERY_CHANGED),
            ContextCompat.RECEIVER_NOT_EXPORTED,
        ) ?: return null

        val level = intent.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
        val scale = intent.getIntExtra(BatteryManager.EXTRA_SCALE, -1)
        if (level < 0 || scale <= 0) return null

        // Plugged in (AC, USB or wireless), even if it isn't charging right now because it's full.
        val charging = intent.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) != 0
        val percent = (level * 100f / scale).toInt().coerceIn(0, 100)
        return BatteryInfo(percent, charging)
    }
}

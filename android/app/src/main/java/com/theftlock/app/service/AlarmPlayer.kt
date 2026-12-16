package com.theftlock.app.service

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.os.Build
import android.provider.Settings

/**
 * Loud alarm on the ALARM stream at full volume. The alarm stream still plays
 * when the phone is set to silent or vibrate. (Do Not Disturb set to "total
 * silence" can still block it.) The previous alarm volume is restored on stop.
 */
class AlarmPlayer(private val context: Context) {
    private val audio = context.getSystemService(AudioManager::class.java)
    private val handler = Handler(Looper.getMainLooper())
    private var player: MediaPlayer? = null
    private var previousVolume: Int? = null

    val isPlaying: Boolean get() = player != null

    /** Turning the volume down with the side buttons doesn't silence the alarm: it goes straight back up. */
    private val keepLoud = object : Runnable {
        override fun run() {
            if (player == null) return
            val max = audio.getStreamMaxVolume(AudioManager.STREAM_ALARM)
            if (audio.getStreamVolume(AudioManager.STREAM_ALARM) < max) {
                audio.setStreamVolume(AudioManager.STREAM_ALARM, max, 0)
            }
            handler.postDelayed(this, 1_000L)
        }
    }

    fun start() {
        if (player != null) return
        previousVolume = audio.getStreamVolume(AudioManager.STREAM_ALARM)
        audio.setStreamVolume(AudioManager.STREAM_ALARM, audio.getStreamMaxVolume(AudioManager.STREAM_ALARM), 0)

        val uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
            ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
            ?: Settings.System.DEFAULT_RINGTONE_URI

        player = MediaPlayer().apply {
            setAudioAttributes(
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ALARM)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build(),
            )
            setDataSource(context, uri)
            isLooping = true
            setWakeMode(context, PowerManager.PARTIAL_WAKE_LOCK)
            prepare()
            start()
        }
        vibrator()?.vibrate(VibrationEffect.createWaveform(longArrayOf(0, 800, 400), 0))
        handler.postDelayed(keepLoud, 1_000L)
    }

    fun stop() {
        handler.removeCallbacks(keepLoud)
        player?.runCatching { stop(); release() }
        player = null
        vibrator()?.cancel()
        previousVolume?.let { audio.setStreamVolume(AudioManager.STREAM_ALARM, it, 0) }
        previousVolume = null
    }

    private fun vibrator(): Vibrator? =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            context.getSystemService(VibratorManager::class.java)?.defaultVibrator
        } else {
            @Suppress("DEPRECATION")
            context.getSystemService(Vibrator::class.java)
        }
}

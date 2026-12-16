package com.theftlock.app.ui

import android.annotation.SuppressLint
import android.app.KeyguardManager
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.telecom.TelecomManager
import android.util.Log
import android.view.WindowManager
import android.widget.Toast
import androidx.activity.addCallback
import androidx.activity.enableEdgeToEdge
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.updatePadding
import com.theftlock.app.Permissions
import com.theftlock.app.R
import com.theftlock.app.data.DeviceStore
import com.theftlock.app.databinding.ActivityLostModeBinding
import com.theftlock.app.service.LostMode
import java.lang.ref.WeakReference

/**
 * Shown on top of the lock screen after the owner locks the phone from the
 * portal: their message and one button that calls their number. There is no
 * dial pad. Leaving this screen leads to the normal lock screen.
 */
class LostModeActivity : AppCompatActivity() {
    private lateinit var b: ActivityLostModeBinding

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        current = WeakReference(this)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
        } else {
            @Suppress("DEPRECATION")
            window.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON)
        }

        b = ActivityLostModeBinding.inflate(layoutInflater)
        setContentView(b.root)
        val edge = b.root.paddingLeft
        ViewCompat.setOnApplyWindowInsetsListener(b.root) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            view.updatePadding(edge + bars.left, edge + bars.top, edge + bars.right, edge + bars.bottom)
            insets
        }
        onBackPressedDispatcher.addCallback(this) { /* stay on the message */ }
        b.lostCall.setOnClickListener { call() }
        b.lostUnlock.setOnClickListener { unlock() }
        render()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        render() // the owner may have sent a new message
    }

    override fun onStart() {
        super.onStart()
        isShowing = true
        render()
    }

    override fun onStop() {
        isShowing = false
        super.onStop()
    }

    override fun onDestroy() {
        if (current?.get() === this) current = null
        super.onDestroy()
    }

    private fun render() {
        val info = DeviceStore(this).lockInfo ?: return finish()
        b.lostMessage.text = info.message
        b.lostPhone.text = info.phone
    }

    /** Calls the owner's number directly: opening the dialer would need the PIN and allow other numbers. */
    @SuppressLint("MissingPermission") // checked by Permissions.canCall
    private fun call() {
        val phone = DeviceStore(this).lockInfo?.phone ?: return
        if (!Permissions.canCall(this)) return callFailed()
        try {
            getSystemService(TelecomManager::class.java).placeCall(Uri.fromParts("tel", phone, null), Bundle())
        } catch (e: Exception) {
            Log.w("TheftLock.Lost", "Couldn't place the call", e)
            callFailed()
        }
    }

    private fun callFailed() = Toast.makeText(this, R.string.lost_call_failed, Toast.LENGTH_LONG).show()

    /** For the owner: asks for the phone's own PIN. */
    private fun unlock() {
        getSystemService(KeyguardManager::class.java).requestDismissKeyguard(
            this,
            object : KeyguardManager.KeyguardDismissCallback() {
                override fun onDismissSucceeded() = LostMode.end(this@LostModeActivity)
            },
        )
    }

    companion object {
        private var current: WeakReference<LostModeActivity>? = null

        /** True while the message is on screen. */
        @Volatile
        var isShowing = false
            private set

        fun close() {
            current?.get()?.let { it.runOnUiThread { it.finishAndRemoveTask() } }
        }
    }
}

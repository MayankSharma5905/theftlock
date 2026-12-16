package com.theftlock.app.ui

import android.Manifest
import android.annotation.SuppressLint
import android.app.admin.DevicePolicyManager
import android.content.ActivityNotFoundException
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.text.format.DateUtils
import android.view.LayoutInflater
import android.view.View
import android.widget.Toast
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.net.toUri
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.isVisible
import androidx.core.view.updatePadding
import androidx.lifecycle.lifecycleScope
import com.google.android.gms.common.api.ResolvableApiException
import com.google.android.gms.location.LocationRequest
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.LocationSettingsRequest
import com.google.android.gms.location.Priority
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import com.google.firebase.messaging.FirebaseMessaging
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning
import com.theftlock.app.Permissions
import com.theftlock.app.R
import com.theftlock.app.data.DeviceStore
import com.theftlock.app.databinding.ActivityMainBinding
import com.theftlock.app.databinding.ItemCheckBinding
import com.theftlock.app.net.ApiClient
import com.theftlock.app.net.ApiException
import com.theftlock.app.service.GuardService
import com.theftlock.app.service.LostMode
import kotlinx.coroutines.launch
import kotlinx.coroutines.tasks.await

/** Two screens: connect this phone (enrollment), then the setup checklist / status. */
class MainActivity : AppCompatActivity() {
    private lateinit var b: ActivityMainBinding
    private val store by lazy { DeviceStore(this) }

    /** True while an already-enrolled phone is being connected again with a new code. */
    private var reconnecting = false
    private var busy = false

    private val notificationPermission =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            if (!granted && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                openSettingsIfBlocked(Manifest.permission.POST_NOTIFICATIONS)
            }
            refresh()
        }

    private val locationPermission =
        registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { result ->
            val fine = result[Manifest.permission.ACCESS_FINE_LOCATION] == true
            val coarse = result[Manifest.permission.ACCESS_COARSE_LOCATION] == true
            when {
                !fine && coarse -> toast(R.string.precise_needed)
                !fine -> openSettingsIfBlocked(Manifest.permission.ACCESS_FINE_LOCATION)
            }
            refresh()
        }

    private val backgroundPermission =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            if (!granted && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                openSettingsIfBlocked(Manifest.permission.ACCESS_BACKGROUND_LOCATION)
            }
            refresh()
        }

    private val callPermission =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            if (!granted) openSettingsIfBlocked(Manifest.permission.CALL_PHONE)
            refresh()
        }

    /** Returning from a system screen (battery, device admin, app settings). */
    private val systemScreen = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { refresh() }

    /** Google Play services' one-tap "turn on location (and Location Accuracy)" dialog. */
    private val locationSettingsDialog =
        registerForActivityResult(ActivityResultContracts.StartIntentSenderForResult()) { refresh() }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        b = ActivityMainBinding.inflate(layoutInflater)
        setContentView(b.root)
        ViewCompat.setOnApplyWindowInsetsListener(b.root) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.ime())
            view.updatePadding(left = bars.left, top = bars.top, right = bars.right, bottom = bars.bottom)
            insets
        }

        b.serverInput.setText(store.apiBaseUrl)
        b.connectButton.setOnClickListener { connect() }
        b.scanButton.setOnClickListener { scanQr() }
        b.cancelEnrollButton.setOnClickListener {
            reconnecting = false
            refresh()
        }
        b.reconnectButton.setOnClickListener {
            reconnecting = true
            b.codeInput.text = null
            refresh()
        }

        handleIntent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleIntent(intent)
    }

    private fun handleIntent(intent: Intent?) {
        if (intent?.action == ACTION_STOP_ALARM) {
            // Reached from the alarm notification's Stop button, which needs the phone unlocked.
            startService(Intent(this, GuardService::class.java).setAction(GuardService.ACTION_STOP_ALARM_LOCAL))
            toast(R.string.alarm_stopped)
            setIntent(Intent(this, MainActivity::class.java)) // don't stop again on rotation
            return
        }
        handleDeepLink(intent)
    }

    override fun onResume() {
        super.onResume()
        LostMode.endIfUnlocked(this)
        refresh()
    }

    /** theftlock://enroll?code=… from the portal's QR code, scanned with the phone's camera app. */
    private fun handleDeepLink(intent: Intent?) {
        val code = intent?.data?.let { parseCode(it.toString()) } ?: return
        if (store.isEnrolled) reconnecting = true
        b.codeInput.setText(code)
        refresh()
    }

    private fun refresh() {
        val showEnroll = !store.isEnrolled || reconnecting
        b.enrollView.isVisible = showEnroll
        b.statusView.isVisible = !showEnroll
        b.cancelEnrollButton.isVisible = reconnecting
        if (!showEnroll) showStatus()
    }

    // ---------------- Enrollment ----------------

    private fun connect() {
        if (busy) return
        val code = b.codeInput.text?.toString().orEmpty().uppercase().replace(Regex("[\\s-]"), "")
        if (code.length != 8) {
            showEnrollError(getString(R.string.enroll_code_missing))
            return
        }
        val baseUrl = DeviceStore.normalizeBaseUrl(b.serverInput.text?.toString().orEmpty())

        setBusy(true)
        lifecycleScope.launch {
            try {
                val fcmToken = try {
                    // Deprecated in favour of register() + onRegistered(), which delivers the token
                    // asynchronously to the service. Enrollment needs it right now, and this still works.
                    @Suppress("DEPRECATION")
                    FirebaseMessaging.getInstance().token.await()
                } catch (e: Exception) {
                    showEnrollError(getString(R.string.enroll_push_failed))
                    return@launch
                }
                val result = ApiClient(baseUrl).enroll(code, fcmToken, fingerprint())
                store.saveEnrollment(result.deviceId, result.deviceName, result.deviceToken, baseUrl, fcmToken)
                reconnecting = false
                b.codeInput.text = null
                showEnrollError(null)
                GuardService.start(this@MainActivity)
                refresh()
            } catch (e: ApiException) {
                showEnrollError(e.message)
            } finally {
                setBusy(false)
            }
        }
    }

    private fun scanQr() {
        val options = GmsBarcodeScannerOptions.Builder().setBarcodeFormats(Barcode.FORMAT_QR_CODE).build()
        GmsBarcodeScanning.getClient(this, options).startScan()
            .addOnSuccessListener { barcode ->
                val code = barcode.rawValue?.let(::parseCode)
                if (code == null) {
                    showEnrollError(getString(R.string.enroll_scan_unrecognized))
                } else {
                    showEnrollError(null)
                    b.codeInput.setText(code)
                    connect()
                }
            }
            .addOnFailureListener { e -> showEnrollError(e.localizedMessage) }
    }

    private fun parseCode(raw: String): String? {
        val text = raw.trim()
        val uri = text.toUri()
        if (uri.scheme == "theftlock" && uri.host == "enroll") return uri.getQueryParameter("code")
        return text.takeIf { it.matches(Regex("^[A-Za-z0-9]{4}-?[A-Za-z0-9]{4}$")) }
    }

    /** Identifies the phone model and build to the server; not used for tracking. */
    private fun fingerprint() =
        "${Build.MANUFACTURER} ${Build.MODEL} | Android ${Build.VERSION.RELEASE} | ${Build.FINGERPRINT}".take(500)

    private fun setBusy(value: Boolean) {
        busy = value
        b.connectButton.isEnabled = !value
        b.scanButton.isEnabled = !value
        b.connectButton.setText(if (value) R.string.enroll_connecting else R.string.enroll_connect)
    }

    private fun showEnrollError(message: String?) {
        b.enrollError.text = message
        b.enrollError.isVisible = message != null
    }

    // ---------------- Status & checklist ----------------

    private data class Check(
        val title: Int,
        val body: Int,
        val isOn: Boolean,
        val canEnable: Boolean = true,
        val action: Int = R.string.allow,
        val enable: () -> Unit,
    )

    private fun checks(): List<Check> = buildList {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            add(Check(R.string.check_notifications, R.string.check_notifications_body, Permissions.hasNotifications(this@MainActivity)) {
                notificationPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
            })
        }
        val precise = Permissions.hasPreciseLocation(this@MainActivity)
        add(Check(R.string.check_location, R.string.check_location_body, precise) {
            locationPermission.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION))
        })
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            add(Check(R.string.check_background, R.string.check_background_body, Permissions.hasBackgroundLocation(this@MainActivity), canEnable = precise) {
                askBackgroundLocation()
            })
        }
        add(Check(R.string.check_location_on, R.string.check_location_on_body, Permissions.isLocationOn(this@MainActivity)) {
            turnOnLocation()
        })
        add(Check(R.string.check_battery, R.string.check_battery_body, Permissions.ignoresBatteryOptimizations(this@MainActivity)) {
            requestBatteryExemption()
        })
        add(Check(R.string.check_admin, R.string.check_admin_body, Permissions.canLock(this@MainActivity)) {
            systemScreen.launch(
                Intent(DevicePolicyManager.ACTION_ADD_DEVICE_ADMIN)
                    .putExtra(DevicePolicyManager.EXTRA_DEVICE_ADMIN, Permissions.adminComponent(this@MainActivity))
                    .putExtra(DevicePolicyManager.EXTRA_ADD_EXPLANATION, getString(R.string.admin_explanation)),
            )
        })
        add(Check(R.string.check_pin, R.string.check_pin_body, Permissions.hasSecureLock(this@MainActivity), action = R.string.set_up) {
            systemScreen.launch(Intent(DevicePolicyManager.ACTION_SET_NEW_PASSWORD))
        })
        add(Check(R.string.check_overlay, R.string.check_overlay_body, Permissions.canShowOverLock(this@MainActivity)) {
            systemScreen.launch(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, "package:$packageName".toUri()))
        })
        add(Check(R.string.check_call, R.string.check_call_body, Permissions.canCall(this@MainActivity)) {
            callPermission.launch(Manifest.permission.CALL_PHONE)
        })
    }

    private fun showStatus() {
        val checks = checks()
        val allOn = checks.all { it.isOn }

        b.statusTitle.setText(
            when {
                store.tokenRejected -> R.string.status_rejected
                allOn -> R.string.status_active
                else -> R.string.status_setup_needed
            },
        )
        b.statusRejected.isVisible = store.tokenRejected
        b.statusDevice.text = getString(R.string.status_device, store.deviceName ?: "—")
        val last = store.lastHeartbeatAt
        b.statusCheckin.text = getString(
            R.string.status_last_checkin,
            if (last == 0L) getString(R.string.status_never)
            else DateUtils.getRelativeTimeSpanString(last, System.currentTimeMillis(), DateUtils.MINUTE_IN_MILLIS),
        )
        b.statusServer.text = store.apiBaseUrl

        b.checklist.removeAllViews()
        for (check in checks) {
            val row = ItemCheckBinding.inflate(LayoutInflater.from(this), b.checklist, false)
            row.checkTitle.setText(check.title)
            row.checkBody.setText(check.body)
            row.checkDone.isVisible = check.isOn
            row.checkAllow.isVisible = !check.isOn
            row.checkAllow.isEnabled = check.canEnable
            row.checkAllow.setText(check.action)
            row.checkAllow.setOnClickListener { check.enable() }
            b.checklist.addView(row.root)
        }

        // Start (or keep) the visible protection service once location is allowed.
        if (Permissions.hasAnyLocation(this)) GuardService.start(this)
    }

    private fun askBackgroundLocation() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return
        MaterialAlertDialogBuilder(this)
            .setTitle(R.string.background_rationale_title)
            .setMessage(R.string.background_rationale_body)
            .setPositiveButton(R.string.continue_) { _, _ ->
                backgroundPermission.launch(Manifest.permission.ACCESS_BACKGROUND_LOCATION)
            }
            .setNegativeButton(android.R.string.cancel, null)
            .show()
    }

    /**
     * Asks Play services to switch on location with high accuracy (GPS + Wi-Fi/cell
     * positioning). The user confirms with one tap; if that dialog isn't available,
     * opens the Location settings screen instead.
     */
    private fun turnOnLocation() {
        val request = LocationSettingsRequest.Builder()
            .addLocationRequest(LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, 10_000L).build())
            .setAlwaysShow(true)
            .build()
        LocationServices.getSettingsClient(this).checkLocationSettings(request)
            .addOnSuccessListener { refresh() }
            .addOnFailureListener { e ->
                if (e is ResolvableApiException) {
                    locationSettingsDialog.launch(IntentSenderRequest.Builder(e.resolution).build())
                } else {
                    systemScreen.launch(Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS))
                }
            }
    }

    @SuppressLint("BatteryLife") // Exemption is core to an anti-theft app; the user confirms it.
    private fun requestBatteryExemption() {
        // Try the direct prompt; some phones don't have it, so fall back to the full list.
        // (resolveActivity() can't be used: package visibility hides system screens on Android 11+.)
        try {
            systemScreen.launch(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, "package:$packageName".toUri()))
        } catch (e: ActivityNotFoundException) {
            systemScreen.launch(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
        }
    }

    /** After a denial with "don't ask again", Android stops showing the prompt: send the user to settings. */
    private fun openSettingsIfBlocked(permission: String) {
        if (ActivityCompat.shouldShowRequestPermissionRationale(this, permission)) return
        MaterialAlertDialogBuilder(this)
            .setMessage(R.string.permission_blocked)
            .setPositiveButton(R.string.open_settings) { _, _ ->
                systemScreen.launch(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, "package:$packageName".toUri()))
            }
            .setNegativeButton(android.R.string.cancel, null)
            .show()
    }

    private fun toast(res: Int) = Toast.makeText(this, res, Toast.LENGTH_LONG).show()

    companion object {
        const val ACTION_STOP_ALARM = "com.theftlock.app.action.STOP_ALARM_FROM_NOTIFICATION"
    }
}

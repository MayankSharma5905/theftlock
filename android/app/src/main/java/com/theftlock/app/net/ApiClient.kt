package com.theftlock.app.net

import android.content.Context
import android.os.SystemClock
import com.theftlock.app.data.DeviceStore
import com.theftlock.app.data.LockInfo
import com.theftlock.app.service.Battery
import com.theftlock.app.service.BatteryInfo
import com.theftlock.app.service.Tracking
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.time.Instant

class ApiException(val status: Int, val code: String, message: String) : Exception(message)

data class EnrollResult(val deviceId: String, val deviceName: String, val deviceToken: String)
data class PendingCommand(val id: String, val type: String, val lock: LockInfo? = null)

/**
 * Talks to the TheftLock server. Contract: docs/api.md.
 * A 401 on a device endpoint marks the stored token as rejected.
 */
class ApiClient(
    private val baseUrl: String,
    private val deviceToken: String? = null,
    private val onUnauthorized: () -> Unit = {},
    /** Current battery, attached to every report the phone sends. */
    private val battery: () -> BatteryInfo? = { null },
    /** Heartbeat and location replies say until when live tracking is on (0 = off), and when that request began. */
    private val onTracking: (until: Long, requestedAt: Long) -> Unit = { _, _ -> },
) {
    /** Adds the phone's battery state to a report, if it can be read. */
    private fun JSONObject.withBattery(): JSONObject = apply {
        runCatching { battery() }.getOrNull()?.let { put("battery", it.toJson()) }
    }

    suspend fun enroll(code: String, fcmToken: String, fingerprint: String): EnrollResult {
        val body = JSONObject().put("code", code).put("fcmToken", fcmToken).put("fingerprint", fingerprint)
        val res = request("POST", "enroll", body)!!
        return EnrollResult(res.getString("deviceId"), res.getString("deviceName"), res.getString("deviceToken"))
    }

    suspend fun heartbeat(fcmToken: String?) {
        val body = JSONObject()
        if (fcmToken != null) body.put("fcmToken", fcmToken)
        request("POST", "heartbeat", body.withBattery())
    }

    suspend fun postLocation(commandId: String?, lat: Double, lng: Double, accuracy: Float?, capturedAtMillis: Long) {
        val body = JSONObject()
            .put("lat", lat)
            .put("lng", lng)
            .put("capturedAt", Instant.ofEpochMilli(capturedAtMillis).toString())
        if (accuracy != null) body.put("accuracy", accuracy.toDouble())
        if (commandId != null) body.put("commandId", commandId)
        request("POST", "location", body.withBattery())
    }

    suspend fun ack(commandId: String, status: String, error: String? = null) {
        val body = JSONObject().put("status", status)
        if (error != null) body.put("error", error.take(500))
        request("POST", "commands/$commandId/ack", body.withBattery())
    }

    suspend fun pendingCommands(): List<PendingCommand> {
        val list = request("GET", "commands/pending", null)!!.getJSONArray("commands")
        return (0 until list.length()).map { i ->
            val c = list.getJSONObject(i)
            val lock = c.optJSONObject("lock")?.let { LockInfo(it.getString("message"), it.getString("phone")) }
            PendingCommand(c.getString("id"), c.getString("type"), lock)
        }
    }

    private suspend fun request(method: String, path: String, body: JSONObject?): JSONObject? =
        withContext(Dispatchers.IO) {
            val requestedAt = SystemClock.elapsedRealtime()
            val conn = try {
                URL(baseUrl + path).openConnection() as HttpURLConnection
            } catch (e: Exception) {
                throw ApiException(0, "BAD_URL", "The server address isn't valid")
            }
            try {
                conn.requestMethod = method
                conn.connectTimeout = 15_000
                conn.readTimeout = 20_000
                conn.setRequestProperty("Accept", "application/json")
                deviceToken?.let { conn.setRequestProperty("Authorization", "Bearer $it") }
                if (body != null) {
                    conn.doOutput = true
                    conn.setRequestProperty("Content-Type", "application/json")
                    conn.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
                }

                val status = conn.responseCode
                val stream = if (status in 200..299) conn.inputStream else conn.errorStream
                val text = stream?.bufferedReader()?.use { it.readText() }.orEmpty()

                if (status == 401 && deviceToken != null) onUnauthorized()
                if (status !in 200..299) {
                    val err = runCatching { JSONObject(text).getJSONObject("error") }.getOrNull()
                    throw ApiException(
                        status,
                        err?.optString("code") ?: "HTTP_$status",
                        err?.optString("message") ?: "Server error ($status)",
                    )
                }
                val json = if (status == 204 || text.isBlank()) null else JSONObject(text)
                if (json != null && json.has("trackingUntil")) {
                    val until = if (json.isNull("trackingUntil")) 0L else Instant.parse(json.getString("trackingUntil")).toEpochMilli()
                    onTracking(until, requestedAt)
                }
                json
            } catch (e: IOException) {
                throw ApiException(0, "NETWORK", "Can't reach the server at $baseUrl")
            } finally {
                conn.disconnect()
            }
        }

    companion object {
        /** Client for an enrolled phone, or null if this phone isn't enrolled. */
        fun forDevice(context: Context): ApiClient? {
            val store = DeviceStore(context)
            val token = store.deviceToken ?: return null
            val appContext = context.applicationContext
            return ApiClient(
                store.apiBaseUrl,
                token,
                onUnauthorized = { store.tokenRejected = true },
                battery = { Battery.read(appContext) },
                onTracking = { until, requestedAt -> Tracking.onServerState(appContext, until, requestedAt) },
            )
        }
    }
}

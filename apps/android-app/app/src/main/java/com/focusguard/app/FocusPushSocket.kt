package com.focusguard.app

import android.content.Context
import android.net.ConnectivityManager
import android.os.PowerManager
import android.util.Base64
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.EOFException
import java.io.InputStream
import java.io.OutputStream
import java.net.InetSocketAddress
import java.net.Socket
import java.net.URI
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicBoolean
import javax.net.ssl.SSLSocketFactory

/**
 * Battery-optimal instruction-driven RFC-6455 WebSocket push channel.
 *
 * Design for always-on + minimal battery drain:
 * - Single kernel-parked TCP socket (0% CPU while idle waiting for server instructions).
 * - Zero continuous WakeLock; acquires a short bounded PARTIAL_WAKE_LOCK only for the ~100ms
 *   it takes to execute an incoming server instruction when the screen is off.
 * - Avoids expensive 254-IP LAN subnet scans in the background when screen is off or on cooldown.
 * - Immediately wakes from reconnect backoff when network state changes or screen turns on.
 */
object FocusPushSocket {

    private val running = AtomicBoolean(false)
    private val listeners = CopyOnWriteArrayList<() -> Unit>()
    @Volatile
    private var uiListener: (() -> Unit)? = null
    @Volatile
    var isConnected: Boolean = false
        private set
    @Volatile
    private var activeSocket: Socket? = null
    @Volatile
    private var workerThread: Thread? = null
    @Volatile
    private var lastBgSubnetScanAt: Long = 0L

    private const val BG_SUBNET_SCAN_COOLDOWN_MS = 3L * 60L * 1000L

    fun setStateListener(listener: (() -> Unit)?) {
        uiListener = listener
    }

    fun addStateListener(listener: () -> Unit) {
        if (!listeners.contains(listener)) {
            listeners.add(listener)
        }
    }

    fun removeStateListener(listener: () -> Unit) {
        listeners.remove(listener)
    }

    private fun notifyStateChanged() {
        runCatching { uiListener?.invoke() }
        for (l in listeners) {
            runCatching { l.invoke() }
        }
    }

    private fun hasAnyNetwork(context: Context): Boolean {
        return runCatching {
            val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
            cm?.activeNetwork != null
        }.getOrDefault(true)
    }

    fun start(context: Context) {
        val appCtx = context.applicationContext
        if (!FocusPrefs.isPaired(appCtx)) return
        if (!running.compareAndSet(false, true)) return

        workerThread = Thread({
            var backoffMs = 2_000L
            while (running.get() && FocusPrefs.isPaired(appCtx)) {
                try {
                    if (!hasAnyNetwork(appCtx)) {
                        isConnected = false
                        notifyStateChanged()
                        runCatching { Thread.sleep(30_000L) }
                        continue
                    }

                    val pm = appCtx.getSystemService(Context.POWER_SERVICE) as? PowerManager
                    val interactive = pm?.isInteractive ?: true
                    val now = System.currentTimeMillis()
                    val allowSubnetScan = interactive && (now - lastBgSubnetScanAt >= BG_SUBNET_SCAN_COOLDOWN_MS)
                    if (allowSubnetScan) {
                        lastBgSubnetScanAt = now
                    }

                    val resolved = FocusBackendClient.resolveBestEndpoint(appCtx, allowSubnetScan = allowSubnetScan)
                    val baseUrl = resolved?.first ?: FocusBackendClient.normalizeBaseUrl(FocusPrefs.backendUrl(appCtx))
                    val mode = resolved?.second ?: if (baseUrl.startsWith("https://", true)) "REMOTE_FALLBACK" else "LAN_PRIMARY"
                    FocusPrefs.setBackendUrl(appCtx, baseUrl)
                    FocusPrefs.setConnectionMode(appCtx, mode)
                    val token = FocusPrefs.deviceToken(appCtx)
                    val deviceId = FocusPrefs.deviceId(appCtx)
                    if (token.isBlank() || deviceId.isBlank()) break

                    val wsUri = buildWsUri(baseUrl, token, deviceId)
                    val host = wsUri.host ?: throw IllegalStateException("Missing WS host")
                    val port = if (wsUri.port > 0) wsUri.port else if (wsUri.scheme == "wss") 443 else 80
                    val socket = if (wsUri.scheme == "wss") {
                        SSLSocketFactory.getDefault().createSocket().apply {
                            keepAlive = true
                            tcpNoDelay = true
                            connect(InetSocketAddress(host, port), 6_000)
                        }
                    } else {
                        val lanNet = FocusBackendClient.findLanNetwork(appCtx)
                        val created = runCatching {
                            lanNet?.socketFactory?.createSocket()?.apply {
                                keepAlive = true
                                tcpNoDelay = true
                                connect(InetSocketAddress(host, port), 5_000)
                            }
                        }.getOrNull()
                        created ?: Socket().apply {
                            keepAlive = true
                            tcpNoDelay = true
                            connect(InetSocketAddress(host, port), 5_000)
                        }
                    }
                    activeSocket = socket
                    socket.soTimeout = 110_000

                    val pathWithQuery = buildString {
                        append(wsUri.rawPath.ifBlank { "/ws" })
                        if (!wsUri.rawQuery.isNullOrBlank()) {
                            append('?').append(wsUri.rawQuery)
                        }
                    }
                    val out = socket.getOutputStream()
                    val input = BufferedInputStream(socket.getInputStream())
                    performHandshake(out, input, host, port, pathWithQuery)

                    isConnected = true
                    backoffMs = 2_000L
                    FocusPrefs.setServerOnline(appCtx, true)
                    val hadOffline = FocusPrefs.clearOfflineAccessOnReconnect(appCtx)
                    if (hadOffline) {
                        FocusBackendClient.showSystemNotice(
                            appCtx,
                            "FocusGuard Back Online",
                            "Connected to Server — offline grace cleared."
                        )
                    }
                    notifyStateChanged()

                    // One-shot initial sync on fresh WS connect so policies/commands queued while offline apply immediately
                    withBriefWakeLock(appCtx, "FocusGuard:WsConnectSync", 15_000L) {
                        runBlocking { FocusBackendClient.syncAll(appCtx, forceTelemetry = false) }
                    }

                    readLoop(appCtx, deviceId, socket, input, out)
                } catch (_: Exception) {
                    isConnected = false
                    notifyStateChanged()
                } finally {
                    isConnected = false
                    runCatching { activeSocket?.close() }
                    activeSocket = null
                }

                if (!running.get() || !FocusPrefs.isPaired(appCtx)) break
                val pm = appCtx.getSystemService(Context.POWER_SERVICE) as? PowerManager
                val maxBackoff = if (pm?.isInteractive == false) 120_000L else 60_000L
                runCatching { Thread.sleep(backoffMs) }
                backoffMs = (backoffMs * 2).coerceAtMost(maxBackoff)
            }
            running.set(false)
            notifyStateChanged()
        }, "FocusGuard-PushWS").apply {
            isDaemon = true
            start()
        }
    }

    fun stop() {
        running.set(false)
        isConnected = false
        runCatching { activeSocket?.close() }
        activeSocket = null
        workerThread?.interrupt()
        workerThread = null
        notifyStateChanged()
    }

    fun triggerImmediatePingOrReconnect(context: Context) {
        if (!FocusPrefs.isPaired(context)) return
        if (!isConnected) {
            stop()
            start(context)
        }
    }

    fun restartOnNetworkChange(context: Context) {
        if (!FocusPrefs.isPaired(context)) return
        lastBgSubnetScanAt = 0L
        stop()
        start(context)
    }

    private inline fun withBriefWakeLock(context: Context, tag: String, timeoutMs: Long, block: () -> Unit) {
        val pm = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
        val wl = runCatching { pm?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, tag) }.getOrNull()
        runCatching { wl?.acquire(timeoutMs) }
        try {
            block()
        } finally {
            runCatching {
                if (wl?.isHeld == true) wl.release()
            }
        }
    }

    private fun buildWsUri(apiBaseUrl: String, token: String, deviceId: String): URI {
        val root = apiBaseUrl.trimEnd('/').removeSuffix("/api/v1")
        val wsRoot = when {
            root.startsWith("https://", true) -> "wss://" + root.substring(8)
            root.startsWith("http://", true) -> "ws://" + root.substring(7)
            else -> "ws://$root"
        }
        return URI("$wsRoot/ws?token=$token&deviceId=$deviceId")
    }

    private fun performHandshake(out: OutputStream, input: InputStream, host: String, port: Int, path: String) {
        val keyBytes = ByteArray(16)
        SecureRandom().nextBytes(keyBytes)
        val secKey = Base64.encodeToString(keyBytes, Base64.NO_WRAP)
        val hostHeader = if (port == 80 || port == 443) host else "$host:$port"

        val headers = buildString {
            append("GET ").append(path).append(" HTTP/1.1\r\n")
            append("Host: ").append(hostHeader).append("\r\n")
            append("Upgrade: websocket\r\n")
            append("Connection: Upgrade\r\n")
            append("Sec-WebSocket-Key: ").append(secKey).append("\r\n")
            append("Sec-WebSocket-Version: 13\r\n\r\n")
        }
        out.write(headers.toByteArray(Charsets.US_ASCII))
        out.flush()

        val sb = StringBuilder()
        var b: Int
        while (true) {
            b = input.read()
            if (b == -1) throw EOFException("WS handshake EOF")
            sb.append(b.toChar())
            if (sb.endsWith("\r\n\r\n")) break
            if (sb.length > 8192) throw IllegalStateException("WS response headers too large")
        }
        val statusLine = sb.toString().lineSequence().firstOrNull().orEmpty()
        if (!statusLine.contains("101")) {
            throw IllegalStateException("WS upgrade failed: $statusLine")
        }
        val expectedAccept = Base64.encodeToString(
            MessageDigest.getInstance("SHA-1")
                .digest((secKey + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").toByteArray(Charsets.US_ASCII)),
            Base64.NO_WRAP
        )
        if (!sb.toString().contains(expectedAccept)) {
            throw IllegalStateException("Invalid Sec-WebSocket-Accept")
        }
    }

    private fun readLoop(ctx: Context, ownDeviceId: String, socket: Socket, input: InputStream, out: OutputStream) {
        while (running.get() && !socket.isClosed) {
            val b1 = input.read()
            if (b1 == -1) break
            val b2 = input.read()
            if (b2 == -1) break

            val opcode = b1 and 0x0F
            val masked = (b2 and 0x80) != 0
            var len = (b2 and 0x7F).toLong()
            if (len == 126L) {
                val h = input.read()
                val l = input.read()
                if (h == -1 || l == -1) break
                len = ((h shl 8) or l).toLong()
            } else if (len == 127L) {
                var ext = 0L
                for (i in 0 until 8) {
                    val v = input.read()
                    if (v == -1) throw EOFException()
                    ext = (ext shl 8) or v.toLong()
                }
                len = ext
            }
            if (len > 1_048_576L) break

            val maskKey = if (masked) ByteArray(4).also { readExact(input, it) } else null
            val payload = ByteArray(len.toInt())
            readExact(input, payload)
            if (maskKey != null) {
                for (i in payload.indices) {
                    payload[i] = (payload[i].toInt() xor maskKey[i % 4].toInt()).toByte()
                }
            }

            when (opcode) {
                0x8 -> break // Close
                0x9 -> writeFrame(out, 0xA, payload) // Ping -> Pong
                0x1 -> {
                    val text = String(payload, Charsets.UTF_8)
                    handleServerPushMessage(ctx, ownDeviceId, text)
                }
            }
        }
    }

    private fun readExact(input: InputStream, buf: ByteArray) {
        var off = 0
        while (off < buf.size) {
            val n = input.read(buf, off, buf.size - off)
            if (n < 0) throw EOFException()
            off += n
        }
    }

    @Synchronized
    private fun writeFrame(out: OutputStream, opcode: Int, payload: ByteArray) {
        out.write(0x80 or (opcode and 0x0F))
        val mask = ByteArray(4).also { SecureRandom().nextBytes(it) }
        when {
            payload.size <= 125 -> out.write(0x80 or payload.size)
            payload.size <= 65535 -> {
                out.write(0x80 or 126)
                out.write((payload.size ushr 8) and 0xFF)
                out.write(payload.size and 0xFF)
            }
            else -> return
        }
        out.write(mask)
        for (i in payload.indices) {
            out.write(payload[i].toInt() xor mask[i % 4].toInt())
        }
        out.flush()
    }

    private fun handleServerPushMessage(ctx: Context, ownDeviceId: String, rawJson: String) {
        val obj = runCatching { JSONObject(rawJson) }.getOrNull() ?: return
        val ev = obj.optString("event", obj.optString("type", "")).uppercase()
        val payload = obj.optJSONObject("payload")

        if (ev == "DEVICE_REVOKED") {
            val dev = payload?.optString("deviceId", "") ?: ""
            if (dev.isBlank() || dev == ownDeviceId) {
                FocusPrefs.clearPairing(ctx)
                FocusKeepAliveService.stop(ctx)
                notifyStateChanged()
            }
            return
        }

        val relevant = ev in setOf(
            "REMOTE_COMMAND",
            "POLICY_UPDATED",
            "POLICY_CREATED",
            "POLICY_DELETED",
            "TIME_EXTENSION_DECIDED",
            "SYNC_NOW",
            "FOCUS_STARTED",
            "FOCUS_ENDED",
            "SYSTEM_CLEAN_RESET"
        )
        if (!relevant) return

        // Filter targeted events so broadcasts for other devices don't wake unnecessary sync
        if (payload != null && payload.has("deviceId")) {
            val targetDev = payload.optString("deviceId", "")
            if (targetDev.isNotBlank() && targetDev != "ALL" && targetDev != ownDeviceId) {
                return
            }
        }

        // Brief bounded wake lock strictly during instruction execution so screen-off commands always complete cleanly
        withBriefWakeLock(ctx, "FocusGuard:ExecInstruction", 15_000L) {
            runBlocking {
                FocusBackendClient.syncAll(ctx, forceTelemetry = false)
            }
        }
        notifyStateChanged()
    }
}

package com.focusguard.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.Uri
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.widget.Toast
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.ByteArrayOutputStream
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.InetAddress
import java.net.NetworkInterface
import java.net.SocketTimeoutException
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Collections
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference

data class PairOutcome(
    val ok: Boolean,
    val sessionId: String = "",
    val status: String = "",
    val deviceId: String = "",
    val deviceToken: String = "",
    val message: String = ""
)

data class PendingCommand(
    val commandId: String,
    val commandType: String,
    val reason: String,
    val target: String,
    val durationMinutes: Int,
    val url: String = "",
    val targetType: String = "",
    val blockMode: String = "",
    val expiresAtMs: Long = 0L,
    val appName: String = "",
    val lockSystemApps: Boolean = false
)

data class SyncedPolicyResult(
    val policyVersion: Int,
    val blockedPackages: Set<String>,
    val allowedPackages: Set<String>,
    val enabledPolicyCount: Int,
    val blockedWebsites: Set<String> = emptySet(),
    val timedBlocks: Map<String, Long> = emptyMap(),
    val appDailyLimitsSeconds: Map<String, Int> = emptyMap(),
    val websiteDailyLimitsSeconds: Map<String, Int> = emptyMap()
)

data class SyncOutcome(
    val ok: Boolean,
    val message: String,
    val policyVersion: Int = 0,
    val syncedAppCount: Int = 0,
    val executedCommands: Int = 0
)

/**
 * Pure JVM helper converting FocusGuard Go backend policy targets & commands into Android rules.
 */
object BackendMapper {

    private val ALIAS_TO_PACKAGES: Map<String, Set<String>> = mapOf(
        "youtube.com" to setOf("com.google.android.youtube"),
        "youtube" to setOf("com.google.android.youtube"),
        "m.youtube.com" to setOf("com.google.android.youtube"),
        "instagram.com" to setOf("com.instagram.android"),
        "instagram" to setOf("com.instagram.android"),
        "facebook.com" to setOf("com.facebook.katana", "com.facebook.lite"),
        "facebook" to setOf("com.facebook.katana", "com.facebook.lite"),
        "tiktok.com" to setOf("com.zhiliaoapp.musically", "com.ss.android.ugc.trill"),
        "tiktok" to setOf("com.zhiliaoapp.musically", "com.ss.android.ugc.trill"),
        "reddit.com" to setOf("com.reddit.frontpage"),
        "reddit" to setOf("com.reddit.frontpage"),
        "twitter.com" to setOf("com.twitter.android"),
        "x.com" to setOf("com.twitter.android"),
        "discord.com" to setOf("com.discord"),
        "discord" to setOf("com.discord"),
        "netflix.com" to setOf("com.netflix.mediaclient"),
        "netflix" to setOf("com.netflix.mediaclient"),
        "snapchat.com" to setOf("com.snapchat.android"),
        "snapchat" to setOf("com.snapchat.android"),
        "chrome" to setOf("com.android.chrome"),
        "browser" to setOf("com.android.chrome")
    )

    fun mapTargetToPackages(targetType: String, targetValue: String): Set<String> {
        val raw = targetValue.trim().lowercase(Locale.US)
            .removePrefix("https://")
            .removePrefix("http://")
            .removePrefix("www.")
            .substringBefore("/")
        if (raw.isEmpty()) return emptySet()

        if (targetType.equals("CATEGORY", ignoreCase = true)) {
            return when (raw.uppercase(Locale.US)) {
                "SOCIAL" -> FocusLogic.SOCIAL_APPS
                "VIDEO", "STREAMING" -> FocusLogic.VIDEO_APPS
                else -> emptySet()
            }
        }

        ALIAS_TO_PACKAGES[raw]?.let { return it }

        val withoutPort = raw.substringBefore(":")
        ALIAS_TO_PACKAGES[withoutPort]?.let { return it }

        // Direct Android package name heuristic (e.g., com.google.android.youtube, tv.twitch.android.app)
        val isDomainTld = withoutPort.endsWith(".com") || withoutPort.endsWith(".org") ||
            withoutPort.endsWith(".net") || withoutPort.endsWith(".io") || withoutPort.endsWith(".bd") || withoutPort.endsWith(".tv")
        if (targetType.equals("APP", ignoreCase = true) && '.' in withoutPort && !isDomainTld) {
            return setOf(withoutPort)
        }
        if ((withoutPort.startsWith("com.") || withoutPort.startsWith("org.")) && '.' in withoutPort && !isDomainTld) {
            return setOf(withoutPort)
        }
        return emptySet()
    }

    fun isLikelyDomain(value: String): Boolean {
        val raw = value.trim().lowercase(Locale.US)
            .removePrefix("https://").removePrefix("http://").removePrefix("www.")
            .substringBefore("/").substringBefore(":")
        if (raw.isBlank() || '.' !in raw) return false
        if (raw.startsWith("com.") || raw.startsWith("org.") || raw.startsWith("net.") || raw.startsWith("app.") || raw.startsWith("io.github.")) {
            return false
        }
        return true
    }

    fun normalizeDomainTarget(value: String): String =
        value.trim().lowercase(Locale.US)
            .removePrefix("https://")
            .removePrefix("http://")
            .removePrefix("www.")
            .substringBefore("/")
            .substringBefore("?")
            .substringBefore("#")
            .substringBefore(":")

    fun parseSyncedPolicies(
        jsonText: String,
        installedApps: List<Pair<String, String>> = emptyList()
    ): SyncedPolicyResult {
        val root = JSONObject(jsonText)
        val version = root.optInt("policyVersion", 1)
        val policies = root.optJSONArray("policies") ?: JSONArray()
        val blocked = mutableSetOf<String>()
        val allowed = mutableSetOf<String>()
        val blockedWebs = mutableSetOf<String>()
        val allowedWebs = mutableSetOf<String>()
        val timedBlocks = mutableMapOf<String, Long>()
        val appLimits = mutableMapOf<String, Int>()
        val webLimits = mutableMapOf<String, Int>()
        val nowMs = System.currentTimeMillis()
        var enabledCount = 0

        for (i in 0 until policies.length()) {
            val policy = policies.optJSONObject(i) ?: continue
            if (!policy.optBoolean("isEnabled", true)) continue
            val expiresAtMs = policy.optLong("expiresAtMs", 0L)
            if (expiresAtMs > 0L && nowMs >= expiresAtMs) continue
            enabledCount++
            val mode = policy.optString("enforcementMode", "BLOCK").uppercase(Locale.US)
            val limitSeconds = policy.optInt("limitSeconds", 0).coerceAtLeast(0)
            val targets = policy.optJSONArray("targets") ?: continue
            for (j in 0 until targets.length()) {
                val target = targets.optJSONObject(j) ?: continue
                val tType = target.optString("targetType", "").uppercase(Locale.US)
                val tValue = target.optString("targetValue", "")
                val isWebTarget = tType == "WEBSITE" || tType == "DOMAIN" || (tType != "APP" && isLikelyDomain(tValue))
                val pkgs = mapTargetToPackages(tType, tValue).toMutableSet()
                if (pkgs.isEmpty() && installedApps.isNotEmpty() && !isWebTarget) {
                    val lower = tValue.trim().lowercase(Locale.US)
                    if (lower.isNotBlank()) {
                        for ((label, pkg) in installedApps) {
                            if (pkg.equals(lower, ignoreCase = true) || label.lowercase(Locale.US) == lower || label.lowercase(Locale.US).contains(lower)) {
                                pkgs.add(pkg)
                            }
                        }
                    }
                }
                if (mode == "ALLOW") {
                    allowed.addAll(pkgs)
                    if (isWebTarget) allowedWebs.add(normalizeDomainTarget(tValue))
                } else {
                    if (expiresAtMs > nowMs) {
                        pkgs.forEach { timedBlocks[it] = maxOf(timedBlocks[it] ?: 0L, expiresAtMs) }
                        if (isWebTarget) {
                            val d = normalizeDomainTarget(tValue)
                            if (d.isNotBlank()) timedBlocks["web:$d"] = maxOf(timedBlocks["web:$d"] ?: 0L, expiresAtMs)
                        }
                    } else if (limitSeconds > 0) {
                        // Daily allowance budget (e.g. allow YouTube 5m/day, allow instagram.com 5m/day)
                        pkgs.forEach { pkg ->
                            val prev = appLimits[pkg]
                            appLimits[pkg] = if (prev == null) limitSeconds else minOf(prev, limitSeconds)
                        }
                        if (isWebTarget) {
                            val d = normalizeDomainTarget(tValue)
                            if (d.isNotBlank()) {
                                val prev = webLimits[d]
                                webLimits[d] = if (prev == null) limitSeconds else minOf(prev, limitSeconds)
                            }
                        }
                    } else {
                        blocked.addAll(pkgs)
                        if (isWebTarget) {
                            val d = normalizeDomainTarget(tValue)
                            if (d.isNotBlank()) blockedWebs.add(d)
                        }
                    }
                }
            }
        }
        allowed.forEach { appLimits.remove(it) }
        allowedWebs.forEach { webLimits.remove(it) }
        return SyncedPolicyResult(
            policyVersion = version,
            blockedPackages = blocked - allowed,
            allowedPackages = allowed,
            enabledPolicyCount = enabledCount,
            blockedWebsites = blockedWebs - allowedWebs,
            timedBlocks = timedBlocks,
            appDailyLimitsSeconds = appLimits,
            websiteDailyLimitsSeconds = webLimits
        )
    }

    fun parsePendingCommands(jsonText: String): List<PendingCommand> {
        val root = JSONObject(jsonText)
        val arr = root.optJSONArray("commands") ?: return emptyList()
        val list = mutableListOf<PendingCommand>()
        for (i in 0 until arr.length()) {
            val item = arr.optJSONObject(i) ?: continue
            val payload = item.optJSONObject("payload") ?: JSONObject()
            list.add(
                PendingCommand(
                    commandId = item.optString("commandId", ""),
                    commandType = item.optString("commandType", "").uppercase(Locale.US),
                    reason = payload.optString("reason", payload.optString("message", "Locked by fleet controller")),
                    target = payload.optString("target", payload.optString("targetValue", "")),
                    durationMinutes = payload.optInt("durationMinutes", 25).coerceIn(1, 240),
                    url = payload.optString("url", ""),
                    targetType = payload.optString("targetType", ""),
                    blockMode = payload.optString("blockMode", ""),
                    expiresAtMs = payload.optLong("expiresAtMs", 0L),
                    appName = payload.optString("appName", ""),
                    lockSystemApps = payload.optBoolean("lockSystemApps", false)
                )
            )
        }
        return list.filter { it.commandId.isNotBlank() && it.commandType.isNotBlank() }
    }
}

/**
 * Lightweight stdlib HTTP client syncing FocusGuard Android with the Go backend.
 */
object FocusBackendClient {

    private const val CONNECT_TIMEOUT_MS = 3500
    private const val READ_TIMEOUT_MS = 8000
    private const val LAN_DISCOVERY_UDP_PORT = 38491
    private const val NOTIFICATION_CHANNEL_ID = "focusguard_remote_alerts"

    @Volatile
    private var lastDiscoveryAttemptAt = 0L
    @Volatile
    private var lastSyncedAppSeconds: Map<String, Int> = emptyMap()
    private val networkMonitorRegistered = AtomicBoolean(false)
    private val syncInFlight = AtomicBoolean(false)
    private val syncPending = AtomicBoolean(false)
    @Volatile
    private var onSyncListener: (() -> Unit)? = null

    fun setSyncListener(listener: (() -> Unit)?) {
        onSyncListener = listener
    }

    fun registerNetworkMonitor(context: Context) {
        val appCtx = context.applicationContext
        if (!networkMonitorRegistered.compareAndSet(false, true)) return
        runCatching {
            val cm = appCtx.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return
            cm.registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: Network) {
                    if (FocusPrefs.isPaired(appCtx)) {
                        FocusKeepAliveService.ensureRunning(appCtx)
                    }
                    FocusPushSocket.restartOnNetworkChange(appCtx)
                    triggerImmediateReconnectSync(appCtx)
                }

                override fun onCapabilitiesChanged(network: Network, networkCapabilities: NetworkCapabilities) {
                    val hasInternet = networkCapabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                    val isWifiOrLan = networkCapabilities.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ||
                        networkCapabilities.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)
                    if (hasInternet) {
                        val shouldPromote = isWifiOrLan && FocusPrefs.connectionMode(appCtx) == "REMOTE_FALLBACK"
                        if (!FocusPrefs.isServerOnline(appCtx) || shouldPromote) {
                            if (FocusPrefs.isPaired(appCtx)) {
                                FocusKeepAliveService.ensureRunning(appCtx)
                            }
                            FocusPushSocket.restartOnNetworkChange(appCtx)
                            triggerImmediateReconnectSync(appCtx)
                        }
                    }
                }

                override fun onLost(network: Network) {
                    FocusPrefs.setServerOnline(appCtx, false)
                    onSyncListener?.invoke()
                }
            })
        }
    }

    private fun triggerImmediateReconnectSync(appCtx: Context) {
        if (!FocusPrefs.isPaired(appCtx)) return
        Thread {
            runBlocking {
                // Allow immediate rediscovery when network transitions back online
                lastDiscoveryAttemptAt = 0L
                syncAll(appCtx)
            }
        }.start()
    }

    private val LOCAL_FALLBACK_URLS = listOf(
        "http://127.0.0.1:3001/api/v1",
        "http://127.0.0.1:8080/api/v1"
    )

    private val EMULATOR_FALLBACK_URLS = listOf(
        "http://10.0.2.2:3001/api/v1",
        "http://10.0.2.2:8080/api/v1"
    )

    private fun isEmulator(): Boolean {
        return Build.FINGERPRINT.startsWith("generic") ||
            Build.FINGERPRINT.startsWith("unknown") ||
            Build.MODEL.contains("google_sdk") ||
            Build.MODEL.contains("Emulator") ||
            Build.MODEL.contains("Android SDK built for x86") ||
            Build.MANUFACTURER.contains("Genymotion") ||
            (Build.BRAND.startsWith("generic") && Build.DEVICE.startsWith("generic")) ||
            "google_sdk" == Build.PRODUCT ||
            Build.HARDWARE.contains("ranchu") ||
            Build.HARDWARE.contains("goldfish")
    }

    private fun isPrivateOrLocalUrl(urlStr: String): Boolean {
        val host = runCatching { URL(urlStr).host.lowercase(Locale.US) }.getOrDefault("")
        if (host.isBlank()) return false
        if (host == "localhost" || host == "127.0.0.1" || host == "10.0.2.2" || host.endsWith(".local")) return true
        if (host.startsWith("192.168.") || host.startsWith("10.")) return true
        if (host.startsWith("172.")) {
            val second = host.removePrefix("172.").substringBefore('.').toIntOrNull() ?: -1
            if (second in 16..31) return true
        }
        return false
    }

    /**
     * Returns an active Wi-Fi or Ethernet Network even when Cellular is the system's default activeNetwork.
     */
    @Suppress("DEPRECATION")
    fun findLanNetwork(context: Context): Network? {
        return runCatching {
            val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return null
            val active = cm.activeNetwork
            val activeCaps = active?.let { cm.getNetworkCapabilities(it) }
            if (active != null && activeCaps != null &&
                (activeCaps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ||
                    activeCaps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET))
            ) {
                return active
            }
            for (net in cm.allNetworks) {
                val caps = cm.getNetworkCapabilities(net) ?: continue
                if (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ||
                    caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)
                ) {
                    return net
                }
            }
            null
        }.getOrNull()
    }

    private fun openHttpConnection(context: Context?, urlStr: String): HttpURLConnection {
        val url = URL(urlStr)
        if (context != null && isPrivateOrLocalUrl(urlStr)) {
            val lanNet = findLanNetwork(context)
            if (lanNet != null) {
                val conn = runCatching { lanNet.openConnection(url) as? HttpURLConnection }.getOrNull()
                if (conn != null) return conn
            }
        }
        return url.openConnection() as HttpURLConnection
    }

    private fun isFocusGuardHealthResponse(code: Int, body: String): Boolean {
        if (code !in 200..299) return false
        val trimmed = body.trim()
        if (trimmed.isEmpty()) return true
        return runCatching {
            val obj = JSONObject(trimmed)
            obj.optString("status").equals("UP", ignoreCase = true) ||
                obj.optString("status").equals("READY", ignoreCase = true) ||
                obj.optString("service").equals("focusguard", ignoreCase = true) ||
                obj.has("version")
        }.getOrDefault(false)
    }

    private fun checkHealth(baseUrl: String, timeoutMs: Int = 550, context: Context? = null, singleShotRoot: Boolean = false): Boolean {
        val clean = normalizeBaseUrl(baseUrl).trimEnd('/')
        val rootHealth = clean.removeSuffix("/api/v1") + "/health"
        val urls = if (singleShotRoot) listOf(rootHealth) else listOf(rootHealth, "$clean/health")
        for (url in urls) {
            val ok = runCatching {
                val conn = openHttpConnection(context, url).apply {
                    requestMethod = "GET"
                    connectTimeout = timeoutMs
                    readTimeout = timeoutMs
                    setRequestProperty("Accept", "application/json")
                }
                try {
                    val code = conn.responseCode
                    val body = if (code in 200..299) {
                        conn.inputStream?.let { BufferedReader(InputStreamReader(it, Charsets.UTF_8)).readText() }.orEmpty()
                    } else ""
                    isFocusGuardHealthResponse(code, body)
                } finally {
                    conn.disconnect()
                }
            }.getOrDefault(false)
            if (ok) return true
        }
        return false
    }

    private fun isCellularOrVirtualInterface(name: String): Boolean {
        val lower = name.lowercase(Locale.US)
        return lower.startsWith("rmnet") ||
            lower.startsWith("ccmni") ||
            lower.startsWith("pdp") ||
            lower.startsWith("wwan") ||
            lower.startsWith("tun") ||
            lower.startsWith("tap") ||
            lower.startsWith("utun") ||
            lower.startsWith("veth") ||
            lower.startsWith("dummy")
    }

    private fun lanInterfaceScore(name: String, ip: String): Int {
        var score = 0
        val lower = name.lowercase(Locale.US)
        if (lower.startsWith("wlan") || lower.startsWith("wl") || lower.startsWith("ap")) score += 50
        else if (lower.startsWith("eth") || lower.startsWith("en")) score += 40
        else if (lower.startsWith("rndis") || lower.startsWith("usb")) score += 30
        if (ip.startsWith("192.168.")) score += 30
        else if (ip.startsWith("10.")) score += 20
        else if (ip.startsWith("172.")) score += 15
        return score
    }

    @Suppress("DEPRECATION")
    private fun isLocalOrWifiTransportActive(context: Context): Boolean {
        if (findLanNetwork(context) != null) return true
        val hasLocalIf = runCatching {
            Collections.list(NetworkInterface.getNetworkInterfaces()).any { iface ->
                iface.isUp && !iface.isLoopback && !isCellularOrVirtualInterface(iface.name) &&
                    iface.interfaceAddresses.any { ia ->
                        val v4 = ia.address as? Inet4Address ?: return@any false
                        val ip = v4.hostAddress ?: return@any false
                        !ip.startsWith("127.") && !ip.startsWith("169.254.")
                    }
            }
        }.getOrDefault(false)
        if (hasLocalIf) return true
        return runCatching {
            val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return true
            val net = cm.activeNetwork ?: return true
            val caps = cm.getNetworkCapabilities(net) ?: return true
            caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ||
                caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) ||
                caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)
        }.getOrDefault(true)
    }

    /**
     * Resolves the best active endpoint with strict priority:
     * 1. PRIMARY: Same-network LAN / Wi-Fi endpoint (low latency local router)
     * 2. PRIMARY REDISCOVERY: UDP LAN broadcast + fast /24 subnet scan if on Wi-Fi and stored LAN IP changed
     * 3. SECONDARY FALLBACK: Cross-network HTTPS/relay endpoint (for mobile data / external Wi-Fi)
     */
    fun resolveBestEndpoint(context: Context, allowSubnetScan: Boolean = true): Pair<String, String>? {
        val onLan = isLocalOrWifiTransportActive(context)
        val lanCandidate = FocusPrefs.lanBackendUrl(context).trim().ifBlank {
            val current = FocusPrefs.backendUrl(context).trim()
            if (current.startsWith("https://", ignoreCase = true)) "" else current
        }

        if (onLan && lanCandidate.isNotBlank() && checkHealth(lanCandidate, 950, context)) {
            return normalizeBaseUrl(lanCandidate) to "LAN_PRIMARY"
        }

        if (onLan && allowSubnetScan) {
            val discovered = discoverBackendUrl(context, skipStoredUrl = true)
            if (!discovered.isNullOrBlank()) {
                FocusPrefs.setLanBackendUrl(context, discovered)
                return discovered to "LAN_PRIMARY"
            }
        }

        val remoteCandidate = FocusPrefs.remoteBackendUrl(context).trim()
        if (remoteCandidate.isNotBlank()) {
            val cleanRemote = normalizeBaseUrl(remoteCandidate)
            if (checkHealth(cleanRemote, 2400, context)) {
                return cleanRemote to "REMOTE_FALLBACK"
            }
        }
        return null
    }

    private fun refreshNetworkConfigFromServer(context: Context, activeBaseUrl: String) {
        runCatching {
            val root = activeBaseUrl.trimEnd('/').removeSuffix("/api/v1")
            val resp = request("GET", "$root/api/lan-info", context = context)
            if (resp.code in 200..299 && resp.body.isNotBlank()) {
                val obj = JSONObject(resp.body)
                val candidates = LinkedHashSet<String>()
                val lanUrlsArr = obj.optJSONArray("lanUrls")
                if (lanUrlsArr != null) {
                    for (i in 0 until lanUrlsArr.length()) {
                        val u = lanUrlsArr.optString(i, "").trim()
                        if (u.isNotBlank() && !u.contains("127.0.0.1")) {
                            candidates.add(normalizeBaseUrl(u))
                        }
                    }
                }
                val lanApi = obj.optString("apiUrl", "").trim()
                if (lanApi.isNotBlank() && !lanApi.contains("127.0.0.1")) {
                    candidates.add(normalizeBaseUrl(lanApi))
                }
                for (candidate in candidates) {
                    if (checkHealth(candidate, 550, context, singleShotRoot = true)) {
                        FocusPrefs.setLanBackendUrl(context, candidate)
                        break
                    }
                }
                val remoteApi = obj.optString("remoteApiUrl", "").trim()
                if (remoteApi.isNotBlank()) {
                    FocusPrefs.setRemoteBackendUrl(context, normalizeBaseUrl(remoteApi))
                }
            }
        }
    }

    private fun computeDirectedBroadcast(address: Inet4Address, prefixLen: Short): InetAddress? {
        if (prefixLen !in 1..30) return null
        return runCatching {
            val bytes = address.address
            val ipInt = ((bytes[0].toInt() and 0xFF) shl 24) or
                ((bytes[1].toInt() and 0xFF) shl 16) or
                ((bytes[2].toInt() and 0xFF) shl 8) or
                (bytes[3].toInt() and 0xFF)
            val mask = if (prefixLen.toInt() == 0) 0 else (-1 shl (32 - prefixLen.toInt()))
            val bcast = ipInt or mask.inv()
            val out = byteArrayOf(
                ((bcast ushr 24) and 0xFF).toByte(),
                ((bcast ushr 16) and 0xFF).toByte(),
                ((bcast ushr 8) and 0xFF).toByte(),
                (bcast and 0xFF).toByte()
            )
            InetAddress.getByAddress(out)
        }.getOrNull()
    }

    /**
     * Automatically finds the FocusGuard backend on the same Wi-Fi/LAN or USB/emulator bridge
     * without requiring the user to copy/paste any Server URL or IP address.
     */
    fun discoverBackendUrl(context: Context, skipStoredUrl: Boolean = false): String? {
        // 1. Check stored URL first unless explicitly recovering from connection loss
        if (!skipStoredUrl) {
            val candidates = linkedSetOf(
                FocusPrefs.lanBackendUrl(context).trim(),
                FocusPrefs.backendUrl(context).trim()
            ).filter { it.isNotBlank() && !it.startsWith("https://", ignoreCase = true) }
            for (stored in candidates) {
                if (checkHealth(stored, 650, context, singleShotRoot = true)) {
                    val norm = normalizeBaseUrl(stored)
                    FocusPrefs.setBackendUrl(context, norm)
                    FocusPrefs.setLanBackendUrl(context, norm)
                    return norm
                }
            }
        }

        val lanNetwork = findLanNetwork(context)

        // 2. UDP broadcast / directed subnet broadcast on port 38491 (with MulticastLock + Wi-Fi network bind)
        val udpCandidates = LinkedHashSet<String>()
        val wifiMgr = runCatching {
            context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
        }.getOrNull()
        val mLock = runCatching {
            wifiMgr?.createMulticastLock("FocusGuardDiscovery")?.apply {
                setReferenceCounted(false)
                acquire()
            }
        }.getOrNull()
        try {
            runCatching {
                DatagramSocket().use { socket ->
                    lanNetwork?.let { runCatching { it.bindSocket(socket) } }
                    socket.broadcast = true
                    socket.soTimeout = 300
                    val probeBytes = "FOCUSGUARD_DISCOVER".toByteArray(Charsets.UTF_8)
                    val destAddrs = LinkedHashSet<InetAddress>()
                    val ifaces = Collections.list(NetworkInterface.getNetworkInterfaces())
                    for (iface in ifaces) {
                        if (!iface.isUp || iface.isLoopback || isCellularOrVirtualInterface(iface.name)) continue
                        for (ia in iface.interfaceAddresses) {
                            ia.broadcast?.let { destAddrs.add(it) }
                            val v4 = ia.address as? Inet4Address
                            if (v4 != null) {
                                computeDirectedBroadcast(v4, ia.networkPrefixLength)?.let { destAddrs.add(it) }
                            }
                        }
                    }
                    runCatching { destAddrs.add(InetAddress.getByName("255.255.255.255")) }
                    if (isEmulator()) {
                        runCatching { destAddrs.add(InetAddress.getByName("10.0.2.2")) }
                    }
                    runCatching { destAddrs.add(InetAddress.getByName("127.0.0.1")) }

                    repeat(2) { pass ->
                        for (addr in destAddrs) {
                            runCatching {
                                socket.send(DatagramPacket(probeBytes, probeBytes.size, addr, LAN_DISCOVERY_UDP_PORT))
                            }
                        }
                        if (pass == 0) Thread.sleep(80L)
                    }

                    val deadline = System.currentTimeMillis() + 950L
                    val buf = ByteArray(2048)
                    while (System.currentTimeMillis() < deadline) {
                        val pkt = DatagramPacket(buf, buf.size)
                        try {
                            socket.receive(pkt)
                            val body = String(pkt.data, 0, pkt.length, Charsets.UTF_8)
                            val obj = JSONObject(body)
                            if (obj.optString("service") == "focusguard") {
                                val arr = obj.optJSONArray("urls")
                                if (arr != null) {
                                    for (i in 0 until arr.length()) {
                                        val u = arr.optString(i, "")
                                        if (u.isNotBlank()) udpCandidates.add(normalizeBaseUrl(u))
                                    }
                                }
                            }
                        } catch (_: SocketTimeoutException) {
                            // Keep waiting until deadline
                        } catch (_: Exception) {
                            break
                        }
                    }
                }
            }
        } finally {
            runCatching { if (mLock?.isHeld == true) mLock.release() }
        }

        for (u in udpCandidates) {
            if (checkHealth(u, 550, context, singleShotRoot = true)) {
                FocusPrefs.setBackendUrl(context, u)
                FocusPrefs.setLanBackendUrl(context, u)
                return u
            }
        }

        // 3. Fast fallback check for USB ADB & Emulator bridge
        val quickFallbacks = if (isEmulator()) LOCAL_FALLBACK_URLS + EMULATOR_FALLBACK_URLS else LOCAL_FALLBACK_URLS
        for (u in quickFallbacks) {
            if (checkHealth(u, 300, context, singleShotRoot = true)) {
                val clean = normalizeBaseUrl(u)
                FocusPrefs.setBackendUrl(context, clean)
                FocusPrefs.setLanBackendUrl(context, clean)
                return clean
            }
        }

        // 4. Parallel /24 Wi-Fi LAN scan (both :3001 web proxy & :8080 direct backend)
        val scanTargets = LinkedHashSet<String>(600)
        val ownIps = HashSet<String>()
        data class PrefixCand(val prefix: String, val score: Int)
        val prefixList = mutableListOf<PrefixCand>()
        runCatching {
            for (iface in Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!iface.isUp || iface.isLoopback || isCellularOrVirtualInterface(iface.name)) continue
                for (ia in iface.interfaceAddresses) {
                    val v4 = ia.address as? Inet4Address ?: continue
                    val ip = v4.hostAddress ?: continue
                    if (ip.startsWith("127.") || ip.startsWith("169.254.")) continue
                    ownIps.add(ip)
                    val dot = ip.lastIndexOf('.')
                    if (dot > 0) {
                        prefixList.add(PrefixCand(ip.substring(0, dot), lanInterfaceScore(iface.name, ip)))
                    }
                }
            }
        }
        val orderedPrefixes = prefixList.sortedByDescending { it.score }.map { it.prefix }.distinct()
        val priorityOctets = listOf(1, 2, 10, 50, 100, 101, 102, 103, 104, 105, 110, 114, 150, 200)
        val scanPorts = listOf(3001, 8080)

        for (prefix in orderedPrefixes) {
            for (lastOctet in priorityOctets) {
                val host = "$prefix.$lastOctet"
                if (host !in ownIps) {
                    for (p in scanPorts) scanTargets.add("http://$host:$p/api/v1")
                }
            }
            for (hostOctet in 1..254) {
                val host = "$prefix.$hostOctet"
                if (host !in ownIps) {
                    for (p in scanPorts) scanTargets.add("http://$host:$p/api/v1")
                }
            }
        }

        if (scanTargets.isNotEmpty()) {
            val found = AtomicReference<String?>(null)
            val pool = Executors.newFixedThreadPool(64)
            try {
                for (candidate in scanTargets) {
                    pool.submit {
                        if (found.get() == null && checkHealth(candidate, 350, context, singleShotRoot = true)) {
                            found.compareAndSet(null, candidate)
                        }
                    }
                }
                pool.shutdown()
                val waitEnd = System.currentTimeMillis() + 5200L
                while (!pool.isTerminated && found.get() == null && System.currentTimeMillis() < waitEnd) {
                    Thread.sleep(50L)
                }
                if (!pool.isTerminated) pool.shutdownNow()
                pool.awaitTermination(200, TimeUnit.MILLISECONDS)
            } catch (_: Exception) {
                pool.shutdownNow()
            }
            found.get()?.let { hit ->
                FocusPrefs.setBackendUrl(context, hit)
                FocusPrefs.setLanBackendUrl(context, hit)
                return hit
            }
        }

        return null
    }

    fun normalizeBaseUrl(rawUrl: String): String {
        var trimmed = rawUrl.trim()
        if (trimmed.isEmpty()) return FocusPrefs.DEFAULT_BACKEND_URL
        if (!trimmed.startsWith("http://", ignoreCase = true) && !trimmed.startsWith("https://", ignoreCase = true)) {
            trimmed = "http://$trimmed"
        }
        trimmed = trimmed.substringBefore("?").substringBefore("#").trimEnd('/')
        if (trimmed.endsWith("/companion.html")) {
            trimmed = trimmed.removeSuffix("/companion.html")
        }
        // Default bare host/IP to HTTP port 3001; preserve explicit ports and HTTPS default port 443
        val afterScheme = trimmed.substringAfter("://")
        val hostPart = afterScheme.substringBefore("/")
        if (!hostPart.contains(":") && !trimmed.startsWith("https://", ignoreCase = true)) {
            val rest = if ('/' in afterScheme) "/" + afterScheme.substringAfter("/") else ""
            trimmed = trimmed.substringBefore("://") + "://" + hostPart + ":3001" + rest
        }
        return if (trimmed.endsWith("/api/v1")) trimmed else "$trimmed/api/v1"
    }

    fun normalizePairingCode(rawCode: String): String {
        val clean = rawCode.trim().uppercase(Locale.US).replace(" ", "").replace("_", "")
        return when {
            clean.isEmpty() -> ""
            clean.startsWith("FG-") -> clean
            clean.startsWith("FG") -> "FG-" + clean.removePrefix("FG")
            else -> "FG-$clean"
        }
    }

    private fun extractErrorMessage(body: String): String = runCatching {
        val obj = JSONObject(body)
        val errObj = obj.optJSONObject("error")
        when {
            errObj != null -> errObj.optString("message", body)
            obj.has("message") -> obj.optString("message", body)
            obj.has("error") -> obj.optString("error", body)
            else -> body
        }
    }.getOrDefault(body)

    private fun isoNow(): String {
        val fmt = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US)
        fmt.timeZone = TimeZone.getTimeZone("UTC")
        return fmt.format(Date())
    }

    private fun todayDate(): String {
        val fmt = SimpleDateFormat("yyyy-MM-dd", Locale.US)
        fmt.timeZone = TimeZone.getTimeZone("UTC")
        return fmt.format(Date())
    }

    private data class HttpResp(val code: Int, val body: String)

    private fun request(
        method: String,
        urlStr: String,
        bodyJson: String? = null,
        bearerToken: String? = null,
        context: Context? = null
    ): HttpResp {
        val conn = openHttpConnection(context, urlStr).apply {
            requestMethod = method
            connectTimeout = CONNECT_TIMEOUT_MS
            readTimeout = READ_TIMEOUT_MS
            setRequestProperty("Accept", "application/json")
            if (!bearerToken.isNullOrBlank()) {
                setRequestProperty("Authorization", "Bearer $bearerToken")
            }
            if (bodyJson != null) {
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
            }
        }
        try {
            if (bodyJson != null) {
                OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { it.write(bodyJson) }
            }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.let { BufferedReader(InputStreamReader(it, Charsets.UTF_8)).readText() }.orEmpty()
            return HttpResp(code, text)
        } finally {
            conn.disconnect()
        }
    }

    suspend fun autoDiscoverServer(context: Context): String? = withContext(Dispatchers.IO) {
        val discovered = discoverBackendUrl(context, skipStoredUrl = true)
        if (!discovered.isNullOrBlank()) {
            FocusPrefs.setBackendUrl(context, discovered)
            FocusPrefs.setLanBackendUrl(context, discovered)
            refreshNetworkConfigFromServer(context, discovered)
        }
        discovered
    }

    suspend fun pairWithCode(context: Context, rawUrl: String, pairingCode: String, deviceName: String): PairOutcome =
        withContext(Dispatchers.IO) {
            val cleanCode = normalizePairingCode(pairingCode)
            if (cleanCode.isBlank()) {
                return@withContext PairOutcome(ok = false, message = "Enter a pairing code from the Web Dashboard.")
            }

            val cleanDeviceName = deviceName.ifBlank { "FocusGuard Android" }
            FocusPrefs.setDeviceName(context, cleanDeviceName)

            val payload = JSONObject()
                .put("pairingCode", cleanCode)
                .put("deviceName", cleanDeviceName)
                .put("platform", "ANDROID")
                .put("clientType", "ANDROID_APP")
                .put("appVersion", "1.2")
                .put("keyAlgorithm", "Ed25519")
                .put("publicKey", "ed25519-android-${cleanDeviceName.hashCode()}")

            val orderedCandidates = LinkedHashSet<String>()
            if (rawUrl.isNotBlank()) {
                orderedCandidates.add(normalizeBaseUrl(rawUrl))
            }
            discoverBackendUrl(context, skipStoredUrl = false)?.let { orderedCandidates.add(it) }
            orderedCandidates.addAll(LOCAL_FALLBACK_URLS)
            if (isEmulator()) {
                orderedCandidates.addAll(EMULATOR_FALLBACK_URLS)
            }
            val savedRemote = FocusPrefs.remoteBackendUrl(context).trim()
            if (savedRemote.isNotBlank()) {
                orderedCandidates.add(normalizeBaseUrl(savedRemote))
            }

            var activeBase = orderedCandidates.firstOrNull() ?: FocusPrefs.DEFAULT_BACKEND_URL
            var resp: HttpResp? = null
            var lastNetworkError: String? = null

            for (candidate in orderedCandidates) {
                try {
                    resp = request("POST", "$candidate/pairing/request", payload.toString(), context = context)
                    activeBase = candidate
                    break
                } catch (e: Exception) {
                    lastNetworkError = "${candidate}: ${e.message ?: "unreachable"}"
                }
            }

            if (resp == null) {
                return@withContext PairOutcome(
                    ok = false,
                    message = "Cannot find FocusGuard server on your Wi-Fi network. Make sure your server is running and both devices are on the same Wi-Fi (${lastNetworkError ?: "no reply"})."
                )
            }

            FocusPrefs.setBackendUrl(context, activeBase)
            if (!activeBase.startsWith("https://", ignoreCase = true)) {
                FocusPrefs.setLanBackendUrl(context, activeBase)
            }

            if (resp.code !in 200..299) {
                val err = extractErrorMessage(resp.body)
                return@withContext PairOutcome(ok = false, message = "Pairing rejected (${resp.code}): $err")
            }

            val obj = JSONObject(resp.body)
            val sessionId = obj.optString("sessionId", "")
            FocusPrefs.setPendingSessionId(context, sessionId)
            if (sessionId.isBlank()) {
                return@withContext PairOutcome(ok = false, message = "Missing pairing session ID from backend.")
            }

            // Poll up to 30s so user has plenty of time to click Approve in the Web Dashboard.
            repeat(30) {
                val polled = pollSessionStatus(context, activeBase, sessionId)
                if (polled.ok && polled.deviceToken.isNotBlank()) return@withContext polled
                if (polled.status == "REJECTED" || polled.status == "EXPIRED") return@withContext polled
                delay(1000L)
            }

            PairOutcome(
                ok = true,
                sessionId = sessionId,
                status = "PENDING_APPROVAL",
                message = "Request sent to $activeBase! Click Approve in Web Dashboard, then tap Check Approval."
            )
        }

    suspend fun pollSessionStatus(context: Context, rawUrl: String? = null, sessionIdOverride: String? = null): PairOutcome =
        withContext(Dispatchers.IO) {
            val explicitUrl = rawUrl?.trim()?.takeIf { it.isNotBlank() }
            val base = when {
                explicitUrl != null -> normalizeBaseUrl(explicitUrl)
                else -> resolveBestEndpoint(context)?.first ?: normalizeBaseUrl(FocusPrefs.backendUrl(context))
            }
            val sessionId = sessionIdOverride ?: FocusPrefs.pendingSessionId(context)
            if (sessionId.isBlank()) {
                return@withContext PairOutcome(ok = false, message = "No pending pairing session.")
            }
            val resp = try {
                request("GET", "$base/pairing/sessions/$sessionId/status", context = context)
            } catch (e: Exception) {
                return@withContext PairOutcome(ok = false, sessionId = sessionId, message = "Status check failed: ${e.message}")
            }
            if (resp.code !in 200..299) {
                return@withContext PairOutcome(ok = false, sessionId = sessionId, message = "Status HTTP ${resp.code}")
            }
            val obj = JSONObject(resp.body)
            val status = obj.optString("status", "")
            val deviceId = obj.optString("deviceId", "")
            val deviceToken = obj.optString("deviceToken", "")
            if (status == "APPROVED" && deviceId.isNotBlank() && deviceToken.isNotBlank()) {
                FocusPrefs.saveCredentials(context, base, deviceId, deviceToken)
                FocusPrefs.setPendingSessionId(context, "")
                FocusKeepAliveService.ensureRunning(context)
                syncAll(context)
                PairOutcome(
                    ok = true,
                    sessionId = sessionId,
                    status = status,
                    deviceId = deviceId,
                    deviceToken = deviceToken,
                    message = "Paired cleanly as ${deviceId.take(8)}…"
                )
            } else {
                PairOutcome(
                    ok = status == "PENDING_APPROVAL",
                    sessionId = sessionId,
                    status = status,
                    message = if (status == "PENDING_APPROVAL") "Waiting for owner approval on Command Center…" else "Status: $status"
                )
            }
        }

    @Volatile
    private var cachedInstalledApps: List<Pair<String, String>> = emptyList()
    @Volatile
    private var cachedAppsAt: Long = 0L

    private fun getInstalledAppsList(context: Context): List<Pair<String, String>> {
        val now = System.currentTimeMillis()
        if (cachedInstalledApps.isNotEmpty() && now - cachedAppsAt < 30_000L) {
            return cachedInstalledApps
        }
        return runCatching {
            val pm = context.packageManager
            val launcherIntent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
            @Suppress("DEPRECATION")
            val resolved = pm.queryIntentActivities(launcherIntent, PackageManager.MATCH_ALL)
            val list = resolved
                .map { it.activityInfo.applicationInfo }
                .filter { it.packageName != context.packageName }
                .distinctBy { it.packageName }
                .map { info -> pm.getApplicationLabel(info).toString() to info.packageName }
                .sortedBy { it.first.lowercase(Locale.US) }
            cachedInstalledApps = list
            cachedAppsAt = now
            list
        }.getOrDefault(cachedInstalledApps)
    }

    private fun showRemoteNotification(context: Context, title: String, message: String) {
        Handler(Looper.getMainLooper()).post {
            Toast.makeText(context, "$title: $message", Toast.LENGTH_LONG).show()
        }
        runCatching {
            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val ch = NotificationChannel(
                    NOTIFICATION_CHANNEL_ID,
                    "FocusGuard Controller Alerts",
                    NotificationManager.IMPORTANCE_HIGH
                )
                nm.createNotificationChannel(ch)
            }
            val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Notification.Builder(context, NOTIFICATION_CHANNEL_ID)
            } else {
                @Suppress("DEPRECATION")
                Notification.Builder(context)
            }
            val notif = builder
                .setSmallIcon(android.R.drawable.ic_dialog_info)
                .setContentTitle(title)
                .setContentText(message)
                .setAutoCancel(true)
                .build()
            nm.notify((System.currentTimeMillis() % 100_000L).toInt(), notif)
        }
    }

    private fun openRemoteUrl(context: Context, rawUrl: String) {
        val clean = rawUrl.trim()
        if (clean.isBlank()) return
        val fullUrl = if (clean.startsWith("http://", true) || clean.startsWith("https://", true)) clean else "https://$clean"
        runCatching {
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(fullUrl)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            context.startActivity(intent)
        }
    }

    private fun resolveTargetPackages(context: Context, target: String): Set<String> {
        val mapped = BackendMapper.mapTargetToPackages("APP", target).toMutableSet()
        val lower = target.trim().lowercase(Locale.US)
        if (lower.isNotBlank()) {
            for ((label, pkg) in getInstalledAppsList(context)) {
                if (pkg.equals(lower, ignoreCase = true) || label.lowercase(Locale.US).contains(lower)) {
                    mapped.add(pkg)
                }
            }
        }
        return mapped
    }

    private fun encodeAppIconDataUri(context: Context, pkg: String): String {
        return runCatching {
            val drawable = context.packageManager.getApplicationIcon(pkg)
            val bmp = Bitmap.createBitmap(36, 36, Bitmap.Config.ARGB_8888)
            val canvas = Canvas(bmp)
            drawable.setBounds(0, 0, 36, 36)
            drawable.draw(canvas)
            val baos = ByteArrayOutputStream()
            bmp.compress(Bitmap.CompressFormat.PNG, 85, baos)
            bmp.recycle()
            "data:image/png;base64," + Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP)
        }.getOrDefault("")
    }

    private fun buildHealthMetadata(context: Context, pendingIconUploads: MutableList<String>): JSONObject {
        val fgPkg = FocusPrefs.lastForegroundPackage(context)
        val fgLabel = FocusPrefs.lastForegroundLabel(context)
        val effectiveBlocked = FocusPrefs.effectiveBlockedApps(context)
        val usageMap = FocusPrefs.todayAppUsageSeconds(context)
        val uploadedIcons = FocusPrefs.uploadedIconPackages(context)
        val blockedArr = JSONArray().apply { effectiveBlocked.sorted().forEach { put(it) } }
        val installed = getInstalledAppsList(context)
        val appsArr = JSONArray()
        installed
            .sortedWith(
                compareByDescending<Pair<String, String>> { it.second == fgPkg }
                    .thenByDescending { it.second in effectiveBlocked }
                    .thenByDescending { usageMap[it.second] ?: 0 }
                    .thenBy { it.first.lowercase(Locale.US) }
            )
            .take(120)
            .forEach { (label, pkg) ->
                val secs = usageMap[pkg] ?: 0
                val obj = JSONObject()
                    .put("label", label)
                    .put("pkg", pkg)
                    .put("category", FocusLogic.categorizeApp(pkg, label))
                    .put("blocked", pkg in effectiveBlocked)
                    .put("foreground", pkg == fgPkg)
                    .put("usedSeconds", secs)
                    .put("usedMinutes", secs / 60)
                if (pkg !in uploadedIcons && pendingIconUploads.size < 18) {
                    val uri = encodeAppIconDataUri(context, pkg)
                    if (uri.isNotBlank()) {
                        obj.put("icon", uri)
                        pendingIconUploads.add(pkg)
                    }
                }
                appsArr.put(obj)
            }
        val webUsageObj = JSONObject()
        FocusPrefs.todayWebsiteUsageSeconds(context).forEach { (dom, sec) ->
            if (sec > 0) webUsageObj.put(dom, sec)
        }
        val activeTarget = fgLabel.ifBlank { fgPkg }.ifBlank { FocusPrefs.topBlockedApps(context, 1).firstOrNull()?.pkg ?: "" }
        return JSONObject()
            .put("activeTarget", activeTarget)
            .put("foregroundPackage", fgPkg)
            .put("foregroundLabel", fgLabel)
            .put("accessibilityOn", FocusPrefs.isServiceEnabled(context))
            .put("deviceAdminActive", FocusDeviceAdminReceiver.isActive(context))
            .put("remoteLocked", FocusPrefs.isRemoteLocked(context))
            .put("systemLockAuthorized", FocusPrefs.isSystemLockDeviceAuthorized(context))
            .put("screenOnSeconds", FocusPrefs.todayScreenOnSeconds(context))
            .put("blockedApps", blockedArr)
            .put("installedApps", appsArr)
            .put("websiteUsage", webUsageObj)
    }

    suspend fun syncAll(context: Context, forceTelemetry: Boolean = true): SyncOutcome = withContext(Dispatchers.IO) {
        if (!syncInFlight.compareAndSet(false, true)) {
            syncPending.set(true)
            return@withContext SyncOutcome(ok = true, message = "Sync queued")
        }
        try {
            var lastResult = performSyncOnce(context, forceTelemetry)
            while (syncPending.getAndSet(false)) {
                lastResult = performSyncOnce(context, forceTelemetry = false)
            }
            lastResult
        } finally {
            syncInFlight.set(false)
        }
    }

    private fun performSyncOnce(context: Context, forceTelemetry: Boolean): SyncOutcome {
        var base = normalizeBaseUrl(FocusPrefs.backendUrl(context))
        var resolvedMode = FocusPrefs.connectionMode(context)
        val deviceId = FocusPrefs.deviceId(context)
        val token = FocusPrefs.deviceToken(context)
        if (deviceId.isBlank() || token.isBlank()) {
            return SyncOutcome(ok = false, message = "Not paired with FocusGuard backend.")
        }

        resolveBestEndpoint(context, allowSubnetScan = forceTelemetry)?.let { (bestUrl, mode) ->
            base = bestUrl
            resolvedMode = mode
        }

        val now = System.currentTimeMillis()
        val stateLabel = when {
            FocusPrefs.isRemoteLocked(context) -> "LOCKED"
            FocusPrefs.isFocusActive(context, now) -> "PROTECTED"
            FocusPrefs.isServiceEnabled(context) -> "STANDBY"
            else -> "UNPROTECTED"
        }

        val topApp = FocusPrefs.lastForegroundLabel(context)
            .ifBlank { FocusPrefs.topBlockedApps(context, 1).firstOrNull()?.pkg ?: "" }

        val wasOnline = FocusPrefs.isServerOnline(context)

        // 1. Heartbeat (includes screen-on time, categories, and up to 18 un-uploaded PNG icons per sync)
        val newIconsUploaded = mutableListOf<String>()
        val hbPayload = JSONObject()
            .put("appVersion", "2.0")
            .put("policyVersion", FocusPrefs.policyVersion(context))
            .put("protectionState", stateLabel)
            .put("connectionMode", resolvedMode)
            .put("healthMetadata", buildHealthMetadata(context, newIconsUploaded).put("connectionMode", resolvedMode))
            .put("timestamp", isoNow())
        var hbResp = runCatching { request("POST", "$base/devices/$deviceId/heartbeat", hbPayload.toString(), token, context) }.getOrNull()
        if (hbResp == null && now - lastDiscoveryAttemptAt > 4_000L) {
            lastDiscoveryAttemptAt = now
            val rediscovered = discoverBackendUrl(context, skipStoredUrl = true)
            if (!rediscovered.isNullOrBlank() && rediscovered != base) {
                hbResp = runCatching { request("POST", "$rediscovered/devices/$deviceId/heartbeat", hbPayload.toString(), token, context) }.getOrNull()
                if (hbResp != null && hbResp.code in 200..299) {
                    base = rediscovered
                    resolvedMode = "LAN_PRIMARY"
                }
            }
            if (hbResp == null) {
                val fallbackRemote = FocusPrefs.remoteBackendUrl(context).trim()
                if (fallbackRemote.isNotBlank()) {
                    val remoteNorm = normalizeBaseUrl(fallbackRemote)
                    if (remoteNorm != base) {
                        hbResp = runCatching { request("POST", "$remoteNorm/devices/$deviceId/heartbeat", hbPayload.toString(), token, context) }.getOrNull()
                        if (hbResp != null && hbResp.code in 200..299) {
                            base = remoteNorm
                            resolvedMode = "REMOTE_FALLBACK"
                        }
                    }
                }
            }
        }
        if (hbResp == null || hbResp.code !in 200..299) {
            FocusPrefs.setServerOnline(context, false)
            FocusPrefs.setConnectionMode(context, "OFFLINE")
            onSyncListener?.invoke()
            val code = hbResp?.code ?: 0
            return SyncOutcome(ok = false, message = if (code == 401 || code == 403) "Device token revoked/expired ($code)" else "Offline / reconnecting ($code)…")
        }
        FocusPrefs.setBackendUrl(context, base)
        FocusPrefs.setConnectionMode(context, resolvedMode)
        refreshNetworkConfigFromServer(context, base)
        if (newIconsUploaded.isNotEmpty()) {
            FocusPrefs.markIconPackagesUploaded(context, newIconsUploaded)
        }
        FocusKeepAliveService.ensureRunning(context)

        FocusPrefs.setServerOnline(context, true)
        val revokedOfflineGrace = FocusPrefs.clearOfflineAccessOnReconnect(context)
        if (!wasOnline && revokedOfflineGrace) {
            val reconnectMsg = "Back Online: Server rules restored — send permission request to unlock"
            FocusPrefs.setLastNudge(context, reconnectMsg)
            showRemoteNotification(context, "FocusGuard Back Online", reconnectMsg)
        }

        // 2. Policy Sync (Apps, Websites, Timed Blocks, Indefinite Blocks)
        var policyVer = FocusPrefs.policyVersion(context)
        var syncedCount = FocusPrefs.remoteBlockedApps(context).size + FocusPrefs.remoteBlockedWebsites(context).size
        val polResp = runCatching {
            request("GET", "$base/device/policies/sync?platform=ANDROID", bearerToken = token, context = context)
        }.getOrNull()
        if (polResp != null && polResp.code in 200..299) {
            val installedForMatch = getInstalledAppsList(context)
            val parsed = runCatching { BackendMapper.parseSyncedPolicies(polResp.body, installedForMatch) }.getOrNull()
            if (parsed != null) {
                policyVer = parsed.policyVersion
                syncedCount = parsed.blockedPackages.size + parsed.blockedWebsites.size +
                    parsed.timedBlocks.size + parsed.appDailyLimitsSeconds.size + parsed.websiteDailyLimitsSeconds.size
                FocusPrefs.setPolicyVersion(context, policyVer)
                FocusPrefs.setRemoteBlockedApps(context, parsed.blockedPackages)
                FocusPrefs.setRemoteBlockedWebsites(context, parsed.blockedWebsites)
                FocusPrefs.setRemoteTimedBlocks(context, parsed.timedBlocks)
                FocusPrefs.setRemoteAppDailyLimits(context, parsed.appDailyLimitsSeconds)
                FocusPrefs.setRemoteWebsiteDailyLimits(context, parsed.websiteDailyLimitsSeconds)
            }
        }

        // 3. Pending Commands
        var cmdsExecuted = 0
        val cmdResp = runCatching { request("GET", "$base/commands/pending", bearerToken = token, context = context) }.getOrNull()
        if (cmdResp != null && cmdResp.code in 200..299) {
            val cmds = runCatching { BackendMapper.parsePendingCommands(cmdResp.body) }.getOrDefault(emptyList())
            for (cmd in cmds) {
                when (cmd.commandType) {
                    "LOCKDOWN_DEVICE", "LOCK_DEVICE" -> {
                        FocusPrefs.setRemoteLocked(context, true, cmd.reason)
                        FocusPrefs.setSystemLockServerRequested(context, cmd.lockSystemApps)
                        showRemoteNotification(context, "FocusGuard Lockdown", cmd.reason.ifBlank { "Device locked by controller" })
                    }
                    "UNLOCK_DEVICE", "LIFT_LOCKDOWN" -> {
                        FocusPrefs.setRemoteLocked(context, false, "")
                        FocusPrefs.setSystemLockServerRequested(context, false)
                        showRemoteNotification(context, "FocusGuard Unlocked", cmd.reason.ifBlank { "Remote lockdown lifted by Server" })
                    }
                    "STOP_APP", "BLOCK_APP" -> {
                        val isWeb = cmd.targetType.equals("WEBSITE", true) ||
                            cmd.targetType.equals("DOMAIN", true) ||
                            BackendMapper.isLikelyDomain(cmd.target)
                        val mappedPkgs = resolveTargetPackages(context, cmd.target)
                        if (cmd.lockSystemApps || mappedPkgs.any { FocusLogic.isSystemPackage(it) }) {
                            FocusPrefs.setSystemLockServerRequested(context, cmd.lockSystemApps)
                        }
                        val domain = BackendMapper.normalizeDomainTarget(cmd.target)
                        val label = cmd.appName.ifBlank { cmd.target }
                        if (cmd.expiresAtMs > System.currentTimeMillis()) {
                            val updatedTimed = FocusPrefs.remoteTimedBlocks(context).toMutableMap()
                            mappedPkgs.forEach { updatedTimed[it] = cmd.expiresAtMs }
                            if (isWeb && domain.isNotBlank()) updatedTimed["web:$domain"] = cmd.expiresAtMs
                            FocusPrefs.setRemoteTimedBlocks(context, updatedTimed)
                            val msg = "Timed Block (${cmd.durationMinutes}m): $label"
                            FocusPrefs.setLastNudge(context, msg)
                            showRemoteNotification(context, "FocusGuard Server Timer", msg)
                        } else {
                            if (mappedPkgs.isNotEmpty()) {
                                FocusPrefs.setRemoteBlockedApps(context, FocusPrefs.remoteBlockedApps(context) + mappedPkgs)
                            }
                            if (isWeb && domain.isNotBlank()) {
                                FocusPrefs.setRemoteBlockedWebsites(context, FocusPrefs.remoteBlockedWebsites(context) + domain)
                            }
                            val msg = "Blocked indefinitely by Server: $label"
                            FocusPrefs.setLastNudge(context, msg)
                            showRemoteNotification(context, "FocusGuard Blocked", msg)
                        }
                    }
                    "RESUME_APP", "UNBLOCK_APP" -> {
                        val isWeb = cmd.targetType.equals("WEBSITE", true) ||
                            cmd.targetType.equals("DOMAIN", true) ||
                            BackendMapper.isLikelyDomain(cmd.target)
                        val mappedPkgs = resolveTargetPackages(context, cmd.target)
                        val domain = BackendMapper.normalizeDomainTarget(cmd.target)
                        val label = cmd.appName.ifBlank { cmd.target }
                        if (mappedPkgs.isNotEmpty()) {
                            FocusPrefs.setRemoteBlockedApps(context, FocusPrefs.remoteBlockedApps(context) - mappedPkgs)
                            FocusPrefs.setBlockedApps(context, FocusPrefs.blockedApps(context) - mappedPkgs)
                            mappedPkgs.forEach { FocusPrefs.removeOfflineGrant(context, it) }
                        }
                        if (isWeb && domain.isNotBlank()) {
                            FocusPrefs.setRemoteBlockedWebsites(context, FocusPrefs.remoteBlockedWebsites(context) - domain)
                            FocusPrefs.removeOfflineGrant(context, domain)
                        }
                        val updatedTimed = FocusPrefs.remoteTimedBlocks(context).toMutableMap()
                        mappedPkgs.forEach { updatedTimed.remove(it) }
                        if (domain.isNotBlank()) updatedTimed.remove("web:$domain")
                        FocusPrefs.setRemoteTimedBlocks(context, updatedTimed)
                        val unlockText = cmd.reason.ifBlank { "Unlocked by Server: $label" }
                        FocusPrefs.setLastNudge(context, unlockText)
                        showRemoteNotification(context, "FocusGuard Unlocked", unlockText)
                    }
                    "START_FOCUS", "REMOTE_FOCUS_START" -> {
                        FocusPrefs.startSession(context, cmd.durationMinutes)
                        showRemoteNotification(context, "Focus Session Started", "${cmd.durationMinutes}m focus started by controller")
                    }
                    "SEND_MESSAGE", "NUDGE", "NOTIFY" -> {
                        val msg = cmd.reason.ifBlank { "Stay focused!" }
                        FocusPrefs.setLastNudge(context, msg)
                        showRemoteNotification(context, "FocusGuard Message", msg)
                    }
                    "OPEN_URL" -> {
                        val targetUrl = cmd.url.ifBlank { cmd.target }
                        if (targetUrl.isNotBlank()) {
                            FocusPrefs.setLastNudge(context, "Study Link: $targetUrl")
                            openRemoteUrl(context, targetUrl)
                            showRemoteNotification(context, "Open Study Link", targetUrl)
                        }
                    }
                }
                val ackPayload = JSONObject().put("status", "SUCCEEDED").put("details", "Applied by Android AccessibilityEngine")
                runCatching { request("POST", "$base/commands/${cmd.commandId}/ack", ackPayload.toString(), token, context) }
                cmdsExecuted++
            }
        }

        // 4. Per-App + Per-Website Usage Delta Sync (persistent snapshot so phone screen time & browsing always sync)
        if (forceTelemetry || FocusPrefs.dirtyUsageSeconds(context) >= 15) {
            val usageMap = FocusPrefs.todayAppUsageSeconds(context)
            val webUsageMap = FocusPrefs.todayWebsiteUsageSeconds(context)
            val combinedUsage = LinkedHashMap<String, Int>(usageMap.size + webUsageMap.size)
            combinedUsage.putAll(usageMap)
            combinedUsage.putAll(webUsageMap)
            val seq = FocusPrefs.nextSyncSequence(context)
            val deltas = JSONArray()
            val prevSnapshot = FocusPrefs.syncedUsageSnapshot(context).ifEmpty { lastSyncedAppSeconds }
            val updatedSnapshot = prevSnapshot.toMutableMap()
            val utcDay = todayDate()
            for ((targetKey, totalSec) in combinedUsage) {
                val prev = prevSnapshot[targetKey] ?: 0
                val delta = (totalSec - prev).coerceIn(0, 43_200)
                if (delta > 0) {
                    deltas.put(
                        JSONObject()
                            .put("id", "android_${deviceId.take(8)}_${utcDay}_${targetKey}_$seq")
                            .put("targetValue", targetKey)
                            .put("durationSeconds", delta)
                            .put("date", utcDay)
                    )
                    updatedSnapshot[targetKey] = totalSec
                }
            }
            if (deltas.length() > 0) {
                val usagePayload = JSONObject()
                    .put("deviceId", deviceId)
                    .put("syncSequence", seq)
                    .put("usageDeltas", deltas)
                val usageResp = runCatching { request("POST", "$base/usage/sync", usagePayload.toString(), token, context) }.getOrNull()
                if (usageResp != null && usageResp.code in 200..299) {
                    lastSyncedAppSeconds = updatedSnapshot
                    FocusPrefs.saveSyncedUsageSnapshot(context, updatedSnapshot)
                    FocusPrefs.clearDirtyUsage(context)
                }
            } else {
                FocusPrefs.clearDirtyUsage(context)
            }
        }

        FocusPrefs.setLastSyncAt(context, System.currentTimeMillis())
        onSyncListener?.invoke()
        return SyncOutcome(
            ok = true,
            message = "Synced policy v$policyVer ($syncedCount targets)",
            policyVersion = policyVer,
            syncedAppCount = syncedCount,
            executedCommands = cmdsExecuted
        )
    }

    fun showSystemNotice(context: Context, title: String, message: String) {
        showRemoteNotification(context, title, message)
    }

    fun reportSpecialBypassEvent(context: Context, target: String, reason: String) {
        val deviceId = FocusPrefs.deviceId(context)
        val token = FocusPrefs.deviceToken(context)
        if (deviceId.isBlank() || token.isBlank()) return
        Thread {
            val base = resolveBestEndpoint(context)?.first ?: normalizeBaseUrl(FocusPrefs.backendUrl(context))
            val payload = JSONObject().put(
                "events",
                JSONArray().put(
                    JSONObject()
                        .put("id", "bypass_${deviceId.take(8)}_${System.currentTimeMillis()}")
                        .put("deviceId", deviceId)
                        .put("eventType", "SPECIAL_REASON_BYPASS")
                        .put("targetValue", target)
                        .put("details", reason)
                        .put("timestamp", isoNow())
                )
            )
            runCatching { request("POST", "$base/events/batch", payload.toString(), token, context) }
        }.start()
    }

    suspend fun requestExtension(context: Context, targetValue: String, minutes: Int, reason: String): Pair<Boolean, String> =
        withContext(Dispatchers.IO) {
            val base = resolveBestEndpoint(context)?.first ?: normalizeBaseUrl(FocusPrefs.backendUrl(context))
            val deviceId = FocusPrefs.deviceId(context)
            val token = FocusPrefs.deviceToken(context)
            if (deviceId.isBlank() || token.isBlank()) {
                return@withContext false to "Pair with FocusGuard backend first."
            }
            val payload = JSONObject()
                .put("deviceId", deviceId)
                .put("deviceName", FocusPrefs.deviceName(context))
                .put("targetValue", targetValue.ifBlank { "Android Restricted Apps" })
                .put("requestedMinutes", minutes)
                .put("reason", reason.ifBlank { "Requested +${minutes}m grace from Android app" })
            val resp = try {
                request("POST", "$base/requests/extension", payload.toString(), token, context)
            } catch (e: Exception) {
                return@withContext false to "Failed: ${e.message}"
            }
            if (resp.code in 200..299) {
                true to "Extension request (+${minutes}m) sent to controller"
            } else {
                false to "Controller error (${resp.code})"
            }
        }
}

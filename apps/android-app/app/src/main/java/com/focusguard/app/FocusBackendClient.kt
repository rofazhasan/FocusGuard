package com.focusguard.app

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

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
    val durationMinutes: Int
)

data class SyncedPolicyResult(
    val policyVersion: Int,
    val blockedPackages: Set<String>,
    val allowedPackages: Set<String>,
    val enabledPolicyCount: Int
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

    fun parseSyncedPolicies(jsonText: String): SyncedPolicyResult {
        val root = JSONObject(jsonText)
        val version = root.optInt("policyVersion", 1)
        val policies = root.optJSONArray("policies") ?: JSONArray()
        val blocked = mutableSetOf<String>()
        val allowed = mutableSetOf<String>()
        var enabledCount = 0

        for (i in 0 until policies.length()) {
            val policy = policies.optJSONObject(i) ?: continue
            if (!policy.optBoolean("isEnabled", true)) continue
            enabledCount++
            val mode = policy.optString("enforcementMode", "BLOCK").uppercase(Locale.US)
            val targets = policy.optJSONArray("targets") ?: continue
            for (j in 0 until targets.length()) {
                val target = targets.optJSONObject(j) ?: continue
                val tType = target.optString("targetType", "")
                val tValue = target.optString("targetValue", "")
                val pkgs = mapTargetToPackages(tType, tValue)
                if (mode == "ALLOW") {
                    allowed.addAll(pkgs)
                } else {
                    blocked.addAll(pkgs)
                }
            }
        }
        return SyncedPolicyResult(
            policyVersion = version,
            blockedPackages = blocked - allowed,
            allowedPackages = allowed,
            enabledPolicyCount = enabledCount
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
                    durationMinutes = payload.optInt("durationMinutes", 25).coerceIn(1, 240)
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

    private val FALLBACK_URLS = listOf(
        "http://192.168.1.102:3001/api/v1",
        "http://192.168.1.102:8080/api/v1",
        "http://127.0.0.1:3001/api/v1",
        "http://127.0.0.1:8080/api/v1",
        "http://10.0.2.2:3001/api/v1",
        "http://10.0.2.2:8080/api/v1"
    )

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
        // If user entered bare host/IP without port (e.g. 192.168.1.102), default to proxy port 3001
        val afterScheme = trimmed.substringAfter("://")
        val hostPart = afterScheme.substringBefore("/")
        if (!hostPart.contains(":")) {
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

    private fun todayDate(): String = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date())

    private data class HttpResp(val code: Int, val body: String)

    private fun request(method: String, urlStr: String, bodyJson: String? = null, bearerToken: String? = null): HttpResp {
        val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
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

    suspend fun pairWithCode(context: Context, rawUrl: String, pairingCode: String, deviceName: String): PairOutcome =
        withContext(Dispatchers.IO) {
            val primaryBase = normalizeBaseUrl(rawUrl)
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
                .put("appVersion", "1.1")
                .put("keyAlgorithm", "Ed25519")
                .put("publicKey", "ed25519-android-${cleanDeviceName.hashCode()}")

            val candidates = (listOf(primaryBase) + FALLBACK_URLS).distinct()
            var activeBase = primaryBase
            var resp: HttpResp? = null
            var lastNetworkError: String? = null

            for (candidate in candidates) {
                try {
                    resp = request("POST", "$candidate/pairing/request", payload.toString())
                    activeBase = candidate
                    break
                } catch (e: Exception) {
                    lastNetworkError = "${candidate}: ${e.message ?: "unreachable"}"
                }
            }

            if (resp == null) {
                return@withContext PairOutcome(
                    ok = false,
                    message = "Cannot reach FocusGuard server. Check Wi-Fi & Backend URL ($primaryBase). Last error: ${lastNetworkError ?: "network error"}"
                )
            }

            FocusPrefs.setBackendUrl(context, activeBase)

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
            val base = normalizeBaseUrl(rawUrl ?: FocusPrefs.backendUrl(context))
            val sessionId = sessionIdOverride ?: FocusPrefs.pendingSessionId(context)
            if (sessionId.isBlank()) {
                return@withContext PairOutcome(ok = false, message = "No pending pairing session.")
            }
            val resp = try {
                request("GET", "$base/pairing/sessions/$sessionId/status")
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

    private fun buildHealthMetadata(context: Context): JSONObject {
        val fgPkg = FocusPrefs.lastForegroundPackage(context)
        val fgLabel = FocusPrefs.lastForegroundLabel(context)
        val effectiveBlocked = FocusPrefs.effectiveBlockedApps(context)
        val blockedArr = JSONArray().apply { effectiveBlocked.sorted().forEach { put(it) } }
        val installed = getInstalledAppsList(context)
        val appsArr = JSONArray()
        installed
            .sortedWith(
                compareByDescending<Pair<String, String>> { it.second == fgPkg }
                    .thenByDescending { it.second in effectiveBlocked }
                    .thenBy { it.first.lowercase(Locale.US) }
            )
            .take(120)
            .forEach { (label, pkg) ->
                appsArr.put(
                    JSONObject()
                        .put("label", label)
                        .put("pkg", pkg)
                        .put("blocked", pkg in effectiveBlocked)
                        .put("foreground", pkg == fgPkg)
                )
            }
        val activeTarget = fgLabel.ifBlank { fgPkg }.ifBlank { FocusPrefs.topBlockedApps(context, 1).firstOrNull()?.pkg ?: "" }
        return JSONObject()
            .put("activeTarget", activeTarget)
            .put("foregroundPackage", fgPkg)
            .put("foregroundLabel", fgLabel)
            .put("accessibilityOn", FocusPrefs.isServiceEnabled(context))
            .put("blockedApps", blockedArr)
            .put("installedApps", appsArr)
    }

    suspend fun syncAll(context: Context): SyncOutcome = withContext(Dispatchers.IO) {
        val base = normalizeBaseUrl(FocusPrefs.backendUrl(context))
        val deviceId = FocusPrefs.deviceId(context)
        val token = FocusPrefs.deviceToken(context)
        if (deviceId.isBlank() || token.isBlank()) {
            return@withContext SyncOutcome(ok = false, message = "Not paired with FocusGuard backend.")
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

        // 1. Heartbeat (includes live foreground app & installed apps inventory)
        val hbPayload = JSONObject()
            .put("appVersion", "1.1")
            .put("policyVersion", FocusPrefs.policyVersion(context))
            .put("protectionState", stateLabel)
            .put("healthMetadata", buildHealthMetadata(context))
            .put("timestamp", isoNow())
        val hbResp = runCatching { request("POST", "$base/devices/$deviceId/heartbeat", hbPayload.toString(), token) }.getOrNull()
        if (hbResp == null || hbResp.code !in 200..299) {
            val code = hbResp?.code ?: 0
            return@withContext SyncOutcome(ok = false, message = if (code == 401 || code == 403) "Device token revoked/expired ($code)" else "Backend unreachable ($code)")
        }

        // 2. Policy Sync
        var policyVer = FocusPrefs.policyVersion(context)
        var syncedCount = FocusPrefs.remoteBlockedApps(context).size
        val polResp = runCatching {
            request("GET", "$base/device/policies/sync?platform=ANDROID", bearerToken = token)
        }.getOrNull()
        if (polResp != null && polResp.code in 200..299) {
            val parsed = runCatching { BackendMapper.parseSyncedPolicies(polResp.body) }.getOrNull()
            if (parsed != null) {
                policyVer = parsed.policyVersion
                syncedCount = parsed.blockedPackages.size
                FocusPrefs.setPolicyVersion(context, policyVer)
                FocusPrefs.setRemoteBlockedApps(context, parsed.blockedPackages)
            }
        }

        // 3. Pending Commands
        var cmdsExecuted = 0
        val cmdResp = runCatching { request("GET", "$base/commands/pending", bearerToken = token) }.getOrNull()
        if (cmdResp != null && cmdResp.code in 200..299) {
            val cmds = runCatching { BackendMapper.parsePendingCommands(cmdResp.body) }.getOrDefault(emptyList())
            for (cmd in cmds) {
                when (cmd.commandType) {
                    "LOCKDOWN_DEVICE", "LOCK_DEVICE" -> {
                        FocusPrefs.setRemoteLocked(context, true, cmd.reason)
                    }
                    "UNLOCK_DEVICE", "LIFT_LOCKDOWN" -> {
                        FocusPrefs.setRemoteLocked(context, false, "")
                    }
                    "STOP_APP" -> {
                        val mapped = BackendMapper.mapTargetToPackages("APP", cmd.target)
                        if (mapped.isNotEmpty()) {
                            FocusPrefs.setRemoteBlockedApps(context, FocusPrefs.remoteBlockedApps(context) + mapped)
                        }
                        if (!FocusPrefs.isFocusActive(context)) {
                            FocusPrefs.setAlwaysOn(context, true)
                        }
                    }
                    "RESUME_APP" -> {
                        val mapped = BackendMapper.mapTargetToPackages("APP", cmd.target)
                        if (mapped.isNotEmpty()) {
                            FocusPrefs.setRemoteBlockedApps(context, FocusPrefs.remoteBlockedApps(context) - mapped)
                            FocusPrefs.setBlockedApps(context, FocusPrefs.blockedApps(context) - mapped)
                        }
                    }
                    "START_FOCUS" -> {
                        FocusPrefs.startSession(context, cmd.durationMinutes)
                    }
                }
                val ackPayload = JSONObject().put("status", "SUCCEEDED").put("details", "Applied by Android AccessibilityEngine")
                runCatching { request("POST", "$base/commands/${cmd.commandId}/ack", ackPayload.toString(), token) }
                cmdsExecuted++
            }
        }

        // 4. Usage Delta Sync
        val today = FocusPrefs.summary(context, now)
        val seq = FocusPrefs.nextSyncSequence(context)
        val deltas = JSONArray()
        if (today.focusToday > 0 || today.blocksToday > 0) {
            deltas.put(
                JSONObject()
                    .put("id", "android_${deviceId.take(8)}_${todayDate()}_$seq")
                    .put("targetValue", topApp.ifBlank { "android.focus.session" })
                    .put("durationSeconds", today.focusToday * 60)
                    .put("date", todayDate())
            )
        }
        val usagePayload = JSONObject()
            .put("deviceId", deviceId)
            .put("syncSequence", seq)
            .put("usageDeltas", deltas)
        runCatching { request("POST", "$base/usage/sync", usagePayload.toString(), token) }

        FocusPrefs.setLastSyncAt(context, System.currentTimeMillis())
        SyncOutcome(
            ok = true,
            message = "Synced policy v$policyVer ($syncedCount targets)",
            policyVersion = policyVer,
            syncedAppCount = syncedCount,
            executedCommands = cmdsExecuted
        )
    }

    suspend fun requestExtension(context: Context, targetValue: String, minutes: Int, reason: String): Pair<Boolean, String> =
        withContext(Dispatchers.IO) {
            val base = normalizeBaseUrl(FocusPrefs.backendUrl(context))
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
                request("POST", "$base/requests/extension", payload.toString(), token)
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

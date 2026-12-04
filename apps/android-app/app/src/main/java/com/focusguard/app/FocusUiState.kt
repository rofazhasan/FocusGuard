package com.focusguard.app

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue

/**
 * Compose-observable view of [FocusPrefs]. Every action writes to the prefs and then
 * re-reads them, so the UI and the accessibility service never disagree.
 */
class FocusUiState(private val context: Context) {

    var serviceOn by mutableStateOf(false)
        private set
    var alwaysOn by mutableStateOf(false)
        private set
    var strict by mutableStateOf(false)
        private set
    var protectSettings by mutableStateOf(false)
        private set
    var sessionEnd by mutableLongStateOf(0L)
        private set
    var sessionLength by mutableLongStateOf(0L)
        private set
    var pauseStart by mutableLongStateOf(0L)
        private set
    var pauseUsed by mutableStateOf(false)
        private set
    var blocked by mutableStateOf<Set<String>>(emptySet())
        private set
    var remoteBlocked by mutableStateOf<Set<String>>(emptySet())
        private set
    var remoteBlockedWebsites by mutableStateOf<Set<String>>(emptySet())
        private set
    var remoteTimedBlocks by mutableStateOf<Map<String, Long>>(emptyMap())
        private set
    var appDailyLimits by mutableStateOf<Map<String, Int>>(emptyMap())
        private set
    var remoteAppDailyLimits by mutableStateOf<Map<String, Int>>(emptyMap())
        private set
    var remoteWebsiteDailyLimits by mutableStateOf<Map<String, Int>>(emptyMap())
        private set
    var serverOnline by mutableStateOf(false)
        private set
    var pushConnected by mutableStateOf(false)
        private set
    var keepAliveActive by mutableStateOf(false)
        private set
    var batteryUnrestricted by mutableStateOf(false)
        private set
    var screenOnSeconds by mutableIntStateOf(0)
        private set
    var systemLockDeviceAuthorized by mutableStateOf(false)
        private set
    var systemLockServerRequested by mutableStateOf(false)
        private set
    var specialBypassUntil by mutableLongStateOf(0L)
        private set
    var deviceAdminActive by mutableStateOf(false)
        private set
    var schedules by mutableStateOf<List<Schedule>>(emptyList())
        private set
    var backendUrl by mutableStateOf(FocusPrefs.DEFAULT_BACKEND_URL)
        private set
    var lanBackendUrl by mutableStateOf("")
        private set
    var remoteBackendUrl by mutableStateOf("")
        private set
    var connectionMode by mutableStateOf("LAN_PRIMARY")
        private set
    var deviceName by mutableStateOf("")
        private set
    var deviceId by mutableStateOf("")
        private set
    var deviceToken by mutableStateOf("")
        private set
    var pendingSessionId by mutableStateOf("")
        private set
    var remoteLocked by mutableStateOf(false)
        private set
    var remoteLockReason by mutableStateOf("")
        private set
    var lastNudgeMessage by mutableStateOf("")
        private set
    var policyVersion by mutableIntStateOf(1)
        private set
    var lastSyncAt by mutableLongStateOf(0L)
        private set
    var syncStatusMessage by mutableStateOf("")
        private set
    var detectedLanUrl by mutableStateOf("")
        private set
    var isDiscovering by mutableStateOf(false)
        private set
    var isSyncing by mutableStateOf(false)
        private set

    /** Bumped on every refresh so stats screens re-read their numbers. */
    var version by mutableIntStateOf(0)
        private set

    init {
        refresh()
    }

    fun refresh() {
        serviceOn = FocusPrefs.isServiceEnabled(context)
        alwaysOn = FocusPrefs.isAlwaysOn(context)
        strict = FocusPrefs.isStrict(context)
        protectSettings = FocusPrefs.protectSettings(context)
        sessionEnd = FocusPrefs.sessionEnd(context)
        sessionLength = FocusPrefs.sessionLength(context)
        pauseStart = FocusPrefs.pauseStart(context)
        pauseUsed = FocusPrefs.pauseUsed(context)
        blocked = FocusPrefs.blockedApps(context)
        remoteBlocked = FocusPrefs.remoteBlockedApps(context)
        remoteBlockedWebsites = FocusPrefs.remoteBlockedWebsites(context)
        remoteTimedBlocks = FocusPrefs.remoteTimedBlocks(context)
        appDailyLimits = FocusPrefs.appDailyLimits(context)
        remoteAppDailyLimits = FocusPrefs.remoteAppDailyLimits(context)
        remoteWebsiteDailyLimits = FocusPrefs.remoteWebsiteDailyLimits(context)
        serverOnline = FocusPrefs.isServerOnline(context)
        pushConnected = FocusPushSocket.isConnected
        keepAliveActive = FocusKeepAliveService.isActive()
        batteryUnrestricted = FocusKeepAliveService.isBatteryOptimizationIgnored(context)
        screenOnSeconds = FocusPrefs.todayScreenOnSeconds(context)
        systemLockDeviceAuthorized = FocusPrefs.isSystemLockDeviceAuthorized(context)
        systemLockServerRequested = FocusPrefs.isSystemLockServerRequested(context)
        specialBypassUntil = FocusPrefs.specialBypassUntil(context)
        deviceAdminActive = FocusDeviceAdminReceiver.isActive(context)
        schedules = FocusPrefs.schedules(context)
        backendUrl = FocusPrefs.backendUrl(context)
        lanBackendUrl = FocusPrefs.lanBackendUrl(context)
        remoteBackendUrl = FocusPrefs.remoteBackendUrl(context)
        connectionMode = FocusPrefs.connectionMode(context)
        deviceName = FocusPrefs.deviceName(context)
        deviceId = FocusPrefs.deviceId(context)
        deviceToken = FocusPrefs.deviceToken(context)
        pendingSessionId = FocusPrefs.pendingSessionId(context)
        remoteLocked = FocusPrefs.isRemoteLocked(context)
        remoteLockReason = FocusPrefs.remoteLockReason(context)
        lastNudgeMessage = FocusPrefs.lastNudgeMessage(context)
        policyVersion = FocusPrefs.policyVersion(context)
        lastSyncAt = FocusPrefs.lastSyncAt(context)
        version++
    }

    val isPaired: Boolean
        get() = deviceId.isNotBlank() && deviceToken.isNotBlank()

    // ---- derived --------------------------------------------------------------------------

    fun activeSchedule(now: Long): Schedule? =
        FocusLogic.activeSchedule(schedules, FocusLogic.dayIndexAt(now), FocusLogic.minuteOfDayAt(now))

    /** A timed session exists (paused or not). */
    fun sessionActive(now: Long): Boolean =
        FocusLogic.effectiveEnd(sessionEnd, pauseStart, now) > now

    fun focusActive(now: Long): Boolean =
        remoteLocked || FocusLogic.isActive(alwaysOn, sessionEnd, pauseStart, now, activeSchedule(now) != null)

    /** Apps can't be removed from the block list while a session or schedule window is on. */
    fun listLocked(now: Long): Boolean = remoteLocked || sessionActive(now) || activeSchedule(now) != null

    /** Protection switches can't be turned off while blocking is on. */
    fun protectionLocked(now: Long): Boolean = remoteLocked || focusActive(now) || sessionActive(now)

    fun sessionFinished(now: Long): Boolean =
        sessionEnd > 0L && FocusLogic.effectiveEnd(sessionEnd, pauseStart, now) <= now

    // ---- actions --------------------------------------------------------------------------

    fun updateBlocked(apps: Set<String>) {
        FocusPrefs.setBlockedApps(context, apps)
        refresh()
    }

    fun updateAppDailyLimit(pkg: String, minutes: Int) {
        FocusPrefs.setAppDailyLimit(context, pkg, minutes)
        refresh()
    }

    fun updateAlwaysOn(value: Boolean) {
        FocusPrefs.setAlwaysOn(context, value)
        refresh()
    }

    fun updateStrict(value: Boolean) {
        FocusPrefs.setStrict(context, value)
        refresh()
    }

    fun setProtect(value: Boolean) {
        FocusPrefs.setProtectSettings(context, value)
        refresh()
    }

    fun startSession(minutes: Int) {
        FocusPrefs.startSession(context, minutes)
        refresh()
    }

    fun pause() {
        FocusPrefs.pauseSession(context)
        refresh()
    }

    fun resume() {
        FocusPrefs.resumeSession(context)
        refresh()
    }

    fun emergencyUnlock() {
        FocusPrefs.emergencyUnlock(context)
        refresh()
    }

    /** Credits and clears a session that has run to its end. */
    fun settle() {
        FocusPrefs.settleSession(context)
        refresh()
    }

    fun saveSchedules(list: List<Schedule>) {
        FocusPrefs.setSchedules(context, list)
        refresh()
    }

    // ---- backend fleet sync ---------------------------------------------------------------

    suspend fun autoDiscoverServer(): String? {
        if (isDiscovering) return detectedLanUrl.ifBlank { null }
        isDiscovering = true
        val hit = FocusBackendClient.autoDiscoverServer(context)
        detectedLanUrl = hit ?: ""
        if (!hit.isNullOrBlank()) {
            syncStatusMessage = "Auto-detected server on Wi-Fi: $hit"
        }
        isDiscovering = false
        refresh()
        return hit
    }

    suspend fun pairWithCode(url: String, code: String, name: String): PairOutcome {
        isSyncing = true
        val res = FocusBackendClient.pairWithCode(context, url, code, name)
        syncStatusMessage = res.message
        isSyncing = false
        refresh()
        return res
    }

    suspend fun checkPendingPairing(url: String): PairOutcome {
        isSyncing = true
        val res = FocusBackendClient.pollSessionStatus(context, url)
        syncStatusMessage = res.message
        isSyncing = false
        refresh()
        return res
    }

    suspend fun syncNow(): SyncOutcome {
        if (isSyncing) return SyncOutcome(ok = false, message = "Sync already running")
        isSyncing = true
        val res = FocusBackendClient.syncAll(context)
        syncStatusMessage = res.message
        isSyncing = false
        refresh()
        return res
    }

    suspend fun requestExtension(targetValue: String, minutes: Int, reason: String): Pair<Boolean, String> {
        val res = FocusBackendClient.requestExtension(context, targetValue, minutes, reason)
        syncStatusMessage = res.second
        refresh()
        return res
    }

    fun dismissNudge() {
        FocusPrefs.clearLastNudge(context)
        refresh()
    }

    fun updateRemoteFallbackUrl(url: String) {
        val clean = url.trim().let {
            if (it.isBlank()) "" else FocusBackendClient.normalizeBaseUrl(it)
        }
        FocusPrefs.setRemoteBackendUrl(context, clean)
        FocusPushSocket.restartOnNetworkChange(context)
        refresh()
    }

    fun updateSystemLockDeviceAuthorization(allowed: Boolean) {
        FocusPrefs.setSystemLockDeviceAuthorized(context, allowed)
        refresh()
    }

    fun deactivateDeviceAdmin(): Boolean {
        val now = System.currentTimeMillis()
        if (remoteLocked || (protectSettings && focusActive(now) && !FocusPrefs.isSpecialBypassActive(context, now))) {
            return false
        }
        val removed = FocusDeviceAdminReceiver.removeActiveAdmin(context)
        refresh()
        return removed
    }

    fun activateSpecialBypass(reason: String) {
        val cleanReason = reason.trim().ifBlank { "Special emergency access on device" }
        FocusPrefs.grantSpecialBypass(context, cleanReason)
        FocusBackendClient.reportSpecialBypassEvent(context, "System & Strict Locks", cleanReason)
        syncStatusMessage = "5m Special-Reason Bypass active ($cleanReason)"
        refresh()
    }

    fun unpairBackend() {
        FocusKeepAliveService.stop(context)
        FocusPrefs.clearPairing(context)
        syncStatusMessage = "Disconnected from backend."
        refresh()
    }
}

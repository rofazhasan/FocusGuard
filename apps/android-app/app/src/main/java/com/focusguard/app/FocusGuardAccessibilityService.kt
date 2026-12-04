package com.focusguard.app

import android.accessibilityservice.AccessibilityService
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.view.accessibility.AccessibilityEvent
import android.view.inputmethod.InputMethodManager
import android.widget.Button
import android.widget.EditText
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import kotlinx.coroutines.runBlocking

/**
 * Watches which app comes to the foreground. While focus is active (timed session, schedule
 * window or always-on) and that app is on the block list, a full-screen overlay covers it.
 * Only the package name of the foreground window is used; screen content is never read.
 */
class FocusGuardAccessibilityService : AccessibilityService() {

    private val handler = Handler(Looper.getMainLooper())
    private var windowManager: WindowManager? = null

    private var overlay: View? = null
    private var overlayPackage: String? = null
    private var overlayTargetKey: String? = null
    private var overlayShownAt = 0L
    private var lastPackage: String? = null
    private var currentWindowClass: String? = null
    private var currentBrowserDomain: String? = null
    private var lastUrlScanAt = 0L
    private var lastTrackedPkg: String? = null
    private var lastTrackedAt: Long = 0L
    private var screenSessionStartedAt: Long = 0L
    private var screenReceiverRegistered: Boolean = false

    private var iconView: ImageView? = null
    private var messageView: TextView? = null
    private var reasonView: TextView? = null
    private var countdownView: TextView? = null
    private var askExtensionButton: Button? = null
    @Volatile
    private var lastBgSyncAt = 0L

    private val screenReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            val now = System.currentTimeMillis()
            when (intent?.action) {
                Intent.ACTION_SCREEN_ON, Intent.ACTION_USER_PRESENT -> {
                    if (screenSessionStartedAt == 0L) screenSessionStartedAt = now
                    FocusPushSocket.triggerImmediatePingOrReconnect(this@FocusGuardAccessibilityService)
                }
                Intent.ACTION_SCREEN_OFF -> {
                    flushForegroundUsage(now)
                    flushScreenOnDuration(now)
                    screenSessionStartedAt = 0L
                    if (FocusPrefs.isPaired(this@FocusGuardAccessibilityService) && FocusPrefs.dirtyUsageSeconds(this@FocusGuardAccessibilityService) > 0) {
                        Thread {
                            runBlocking { FocusBackendClient.syncAll(this@FocusGuardAccessibilityService, forceTelemetry = true) }
                        }.start()
                    }
                }
            }
        }
    }

    /** Runs once a second while the overlay is up: updates the countdown, drops it when focus/timer ends. */
    private val ticker = object : Runnable {
        override fun run() {
            val pkg = overlayPackage
            if (overlay == null || pkg == null) return
            val now = System.currentTimeMillis()
            FocusPrefs.settleSession(this@FocusGuardAccessibilityService, now)
            val settledOffline = FocusPrefs.settleOfflineTimer(this@FocusGuardAccessibilityService, now)
            if (settledOffline != null) {
                FocusBackendClient.showSystemNotice(
                    this@FocusGuardAccessibilityService,
                    "Offline Wait Timer Finished",
                    "Temporary access granted for $settledOffline until server reconnects."
                )
            }
            if (!shouldEnforceOverlay(pkg, currentBrowserDomain, now)) {
                removeOverlay()
                return
            }
            updateTexts(now)
            handler.postDelayed(this, 1000L)
        }
    }

    /** Fires when a pause or a schedule window changes state while an app is open. */
    private val recheck = Runnable { evaluate(liveForegroundPackage(), System.currentTimeMillis()) }

    /** Lightweight 1-second ticker active ONLY when the current foreground app/site has a daily quota limit. */
    private val quotaTicker = object : Runnable {
        override fun run() {
            val now = System.currentTimeMillis()
            val pkg = liveForegroundPackage()
            if (pkg == null || pkg == packageName || overlay != null) return
            val hasAppLimit = FocusPrefs.effectiveAppDailyLimitSeconds(this@FocusGuardAccessibilityService, pkg) > 0
            val hasWebLimit = pkg in FocusLogic.BROWSER_PACKAGES &&
                FocusPrefs.effectiveWebsiteDailyLimitSeconds(this@FocusGuardAccessibilityService, currentBrowserDomain) > 0
            if (!hasAppLimit && !hasWebLimit) return
            flushForegroundUsage(now)
            flushScreenOnDuration(now)
            if (shouldEnforceOverlay(pkg, currentBrowserDomain, now)) {
                showOverlay(pkg, now)
                return
            }
            handler.postDelayed(this, 1000L)
        }
    }

    /** Instruction-driven battery saver: WS handles instant pushes; 60s safety check syncs if WS down or dirty telemetry >= 20s. */
    private val periodicSync = object : Runnable {
        override fun run() {
            val now = System.currentTimeMillis()
            val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager
            if (pm?.isInteractive != false) {
                flushForegroundUsage(now)
                flushScreenOnDuration(now)
                maybeBackgroundSync(now)
            }
            handler.postDelayed(this, 60_000L)
        }
    }

    override fun onServiceConnected() {
        super.onServiceConnected()
        windowManager = getSystemService(WINDOW_SERVICE) as WindowManager
        screenSessionStartedAt = System.currentTimeMillis()
        if (!screenReceiverRegistered) {
            val filter = IntentFilter().apply {
                addAction(Intent.ACTION_SCREEN_ON)
                addAction(Intent.ACTION_SCREEN_OFF)
                addAction(Intent.ACTION_USER_PRESENT)
            }
            registerReceiver(screenReceiver, filter)
            screenReceiverRegistered = true
        }
        FocusBackendClient.setSyncListener {
            handler.post {
                val livePkg = liveForegroundPackage()
                if (livePkg != null && livePkg in FocusLogic.BROWSER_PACKAGES) {
                    scanBrowserDomain()?.let { currentBrowserDomain = it }
                }
                evaluate(livePkg, System.currentTimeMillis())
            }
        }
        FocusBackendClient.registerNetworkMonitor(this)
        FocusKeepAliveService.ensureRunning(this)
        handler.removeCallbacks(periodicSync)
        handler.postDelayed(periodicSync, 2_000L)
    }

    private fun liveForegroundPackage(): String? {
        val activePkg = runCatching { rootInActiveWindow?.packageName?.toString() }.getOrNull()
        if (!activePkg.isNullOrBlank() && activePkg != packageName && !isTransient(activePkg)) {
            lastPackage = activePkg
            return activePkg
        }
        return lastPackage
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        val type = event?.eventType ?: return
        if (type != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED && type != AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED) {
            return
        }
        val pkg = event.packageName?.toString() ?: lastPackage ?: return
        val now = System.currentTimeMillis()
        FocusPrefs.settleSession(this, now)

        if (type == AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED) {
            if (pkg in FocusLogic.BROWSER_PACKAGES && now - lastUrlScanAt >= 450L) {
                lastUrlScanAt = now
                val domain = scanBrowserDomain()
                if (domain != null && domain != currentBrowserDomain) {
                    flushForegroundUsage(now)
                    currentBrowserDomain = domain
                    FocusPrefs.setLastForegroundApp(this, pkg, domain)
                    evaluate(pkg, now)
                }
            }
            return
        }

        if (pkg == packageName) {
            if (overlay != null && now - overlayShownAt > OWN_EVENT_GRACE_MS) removeOverlay()
            lastPackage = null
            currentBrowserDomain = null
            handler.removeCallbacks(recheck)
            FocusPrefs.setLastForegroundApp(this, pkg, "FocusGuard")
            return
        }

        if (isTransient(pkg)) return

        flushForegroundUsage(now)
        flushScreenOnDuration(now)
        lastTrackedPkg = pkg
        lastTrackedAt = now
        val switchedFromDifferentBrowser = lastPackage != pkg
        lastPackage = pkg
        if (type == AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) {
            currentWindowClass = event.className?.toString() ?: ""
        }
        currentBrowserDomain = if (pkg in FocusLogic.BROWSER_PACKAGES) {
            scanBrowserDomain() ?: if (switchedFromDifferentBrowser) null else currentBrowserDomain
        } else {
            null
        }
        FocusPrefs.setLastForegroundApp(this, pkg, currentBrowserDomain ?: appLabel(pkg))
        evaluate(pkg, now)
    }

    private fun scanBrowserDomain(): String? {
        val root = rootInActiveWindow ?: return currentBrowserDomain
        val candidateIds = listOf(
            "com.android.chrome:id/url_bar",
            "com.sec.android.app.sbrowser:id/location_bar_edit_text",
            "org.mozilla.firefox:id/mozac_browser_toolbar_url_view",
            "org.mozilla.firefox:id/url_bar_title",
            "com.brave.browser:id/url_bar",
            "com.microsoft.emmx:id/url_bar",
            "com.opera.browser:id/url_field",
            "com.opera.mini.native:id/url_field"
        )
        for (id in candidateIds) {
            val nodes = runCatching { root.findAccessibilityNodeInfosByViewId(id) }.getOrNull()
            val first = nodes?.firstOrNull()?.text?.toString()
            val domain = FocusLogic.extractDomainFromUrlBar(first)
            if (domain != null) return domain
        }
        // Fallback: shallow BFS (max 25 nodes) looking for EditText/URL-bar text when browser changes view ID
        val queue = ArrayDeque<android.view.accessibility.AccessibilityNodeInfo>()
        queue.add(root)
        var visited = 0
        while (queue.isNotEmpty() && visited < 25) {
            val node = queue.removeFirst()
            visited++
            val cls = node.className?.toString().orEmpty()
            val vid = node.viewIdResourceName.orEmpty().lowercase()
            if (cls.endsWith("EditText") || vid.contains("url") || vid.contains("omnibox") || vid.contains("address")) {
                val txt = node.text?.toString()
                val domain = FocusLogic.extractDomainFromUrlBar(txt)
                if (domain != null) return domain
            }
            for (i in 0 until node.childCount) {
                node.getChild(i)?.let { queue.add(it) }
            }
        }
        return null
    }

    private fun flushForegroundUsage(now: Long) {
        val prev = lastTrackedPkg
        val started = lastTrackedAt
        if (!prev.isNullOrBlank() && started > 0L && prev != packageName) {
            val deltaSec = ((now - started) / 1000L).toInt().coerceIn(0, 120)
            if (deltaSec > 0) {
                FocusPrefs.incrementAppUsageSeconds(this, prev, deltaSec)
                if (prev in FocusLogic.BROWSER_PACKAGES) {
                    currentBrowserDomain?.takeIf { it.isNotBlank() }?.let { dom ->
                        FocusPrefs.incrementWebsiteUsageSeconds(this, dom, deltaSec)
                    }
                }
                lastTrackedAt = now
            }
        } else {
            lastTrackedAt = now
        }
    }

    private fun flushScreenOnDuration(now: Long) {
        if (screenSessionStartedAt <= 0L) {
            screenSessionStartedAt = now
            return
        }
        val deltaSec = ((now - screenSessionStartedAt) / 1000L).toInt().coerceIn(0, 180)
        if (deltaSec > 0) {
            FocusPrefs.incrementScreenOnSeconds(this, deltaSec)
        }
        screenSessionStartedAt = now
    }

    private fun maybeBackgroundSync(now: Long) {
        if (!FocusPrefs.isPaired(this)) return
        FocusKeepAliveService.ensureRunning(this)
        val dirty = FocusPrefs.dirtyUsageSeconds(this)
        val needSafetySync = !FocusPushSocket.isConnected || dirty >= 20
        if (!needSafetySync) return
        if (now - lastBgSyncAt < 30_000L) return
        lastBgSyncAt = now
        Thread {
            runBlocking { FocusBackendClient.syncAll(this@FocusGuardAccessibilityService, forceTelemetry = dirty >= 15) }
            handler.post {
                val livePkg = liveForegroundPackage()
                if (livePkg != null && livePkg in FocusLogic.BROWSER_PACKAGES) {
                    scanBrowserDomain()?.let { currentBrowserDomain = it }
                }
                evaluate(livePkg, System.currentTimeMillis())
            }
        }.start()
    }

    private fun blockedWebsiteFor(domain: String?, now: Long): String? {
        if (domain.isNullOrBlank()) return null
        val blockedWebs = FocusPrefs.effectiveRemoteBlockedWebsites(this, now)
        if (FocusLogic.isDomainBlocked(domain, blockedWebs)) return domain
        val webLimitSec = FocusPrefs.effectiveWebsiteDailyLimitSeconds(this, domain)
        if (webLimitSec > 0 && FocusPrefs.websiteUsedSecondsForDomain(this, domain) >= webLimitSec) {
            return domain
        }
        return null
    }

    private fun isDailyLimitExceeded(pkg: String, domain: String?): Boolean {
        val appLimitSec = FocusPrefs.effectiveAppDailyLimitSeconds(this, pkg)
        if (appLimitSec > 0) {
            val used = FocusPrefs.todayAppUsageSeconds(this)[pkg] ?: 0
            if (used >= appLimitSec) return true
        }
        if (pkg in FocusLogic.BROWSER_PACKAGES && !domain.isNullOrBlank()) {
            val webLimitSec = FocusPrefs.effectiveWebsiteDailyLimitSeconds(this, domain)
            if (webLimitSec > 0 && FocusPrefs.websiteUsedSecondsForDomain(this, domain) >= webLimitSec) {
                return true
            }
        }
        return false
    }

    private fun isRemoteBlocked(pkg: String, domain: String?, now: Long): Boolean {
        if (FocusLogic.isSystemPackage(pkg)) {
            if (FocusPrefs.isSpecialBypassActive(this, now)) return false
            if (!FocusPrefs.isDualSystemLockActive(this)) return false
            return pkg in FocusPrefs.effectiveRemoteBlockedApps(this, now) || FocusPrefs.isRemoteLocked(this)
        }
        if (FocusPrefs.isSpecialBypassActive(this, now) && FocusPrefs.isRemoteLocked(this)) {
            return false
        }
        if (FocusPrefs.isRemoteLocked(this) && pkg != packageName && !FocusLogic.isSafeDuringLockdown(pkg)) {
            return true
        }
        if (pkg in FocusPrefs.effectiveRemoteBlockedApps(this, now)) return true
        if (blockedWebsiteFor(domain, now) != null) return true
        return false
    }

    private fun isDeviceAdminTamperWindow(pkg: String, now: Long): Boolean {
        if (pkg != "com.android.settings") return false
        val cls = currentWindowClass ?: return false
        if (!cls.contains("DeviceAdminAdd", ignoreCase = true)) return false
        if (!FocusDeviceAdminReceiver.isActive(this)) return false
        if (FocusPrefs.isSpecialBypassActive(this, now)) return false
        val enforceGuard = FocusPrefs.isRemoteLocked(this) ||
            (FocusPrefs.protectSettings(this) && FocusPrefs.isFocusActive(this, now))
        if (!enforceGuard) return false
        val root = rootInActiveWindow ?: return true
        val hits = runCatching { root.findAccessibilityNodeInfosByText("FocusGuard") }.getOrNull()
        return !hits.isNullOrEmpty()
    }

    private fun shouldEnforceOverlay(pkg: String, domain: String?, now: Long): Boolean {
        if (isDeviceAdminTamperWindow(pkg, now)) return true
        if (isRemoteBlocked(pkg, domain, now)) return true
        if (isDailyLimitExceeded(pkg, domain)) return true
        if (FocusPrefs.isFocusActive(this, now) && isBlocked(pkg)) return true
        return false
    }

    private fun evaluate(pkg: String?, now: Long) {
        handler.removeCallbacks(recheck)
        handler.removeCallbacks(quotaTicker)
        if (pkg == null) return
        if (shouldEnforceOverlay(pkg, currentBrowserDomain, now)) {
            showOverlay(pkg, now)
        } else {
            removeOverlay()
            val hasQuota = FocusPrefs.effectiveAppDailyLimitSeconds(this, pkg) > 0 ||
                (pkg in FocusLogic.BROWSER_PACKAGES && FocusPrefs.effectiveWebsiteDailyLimitSeconds(this, currentBrowserDomain) > 0)
            if (hasQuota) {
                handler.postDelayed(quotaTicker, 1000L)
            }
            if (isBlocked(pkg)) {
                val wakes = mutableListOf<Long>()
                val pauseStart = FocusPrefs.pauseStart(this)
                if (FocusLogic.isPaused(pauseStart, now)) {
                    wakes += pauseStart + FocusLogic.PAUSE_MAX_MILLIS - now
                }
                FocusPrefs.millisUntilScheduleChange(this, now)?.let { wakes += it }
                wakes.minOrNull()?.let { handler.postDelayed(recheck, it + 50L) }
            }
        }
    }

    private fun isBlocked(pkg: String): Boolean = FocusLogic.shouldBlock(
        packageName = pkg,
        blockedApps = FocusPrefs.effectiveBlockedApps(this),
        protectSettings = FocusPrefs.protectSettings(this),
        ownPackage = packageName,
        remoteLocked = FocusPrefs.isRemoteLocked(this),
        systemLockDualAuthorized = FocusPrefs.isDualSystemLockActive(this) && !FocusPrefs.isSpecialBypassActive(this)
    )

    private fun isTransient(pkg: String): Boolean =
        pkg == "android" || pkg == "com.android.systemui" || pkg in inputMethodPackages()

    private fun inputMethodPackages(): Set<String> {
        val imm = getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
            ?: return emptySet()
        return imm.enabledInputMethodList.map { it.packageName }.toSet()
    }

    private fun appLabel(pkg: String): String = try {
        packageManager.getApplicationLabel(packageManager.getApplicationInfo(pkg, 0)).toString()
    } catch (e: PackageManager.NameNotFoundException) {
        pkg
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

    private fun rounded(color: Int, radiusDp: Int) = GradientDrawable().apply {
        setColor(color)
        cornerRadius = dp(radiusDp).toFloat()
    }

    // ---- overlay text ---------------------------------------------------------------------

    private fun sessionOn(now: Long): Boolean {
        val pauseStart = FocusPrefs.pauseStart(this)
        return FocusLogic.isSessionRunning(FocusPrefs.sessionEnd(this), pauseStart, now) &&
            !FocusLogic.isPaused(pauseStart, now)
    }

    private fun activeOverlayKey(pkg: String, now: Long): String {
        val blockedWeb = blockedWebsiteFor(currentBrowserDomain, now)
        return blockedWeb ?: pkg
    }

    private fun reasonText(now: Long): String {
        val targetKey = overlayTargetKey ?: overlayPackage ?: ""
        val pkg = overlayPackage ?: ""
        val webLim = FocusPrefs.effectiveWebsiteDailyLimitSeconds(this, targetKey)
        if (webLim > 0 && FocusPrefs.websiteUsedSecondsForDomain(this, targetKey) >= webLim) {
            return "Daily website limit reached (${(webLim / 60).coerceAtLeast(1)}m/day)"
        }
        val appLim = FocusPrefs.effectiveAppDailyLimitSeconds(this, pkg)
        if (appLim > 0 && (FocusPrefs.todayAppUsageSeconds(this)[pkg] ?: 0) >= appLim) {
            return "Daily app limit reached (${(appLim / 60).coerceAtLeast(1)}m/day)"
        }
        val serverTimerEnd = FocusPrefs.serverTimedExpiry(this, targetKey, now)
        if (serverTimerEnd > now) {
            return "Blocked by Server Timer"
        }
        if (FocusPrefs.isRemoteLocked(this)) {
            val r = FocusPrefs.remoteLockReason(this).ifBlank { "Controller policy lockdown" }
            return "Remote Lockdown: $r"
        }
        if (targetKey in FocusPrefs.effectiveRemoteBlockedApps(this, now) || targetKey in FocusPrefs.effectiveRemoteBlockedWebsites(this, now)) {
            return if (FocusPrefs.isServerOnline(this)) {
                "Blocked indefinitely by Server (permission required)"
            } else {
                "Offline Mode: wait out straight timer to unlock"
            }
        }
        val schedule = FocusPrefs.activeSchedule(this, now)
        return when {
            sessionOn(now) -> "Focus session"
            schedule != null -> "Schedule: ${schedule.name}"
            else -> "Always-on blocking"
        }
    }

    private fun countdownText(now: Long): String {
        val targetKey = overlayTargetKey ?: overlayPackage ?: ""
        val serverTimerEnd = FocusPrefs.serverTimedExpiry(this, targetKey, now)
        if (serverTimerEnd > now) {
            return "Unlocks automatically in ${FocusLogic.formatClock(serverTimerEnd - now)}"
        }
        if (!FocusPrefs.isServerOnline(this)) {
            val offTarget = FocusPrefs.offlineTimerTarget(this)
            val offEnd = FocusPrefs.offlineTimerEndsAt(this)
            if (offTarget == targetKey && offEnd > now) {
                return "Offline Timer: ${FocusLogic.formatClock(offEnd - now)} (re-locks on reconnect)"
            }
        }
        if (FocusPrefs.isRemoteLocked(this) && !sessionOn(now)) {
            return "Managed by FocusGuard Web Command Center"
        }
        if (targetKey in FocusPrefs.effectiveRemoteBlockedApps(this, now) || targetKey in FocusPrefs.effectiveRemoteBlockedWebsites(this, now)) {
            return if (FocusPrefs.isServerOnline(this)) {
                "Server Permission Required to Unlock"
            } else {
                "Server Offline • Tap below for 15m wait timer"
            }
        }
        if (sessionOn(now)) {
            val end = FocusLogic.effectiveEnd(
                FocusPrefs.sessionEnd(this), FocusPrefs.pauseStart(this), now
            )
            return "Unlocks in ${FocusLogic.formatClock(end - now)}"
        }
        if (FocusPrefs.activeSchedule(this, now) != null) {
            val left = FocusPrefs.millisUntilScheduleChange(this, now)
            return if (left != null) "Schedule ends in ${FocusLogic.formatClock(left)}" else "Schedule is active"
        }
        return "Stays blocked until you switch always-on off"
    }

    private fun updateActionButtonState(now: Long) {
        val btn = askExtensionButton ?: return
        if (!FocusPrefs.isPaired(this)) {
            btn.visibility = View.GONE
            return
        }
        btn.visibility = View.VISIBLE
        val targetKey = overlayTargetKey ?: overlayPackage ?: ""
        if (FocusPrefs.isServerOnline(this)) {
            if (!btn.text.toString().startsWith("Request Sent")) {
                btn.isEnabled = true
                btn.text = "Request Unlock Permission (+15m)"
            }
        } else {
            val offTarget = FocusPrefs.offlineTimerTarget(this)
            val offEnd = FocusPrefs.offlineTimerEndsAt(this)
            if (offTarget == targetKey && offEnd > now) {
                btn.isEnabled = false
                btn.text = "Offline Wait Timer: ${FocusLogic.formatClock(offEnd - now)}"
            } else {
                btn.isEnabled = true
                btn.text = "Offline: Start 15m Straight Timer"
            }
        }
    }

    private fun updateTexts(now: Long) {
        reasonView?.text = reasonText(now)
        countdownView?.text = countdownText(now)
        updateActionButtonState(now)
    }

    private fun bind(pkg: String, now: Long) {
        val blockedWeb = blockedWebsiteFor(currentBrowserDomain, now)
        overlayTargetKey = blockedWeb ?: pkg
        messageView?.text = if (blockedWeb != null) "$blockedWeb is blocked" else "${appLabel(pkg)} is blocked"
        try {
            iconView?.setImageDrawable(packageManager.getApplicationIcon(pkg))
        } catch (e: PackageManager.NameNotFoundException) {
            iconView?.setImageDrawable(null)
        }
        updateTexts(now)
    }

    // ---- overlay window -------------------------------------------------------------------

    private fun showOverlay(pkg: String, now: Long) {
        val wm = windowManager ?: return

        if (overlay != null) {
            val newKey = activeOverlayKey(pkg, now)
            if (overlayPackage != pkg || overlayTargetKey != newKey) {
                overlayPackage = pkg
                overlayTargetKey = newKey
                bind(pkg, now)
                FocusPrefs.recordBlock(this, newKey)
            }
            return
        }

        val brandRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
            setPadding(dp(12), dp(6), dp(14), dp(6))
            background = GradientDrawable().apply {
                setColor(Color.rgb(22, 26, 36))
                setStroke(dp(1), Color.argb(120, 6, 182, 212))
                cornerRadius = dp(999).toFloat()
            }
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = dp(20) }

            val logo = ImageView(this@FocusGuardAccessibilityService).apply {
                setImageResource(R.drawable.focusguard_logo)
                layoutParams = LinearLayout.LayoutParams(dp(22), dp(22)).apply {
                    marginEnd = dp(8)
                }
            }
            val brandText = TextView(this@FocusGuardAccessibilityService).apply {
                text = "FOCUSGUARD SHIELD"
                textSize = 11f
                letterSpacing = 0.16f
                typeface = Typeface.DEFAULT_BOLD
                setTextColor(Color.rgb(56, 189, 248))
            }
            addView(logo)
            addView(brandText)
        }
        val icon = ImageView(this).apply {
            layoutParams = LinearLayout.LayoutParams(dp(72), dp(72)).apply { bottomMargin = dp(16) }
        }
        val title = TextView(this).apply {
            text = "STAY FOCUSED"
            textSize = 13f
            letterSpacing = 0.2f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(Color.rgb(16, 185, 129))
            gravity = Gravity.CENTER
        }
        val message = TextView(this).apply {
            textSize = 26f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(Color.WHITE)
            gravity = Gravity.CENTER
            setPadding(0, dp(8), 0, dp(4))
        }
        val reason = TextView(this).apply {
            textSize = 15f
            setTextColor(Color.rgb(203, 213, 225))
            gravity = Gravity.CENTER
        }
        val countdown = TextView(this).apply {
            textSize = 20f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(Color.rgb(56, 189, 248))
            gravity = Gravity.CENTER
            setPadding(0, dp(16), 0, dp(20))
        }
        val quote = TextView(this).apply {
            text = QUOTES.random()
            textSize = 14f
            typeface = Typeface.create(Typeface.DEFAULT, Typeface.ITALIC)
            setTextColor(Color.rgb(148, 163, 184))
            gravity = Gravity.CENTER
            setPadding(dp(8), 0, dp(8), dp(32))
        }
        val homeButton = Button(this).apply {
            text = "Go home"
            isAllCaps = false
            textSize = 16f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(Color.rgb(4, 36, 48))
            background = rounded(Color.rgb(6, 182, 212), 28)
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(52)
            ).apply { bottomMargin = dp(8) }
            setOnClickListener {
                removeOverlay()
                performGlobalAction(GLOBAL_ACTION_HOME)
            }
        }
        val extensionButton = Button(this).apply {
            text = if (FocusPrefs.isServerOnline(this@FocusGuardAccessibilityService)) {
                "Request Unlock Permission (+15m)"
            } else {
                "Offline: Start 15m Straight Timer"
            }
            isAllCaps = false
            textSize = 15f
            setTextColor(Color.rgb(209, 250, 229))
            background = GradientDrawable().apply {
                setColor(Color.rgb(11, 59, 46))
                setStroke(dp(1), Color.rgb(16, 185, 129))
                cornerRadius = dp(28).toFloat()
            }
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(48)
            ).apply { bottomMargin = dp(8) }
            visibility = if (FocusPrefs.isPaired(this@FocusGuardAccessibilityService)) View.VISIBLE else View.GONE
            setOnClickListener {
                val clickNow = System.currentTimeMillis()
                val targetKey = overlayTargetKey ?: overlayPackage ?: "Android App"
                val displayName = if ('.' in targetKey && targetKey in FocusPrefs.effectiveRemoteBlockedWebsites(this@FocusGuardAccessibilityService, clickNow)) {
                    targetKey
                } else {
                    appLabel(overlayPackage ?: targetKey)
                }
                if (!FocusPrefs.isServerOnline(this@FocusGuardAccessibilityService)) {
                    FocusPrefs.startOfflineTimer(this@FocusGuardAccessibilityService, targetKey, clickNow)
                    updateTexts(clickNow)
                    return@setOnClickListener
                }
                text = "Sending unlock request to Server…"
                isEnabled = false
                Thread {
                    val result = runBlocking {
                        FocusBackendClient.requestExtension(
                            this@FocusGuardAccessibilityService,
                            if (blockedWebsiteFor(currentBrowserDomain, clickNow) != null) targetKey else displayName,
                            15,
                            "Requested unlock permission for $displayName"
                        )
                    }
                    handler.post {
                        if (result.first) {
                            text = "Request Sent ✓ Waiting for Server"
                            isEnabled = false
                        } else {
                            // Server wasn't reachable when clicked -> mark offline & auto-convert to straight countdown timer!
                            FocusPrefs.setServerOnline(this@FocusGuardAccessibilityService, false)
                            FocusPrefs.startOfflineTimer(this@FocusGuardAccessibilityService, targetKey, System.currentTimeMillis())
                            updateTexts(System.currentTimeMillis())
                        }
                    }
                }.start()
            }
        }
        val bypassBox = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            visibility = View.GONE
            setPadding(dp(12), dp(12), dp(12), dp(12))
            background = GradientDrawable().apply {
                setColor(Color.rgb(22, 26, 36))
                setStroke(dp(1), Color.argb(120, 251, 191, 36))
                cornerRadius = dp(16).toFloat()
            }
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = dp(8) }
        }
        val bypassInput = EditText(this).apply {
            hint = "Special reason (e.g. Fix Wi-Fi / Urgent call)"
            setTextColor(Color.WHITE)
            setHintTextColor(Color.rgb(148, 163, 184))
            textSize = 14f
        }
        val bypassConfirm = Button(this).apply {
            text = "Confirm 5m Special Bypass"
            isAllCaps = false
            setTextColor(Color.rgb(4, 36, 48))
            background = rounded(Color.rgb(251, 191, 36), 20)
            setOnClickListener {
                val r = bypassInput.text?.toString()?.trim().orEmpty()
                if (r.length < 3) {
                    bypassInput.error = "Enter a brief reason first"
                    return@setOnClickListener
                }
                val targetKey = overlayTargetKey ?: overlayPackage ?: "System"
                FocusPrefs.grantSpecialBypass(this@FocusGuardAccessibilityService, r)
                FocusBackendClient.reportSpecialBypassEvent(this@FocusGuardAccessibilityService, targetKey, r)
                FocusBackendClient.showSystemNotice(
                    this@FocusGuardAccessibilityService,
                    "Special-Reason Bypass (5m)",
                    "Granted for $targetKey ($r)"
                )
                removeOverlay()
            }
        }
        bypassBox.addView(bypassInput)
        bypassBox.addView(bypassConfirm)

        val specialBypassToggle = TextView(this).apply {
            val isSys = FocusLogic.isSystemPackage(pkg)
            text = if (isSys) "⚡ System App Locked — Special Reason Bypass" else "Special Reason Emergency Bypass"
            textSize = 13f
            setTextColor(Color.rgb(251, 191, 36))
            gravity = Gravity.CENTER
            setPadding(dp(12), dp(10), dp(12), dp(6))
            setOnClickListener {
                bypassBox.visibility = if (bypassBox.visibility == View.VISIBLE) View.GONE else View.VISIBLE
            }
        }

        val emergency = TextView(this).apply {
            text = "Need to get out? Open FocusGuard"
            textSize = 14f
            setTextColor(Color.rgb(148, 163, 184))
            gravity = Gravity.CENTER
            setPadding(dp(16), dp(8), dp(16), dp(12))
            setOnClickListener {
                removeOverlay()
                startActivity(
                    Intent(this@FocusGuardAccessibilityService, MainActivity::class.java)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
                )
            }
        }

        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(dp(32), dp(32), dp(32), dp(32))
            background = GradientDrawable(
                GradientDrawable.Orientation.TOP_BOTTOM,
                intArrayOf(Color.rgb(9, 10, 15), Color.rgb(15, 23, 42))
            )
            isClickable = true // swallow touches so the app underneath cannot be used
            addView(brandRow)
            addView(icon)
            addView(title)
            addView(message)
            addView(reason)
            addView(countdown)
            addView(quote)
            addView(homeButton)
            addView(extensionButton)
            addView(specialBypassToggle)
            addView(bypassBox)
            addView(emergency)
        }

        val params = WindowManager.LayoutParams(
            WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
            WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT
        ).apply { gravity = Gravity.TOP or Gravity.START }

        try {
            wm.addView(layout, params)
        } catch (e: RuntimeException) {
            return
        }

        overlay = layout
        overlayPackage = pkg
        overlayShownAt = now
        iconView = icon
        messageView = message
        reasonView = reason
        countdownView = countdown
        askExtensionButton = extensionButton
        bind(pkg, now)
        FocusPrefs.recordBlock(this, pkg)
        handler.postDelayed(ticker, 1000L)
    }

    private fun removeOverlay() {
        handler.removeCallbacks(ticker)
        overlay?.let {
            try {
                windowManager?.removeView(it)
            } catch (e: IllegalArgumentException) {
                // already detached
            }
        }
        overlay = null
        overlayPackage = null
        overlayTargetKey = null
        iconView = null
        messageView = null
        reasonView = null
        countdownView = null
        askExtensionButton = null
    }

    override fun onInterrupt() {
        removeOverlay()
    }

    override fun onUnbind(intent: Intent?): Boolean {
        handler.removeCallbacks(recheck)
        handler.removeCallbacks(quotaTicker)
        handler.removeCallbacks(periodicSync)
        if (screenReceiverRegistered) {
            runCatching { unregisterReceiver(screenReceiver) }
            screenReceiverRegistered = false
        }
        removeOverlay()
        return super.onUnbind(intent)
    }

    override fun onDestroy() {
        handler.removeCallbacks(recheck)
        handler.removeCallbacks(quotaTicker)
        handler.removeCallbacks(periodicSync)
        if (screenReceiverRegistered) {
            runCatching { unregisterReceiver(screenReceiver) }
            screenReceiverRegistered = false
        }
        // Keep FocusPushSocket alive if paired so server instructions still execute via FocusKeepAliveService
        if (!FocusPrefs.isPaired(this)) {
            FocusPushSocket.stop()
        }
        removeOverlay()
        super.onDestroy()
    }

    private companion object {
        const val OWN_EVENT_GRACE_MS = 1500L

        val QUOTES = listOf(
            "Focus is a skill. Every blocked scroll trains it.",
            "Deep work now, scroll later.",
            "Your future self is watching. Make them proud.",
            "One focused hour beats three distracted ones.",
            "Discipline is choosing what you want most over what you want now.",
            "Close the loop. Finish the thing."
        )
    }
}

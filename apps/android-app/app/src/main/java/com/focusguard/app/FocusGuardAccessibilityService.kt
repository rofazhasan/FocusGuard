package com.focusguard.app

import android.accessibilityservice.AccessibilityService
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.view.accessibility.AccessibilityEvent
import android.view.inputmethod.InputMethodManager
import android.widget.Button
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
    private var currentBrowserDomain: String? = null
    private var lastUrlScanAt = 0L
    private var lastTrackedPkg: String? = null
    private var lastTrackedAt: Long = 0L

    private var iconView: ImageView? = null
    private var messageView: TextView? = null
    private var reasonView: TextView? = null
    private var countdownView: TextView? = null
    private var askExtensionButton: Button? = null
    @Volatile
    private var lastBgSyncAt = 0L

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
    private val recheck = Runnable { evaluate(lastPackage, System.currentTimeMillis()) }

    /** Polls backend while AccessibilityService runs so remote blocks/unblocks apply even mid-app. */
    private val periodicSync = object : Runnable {
        override fun run() {
            val now = System.currentTimeMillis()
            flushForegroundUsage(now)
            maybeBackgroundSync(now)
            handler.postDelayed(this, 5_000L)
        }
    }

    override fun onServiceConnected() {
        super.onServiceConnected()
        windowManager = getSystemService(WINDOW_SERVICE) as WindowManager
        FocusBackendClient.setSyncListener {
            handler.post { evaluate(lastPackage, System.currentTimeMillis()) }
        }
        FocusBackendClient.registerNetworkMonitor(this)
        handler.removeCallbacks(periodicSync)
        handler.postDelayed(periodicSync, 1_500L)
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
            if (pkg in FocusLogic.BROWSER_PACKAGES && now - lastUrlScanAt >= 350L) {
                lastUrlScanAt = now
                val domain = scanBrowserDomain()
                if (domain != currentBrowserDomain) {
                    currentBrowserDomain = domain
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
        lastTrackedPkg = pkg
        lastTrackedAt = now
        lastPackage = pkg
        currentBrowserDomain = if (pkg in FocusLogic.BROWSER_PACKAGES) scanBrowserDomain() else null
        FocusPrefs.setLastForegroundApp(this, pkg, currentBrowserDomain ?: appLabel(pkg))
        evaluate(pkg, now)
        maybeBackgroundSync(now)
    }

    private fun scanBrowserDomain(): String? {
        val root = rootInActiveWindow ?: return currentBrowserDomain
        val candidateIds = listOf(
            "com.android.chrome:id/url_bar",
            "com.sec.android.app.sbrowser:id/location_bar_edit_text",
            "org.mozilla.firefox:id/mozac_browser_toolbar_url_view",
            "com.brave.browser:id/url_bar",
            "com.microsoft.emmx:id/url_bar"
        )
        for (id in candidateIds) {
            val nodes = runCatching { root.findAccessibilityNodeInfosByViewId(id) }.getOrNull()
            val first = nodes?.firstOrNull()?.text?.toString()
            val domain = FocusLogic.extractDomainFromUrlBar(first)
            if (domain != null) return domain
        }
        return null
    }

    private fun flushForegroundUsage(now: Long) {
        val prev = lastTrackedPkg
        val started = lastTrackedAt
        if (!prev.isNullOrBlank() && started > 0L && prev != packageName) {
            val deltaSec = ((now - started) / 1000L).toInt().coerceIn(0, 30)
            if (deltaSec > 0) {
                FocusPrefs.incrementAppUsageSeconds(this, prev, deltaSec)
                lastTrackedAt = now
            }
        } else {
            lastTrackedAt = now
        }
    }

    private fun maybeBackgroundSync(now: Long) {
        if (!FocusPrefs.isPaired(this)) return
        if (now - lastBgSyncAt < 5_000L) return
        lastBgSyncAt = now
        Thread {
            kotlinx.coroutines.runBlocking { FocusBackendClient.syncAll(this@FocusGuardAccessibilityService) }
            handler.post { evaluate(lastPackage, System.currentTimeMillis()) }
        }.start()
    }

    private fun blockedWebsiteFor(domain: String?, now: Long): String? {
        if (domain.isNullOrBlank()) return null
        val blockedWebs = FocusPrefs.effectiveRemoteBlockedWebsites(this, now)
        return if (FocusLogic.isDomainBlocked(domain, blockedWebs)) domain else null
    }

    private fun isRemoteBlocked(pkg: String, domain: String?, now: Long): Boolean {
        if (FocusPrefs.isRemoteLocked(this) && pkg != packageName && !FocusLogic.isSafeDuringLockdown(pkg)) {
            return true
        }
        if (pkg in FocusPrefs.effectiveRemoteBlockedApps(this, now)) return true
        if (blockedWebsiteFor(domain, now) != null) return true
        if ((FocusPrefs.hasAnyRemoteEnforcement(this, now) || FocusPrefs.protectSettings(this)) && pkg in FocusLogic.PROTECTED_PACKAGES) {
            // Protect Settings/PackageInstaller when focus or server rules are active
            return FocusPrefs.hasAnyRemoteEnforcement(this, now) || FocusPrefs.isFocusActive(this, now)
        }
        return false
    }

    private fun shouldEnforceOverlay(pkg: String, domain: String?, now: Long): Boolean {
        if (isRemoteBlocked(pkg, domain, now)) return true
        if (FocusPrefs.isFocusActive(this, now) && isBlocked(pkg)) return true
        return false
    }

    private fun evaluate(pkg: String?, now: Long) {
        handler.removeCallbacks(recheck)
        if (pkg == null) return
        if (shouldEnforceOverlay(pkg, currentBrowserDomain, now)) {
            showOverlay(pkg, now)
        } else {
            removeOverlay()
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
        protectSettings = FocusPrefs.protectSettings(this) || FocusPrefs.isRemoteLocked(this),
        ownPackage = packageName,
        remoteLocked = FocusPrefs.isRemoteLocked(this)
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
        val emergency = TextView(this).apply {
            text = "Need to get out? Open FocusGuard"
            textSize = 14f
            setTextColor(Color.rgb(148, 163, 184))
            gravity = Gravity.CENTER
            setPadding(dp(16), dp(12), dp(16), dp(12))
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
        handler.removeCallbacks(periodicSync)
        removeOverlay()
        return super.onUnbind(intent)
    }

    override fun onDestroy() {
        handler.removeCallbacks(recheck)
        handler.removeCallbacks(periodicSync)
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

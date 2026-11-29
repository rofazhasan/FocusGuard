package com.focusguard.app

import java.util.Calendar
import java.util.Locale

/**
 * A recurring block window.
 * [days] is a bitmask (bit 0 = Monday ... bit 6 = Sunday).
 * [startMin]/[endMin] are minutes after midnight; if endMin < startMin the window runs past midnight.
 */
data class Schedule(
    val id: Long,
    val name: String,
    val days: Int,
    val startMin: Int,
    val endMin: Int,
    val enabled: Boolean = true
)

/**
 * Pure, Android-free rules for FocusGuard so they can be unit tested on the JVM.
 */
object FocusLogic {

    /** System/Core packages requiring dual authorization (Device + Server) before locking. */
    val PROTECTED_PACKAGES: Set<String> = setOf(
        "com.android.settings",
        "com.google.android.packageinstaller",
        "com.android.packageinstaller",
        "com.android.permissioncontroller",
        "com.android.vending",
        "com.samsung.android.lool",
        "com.android.systemui"
    )

    fun isSystemPackage(packageName: String): Boolean =
        packageName in PROTECTED_PACKAGES ||
            packageName.startsWith("com.android.settings") ||
            "packageinstaller" in packageName.lowercase(Locale.US)

    fun categorizeApp(packageName: String, label: String): String {
        val s = "${packageName.lowercase(Locale.US)} ${label.lowercase(Locale.US)}"
        return when {
            isSystemPackage(packageName) -> "System"
            packageName in VIDEO_APPS || "youtube" in s || "netflix" in s || "tiktok" in s || "twitch" in s || "spotify" in s -> "Video"
            packageName in SOCIAL_APPS || "instagram" in s || "facebook" in s || "reddit" in s || "snapchat" in s || "twitter" in s -> "Social"
            "whatsapp" in s || "telegram" in s || "discord" in s || "messenger" in s || "signal" in s || "messages" in s -> "Messaging"
            packageName in BROWSER_PACKAGES || "chrome" in s || "browser" in s || "firefox" in s || "safari" in s -> "Browser"
            "game" in s || "roblox" in s || "minecraft" in s || "pubg" in s || "chess" in s -> "Games"
            "docs" in s || "notes" in s || "calendar" in s || "classroom" in s || "github" in s || "notion" in s || "gmail" in s -> "Productivity"
            "amazon" in s || "daraz" in s || "shop" in s || "flipkart" in s -> "Shopping"
            else -> "Other"
        }
    }

    val SOCIAL_APPS: Set<String> = setOf(
        "com.facebook.katana",
        "com.facebook.lite",
        "com.instagram.android",
        "com.instagram.barcelona",
        "com.twitter.android",
        "com.snapchat.android",
        "com.reddit.frontpage",
        "com.pinterest",
        "com.discord"
    )

    val VIDEO_APPS: Set<String> = setOf(
        "com.zhiliaoapp.musically",
        "com.ss.android.ugc.trill",
        "com.google.android.youtube",
        "com.netflix.mediaclient"
    )

    val BROWSER_PACKAGES: Set<String> = setOf(
        "com.android.chrome",
        "com.chrome.beta",
        "com.chrome.dev",
        "com.sec.android.app.sbrowser",
        "org.mozilla.firefox",
        "com.brave.browser",
        "com.microsoft.emmx",
        "com.opera.browser",
        "com.opera.mini.native",
        "com.duckduckgo.mobile.android"
    )

    fun extractDomainFromUrlBar(rawText: String?): String? {
        if (rawText.isNullOrBlank()) return null
        val trimmed = rawText.trim().lowercase(Locale.US)
        if (' ' in trimmed) return null
        val noScheme = trimmed.removePrefix("https://").removePrefix("http://").removePrefix("www.")
        val host = noScheme.substringBefore("/").substringBefore("?").substringBefore("#").substringBefore(":")
        if (host.length < 3 || '.' !in host) return null
        val tld = host.substringAfterLast('.')
        if (tld.length < 2 || !tld.all { it.isLetter() }) return null
        return host
    }

    fun isDomainBlocked(domain: String?, blockedDomains: Set<String>): Boolean {
        val clean = extractDomainFromUrlBar(domain) ?: return false
        return blockedDomains.any { b ->
            val target = b.trim().lowercase(Locale.US).removePrefix("www.")
            target.isNotEmpty() && (clean == target || clean.endsWith(".$target"))
        }
    }

    /** Well-known distraction apps offered by the "Common" shortcut. */
    val COMMON_DISTRACTIONS: Set<String> = SOCIAL_APPS + VIDEO_APPS

    const val MIN_CUSTOM_MINUTES = 1
    const val MAX_CUSTOM_MINUTES = 240

    /** A session can be paused once, for at most this long, then it resumes by itself. */
    const val PAUSE_MAX_MILLIS = 5 * 60_000L

    // ---- timed sessions -------------------------------------------------------------------

    /** Parses the custom-duration field; null unless it is a whole number from 1 to 240. */
    fun parseCustomMinutes(text: String): Int? =
        text.trim().toIntOrNull()?.takeIf { it in MIN_CUSTOM_MINUTES..MAX_CUSTOM_MINUTES }

    /**
     * When the session ends, taking a pause into account. While paused the end moves forward
     * one-for-one with the clock (so the remaining time stands still); once the pause has run
     * its maximum the end stops moving. 0 means there is no session.
     */
    fun effectiveEnd(sessionEndMillis: Long, pauseStartMillis: Long, nowMillis: Long): Long {
        if (sessionEndMillis <= 0L) return 0L
        if (pauseStartMillis <= 0L) return sessionEndMillis
        return sessionEndMillis + (nowMillis - pauseStartMillis).coerceIn(0L, PAUSE_MAX_MILLIS)
    }

    fun isPaused(pauseStartMillis: Long, nowMillis: Long): Boolean =
        pauseStartMillis > 0L && nowMillis - pauseStartMillis < PAUSE_MAX_MILLIS

    /** True while a timed session exists, including while it is paused. */
    fun isSessionRunning(sessionEndMillis: Long, pauseStartMillis: Long, nowMillis: Long): Boolean =
        effectiveEnd(sessionEndMillis, pauseStartMillis, nowMillis) > nowMillis

    /**
     * Apps are blocked while always-on is on, a schedule window is open, or a timed session
     * is running and not paused.
     */
    fun isActive(
        alwaysOn: Boolean,
        sessionEndMillis: Long,
        pauseStartMillis: Long,
        nowMillis: Long,
        scheduleActive: Boolean = false
    ): Boolean = alwaysOn || scheduleActive ||
        (isSessionRunning(sessionEndMillis, pauseStartMillis, nowMillis) &&
            !isPaused(pauseStartMillis, nowMillis))

    fun remainingMillis(sessionEndMillis: Long, nowMillis: Long): Long =
        (sessionEndMillis - nowMillis).coerceAtLeast(0L)

    /** 0f at the start of a session, 1f when it is over. */
    fun progress(sessionLengthMillis: Long, remainingMillis: Long): Float {
        if (sessionLengthMillis <= 0L) return 0f
        val done = 1f - remainingMillis.toFloat() / sessionLengthMillis.toFloat()
        return done.coerceIn(0f, 1f)
    }

    /** mm:ss, or h:mm:ss once an hour or more is left. Rounds partial seconds up. */
    fun formatClock(millis: Long): String {
        val totalSeconds = (millis.coerceAtLeast(0L) + 999L) / 1000L
        val hours = totalSeconds / 3600L
        val minutes = (totalSeconds % 3600L) / 60L
        val seconds = totalSeconds % 60L
        return if (hours > 0L) {
            String.format(Locale.US, "%d:%02d:%02d", hours, minutes, seconds)
        } else {
            String.format(Locale.US, "%02d:%02d", minutes, seconds)
        }
    }

    /** "45m" or "1h 25m" for stats. */
    fun formatMinutes(totalMinutes: Int): String {
        val m = totalMinutes.coerceAtLeast(0)
        return if (m < 60) "${m}m" else if (m % 60 == 0) "${m / 60}h" else "${m / 60}h ${m % 60}m"
    }

    private val LOCKDOWN_SAFE_PACKAGES: Set<String> = setOf(
        "com.android.dialer",
        "com.google.android.dialer",
        "com.samsung.android.dialer",
        "com.android.incallui",
        "com.samsung.android.incallui",
        "com.android.server.telecom",
        "com.android.emergency",
        "com.sec.android.app.launcher",
        "com.google.android.apps.nexuslauncher",
        "com.android.launcher3",
        "com.miui.home",
        "com.oppo.launcher",
        "com.oneplus.launcher"
    )

    fun isSafeDuringLockdown(packageName: String): Boolean {
        if (packageName in LOCKDOWN_SAFE_PACKAGES) return true
        val lower = packageName.lowercase(Locale.US)
        return "launcher" in lower || "dialer" in lower || "incallui" in lower || "emergency" in lower
    }

    fun shouldBlock(
        packageName: String,
        blockedApps: Set<String>,
        protectSettings: Boolean,
        ownPackage: String,
        remoteLocked: Boolean = false,
        systemLockDualAuthorized: Boolean = false
    ): Boolean {
        if (packageName == ownPackage) return false
        if (isSystemPackage(packageName)) {
            // Never lock system apps like Android Settings or PackageInstaller unless BOTH device & server authorized it (or user explicitly added it to local block list while Protect Settings wasn't forced)
            if (packageName in blockedApps) {
                return systemLockDualAuthorized || !remoteLocked
            }
            if (remoteLocked || protectSettings) {
                return systemLockDualAuthorized
            }
            return false
        }
        if (packageName in blockedApps) return true
        if (remoteLocked) {
            return !isSafeDuringLockdown(packageName)
        }
        return false
    }

    // ---- schedules ------------------------------------------------------------------------

    const val ALL_DAYS = 0b1111111
    const val WEEKDAYS = 0b0011111
    const val WEEKEND = 0b1100000

    val DAY_LETTERS = listOf("M", "T", "W", "T", "F", "S", "S")
    private val DAY_NAMES = listOf("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")

    /** Calendar.DAY_OF_WEEK (Sunday = 1) to our index (Monday = 0). */
    fun dayIndexOf(calendarDayOfWeek: Int): Int = (calendarDayOfWeek + 5) % 7

    fun dayIndexAt(millis: Long): Int {
        val c = Calendar.getInstance().apply { timeInMillis = millis }
        return dayIndexOf(c.get(Calendar.DAY_OF_WEEK))
    }

    fun minuteOfDayAt(millis: Long): Int {
        val c = Calendar.getInstance().apply { timeInMillis = millis }
        return c.get(Calendar.HOUR_OF_DAY) * 60 + c.get(Calendar.MINUTE)
    }

    private fun runsOn(s: Schedule, day: Int): Boolean = (s.days and (1 shl day)) != 0

    fun isScheduleActive(s: Schedule, day: Int, minute: Int): Boolean {
        if (!s.enabled || s.days == 0 || s.startMin == s.endMin) return false
        return if (s.startMin < s.endMin) {
            runsOn(s, day) && minute >= s.startMin && minute < s.endMin
        } else {
            // Overnight: starts on a listed day and spills into the next morning.
            (runsOn(s, day) && minute >= s.startMin) ||
                (runsOn(s, (day + 6) % 7) && minute < s.endMin)
        }
    }

    fun activeSchedule(list: List<Schedule>, day: Int, minute: Int): Schedule? =
        list.firstOrNull { isScheduleActive(it, day, minute) }

    /**
     * Minutes from now until the "any schedule active" state flips, scanning one week ahead.
     * Null when no schedule would ever change anything.
     */
    fun minutesUntilScheduleChange(list: List<Schedule>, day: Int, minute: Int): Int? {
        if (list.none { it.enabled && it.days != 0 && it.startMin != it.endMin }) return null
        val current = activeSchedule(list, day, minute) != null
        for (step in 1..(7 * 1440)) {
            val total = minute + step
            val d = (day + total / 1440) % 7
            val m = total % 1440
            if ((activeSchedule(list, d, m) != null) != current) return step
        }
        return null
    }

    /** "9:30 AM" style label for a minute-of-day value. */
    fun formatMinuteOfDay(minute: Int): String {
        val m = ((minute % 1440) + 1440) % 1440
        val h24 = m / 60
        val h12 = if (h24 % 12 == 0) 12 else h24 % 12
        return String.format(Locale.US, "%d:%02d %s", h12, m % 60, if (h24 < 12) "AM" else "PM")
    }

    fun daysLabel(mask: Int): String = when (mask and ALL_DAYS) {
        0 -> "No days"
        ALL_DAYS -> "Every day"
        WEEKDAYS -> "Weekdays"
        WEEKEND -> "Weekends"
        else -> DAY_NAMES.filterIndexed { i, _ -> (mask and (1 shl i)) != 0 }.joinToString(", ")
    }
}

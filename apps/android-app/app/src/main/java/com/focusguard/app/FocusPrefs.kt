package com.focusguard.app

import android.content.ComponentName
import android.content.Context
import android.provider.Settings
import android.text.TextUtils
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale

/** One bar of the weekly chart. */
data class DayStat(val label: String, val blocks: Int, val focusMinutes: Int, val isToday: Boolean)

data class AppCount(val pkg: String, val count: Int)

data class Summary(
    val blocksToday: Int,
    val blocksTotal: Int,
    val focusToday: Int,
    val focusTotal: Int,
    val sessionsDone: Int,
    val streak: Int
)

/**
 * Single place that reads and writes FocusGuard's settings. Both the UI and the
 * accessibility service use it, so they always agree on the current state.
 */
object FocusPrefs {

    private const val FILE = "FocusGuardPrefs"
    private const val KEY_BLOCKED_APPS = "blockedApps"
    private const val KEY_ALWAYS_ON = "alwaysOnEnabled"
    private const val KEY_SESSION_END = "sessionEndTime"
    private const val KEY_SESSION_LENGTH = "sessionLengthMillis"
    private const val KEY_PAUSE_START = "pauseStartTime"
    private const val KEY_PAUSE_USED = "pauseUsed"
    private const val KEY_PROTECT_SETTINGS = "protectSettings"
    private const val KEY_STRICT = "strictMode"
    private const val KEY_SCHEDULES = "schedules"
    private const val KEY_HISTORY = "history"          // {yyyyMMdd: [blocks, focusMinutes]}
    private const val KEY_APP_COUNTS = "appBlockCounts" // {package: count}
    private const val KEY_BLOCKS_TOTAL = "blocksTotal"
    private const val KEY_FOCUS_TOTAL = "focusMinutesTotal"
    private const val KEY_SESSIONS_DONE = "sessionsDone"
    private const val KEY_BACKEND_URL = "backendUrl"
    private const val KEY_DEVICE_ID = "deviceId"
    private const val KEY_DEVICE_TOKEN = "deviceToken"
    private const val KEY_DEVICE_NAME = "deviceName"
    private const val KEY_PENDING_SESSION_ID = "pendingSessionId"
    private const val KEY_POLICY_VERSION = "policyVersion"
    private const val KEY_REMOTE_LOCKED = "remoteLocked"
    private const val KEY_REMOTE_LOCK_REASON = "remoteLockReason"
    private const val KEY_REMOTE_BLOCKED_APPS = "remoteBlockedApps"
    private const val KEY_LAST_SYNC_AT = "lastSyncAt"
    private const val KEY_SYNC_SEQUENCE = "syncSequence"
    private const val KEY_LAST_FG_PKG = "lastForegroundPackage"
    private const val KEY_LAST_FG_LABEL = "lastForegroundLabel"
    private const val KEY_APP_USAGE_DAY = "appUsageDay"
    private const val KEY_APP_USAGE_SECONDS = "appUsageSeconds"
    private const val KEY_LAST_NUDGE = "lastNudgeMessage"
    private const val KEY_LAST_NUDGE_AT = "lastNudgeAt"

    private const val DAY_MS = 86_400_000L

    private fun prefs(context: Context) =
        context.applicationContext.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    // ---- blocked apps -------------------------------------------------------------------

    fun blockedApps(context: Context): Set<String> =
        prefs(context).getStringSet(KEY_BLOCKED_APPS, emptySet())?.toSet() ?: emptySet()

    fun setBlockedApps(context: Context, apps: Set<String>) {
        prefs(context).edit().putStringSet(KEY_BLOCKED_APPS, apps.toSet()).apply()
    }

    fun remoteBlockedApps(context: Context): Set<String> =
        prefs(context).getStringSet(KEY_REMOTE_BLOCKED_APPS, emptySet())?.toSet() ?: emptySet()

    fun setRemoteBlockedApps(context: Context, apps: Set<String>) {
        prefs(context).edit().putStringSet(KEY_REMOTE_BLOCKED_APPS, apps.toSet()).apply()
    }

    fun effectiveBlockedApps(context: Context): Set<String> =
        blockedApps(context) + remoteBlockedApps(context)

    // ---- always-on switch -----------------------------------------------------------------

    fun isAlwaysOn(context: Context): Boolean = prefs(context).getBoolean(KEY_ALWAYS_ON, false)

    fun setAlwaysOn(context: Context, enabled: Boolean) {
        prefs(context).edit().putBoolean(KEY_ALWAYS_ON, enabled).apply()
    }

    // ---- timed sessions -------------------------------------------------------------------

    fun sessionEnd(context: Context): Long = prefs(context).getLong(KEY_SESSION_END, 0L)

    fun sessionLength(context: Context): Long = prefs(context).getLong(KEY_SESSION_LENGTH, 0L)

    /** Starts a session and returns the time it will end (epoch millis). */
    fun startSession(context: Context, minutes: Int): Long {
        val length = minutes * 60_000L
        val end = System.currentTimeMillis() + length
        prefs(context).edit()
            .putLong(KEY_SESSION_END, end)
            .putLong(KEY_SESSION_LENGTH, length)
            .putLong(KEY_PAUSE_START, 0L)
            .putBoolean(KEY_PAUSE_USED, false)
            .apply()
        return end
    }

    /**
     * Emergency unlock: ends the timed session (and any pause) and turns always-on blocking off.
     * Scheduled windows are not touched; they simply end at their own time.
     */
    fun emergencyUnlock(context: Context) {
        endSession(context)
        setAlwaysOn(context, false)
    }

    /** Ends only the timed session (no credit is given for it). */
    fun endSession(context: Context) {
        prefs(context).edit()
            .putLong(KEY_SESSION_END, 0L)
            .putLong(KEY_SESSION_LENGTH, 0L)
            .putLong(KEY_PAUSE_START, 0L)
            .apply()
    }

    /**
     * If a timed session has run to its end, credits its minutes to the day it finished on,
     * counts it as completed and clears it. Returns true when a session was settled.
     */
    @Synchronized
    fun settleSession(context: Context, now: Long = System.currentTimeMillis()): Boolean {
        val end = sessionEnd(context)
        if (end <= 0L) return false
        val finishedAt = FocusLogic.effectiveEnd(end, pauseStart(context), now)
        if (finishedAt > now) return false
        val minutes = (sessionLength(context) / 60_000L).toInt()
        endSession(context)
        val p = prefs(context)
        p.edit()
            .putInt(KEY_FOCUS_TOTAL, p.getInt(KEY_FOCUS_TOTAL, 0) + minutes)
            .putInt(KEY_SESSIONS_DONE, p.getInt(KEY_SESSIONS_DONE, 0) + 1)
            .apply()
        bumpDay(context, finishedAt, blocks = 0, minutes = minutes)
        return true
    }

    // ---- pause / resume -----------------------------------------------------------------------

    /** When the current pause began (epoch millis), or 0 if the session was never paused. */
    fun pauseStart(context: Context): Long = prefs(context).getLong(KEY_PAUSE_START, 0L)

    /** True once this session has used its single pause. */
    fun pauseUsed(context: Context): Boolean = prefs(context).getBoolean(KEY_PAUSE_USED, false)

    /** Pauses the session if allowed (one pause per session, not in strict or always-on mode). */
    fun pauseSession(context: Context, now: Long = System.currentTimeMillis()): Boolean {
        val allowed = !isStrict(context) &&
            !isAlwaysOn(context) &&
            !pauseUsed(context) &&
            pauseStart(context) <= 0L &&
            FocusLogic.isSessionRunning(sessionEnd(context), 0L, now)
        if (!allowed) return false
        prefs(context).edit()
            .putLong(KEY_PAUSE_START, now)
            .putBoolean(KEY_PAUSE_USED, true)
            .apply()
        return true
    }

    /** Resumes early: the time spent paused is added to the end, so remaining time is unchanged. */
    fun resumeSession(context: Context, now: Long = System.currentTimeMillis()) {
        val start = pauseStart(context)
        if (start <= 0L) return
        val newEnd = FocusLogic.effectiveEnd(sessionEnd(context), start, now)
        prefs(context).edit()
            .putLong(KEY_SESSION_END, newEnd)
            .putLong(KEY_PAUSE_START, 0L)
            .apply()
    }

    fun isFocusActive(context: Context, now: Long = System.currentTimeMillis()): Boolean =
        isRemoteLocked(context) || FocusLogic.isActive(
            isAlwaysOn(context), sessionEnd(context), pauseStart(context), now,
            scheduleActive = activeSchedule(context, now) != null
        )

    // ---- backend fleet sync ---------------------------------------------------------------

    const val DEFAULT_BACKEND_URL = "http://192.168.1.102:3001/api/v1"

    fun backendUrl(context: Context): String =
        prefs(context).getString(KEY_BACKEND_URL, DEFAULT_BACKEND_URL) ?: DEFAULT_BACKEND_URL

    fun setBackendUrl(context: Context, url: String) {
        prefs(context).edit().putString(KEY_BACKEND_URL, url).apply()
    }

    fun deviceName(context: Context): String =
        prefs(context).getString(KEY_DEVICE_NAME, null)
            ?: "${android.os.Build.MODEL ?: "Android"} (2203027)"

    fun setDeviceName(context: Context, name: String) {
        prefs(context).edit().putString(KEY_DEVICE_NAME, name).apply()
    }

    fun deviceId(context: Context): String = prefs(context).getString(KEY_DEVICE_ID, "") ?: ""

    fun deviceToken(context: Context): String = prefs(context).getString(KEY_DEVICE_TOKEN, "") ?: ""

    fun isPaired(context: Context): Boolean = deviceId(context).isNotBlank() && deviceToken(context).isNotBlank()

    fun pendingSessionId(context: Context): String = prefs(context).getString(KEY_PENDING_SESSION_ID, "") ?: ""

    fun setPendingSessionId(context: Context, sessionId: String) {
        prefs(context).edit().putString(KEY_PENDING_SESSION_ID, sessionId).apply()
    }

    fun saveCredentials(context: Context, url: String, deviceId: String, token: String) {
        prefs(context).edit()
            .putString(KEY_BACKEND_URL, url)
            .putString(KEY_DEVICE_ID, deviceId)
            .putString(KEY_DEVICE_TOKEN, token)
            .apply()
    }

    fun clearPairing(context: Context) {
        prefs(context).edit()
            .remove(KEY_DEVICE_ID)
            .remove(KEY_DEVICE_TOKEN)
            .remove(KEY_PENDING_SESSION_ID)
            .putBoolean(KEY_REMOTE_LOCKED, false)
            .putString(KEY_REMOTE_LOCK_REASON, "")
            .putStringSet(KEY_REMOTE_BLOCKED_APPS, emptySet())
            .apply()
    }

    fun isRemoteLocked(context: Context): Boolean = prefs(context).getBoolean(KEY_REMOTE_LOCKED, false)

    fun remoteLockReason(context: Context): String =
        prefs(context).getString(KEY_REMOTE_LOCK_REASON, "") ?: ""

    fun setRemoteLocked(context: Context, locked: Boolean, reason: String = "") {
        prefs(context).edit()
            .putBoolean(KEY_REMOTE_LOCKED, locked)
            .putString(KEY_REMOTE_LOCK_REASON, reason)
            .apply()
    }

    fun policyVersion(context: Context): Int = prefs(context).getInt(KEY_POLICY_VERSION, 1)

    fun setPolicyVersion(context: Context, version: Int) {
        prefs(context).edit().putInt(KEY_POLICY_VERSION, version).apply()
    }

    fun lastSyncAt(context: Context): Long = prefs(context).getLong(KEY_LAST_SYNC_AT, 0L)

    fun setLastSyncAt(context: Context, millis: Long) {
        prefs(context).edit().putLong(KEY_LAST_SYNC_AT, millis).apply()
    }

    fun setLastForegroundApp(context: Context, pkg: String, label: String) {
        prefs(context).edit()
            .putString(KEY_LAST_FG_PKG, pkg)
            .putString(KEY_LAST_FG_LABEL, label)
            .apply()
    }

    fun lastForegroundPackage(context: Context): String = prefs(context).getString(KEY_LAST_FG_PKG, "") ?: ""

    fun lastForegroundLabel(context: Context): String = prefs(context).getString(KEY_LAST_FG_LABEL, "") ?: ""

    @Synchronized
    fun incrementAppUsageSeconds(context: Context, pkg: String, deltaSeconds: Int) {
        if (pkg.isBlank() || deltaSeconds <= 0) return
        val today = dayKey(System.currentTimeMillis())
        val p = prefs(context)
        val storedDay = p.getString(KEY_APP_USAGE_DAY, "") ?: ""
        val map = if (storedDay == today) readJson(context, KEY_APP_USAGE_SECONDS) else JSONObject()
        map.put(pkg, map.optInt(pkg, 0) + deltaSeconds)
        p.edit()
            .putString(KEY_APP_USAGE_DAY, today)
            .putString(KEY_APP_USAGE_SECONDS, map.toString())
            .apply()
    }

    @Synchronized
    fun todayAppUsageSeconds(context: Context): Map<String, Int> {
        val today = dayKey(System.currentTimeMillis())
        val p = prefs(context)
        if ((p.getString(KEY_APP_USAGE_DAY, "") ?: "") != today) return emptyMap()
        val obj = readJson(context, KEY_APP_USAGE_SECONDS)
        val out = mutableMapOf<String, Int>()
        obj.keys().forEach { k ->
            val v = obj.optInt(k, 0)
            if (v > 0) out[k] = v
        }
        return out
    }

    fun setLastNudge(context: Context, message: String) {
        prefs(context).edit()
            .putString(KEY_LAST_NUDGE, message)
            .putLong(KEY_LAST_NUDGE_AT, System.currentTimeMillis())
            .apply()
    }

    fun lastNudgeMessage(context: Context): String = prefs(context).getString(KEY_LAST_NUDGE, "") ?: ""

    fun clearLastNudge(context: Context) {
        prefs(context).edit().remove(KEY_LAST_NUDGE).remove(KEY_LAST_NUDGE_AT).apply()
    }

    @Synchronized
    fun nextSyncSequence(context: Context): Int {
        val next = prefs(context).getInt(KEY_SYNC_SEQUENCE, 0) + 1
        prefs(context).edit().putInt(KEY_SYNC_SEQUENCE, next).apply()
        return next
    }

    // ---- schedules ------------------------------------------------------------------------

    fun schedules(context: Context): List<Schedule> {
        val raw = prefs(context).getString(KEY_SCHEDULES, null) ?: return emptyList()
        return try {
            val arr = JSONArray(raw)
            (0 until arr.length()).map {
                val o = arr.getJSONObject(it)
                Schedule(
                    id = o.getLong("id"),
                    name = o.getString("name"),
                    days = o.getInt("days"),
                    startMin = o.getInt("start"),
                    endMin = o.getInt("end"),
                    enabled = o.optBoolean("enabled", true)
                )
            }
        } catch (e: JSONException) {
            emptyList()
        }
    }

    fun setSchedules(context: Context, list: List<Schedule>) {
        val arr = JSONArray()
        list.forEach {
            arr.put(
                JSONObject()
                    .put("id", it.id).put("name", it.name).put("days", it.days)
                    .put("start", it.startMin).put("end", it.endMin).put("enabled", it.enabled)
            )
        }
        prefs(context).edit().putString(KEY_SCHEDULES, arr.toString()).apply()
    }

    fun activeSchedule(context: Context, now: Long = System.currentTimeMillis()): Schedule? =
        FocusLogic.activeSchedule(
            schedules(context), FocusLogic.dayIndexAt(now), FocusLogic.minuteOfDayAt(now)
        )

    /** Milliseconds until a schedule window opens or closes, or null if none ever will. */
    fun millisUntilScheduleChange(context: Context, now: Long = System.currentTimeMillis()): Long? {
        val cal = Calendar.getInstance().apply { timeInMillis = now }
        val steps = FocusLogic.minutesUntilScheduleChange(
            schedules(context),
            FocusLogic.dayIndexOf(cal.get(Calendar.DAY_OF_WEEK)),
            cal.get(Calendar.HOUR_OF_DAY) * 60 + cal.get(Calendar.MINUTE)
        ) ?: return null
        val intoMinute = cal.get(Calendar.SECOND) * 1000L + cal.get(Calendar.MILLISECOND)
        return steps * 60_000L - intoMinute
    }

    // ---- protection options -----------------------------------------------------------------

    fun protectSettings(context: Context): Boolean =
        prefs(context).getBoolean(KEY_PROTECT_SETTINGS, false)

    fun setProtectSettings(context: Context, enabled: Boolean) {
        prefs(context).edit().putBoolean(KEY_PROTECT_SETTINGS, enabled).apply()
    }

    /** Strict mode: timed sessions can't be paused. */
    fun isStrict(context: Context): Boolean = prefs(context).getBoolean(KEY_STRICT, false)

    fun setStrict(context: Context, enabled: Boolean) {
        prefs(context).edit().putBoolean(KEY_STRICT, enabled).apply()
    }

    // ---- statistics -----------------------------------------------------------------------

    private fun dayKey(millis: Long): String =
        SimpleDateFormat("yyyyMMdd", Locale.US).format(Date(millis))

    private fun readJson(context: Context, key: String): JSONObject = try {
        JSONObject(prefs(context).getString(key, "{}") ?: "{}")
    } catch (e: JSONException) {
        JSONObject()
    }

    @Synchronized
    private fun bumpDay(context: Context, millis: Long, blocks: Int, minutes: Int) {
        val history = readJson(context, KEY_HISTORY)
        val key = dayKey(millis)
        val old = history.optJSONArray(key)
        history.put(
            key,
            JSONArray().put((old?.optInt(0, 0) ?: 0) + blocks).put((old?.optInt(1, 0) ?: 0) + minutes)
        )
        val cutoff = dayKey(millis - 60 * DAY_MS) // keep about two months
        history.keys().asSequence().toList().filter { it < cutoff }.forEach { history.remove(it) }
        prefs(context).edit().putString(KEY_HISTORY, history.toString()).apply()
    }

    @Synchronized
    fun recordBlock(context: Context, pkg: String? = null) {
        val p = prefs(context)
        p.edit().putInt(KEY_BLOCKS_TOTAL, p.getInt(KEY_BLOCKS_TOTAL, 0) + 1).apply()
        bumpDay(context, System.currentTimeMillis(), blocks = 1, minutes = 0)
        if (pkg != null) {
            val counts = readJson(context, KEY_APP_COUNTS)
            counts.put(pkg, counts.optInt(pkg, 0) + 1)
            p.edit().putString(KEY_APP_COUNTS, counts.toString()).apply()
        }
    }

    /** The last 7 days, oldest first, today last. */
    fun weekStats(context: Context, now: Long = System.currentTimeMillis()): List<DayStat> {
        val history = readJson(context, KEY_HISTORY)
        val fmt = SimpleDateFormat("EEE", Locale.getDefault())
        return (6 downTo 0).map { back ->
            val t = Calendar.getInstance().apply {
                timeInMillis = now
                add(Calendar.DAY_OF_YEAR, -back)
            }.timeInMillis
            val e = history.optJSONArray(dayKey(t))
            DayStat(fmt.format(Date(t)), e?.optInt(0, 0) ?: 0, e?.optInt(1, 0) ?: 0, back == 0)
        }
    }

    /** Most-blocked apps, highest first. */
    fun topBlockedApps(context: Context, limit: Int = 5): List<AppCount> {
        val counts = readJson(context, KEY_APP_COUNTS)
        return counts.keys().asSequence()
            .map { AppCount(it, counts.optInt(it, 0)) }
            .sortedByDescending { it.count }
            .take(limit)
            .toList()
    }

    /** Consecutive days (ending today, or yesterday if today is still empty) with focus time. */
    private fun streak(context: Context, now: Long): Int {
        val history = readJson(context, KEY_HISTORY)
        val cal = Calendar.getInstance().apply { timeInMillis = now }
        fun minutesOn(c: Calendar): Int = history.optJSONArray(dayKey(c.timeInMillis))?.optInt(1, 0) ?: 0
        if (minutesOn(cal) == 0) cal.add(Calendar.DAY_OF_YEAR, -1)
        var count = 0
        while (minutesOn(cal) > 0) {
            count++
            cal.add(Calendar.DAY_OF_YEAR, -1)
        }
        return count
    }

    fun summary(context: Context, now: Long = System.currentTimeMillis()): Summary {
        val p = prefs(context)
        val today = weekStats(context, now).last()
        return Summary(
            blocksToday = today.blocks,
            blocksTotal = p.getInt(KEY_BLOCKS_TOTAL, 0),
            focusToday = today.focusMinutes,
            focusTotal = p.getInt(KEY_FOCUS_TOTAL, 0),
            sessionsDone = p.getInt(KEY_SESSIONS_DONE, 0),
            streak = streak(context, now)
        )
    }

    // ---- accessibility service status -------------------------------------------------------

    fun isServiceEnabled(context: Context): Boolean {
        val expected = ComponentName(context, FocusGuardAccessibilityService::class.java)
        val enabled = Settings.Secure.getString(
            context.contentResolver,
            Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES
        ) ?: return false
        val splitter = TextUtils.SimpleStringSplitter(':')
        splitter.setString(enabled)
        while (splitter.hasNext()) {
            if (ComponentName.unflattenFromString(splitter.next()) == expected) return true
        }
        return false
    }
}

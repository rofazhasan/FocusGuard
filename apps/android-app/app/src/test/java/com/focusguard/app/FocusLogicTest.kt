package com.focusguard.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class FocusLogicTest {

    private val own = "com.focusguard.app"

    private val pauseMax = FocusLogic.PAUSE_MAX_MILLIS

    @Test
    fun inactiveWhenNothingIsOn() {
        assertFalse(FocusLogic.isActive(false, 0L, 0L, 1_000L))
    }

    @Test
    fun activeWhileSessionRuns() {
        assertTrue(FocusLogic.isActive(false, 5_000L, 0L, 4_999L))
    }

    @Test
    fun inactiveExactlyWhenSessionEnds() {
        assertFalse(FocusLogic.isActive(false, 5_000L, 0L, 5_000L))
    }

    @Test
    fun alwaysOnKeepsFocusActiveAfterSession() {
        assertTrue(FocusLogic.isActive(true, 0L, 0L, 99_999L))
    }

    @Test
    fun effectiveEndIsUnchangedWithoutPause() {
        assertEquals(0L, FocusLogic.effectiveEnd(0L, 0L, 1_000L))
        assertEquals(600_000L, FocusLogic.effectiveEnd(600_000L, 0L, 1_000L))
    }

    @Test
    fun remainingTimeStandsStillWhilePaused() {
        val end = 1_000_000L
        val pausedAt = 400_000L
        val before = FocusLogic.remainingMillis(FocusLogic.effectiveEnd(end, pausedAt, pausedAt), pausedAt)
        val later = pausedAt + 120_000L
        val during = FocusLogic.remainingMillis(FocusLogic.effectiveEnd(end, pausedAt, later), later)
        assertEquals(600_000L, before)
        assertEquals(600_000L, during)
    }

    @Test
    fun pausedSessionDoesNotBlock() {
        val end = 1_000_000L
        val pausedAt = 400_000L
        assertFalse(FocusLogic.isActive(false, end, pausedAt, pausedAt + 1_000L))
        assertTrue(FocusLogic.isSessionRunning(end, pausedAt, pausedAt + 1_000L))
        assertTrue(FocusLogic.isPaused(pausedAt, pausedAt + pauseMax - 1L))
    }

    @Test
    fun pauseEndsByItselfAndTimeResumesFromWhereItStopped() {
        val end = 1_000_000L
        val pausedAt = 400_000L
        val afterPause = pausedAt + pauseMax
        assertFalse(FocusLogic.isPaused(pausedAt, afterPause))
        assertTrue(FocusLogic.isActive(false, end, pausedAt, afterPause))
        // 600 s were left when paused, so that much is still left once the pause is over.
        assertEquals(600_000L, FocusLogic.remainingMillis(FocusLogic.effectiveEnd(end, pausedAt, afterPause), afterPause))
        // ...and the end does not keep drifting afterwards.
        val later = afterPause + 60_000L
        assertEquals(540_000L, FocusLogic.remainingMillis(FocusLogic.effectiveEnd(end, pausedAt, later), later))
    }

    @Test
    fun sessionStillEndsAfterAPause() {
        val end = 1_000_000L
        val pausedAt = 400_000L
        val wayLater = end + pauseMax + 1L
        assertFalse(FocusLogic.isActive(false, end, pausedAt, wayLater))
    }

    @Test
    fun customMinutesAreValidated() {
        assertEquals(1, FocusLogic.parseCustomMinutes("1"))
        assertEquals(90, FocusLogic.parseCustomMinutes(" 90 "))
        assertEquals(240, FocusLogic.parseCustomMinutes("240"))
        assertNull(FocusLogic.parseCustomMinutes("0"))
        assertNull(FocusLogic.parseCustomMinutes("241"))
        assertNull(FocusLogic.parseCustomMinutes(""))
        assertNull(FocusLogic.parseCustomMinutes("abc"))
        assertNull(FocusLogic.parseCustomMinutes("-5"))
    }

    @Test
    fun remainingNeverGoesNegative() {
        assertEquals(3_000L, FocusLogic.remainingMillis(10_000L, 7_000L))
        assertEquals(0L, FocusLogic.remainingMillis(10_000L, 12_000L))
    }

    @Test
    fun progressIsClamped() {
        assertEquals(0f, FocusLogic.progress(0L, 0L), 0.0001f)
        assertEquals(0f, FocusLogic.progress(60_000L, 60_000L), 0.0001f)
        assertEquals(0.5f, FocusLogic.progress(60_000L, 30_000L), 0.0001f)
        assertEquals(1f, FocusLogic.progress(60_000L, 0L), 0.0001f)
        assertEquals(1f, FocusLogic.progress(60_000L, -5_000L), 0.0001f)
    }

    @Test
    fun formatClockShowsMinutesAndSeconds() {
        assertEquals("00:00", FocusLogic.formatClock(0L))
        assertEquals("00:01", FocusLogic.formatClock(1L))
        assertEquals("25:00", FocusLogic.formatClock(25 * 60_000L))
        assertEquals("01:00", FocusLogic.formatClock(59_001L))
    }

    @Test
    fun formatClockShowsHoursWhenNeeded() {
        assertEquals("1:00:00", FocusLogic.formatClock(3_600_000L))
        assertEquals("1:01:01", FocusLogic.formatClock(3_661_000L))
    }

    @Test
    fun formatClockHandlesNegative() {
        assertEquals("00:00", FocusLogic.formatClock(-1_000L))
    }

    @Test
    fun blocksOnlyListedApps() {
        val blocked = setOf("com.instagram.android")
        assertTrue(FocusLogic.shouldBlock("com.instagram.android", blocked, false, own))
        assertFalse(FocusLogic.shouldBlock("com.whatsapp", blocked, false, own))
    }

    @Test
    fun neverBlocksItself() {
        assertFalse(FocusLogic.shouldBlock(own, setOf(own), true, own))
    }

    @Test
    fun protectSettingsBlocksSettingsOnlyWhenEnabled() {
        assertFalse(FocusLogic.shouldBlock("com.android.settings", emptySet(), false, own))
        assertFalse(FocusLogic.shouldBlock("com.android.settings", emptySet(), true, own, remoteLocked = true, systemLockDualAuthorized = false))
        assertTrue(FocusLogic.shouldBlock("com.android.settings", emptySet(), true, own, remoteLocked = true, systemLockDualAuthorized = true))
    }

    @Test
    fun categorizesCommonAppsAutomatically() {
        assertEquals("Video", FocusLogic.categorizeApp("com.google.android.youtube", "YouTube"))
        assertEquals("Social", FocusLogic.categorizeApp("com.instagram.android", "Instagram"))
        assertEquals("System", FocusLogic.categorizeApp("com.android.settings", "Settings"))
        assertEquals("Browser", FocusLogic.categorizeApp("com.android.chrome", "Chrome"))
    }

    @Test
    fun remoteLockdownBlocksDistractingAppsWhileAllowingLauncherAndDialer() {
        assertTrue(FocusLogic.shouldBlock("com.google.android.youtube", emptySet(), false, own, remoteLocked = true))
        assertTrue(FocusLogic.shouldBlock("com.android.chrome", emptySet(), false, own, remoteLocked = true))
        assertFalse(FocusLogic.shouldBlock("com.android.launcher3", emptySet(), false, own, remoteLocked = true))
        assertFalse(FocusLogic.shouldBlock("com.android.dialer", emptySet(), false, own, remoteLocked = true))
        assertFalse(FocusLogic.shouldBlock(own, emptySet(), false, own, remoteLocked = true))
    }

    @Test
    fun extractsAndMatchesDomainsFromBrowserUrlBar() {
        assertEquals("youtube.com", FocusLogic.extractDomainFromUrlBar("https://www.youtube.com/watch?v=123"))
        assertEquals("m.reddit.com", FocusLogic.extractDomainFromUrlBar("m.reddit.com/r/kotlin"))
        assertNull(FocusLogic.extractDomainFromUrlBar("how to focus better"))
        assertTrue(FocusLogic.isDomainBlocked("m.youtube.com/shorts", setOf("youtube.com")))
        assertTrue(FocusLogic.isDomainBlocked("youtube.com", setOf("youtube.com")))
        assertFalse(FocusLogic.isDomainBlocked("notyoutube.com", setOf("youtube.com")))
    }
}

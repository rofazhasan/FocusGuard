package com.focusguard.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ScheduleLogicTest {

    private val MON = 0
    private val FRI = 4
    private val SAT = 5
    private val SUN = 6

    private fun at(h: Int, m: Int = 0) = h * 60 + m

    private val work = Schedule(1, "Work", FocusLogic.WEEKDAYS, at(9), at(17))
    private val sleep = Schedule(2, "Sleep", FocusLogic.ALL_DAYS, at(22), at(6))

    @Test
    fun dayIndexMapsCalendarDays() {
        assertEquals(0, FocusLogic.dayIndexOf(java.util.Calendar.MONDAY))
        assertEquals(4, FocusLogic.dayIndexOf(java.util.Calendar.FRIDAY))
        assertEquals(6, FocusLogic.dayIndexOf(java.util.Calendar.SUNDAY))
    }

    @Test
    fun daytimeWindowIncludesStartExcludesEnd() {
        assertFalse(FocusLogic.isScheduleActive(work, MON, at(8, 59)))
        assertTrue(FocusLogic.isScheduleActive(work, MON, at(9)))
        assertTrue(FocusLogic.isScheduleActive(work, MON, at(16, 59)))
        assertFalse(FocusLogic.isScheduleActive(work, MON, at(17)))
    }

    @Test
    fun daytimeWindowOnlyRunsOnChosenDays() {
        assertTrue(FocusLogic.isScheduleActive(work, FRI, at(12)))
        assertFalse(FocusLogic.isScheduleActive(work, SAT, at(12)))
        assertFalse(FocusLogic.isScheduleActive(work, SUN, at(12)))
    }

    @Test
    fun overnightWindowSpillsIntoNextMorning() {
        assertTrue(FocusLogic.isScheduleActive(sleep, MON, at(23)))
        assertTrue(FocusLogic.isScheduleActive(sleep, MON, at(5, 59)))
        assertFalse(FocusLogic.isScheduleActive(sleep, MON, at(6)))
        assertFalse(FocusLogic.isScheduleActive(sleep, MON, at(21, 59)))
    }

    @Test
    fun overnightWindowMorningBelongsToThePreviousDay() {
        // Only Friday night is selected: Saturday 3 AM is blocked, Friday 3 AM is not.
        val fridayNight = Schedule(3, "Fri night", 1 shl FRI, at(22), at(6))
        assertTrue(FocusLogic.isScheduleActive(fridayNight, FRI, at(23)))
        assertTrue(FocusLogic.isScheduleActive(fridayNight, SAT, at(3)))
        assertFalse(FocusLogic.isScheduleActive(fridayNight, FRI, at(3)))
        assertFalse(FocusLogic.isScheduleActive(fridayNight, SAT, at(23)))
    }

    @Test
    fun overnightWindowWrapsFromSundayToMonday() {
        val sundayNight = Schedule(4, "Sun night", 1 shl SUN, at(22), at(6))
        assertTrue(FocusLogic.isScheduleActive(sundayNight, MON, at(2)))
    }

    @Test
    fun disabledOrEmptySchedulesNeverBlock() {
        assertFalse(FocusLogic.isScheduleActive(work.copy(enabled = false), MON, at(12)))
        assertFalse(FocusLogic.isScheduleActive(work.copy(days = 0), MON, at(12)))
        assertFalse(FocusLogic.isScheduleActive(work.copy(startMin = at(9), endMin = at(9)), MON, at(9)))
    }

    @Test
    fun activeScheduleReturnsTheMatchingOne() {
        val list = listOf(work, sleep)
        assertEquals("Work", FocusLogic.activeSchedule(list, MON, at(10))?.name)
        assertEquals("Sleep", FocusLogic.activeSchedule(list, MON, at(23))?.name)
        assertNull(FocusLogic.activeSchedule(list, MON, at(19)))
    }

    @Test
    fun minutesUntilChangeFindsOpeningAndClosing() {
        val list = listOf(work)
        assertEquals(30, FocusLogic.minutesUntilScheduleChange(list, MON, at(8, 30)))   // opens 9:00
        assertEquals(60, FocusLogic.minutesUntilScheduleChange(list, MON, at(16)))      // closes 17:00
    }

    @Test
    fun minutesUntilChangeSkipsToNextWorkingDay() {
        // Friday 18:00: next opening is Monday 9:00 = 3 days minus 9 hours.
        val expected = 3 * 1440 - 9 * 60 // Fri 18:00 -> Mon 09:00
        assertEquals(expected, FocusLogic.minutesUntilScheduleChange(listOf(work), FRI, at(18)))
    }

    @Test
    fun minutesUntilChangeIsNullWithoutUsableSchedules() {
        assertNull(FocusLogic.minutesUntilScheduleChange(emptyList(), MON, at(12)))
        assertNull(FocusLogic.minutesUntilScheduleChange(listOf(work.copy(enabled = false)), MON, at(12)))
    }

    @Test
    fun scheduleKeepsFocusActiveWithoutASession() {
        assertTrue(FocusLogic.isActive(false, 0L, 0L, 1_000L, scheduleActive = true))
        assertFalse(FocusLogic.isActive(false, 0L, 0L, 1_000L, scheduleActive = false))
    }

    @Test
    fun formatsTimesAndDays() {
        assertEquals("12:00 AM", FocusLogic.formatMinuteOfDay(0))
        assertEquals("9:30 AM", FocusLogic.formatMinuteOfDay(at(9, 30)))
        assertEquals("12:15 PM", FocusLogic.formatMinuteOfDay(at(12, 15)))
        assertEquals("10:00 PM", FocusLogic.formatMinuteOfDay(at(22)))
        assertEquals("Every day", FocusLogic.daysLabel(FocusLogic.ALL_DAYS))
        assertEquals("Weekdays", FocusLogic.daysLabel(FocusLogic.WEEKDAYS))
        assertEquals("Weekends", FocusLogic.daysLabel(FocusLogic.WEEKEND))
        assertEquals("Mon, Wed", FocusLogic.daysLabel(0b0000101))
        assertEquals("No days", FocusLogic.daysLabel(0))
    }

    @Test
    fun formatsFocusMinutes() {
        assertEquals("0m", FocusLogic.formatMinutes(0))
        assertEquals("45m", FocusLogic.formatMinutes(45))
        assertEquals("1h", FocusLogic.formatMinutes(60))
        assertEquals("1h 25m", FocusLogic.formatMinutes(85))
    }

    @Test
    fun commonGroupsAreSubsetsOfCommon() {
        assertTrue(FocusLogic.COMMON_DISTRACTIONS.containsAll(FocusLogic.SOCIAL_APPS))
        assertTrue(FocusLogic.COMMON_DISTRACTIONS.containsAll(FocusLogic.VIDEO_APPS))
        assertNotNull(FocusLogic.COMMON_DISTRACTIONS)
    }
}

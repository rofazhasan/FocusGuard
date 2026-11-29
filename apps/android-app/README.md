# FocusGuard

An Android app that blocks the apps you choose while you focus. Pick the apps that distract you,
start a timed session (or switch on always-on blocking), and FocusGuard covers those apps with a
"blocked" screen until the session ends.

Built with Kotlin and Jetpack Compose. Package: `com.focusguard.app`, min SDK 26.

## Features

**Focus tab**
- **Timed focus sessions** (15 min, 25 min, 45 min, 1 h, or **Custom** 1-240 min) with a progress ring and live countdown.
  The session is stored as an end time, so it survives closing the app, a reboot or a process kill.
- **Pause once** (up to 5 min, resumes by itself) and **Emergency unlock** (15 s wait, then confirm) so nobody gets trapped.
- **Always-on blocking** switch for blocking with no timer.
- Day streak, focus time today and blocks today at a glance.

**Apps tab**
- App picker with icons and search. Blocked apps float to the top when you open the tab.
- **+ Social** and **+ Video** one-tap groups, and **Clear all**.
- During a session or an open schedule window you can add apps but not remove them.

**Schedule tab (new)**
- Recurring weekly block windows: pick days, start and end time (15-minute steps). Overnight windows work (e.g. 10 PM to 6 AM).
- Presets for Work, Study and Sleep. Switch schedules on or off, edit or delete them.
- A window that is open right now is locked, so it can't be switched off to cheat.

**Stats tab (new)**
- Day streak, sessions completed, total focus time, distractions blocked.
- 7-day focus chart and a "most blocked apps" list.

**Settings tab (new)**
- **Strict mode**: no pausing during timed sessions.
- **Protect FocusGuard**: also blocks Settings and uninstall screens while focus is on.
- Shortcuts to battery-optimisation and accessibility settings.

**Block screen**
- Shows the blocked app's icon, why it is blocked (session, schedule or always-on), a countdown to unlock, and a short motivational line.

## How it works

| File | Role |
| --- | --- |
| `MainActivity.kt` | Activity, bottom navigation, app list loading |
| `FocusScreen.kt` / `AppsScreen.kt` / `ScheduleScreen.kt` / `StatsScreen.kt` / `SettingsScreen.kt` | One file per tab |
| `FocusUiState.kt` | Compose-observable state; every action writes to prefs then re-reads |
| `FocusGuardAccessibilityService.kt` | Watches foreground-window changes and shows or removes the overlay |
| `FocusPrefs.kt` | All SharedPreferences access (settings, schedules, stats history) |
| `FocusLogic.kt` | Pure rules (is focus active, schedule windows, time formatting) |
| `FocusLogicTest.kt`, `ScheduleLogicTest.kt` | JVM unit tests for `FocusLogic` |

The service listens for `TYPE_WINDOW_STATE_CHANGED`. When focus is active (session, schedule window or always-on) and the
foreground package is on the block list, it adds a full-screen `TYPE_ACCESSIBILITY_OVERLAY` window. The overlay needs no
"Display over other apps" permission. If a blocked app is already open when a schedule starts, the service wakes itself at
the window boundary. The service never reads screen content (`canRetrieveWindowContent="false"`), only the package name
of the foreground window.

## Build and run

1. Open the folder in Android Studio (the Gradle wrapper is included), or run `./gradlew assembleDebug`.
2. Install on a phone or emulator running Android 8.0 (API 26) or newer.
3. Open FocusGuard and tap **Open Accessibility settings**. Choose **FocusGuard** (it may be under
   *Installed apps* or *Downloaded apps*) and switch it on. On some phones Android shows a
   "restricted setting" prompt for sideloaded apps; allow it from the app's info page first.
4. Back in FocusGuard, tick the apps to block in the **Apps** tab, then pick a length in the **Focus** tab and press **Start** (or add a **Schedule**).
5. Open a blocked app to see the block screen.

Run the unit tests with `./gradlew testDebugUnitTest`.

## Notes

- Some phone makers (Xiaomi, Oppo, Vivo, Huawei, Samsung battery savers) kill background services.
  If blocking stops working, exclude FocusGuard from battery optimisation.
- Publishing on Google Play requires declaring and justifying accessibility-service use.

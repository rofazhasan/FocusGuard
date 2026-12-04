package com.focusguard.app

import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Seconds the user must wait in the emergency-unlock dialog before they can confirm. */
private const val EMERGENCY_WAIT_SECONDS = 15

/** Session lengths offered in the UI: minutes to chip label. */
private val DURATIONS = listOf(15 to "15m", 25 to "25m", 45 to "45m", 60 to "1h")

@Composable
fun FocusScreen(state: FocusUiState, now: State<Long>) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var showUnlock by remember { mutableStateOf(false) }
    var extensionNotice by remember { mutableStateOf<String?>(null) }
    val t = now.value
    val summary = remember(state.version) { FocusPrefs.summary(context) }
    val schedule = state.activeSchedule(t)

    val startHint = when {
        !state.serviceOn -> "Turn on the accessibility service first."
        state.blocked.isEmpty() && state.remoteBlocked.isEmpty() -> "Choose at least one app to block in the Apps tab."
        else -> null
    }

    if (showUnlock) {
        EmergencyUnlockDialog(
            onConfirm = {
                state.emergencyUnlock()
                showUnlock = false
            },
            onDismiss = { showUnlock = false }
        )
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item { ScreenHeader("FocusGuard", "Block distracting apps while you work.") }

        if (!state.serviceOn) {
            item {
                SetupCard(
                    onOpenSettings = {
                        context.startActivity(
                            Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)
                                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        )
                    }
                )
            }
        }

        if (state.isPaired && !state.batteryUnrestricted) {
            item {
                Card(
                    modifier = Modifier.fillMaxWidth(),
                    colors = CardDefaults.cardColors(
                        containerColor = MaterialTheme.colorScheme.tertiaryContainer
                    )
                ) {
                    Column(
                        modifier = Modifier.padding(16.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Text(
                            text = "Enable Always-On Server Instructions",
                            style = MaterialTheme.typography.titleSmall,
                            fontWeight = FontWeight.Bold,
                            color = MaterialTheme.colorScheme.onTertiaryContainer
                        )
                        Text(
                            text = "Allow FocusGuard to run unrestricted in the background so server commands execute instantly without opening the app (uses zero idle CPU).",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onTertiaryContainer
                        )
                        Button(
                            onClick = {
                                val intent = Intent(
                                    Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                                    Uri.parse("package:${context.packageName}")
                                ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                                runCatching { context.startActivity(intent) }.onFailure {
                                    context.startActivity(
                                        Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
                                            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                                    )
                                }
                            },
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Text("Allow Always-On (1-Tap)")
                        }
                    }
                }
            }
        }

        if (state.remoteLocked) {
            item {
                Card(
                    modifier = Modifier.fillMaxWidth(),
                    colors = CardDefaults.cardColors(
                        containerColor = MaterialTheme.colorScheme.errorContainer
                    )
                ) {
                    Column(
                        modifier = Modifier.padding(16.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Text(
                            text = "Remote Controller Lockdown",
                            style = MaterialTheme.typography.titleMedium,
                            color = MaterialTheme.colorScheme.onErrorContainer,
                            fontWeight = FontWeight.Bold
                        )
                        Text(
                            text = state.remoteLockReason.ifBlank { "Enforced via FocusGuard Web Command Center." },
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onErrorContainer
                        )
                        Button(
                            onClick = {
                                scope.launch {
                                    val (_, msg) = state.requestExtension(
                                        targetValue = "Android Lockdown Release",
                                        minutes = 15,
                                        reason = "Student requested +15m grace from Android app"
                                    )
                                    extensionNotice = msg
                                }
                            }
                        ) { Text("Ask Controller (+15m)") }
                        extensionNotice?.let { msg ->
                            Text(
                                text = msg,
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onErrorContainer
                            )
                        }
                    }
                }
            }
        }

        if (state.lastNudgeMessage.isNotBlank()) {
            item {
                Card(
                    modifier = Modifier.fillMaxWidth(),
                    colors = CardDefaults.cardColors(
                        containerColor = MaterialTheme.colorScheme.tertiaryContainer
                    )
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 16.dp, vertical = 12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = "Controller Message",
                                style = MaterialTheme.typography.labelLarge,
                                color = MaterialTheme.colorScheme.onTertiaryContainer,
                                fontWeight = FontWeight.Bold
                            )
                            Text(
                                text = state.lastNudgeMessage,
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onTertiaryContainer
                            )
                        }
                        TextButton(onClick = { state.dismissNudge() }) {
                            Text("Dismiss")
                        }
                    }
                }
            }
        }

        if (state.isPaired) {
            item {
                Card(
                    modifier = Modifier.fillMaxWidth(),
                    colors = CardDefaults.cardColors(
                        containerColor = MaterialTheme.colorScheme.primaryContainer
                    )
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 16.dp, vertical = 12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            val netLabel = when {
                                state.pushConnected && state.connectionMode == "REMOTE_FALLBACK" -> "🟣 Mobile/Remote Fallback"
                                state.pushConnected -> "🟢 Wi-Fi Primary (Push Live)"
                                state.serverOnline && state.connectionMode == "REMOTE_FALLBACK" -> "🟣 Remote Fallback"
                                state.serverOnline -> "🟢 Wi-Fi Primary"
                                else -> "🟡 Offline (Auto-Reconnecting)"
                            }
                            Text(
                                text = "Fleet Synced • v${state.policyVersion} • $netLabel",
                                style = MaterialTheme.typography.labelLarge,
                                color = MaterialTheme.colorScheme.onPrimaryContainer,
                                fontWeight = FontWeight.Bold
                            )
                            Text(
                                text = "${state.deviceName} • ${state.remoteBlocked.size + state.remoteTimedBlocks.size} apps, ${state.remoteBlockedWebsites.size} sites",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onPrimaryContainer
                            )
                        }
                        TextButton(onClick = { scope.launch { state.syncNow() } }) {
                            Text("Sync")
                        }
                    }
                }
            }
        }

        if (state.specialBypassUntil > t) {
            val leftBypass = FocusLogic.formatClock((state.specialBypassUntil - t).coerceAtLeast(0L))
            item {
                Card(
                    modifier = Modifier.fillMaxWidth(),
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.secondaryContainer)
                ) {
                    Column(modifier = Modifier.padding(16.dp)) {
                        Text(
                            text = "Special-Reason System Bypass Active ($leftBypass)",
                            style = MaterialTheme.typography.titleSmall,
                            fontWeight = FontWeight.Bold
                        )
                        Text(
                            text = "Audited to Server. Settings and protected screens are temporarily accessible.",
                            style = MaterialTheme.typography.bodySmall
                        )
                    }
                }
            }
        }

        if (schedule != null || state.alwaysOn) {
            item {
                Card(
                    modifier = Modifier.fillMaxWidth(),
                    colors = CardDefaults.cardColors(
                        containerColor = MaterialTheme.colorScheme.secondaryContainer
                    )
                ) {
                    Column(modifier = Modifier.padding(16.dp)) {
                        Text(
                            text = if (schedule != null) "Schedule “${schedule.name}” is active"
                            else "Always-on blocking is on",
                            style = MaterialTheme.typography.titleMedium,
                            color = MaterialTheme.colorScheme.onSecondaryContainer
                        )
                        if (schedule != null) {
                            Text(
                                text = "Blocked apps stay locked until " +
                                    FocusLogic.formatMinuteOfDay(schedule.endMin) + ".",
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSecondaryContainer
                            )
                        }
                    }
                }
            }
        }

        item { SessionCard(state, now, startHint, onEmergency = { showUnlock = true }) }

        item {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                StatTile("Screen On", FocusLogic.formatMinutes(state.screenOnSeconds / 60), Modifier.weight(1f))
                StatTile("Focus today", FocusLogic.formatMinutes(summary.focusToday), Modifier.weight(1f))
                StatTile("Blocks today", "${summary.blocksToday}", Modifier.weight(1f))
            }
        }

        if (state.remoteLocked || state.systemLockDeviceAuthorized) {
            item {
                var showBypassPrompt by remember { mutableStateOf(false) }
                var reasonText by remember { mutableStateOf("Need urgent access to System Settings / Wi-Fi") }
                if (showBypassPrompt) {
                    AlertDialog(
                        onDismissRequest = { showBypassPrompt = false },
                        title = { Text("Special-Reason Bypass (5m)") },
                        text = {
                            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                Text("Unlocks system apps & emergency lockdown for 5 minutes and logs the reason to Server.")
                                OutlinedTextField(
                                    value = reasonText,
                                    onValueChange = { reasonText = it },
                                    label = { Text("Special reason") },
                                    singleLine = true
                                )
                            }
                        },
                        confirmButton = {
                            TextButton(onClick = {
                                state.activateSpecialBypass(reasonText)
                                showBypassPrompt = false
                            }) { Text("Confirm Bypass") }
                        },
                        dismissButton = {
                            TextButton(onClick = { showBypassPrompt = false }) { Text("Cancel") }
                        }
                    )
                }
                Card(modifier = Modifier.fillMaxWidth()) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 16.dp, vertical = 12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text("Emergency System Bypass", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
                            Text("Unstuck Settings or emergency access with audited reason.", style = MaterialTheme.typography.bodySmall)
                        }
                        TextButton(onClick = { showBypassPrompt = true }) { Text("Bypass 5m") }
                    }
                }
            }
        }

        item {
            Card(modifier = Modifier.fillMaxWidth()) {
                SwitchRow(
                    title = "Always-on blocking",
                    subtitle = "Block the selected apps until you switch this off.",
                    checked = state.alwaysOn,
                    enabled = true,
                    onChange = { state.updateAlwaysOn(it) }
                )
            }
        }
    }
}

@Composable
private fun SetupCard(onOpenSettings: () -> Unit) {
    Card(
        modifier = Modifier.fillMaxWidth(),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.errorContainer)
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Text(
                text = "Turn on the FocusGuard service",
                style = MaterialTheme.typography.titleMedium,
                color = MaterialTheme.colorScheme.onErrorContainer
            )
            Text(
                text = "FocusGuard needs its accessibility service to notice when a blocked app opens. " +
                    "It only sees which app is in front, never your screen content. " +
                    "Open Accessibility settings, pick FocusGuard (it may be under Installed apps) and switch it on.",
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onErrorContainer
            )
            Button(onClick = onOpenSettings) { Text("Open Accessibility settings") }
        }
    }
}

@Composable
private fun SessionCard(
    state: FocusUiState,
    now: State<Long>,
    startHint: String?,
    onEmergency: () -> Unit
) {
    var minutes by rememberSaveable { mutableStateOf(25) }
    var customMode by rememberSaveable { mutableStateOf(false) }
    var customText by rememberSaveable { mutableStateOf("30") }

    val t = now.value
    val end = FocusLogic.effectiveEnd(state.sessionEnd, state.pauseStart, t)
    val running = end > t
    val paused = running && FocusLogic.isPaused(state.pauseStart, t)
    val remaining = FocusLogic.remainingMillis(end, t)
    val chosen: Int? = if (customMode) FocusLogic.parseCustomMinutes(customText) else minutes

    Card(modifier = Modifier.fillMaxWidth()) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(16.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            if (running) {
                Text(
                    text = if (paused) "Session paused" else "Focus session running",
                    style = MaterialTheme.typography.titleMedium
                )
                // Ring with the countdown inside it.
                Box(contentAlignment = Alignment.Center) {
                    CircularProgressIndicator(
                        progress = { FocusLogic.progress(state.sessionLength, remaining) },
                        modifier = Modifier.size(200.dp),
                        strokeWidth = 10.dp
                    )
                    Text(
                        text = FocusLogic.formatClock(remaining),
                        style = MaterialTheme.typography.displaySmall,
                        fontWeight = FontWeight.Bold
                    )
                }
                if (paused) {
                    val pauseLeft = state.pauseStart + FocusLogic.PAUSE_MAX_MILLIS - t
                    Text(
                        text = "Blocked apps are unlocked for now. The session resumes by itself in " +
                            "${FocusLogic.formatClock(pauseLeft)}.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        textAlign = TextAlign.Center
                    )
                    Button(onClick = { state.resume() }, modifier = Modifier.fillMaxWidth()) {
                        Text("Resume now")
                    }
                } else {
                    Text(
                        text = "Blocked apps stay locked until the timer reaches zero.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        textAlign = TextAlign.Center
                    )
                    if (!state.pauseUsed && !state.alwaysOn && !state.strict) {
                        TextButton(onClick = { state.pause() }) { Text("Pause (once, up to 5 min)") }
                    }
                }
                TextButton(onClick = onEmergency) { Text("Emergency unlock") }
            } else {
                Text(
                    text = if (state.alwaysOn) "Always-on blocking is on" else "Ready to focus",
                    style = MaterialTheme.typography.titleMedium
                )
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    DURATIONS.forEach { (value, label) ->
                        FilterChip(
                            selected = !customMode && minutes == value,
                            onClick = {
                                minutes = value
                                customMode = false
                            },
                            label = { Text(label) },
                            modifier = Modifier.weight(1f)
                        )
                    }
                }
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    FilterChip(
                        selected = customMode,
                        onClick = { customMode = true },
                        label = { Text("Custom") }
                    )
                    if (customMode) {
                        OutlinedTextField(
                            value = customText,
                            onValueChange = { customText = it.filter { c -> c.isDigit() }.take(3) },
                            label = {
                                Text("Minutes (${FocusLogic.MIN_CUSTOM_MINUTES}-${FocusLogic.MAX_CUSTOM_MINUTES})")
                            },
                            singleLine = true,
                            isError = chosen == null,
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                            modifier = Modifier.weight(1f)
                        )
                    }
                }
                Button(
                    onClick = { chosen?.let { state.startSession(it) } },
                    enabled = startHint == null && chosen != null,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text(
                        if (chosen != null) "Start $chosen-minute focus"
                        else "Enter ${FocusLogic.MIN_CUSTOM_MINUTES}-${FocusLogic.MAX_CUSTOM_MINUTES} minutes"
                    )
                }
                if (startHint != null) {
                    Text(
                        text = startHint,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        textAlign = TextAlign.Center
                    )
                }
            }
        }
    }
}

@Composable
private fun EmergencyUnlockDialog(onConfirm: () -> Unit, onDismiss: () -> Unit) {
    var secondsLeft by remember { mutableIntStateOf(EMERGENCY_WAIT_SECONDS) }

    LaunchedEffect(Unit) {
        while (secondsLeft > 0) {
            delay(1000)
            secondsLeft--
        }
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Emergency unlock") },
        text = {
            Text(
                "This ends your focus session and turns off always-on blocking, " +
                    "so every blocked app is unlocked right away. Scheduled windows still end on their own. " +
                    "Only use it if you really need to. Take a breath, then confirm."
            )
        },
        confirmButton = {
            TextButton(onClick = onConfirm, enabled = secondsLeft == 0) {
                Text(if (secondsLeft == 0) "End session" else "Wait ${secondsLeft}s")
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("Keep focusing") }
        }
    )
}

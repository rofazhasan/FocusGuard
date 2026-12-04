package com.focusguard.app

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import android.widget.Toast
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@Composable
fun SettingsScreen(state: FocusUiState, now: State<Long>) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val locked = state.protectionLocked(now.value)

    var serverUrl by remember(state.backendUrl) { mutableStateOf("") }
    var showAdvancedUrl by remember { mutableStateOf(false) }
    var deviceName by remember(state.deviceName) { mutableStateOf(state.deviceName) }
    var pairingCode by remember { mutableStateOf("") }

    fun open(action: String, fallbackMessage: String) {
        try {
            context.startActivity(Intent(action).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (e: ActivityNotFoundException) {
            Toast.makeText(context, fallbackMessage, Toast.LENGTH_LONG).show()
        }
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item { ScreenHeader("Settings", "Make FocusGuard harder to cheat.") }

        item {
            Card(
                modifier = Modifier.fillMaxWidth(),
                colors = if (state.isPaired) {
                    CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.secondaryContainer)
                } else {
                    CardDefaults.cardColors()
                }
            ) {
                Column(
                    modifier = Modifier.padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Text(
                        text = if (state.isPaired) "FocusGuard Fleet Connected" else "Pair with FocusGuard Backend",
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.Bold
                    )
                    if (state.isPaired) {
                        val lastSyncText = if (state.lastSyncAt > 0L) {
                            SimpleDateFormat("HH:mm:ss", Locale.US).format(Date(state.lastSyncAt))
                        } else {
                            "Pending"
                        }
                        val modeLabel = when {
                            state.pushConnected && state.connectionMode == "REMOTE_FALLBACK" -> "🟣 Cross-Network Fallback (Cellular/Remote)"
                            state.pushConnected -> "🟢 Same-WiFi Primary (LAN)"
                            state.serverOnline && state.connectionMode == "REMOTE_FALLBACK" -> "🟣 Cross-Network Fallback"
                            state.serverOnline -> "🟢 Same-WiFi Primary"
                            else -> "🟡 Offline"
                        }
                        var fallbackInput by remember(state.remoteBackendUrl) { mutableStateOf(state.remoteBackendUrl) }
                        Text(
                            text = "Device: ${state.deviceName} (${state.deviceId.take(8)}…)\n" +
                                "Mode: $modeLabel\n" +
                                "Primary Wi-Fi: ${state.lanBackendUrl.ifBlank { state.backendUrl }}\n" +
                                (if (state.remoteBackendUrl.isNotBlank()) "Remote Fallback: ${state.remoteBackendUrl}\n" else "Remote Fallback: Not configured (Wi-Fi only)\n") +
                                "Policy v${state.policyVersion} • ${state.remoteBlocked.size} synced targets • Last sync: $lastSyncText",
                            style = MaterialTheme.typography.bodySmall
                        )
                        OutlinedTextField(
                            value = fallbackInput,
                            onValueChange = { fallbackInput = it },
                            label = { Text("Secondary Cross-Network URL (HTTPS Optional)") },
                            placeholder = { Text("Auto-filled from Server on Wi-Fi") },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth()
                        )
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            OutlinedButton(
                                onClick = {
                                    state.updateRemoteFallbackUrl(fallbackInput)
                                    scope.launch { state.syncNow() }
                                    Toast.makeText(context, "Saved cross-network fallback", Toast.LENGTH_SHORT).show()
                                }
                            ) { Text("Save Fallback") }
                        }
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Button(
                                onClick = { scope.launch { state.syncNow() } },
                                enabled = !state.isSyncing,
                                modifier = Modifier.weight(1f)
                            ) {
                                Text(if (state.isSyncing) "Syncing…" else "Sync Now")
                            }
                            OutlinedButton(
                                onClick = {
                                    scope.launch {
                                        val (_, msg) = state.requestExtension(
                                            targetValue = "Android Focus Mode",
                                            minutes = 15,
                                            reason = "Extension request from Settings"
                                        )
                                        Toast.makeText(context, msg, Toast.LENGTH_SHORT).show()
                                    }
                                },
                                modifier = Modifier.weight(1f)
                            ) { Text("Ask +15m") }
                        }
                        TextButton(
                            onClick = { state.unpairBackend() },
                            enabled = !state.remoteLocked
                        ) {
                            Text(if (state.remoteLocked) "Locked by Controller" else "Unpair Device")
                        }
                    } else {
                        LaunchedEffect(Unit) {
                            state.autoDiscoverServer()
                        }
                        Text(
                            text = "Enter the 6-character pairing code from the FocusGuard Web Dashboard. If both devices are on the same Wi-Fi, the server is detected automatically — no IP needed.",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Text(
                                text = when {
                                    state.isDiscovering -> "🔍 Scanning Wi-Fi for FocusGuard server…"
                                    state.detectedLanUrl.isNotBlank() -> "🟢 Server found: ${state.detectedLanUrl}"
                                    else -> "🟡 Server not found yet on Wi-Fi"
                                },
                                style = MaterialTheme.typography.bodySmall,
                                color = if (state.detectedLanUrl.isNotBlank()) {
                                    MaterialTheme.colorScheme.primary
                                } else {
                                    MaterialTheme.colorScheme.onSurfaceVariant
                                },
                                modifier = Modifier.weight(1f)
                            )
                            TextButton(
                                onClick = { scope.launch { state.autoDiscoverServer() } },
                                enabled = !state.isDiscovering && !state.isSyncing
                            ) {
                                Text(if (state.isDiscovering) "Scanning…" else "Rescan Wi-Fi")
                            }
                        }
                        OutlinedTextField(
                            value = pairingCode,
                            onValueChange = { pairingCode = it.uppercase() },
                            label = { Text("Pairing Code (FG-XXXXXX)") },
                            placeholder = { Text("FG-123456") },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth()
                        )
                        OutlinedTextField(
                            value = deviceName,
                            onValueChange = { deviceName = it },
                            label = { Text("Device Name") },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth()
                        )
                        TextButton(onClick = { showAdvancedUrl = !showAdvancedUrl }) {
                            Text(if (showAdvancedUrl) "Hide Manual Server URL" else "Advanced: Override Server URL (Optional)")
                        }
                        if (showAdvancedUrl) {
                            OutlinedTextField(
                                value = serverUrl,
                                onValueChange = { serverUrl = it },
                                label = { Text("Backend API URL (Optional)") },
                                placeholder = { Text("Auto-detected on same Wi-Fi") },
                                singleLine = true,
                                modifier = Modifier.fillMaxWidth()
                            )
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                AssistChip(
                                    onClick = { serverUrl = "" },
                                    label = { Text("Auto Wi-Fi") }
                                )
                                AssistChip(
                                    onClick = { serverUrl = "http://127.0.0.1:3001/api/v1" },
                                    label = { Text("USB ADB") }
                                )
                                AssistChip(
                                    onClick = { serverUrl = "http://10.0.2.2:3001/api/v1" },
                                    label = { Text("Emulator") }
                                )
                            }
                        }
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Button(
                                onClick = {
                                    scope.launch {
                                        val res = state.pairWithCode(serverUrl, pairingCode, deviceName)
                                        Toast.makeText(context, res.message, Toast.LENGTH_LONG).show()
                                    }
                                },
                                enabled = !state.isSyncing && pairingCode.isNotBlank(),
                                modifier = Modifier.weight(1f)
                            ) {
                                Text(if (state.isSyncing) "Finding & Pairing…" else "Pair Device")
                            }
                            if (state.pendingSessionId.isNotBlank()) {
                                OutlinedButton(
                                    onClick = {
                                        scope.launch {
                                            val res = state.checkPendingPairing(serverUrl)
                                            Toast.makeText(context, res.message, Toast.LENGTH_LONG).show()
                                        }
                                    },
                                    enabled = !state.isSyncing
                                ) { Text("Check Approval") }
                            }
                        }
                    }
                    if (state.syncStatusMessage.isNotBlank()) {
                        Text(
                            text = state.syncStatusMessage,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.primary
                        )
                    }
                }
            }
        }

        item {
            Card(modifier = Modifier.fillMaxWidth()) {
                SwitchRow(
                    title = "Strict mode",
                    subtitle = "No pausing during timed sessions.",
                    checked = state.strict,
                    enabled = !(state.strict && locked),
                    onChange = { state.updateStrict(it) }
                )
                HorizontalDivider()
                SwitchRow(
                    title = "Allow Server to Lock System Apps (Dual Auth)",
                    subtitle = "Keeps Android Settings & Package Installer UNLOCKED unless BOTH you and the Server enable System App Lock.",
                    checked = state.systemLockDeviceAuthorized,
                    enabled = !(state.systemLockDeviceAuthorized && state.remoteLocked),
                    onChange = {
                        state.updateSystemLockDeviceAuthorization(it)
                        scope.launch { state.syncNow() }
                    }
                )
                HorizontalDivider()
                SwitchRow(
                    title = "Protect FocusGuard locally",
                    subtitle = "Blocks deactivating FocusGuard Device Admin during active sessions & guards Settings if Dual-Auth System Lock is enabled.",
                    checked = state.protectSettings,
                    enabled = !(state.protectSettings && locked),
                    onChange = { state.setProtect(it) }
                )
            }
        }

        item {
            val adminLocked = state.remoteLocked || (state.protectSettings && locked)
            Card(
                modifier = Modifier.fillMaxWidth(),
                colors = if (state.deviceAdminActive) {
                    CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.secondaryContainer)
                } else {
                    CardDefaults.cardColors()
                }
            ) {
                Column(
                    modifier = Modifier.padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Text(
                        text = "Prevent Uninstall (Device Admin)",
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.Bold
                    )
                    Text(
                        text = if (state.deviceAdminActive) {
                            "🛡️ Active — Android disables uninstallation until Device Admin is deactivated."
                        } else {
                            "⚠️ Inactive — Enable Android Device Administrator so FocusGuard cannot be deleted."
                        },
                        style = MaterialTheme.typography.bodySmall,
                        color = if (state.deviceAdminActive) {
                            MaterialTheme.colorScheme.onSecondaryContainer
                        } else {
                            MaterialTheme.colorScheme.onSurfaceVariant
                        }
                    )
                    if (!state.deviceAdminActive) {
                        Button(
                            onClick = {
                                runCatching {
                                    context.startActivity(
                                        FocusDeviceAdminReceiver.requestActivationIntent(context)
                                            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                                    )
                                }.onFailure {
                                    Toast.makeText(
                                        context,
                                        "Open Settings > Security > Device admin apps and enable FocusGuard.",
                                        Toast.LENGTH_LONG
                                    ).show()
                                }
                            },
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Text("Enable Device Admin (Prevent Delete)")
                        }
                    } else {
                        OutlinedButton(
                            onClick = {
                                val ok = state.deactivateDeviceAdmin()
                                Toast.makeText(
                                    context,
                                    if (ok) "Device Admin deactivated." else "Locked while session or controller lockdown is active.",
                                    Toast.LENGTH_SHORT
                                ).show()
                                scope.launch { state.syncNow() }
                            },
                            enabled = !adminLocked,
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Text(if (adminLocked) "Locked During Focus / Remote Lock" else "Deactivate Device Admin")
                        }
                    }
                }
            }
        }

        item {
            Card(
                modifier = Modifier.fillMaxWidth(),
                colors = if (state.batteryUnrestricted) {
                    CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.secondaryContainer)
                } else {
                    CardDefaults.cardColors()
                }
            ) {
                Column(
                    modifier = Modifier.padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Text(
                        text = "Always-On Background & Battery",
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.Bold
                    )
                    Text(
                        text = if (state.batteryUnrestricted) {
                            "🟢 Battery Unrestricted — FocusGuard stays ready for instant server instructions in the background with ultra-low power idle push (0% idle CPU)."
                        } else {
                            "⚡ Tap below to exempt FocusGuard from Android Doze / OEM battery killers so server instructions run instantly without opening the app."
                        },
                        style = MaterialTheme.typography.bodySmall,
                        color = if (state.batteryUnrestricted) {
                            MaterialTheme.colorScheme.onSecondaryContainer
                        } else {
                            MaterialTheme.colorScheme.onSurfaceVariant
                        }
                    )
                    if (!state.batteryUnrestricted) {
                        Button(
                            onClick = {
                                val direct = Intent(
                                    Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                                    Uri.parse("package:${context.packageName}")
                                ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                                runCatching { context.startActivity(direct) }.onFailure {
                                    open(
                                        Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS,
                                        "Open Settings > Battery and set FocusGuard to Unrestricted."
                                    )
                                }
                            },
                            modifier = Modifier.fillMaxWidth()
                        ) { Text("Allow Always-On Background (1-Tap)") }
                    } else {
                        OutlinedButton(
                            onClick = {
                                open(
                                    Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS,
                                    "Open Settings > Battery and exclude FocusGuard."
                                )
                            },
                            modifier = Modifier.fillMaxWidth()
                        ) { Text("Battery optimisation: Unrestricted ✓") }
                    }
                    OutlinedButton(
                        onClick = {
                            open(
                                Settings.ACTION_ACCESSIBILITY_SETTINGS,
                                "Open Settings > Accessibility."
                            )
                        },
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text(if (state.serviceOn) "Accessibility service: on" else "Turn on accessibility service")
                    }
                }
            }
        }

        item {
            Card(modifier = Modifier.fillMaxWidth()) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text("Privacy", style = MaterialTheme.typography.titleMedium)
                    Text(
                        text = "FocusGuard only sees which app is in front. It never reads your screen, " +
                            "messages or anything you type. Works offline or synced with your FocusGuard backend.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }
        }
    }
}

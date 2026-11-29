package com.focusguard.app

import android.widget.Toast
import androidx.compose.foundation.Image
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp

@Composable
fun AppsScreen(state: FocusUiState, now: State<Long>, apps: List<AppEntry>?) {
    val context = LocalContext.current
    var query by remember { mutableStateOf("") }
    var selectedCategory by remember { mutableStateOf("All") }
    val locked = state.listLocked(now.value)
    val categories = listOf("All", "Social", "Video", "Games", "Messaging", "Browser", "System", "Blocked")
    val usageByPkg = remember(state.version) { FocusPrefs.todayAppUsageSeconds(context) }

    // Apps that were blocked when this tab opened float to the top; the order then stays
    // put while you tick boxes, so rows don't jump around under your finger.
    val initiallyBlocked = remember(state.remoteBlocked) { state.blocked + state.remoteBlocked }
    val visibleApps = remember(apps, query, selectedCategory, state.blocked, state.remoteBlocked) {
        val q = query.trim()
        apps.orEmpty()
            .filter { q.isEmpty() || it.label.contains(q, ignoreCase = true) || it.pkg.contains(q, ignoreCase = true) }
            .filter { entry ->
                when (selectedCategory) {
                    "All" -> true
                    "Blocked" -> entry.pkg in state.blocked || entry.pkg in state.remoteBlocked || (state.remoteTimedBlocks[entry.pkg] ?: 0L) > now.value
                    else -> FocusLogic.categorizeApp(entry.pkg, entry.label) == selectedCategory
                }
            }
            .sortedBy { it.pkg !in initiallyBlocked }
    }

    fun addGroup(group: Set<String>, emptyMessage: String) {
        val installed = apps.orEmpty().map { it.pkg }.toSet()
        val toAdd = group.intersect(installed)
        if (toAdd.isEmpty()) {
            Toast.makeText(context, emptyMessage, Toast.LENGTH_SHORT).show()
        } else {
            state.updateBlocked(state.blocked + toAdd)
        }
    }

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .imePadding(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        item {
            val nowMs = now.value
            val allRemoteApps = state.remoteBlocked + state.remoteTimedBlocks.keys.filter { !it.startsWith("web:") }
            val totalSelected = (state.blocked + allRemoteApps).size
            val subtitle = if (allRemoteApps.isNotEmpty() || state.remoteBlockedWebsites.isNotEmpty()) {
                "$totalSelected apps (${allRemoteApps.size} locked by Server) • ${state.remoteBlockedWebsites.size} blocked sites"
            } else {
                "$totalSelected selected"
            }
            ScreenHeader("Blocked apps", subtitle)
        }

        item {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                AssistChip(
                    onClick = { addGroup(FocusLogic.SOCIAL_APPS, "No social apps found on this phone") },
                    label = { Text("+ Social") }
                )
                AssistChip(
                    onClick = { addGroup(FocusLogic.VIDEO_APPS, "No video apps found on this phone") },
                    label = { Text("+ Video") }
                )
                AssistChip(
                    onClick = { state.updateBlocked(emptySet()) },
                    enabled = !locked && state.blocked.isNotEmpty(),
                    label = { Text("Clear all") }
                )
            }
        }

        if (locked) {
            item {
                Text(
                    text = "During a session or schedule you can add apps but not remove them.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }

        item {
            Row(
                modifier = Modifier.horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                categories.forEach { cat ->
                    FilterChip(
                        selected = selectedCategory == cat,
                        onClick = { selectedCategory = cat },
                        label = { Text(cat) }
                    )
                }
            }
        }

        if (state.remoteBlockedWebsites.isNotEmpty() || state.remoteTimedBlocks.keys.any { it.startsWith("web:") }) {
            item {
                val allWebs = (state.remoteBlockedWebsites + state.remoteTimedBlocks.keys.filter { it.startsWith("web:") }.map { it.removePrefix("web:") }).distinct().sorted()
                Card(
                    modifier = Modifier.fillMaxWidth(),
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.secondaryContainer)
                ) {
                    Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text("Server-Blocked Websites (${allWebs.size})", style = MaterialTheme.typography.labelLarge)
                        Text(allWebs.joinToString(" • "), style = MaterialTheme.typography.bodySmall)
                    }
                }
            }
        }

        item {
            OutlinedTextField(
                value = query,
                onValueChange = { query = it },
                label = { Text("Search apps") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )
        }

        when {
            apps == null -> item {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(24.dp),
                    contentAlignment = Alignment.Center
                ) { CircularProgressIndicator() }
            }

            visibleApps.isEmpty() -> item {
                Text(
                    text = "No apps match your search.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }

            else -> items(visibleApps, key = { it.pkg }) { app ->
                val expMs = state.remoteTimedBlocks[app.pkg] ?: 0L
                val isTimed = expMs > now.value
                val isRemote = app.pkg in state.remoteBlocked || isTimed
                val checked = isRemote || app.pkg in state.blocked
                val remoteTag = when {
                    isTimed -> {
                        val rem = FocusLogic.formatClock((expMs - now.value).coerceAtLeast(0L))
                        "Blocked by Server Timer • $rem left"
                    }
                    isRemote -> if (state.serverOnline) {
                        "Locked indefinitely by Server (permission required)"
                    } else {
                        "Locked by Server (Offline: straight wait timer applies)"
                    }
                    else -> null
                }
                val cat = FocusLogic.categorizeApp(app.pkg, app.label)
                val usedSec = usageByPkg[app.pkg] ?: 0
                val usedLabel = if (usedSec >= 60) "${usedSec / 60}m today" else if (usedSec > 0) "${usedSec}s today" else "0m today"
                val sysWarning = if (FocusLogic.isSystemPackage(app.pkg)) "System App • Dual-Auth Lock" else "$cat • $usedLabel"
                val subLabel = remoteTag ?: sysWarning
                AppRow(
                    app = app,
                    checked = checked,
                    canChange = !isRemote && !(checked && locked),
                    remoteLabel = subLabel,
                    onChange = { wantBlocked ->
                        if (FocusLogic.isSystemPackage(app.pkg) && wantBlocked && !state.systemLockDeviceAuthorized) {
                            Toast.makeText(context, "Enable 'Allow Server to Lock System Apps' in Settings first.", Toast.LENGTH_SHORT).show()
                        } else {
                            state.updateBlocked(
                                if (wantBlocked) state.blocked + app.pkg else state.blocked - app.pkg
                            )
                        }
                    }
                )
            }
        }
    }
}

@Composable
private fun AppRow(
    app: AppEntry,
    checked: Boolean,
    canChange: Boolean,
    remoteLabel: String? = null,
    onChange: (Boolean) -> Unit
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .toggleable(
                value = checked,
                enabled = canChange,
                role = Role.Checkbox,
                onValueChange = onChange
            )
            .padding(vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Image(
            bitmap = app.icon,
            contentDescription = null,
            modifier = Modifier.size(40.dp)
        )
        Spacer(modifier = Modifier.width(12.dp))
        androidx.compose.foundation.layout.Column(modifier = Modifier.weight(1f)) {
            Text(
                text = app.label,
                style = MaterialTheme.typography.bodyLarge,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
            if (remoteLabel != null) {
                Text(
                    text = remoteLabel,
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.primary
                )
            }
        }
        Checkbox(checked = checked, onCheckedChange = null, enabled = canChange)
    }
}

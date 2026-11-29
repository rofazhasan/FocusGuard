package com.focusguard.app

import android.widget.Toast
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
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
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CircularProgressIndicator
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
    val locked = state.listLocked(now.value)

    // Apps that were blocked when this tab opened float to the top; the order then stays
    // put while you tick boxes, so rows don't jump around under your finger.
    val initiallyBlocked = remember(state.remoteBlocked) { state.blocked + state.remoteBlocked }
    val visibleApps = remember(apps, query) {
        val q = query.trim()
        apps.orEmpty()
            .filter { q.isEmpty() || it.label.contains(q, ignoreCase = true) }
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
                AppRow(
                    app = app,
                    checked = checked,
                    canChange = !isRemote && !(checked && locked),
                    remoteLabel = remoteTag,
                    onChange = { wantBlocked ->
                        state.updateBlocked(
                            if (wantBlocked) state.blocked + app.pkg else state.blocked - app.pkg
                        )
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

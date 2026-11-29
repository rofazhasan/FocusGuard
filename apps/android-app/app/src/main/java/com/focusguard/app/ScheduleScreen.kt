package com.focusguard.app

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Slider
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import kotlin.math.roundToInt

@Composable
fun ScheduleScreen(state: FocusUiState, now: State<Long>) {
    // null = dialog closed; a Schedule = editing it; NEW = creating one.
    var editing by remember { mutableStateOf<Schedule?>(null) }
    var creating by remember { mutableStateOf(false) }
    val t = now.value
    val active = state.activeSchedule(t)

    if (creating || editing != null) {
        ScheduleDialog(
            initial = editing,
            onSave = { saved ->
                val list = state.schedules
                state.saveSchedules(
                    if (list.any { it.id == saved.id }) list.map { if (it.id == saved.id) saved else it }
                    else list + saved
                )
                editing = null
                creating = false
            },
            onDismiss = {
                editing = null
                creating = false
            }
        )
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item { ScreenHeader("Schedules", "Block apps automatically, every week.") }

        item {
            Button(onClick = { creating = true }, modifier = Modifier.fillMaxWidth()) {
                Text("+ New schedule")
            }
        }

        if (state.schedules.isEmpty()) {
            item {
                Text(
                    text = "No schedules yet. Try “Work hours” on weekdays, or “Sleep” from 10 PM to 6 AM.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }

        items(state.schedules, key = { it.id }) { s ->
            // A window that is open right now can't be edited, switched off or deleted.
            val locked = active?.id == s.id
            ScheduleCard(
                schedule = s,
                isActive = locked,
                onEdit = { editing = s },
                onToggle = { on ->
                    state.saveSchedules(state.schedules.map { if (it.id == s.id) it.copy(enabled = on) else it })
                },
                onDelete = { state.saveSchedules(state.schedules.filter { it.id != s.id }) }
            )
        }

        if (active != null) {
            item {
                Text(
                    text = "“${active.name}” is running, so it is locked until it ends.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }
    }
}

@Composable
private fun ScheduleCard(
    schedule: Schedule,
    isActive: Boolean,
    onEdit: () -> Unit,
    onToggle: (Boolean) -> Unit,
    onDelete: () -> Unit
) {
    Card(
        modifier = Modifier
            .fillMaxWidth()
            .then(if (isActive) Modifier else Modifier.clickable(onClick = onEdit)),
        colors = if (isActive) {
            CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.secondaryContainer)
        } else {
            CardDefaults.cardColors()
        }
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(16.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(schedule.name, style = MaterialTheme.typography.titleMedium)
                Text(
                    text = "${FocusLogic.formatMinuteOfDay(schedule.startMin)} – " +
                        FocusLogic.formatMinuteOfDay(schedule.endMin),
                    style = MaterialTheme.typography.bodyMedium
                )
                Text(
                    text = FocusLogic.daysLabel(schedule.days),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
            if (!isActive) {
                TextButton(onClick = onDelete) { Text("Delete") }
            }
            Switch(checked = schedule.enabled, onCheckedChange = onToggle, enabled = !isActive)
        }
    }
}

@Composable
private fun ScheduleDialog(initial: Schedule?, onSave: (Schedule) -> Unit, onDismiss: () -> Unit) {
    var name by remember { mutableStateOf(initial?.name ?: "Work hours") }
    var days by remember { mutableIntStateOf(initial?.days ?: FocusLogic.WEEKDAYS) }
    var start by remember { mutableIntStateOf(initial?.startMin ?: 9 * 60) }
    var end by remember { mutableIntStateOf(initial?.endMin ?: 17 * 60) }

    fun preset(n: String, d: Int, s: Int, e: Int) {
        name = n
        days = d
        start = s
        end = e
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(if (initial == null) "New schedule" else "Edit schedule") },
        text = {
            Column(
                modifier = Modifier.verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                OutlinedTextField(
                    value = name,
                    onValueChange = { name = it.take(24) },
                    label = { Text("Name") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    AssistChip(
                        onClick = { preset("Work", FocusLogic.WEEKDAYS, 9 * 60, 17 * 60) },
                        label = { Text("Work") }
                    )
                    AssistChip(
                        onClick = { preset("Study", FocusLogic.ALL_DAYS, 18 * 60, 21 * 60) },
                        label = { Text("Study") }
                    )
                    AssistChip(
                        onClick = { preset("Sleep", FocusLogic.ALL_DAYS, 22 * 60, 6 * 60) },
                        label = { Text("Sleep") }
                    )
                }
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    FocusLogic.DAY_LETTERS.forEachIndexed { index, letter ->
                        DayDot(
                            letter = letter,
                            selected = (days and (1 shl index)) != 0,
                            onClick = { days = days xor (1 shl index) }
                        )
                    }
                }
                TimeSlider("Starts", start) { start = it }
                TimeSlider("Ends", end) { end = it }
                Text(
                    text = if (end < start) "Runs overnight into the next day." else "",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        },
        confirmButton = {
            TextButton(
                enabled = days != 0 && start != end && name.isNotBlank(),
                onClick = {
                    onSave(
                        Schedule(
                            id = initial?.id ?: System.currentTimeMillis(),
                            name = name.trim(),
                            days = days,
                            startMin = start,
                            endMin = end,
                            enabled = initial?.enabled ?: true
                        )
                    )
                }
            ) { Text("Save") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } }
    )
}

@Composable
private fun DayDot(letter: String, selected: Boolean, onClick: () -> Unit) {
    val bg = if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surfaceVariant
    val fg = if (selected) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurfaceVariant
    Box(
        modifier = Modifier
            .size(34.dp)
            .clip(CircleShape)
            .background(bg)
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center
    ) {
        Text(letter, color = fg, fontWeight = FontWeight.Medium)
    }
}

/** Picks a time of day in 15-minute steps. */
@Composable
private fun TimeSlider(label: String, minutes: Int, onChange: (Int) -> Unit) {
    Column {
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Text(label, style = MaterialTheme.typography.bodyMedium)
            Text(
                FocusLogic.formatMinuteOfDay(minutes),
                style = MaterialTheme.typography.bodyMedium,
                fontWeight = FontWeight.Bold
            )
        }
        Slider(
            value = (minutes / 15).toFloat(),
            onValueChange = { onChange(it.roundToInt() * 15) },
            valueRange = 0f..95f,
            steps = 94
        )
    }
}

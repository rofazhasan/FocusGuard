package com.focusguard.app

import android.content.Context
import android.content.pm.PackageManager
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Card
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp

@Composable
fun StatsScreen(state: FocusUiState, apps: List<AppEntry>?) {
    val context = LocalContext.current
    val summary = remember(state.version) { FocusPrefs.summary(context) }
    val week = remember(state.version) { FocusPrefs.weekStats(context) }

    // Counts are stored per package, so uninstalled apps are filtered out here (their history
    // comes back if the app is reinstalled). Fetch extra rows so the list still fills up to 5.
    val top = remember(state.version, apps) {
        FocusPrefs.topBlockedApps(context, 30)
            .mapNotNull { e ->
                val resolved = apps?.find { it.pkg == e.pkg }?.label ?: labelFor(context, e.pkg)
                resolved?.let { label -> label to e.count }
            }
            .take(5)
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item { ScreenHeader("Stats", "See how your focus is going.") }

        item {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                StatTile("Day streak", "${summary.streak}", Modifier.weight(1f))
                StatTile("Sessions done", "${summary.sessionsDone}", Modifier.weight(1f))
            }
        }
        item {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                StatTile("Total focus", FocusLogic.formatMinutes(summary.focusTotal), Modifier.weight(1f))
                StatTile("Distractions blocked", "${summary.blocksTotal}", Modifier.weight(1f))
            }
        }

        item {
            Card(modifier = Modifier.fillMaxWidth()) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text("Focus minutes, last 7 days", style = MaterialTheme.typography.titleMedium)
                    WeekChart(week)
                    Text(
                        text = "Blocks this week: ${week.sumOf { it.blocks }}",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }
        }

        item {
            Card(modifier = Modifier.fillMaxWidth()) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Most blocked apps", style = MaterialTheme.typography.titleMedium)
                    if (top.isEmpty()) {
                        Text(
                            text = "Nothing blocked yet. Your tempting apps will show up here.",
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                    top.forEach { (label, count) ->
                        Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                            Text(
                                text = label,
                                modifier = Modifier.weight(1f),
                                style = MaterialTheme.typography.bodyLarge
                            )
                            Text(
                                text = "$count×",
                                fontWeight = FontWeight.Bold,
                                color = MaterialTheme.colorScheme.primary
                            )
                        }
                    }
                }
            }
        }
    }
}

/** Simple bar chart drawn with boxes: one bar per day, today highlighted. */
@Composable
private fun WeekChart(days: List<DayStat>) {
    val max = (days.maxOfOrNull { it.focusMinutes } ?: 0).coerceAtLeast(1)
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .height(170.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        days.forEach { d ->
            Column(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxHeight(),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.Bottom
            ) {
                Text(
                    text = if (d.focusMinutes > 0) d.focusMinutes.toString() else "",
                    style = MaterialTheme.typography.labelSmall
                )
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height((110f * d.focusMinutes / max).coerceAtLeast(4f).dp)
                        .background(
                            color = if (d.isToday) MaterialTheme.colorScheme.primary
                            else MaterialTheme.colorScheme.primary.copy(alpha = 0.35f),
                            shape = RoundedCornerShape(topStart = 6.dp, topEnd = 6.dp)
                        )
                )
                Text(
                    text = d.label,
                    style = MaterialTheme.typography.labelSmall,
                    fontWeight = if (d.isToday) FontWeight.Bold else FontWeight.Normal,
                    modifier = Modifier.padding(top = 4.dp)
                )
            }
        }
    }
}

/** App name for a package, or null if the app has been uninstalled. */
private fun labelFor(context: Context, pkg: String): String? = try {
    val pm = context.packageManager
    pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)).toString()
} catch (e: PackageManager.NameNotFoundException) {
    null
}
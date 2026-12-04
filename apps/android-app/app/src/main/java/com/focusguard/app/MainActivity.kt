package com.focusguard.app

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color as AndroidColor
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.graphics.drawable.toBitmap
import com.focusguard.app.ui.theme.FocusGuardTheme
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext

private const val ICON_PX = 96

private enum class Tab(val label: String, val glyph: String) {
    FOCUS("Focus", "⏱"),
    APPS("Apps", "📱"),
    SCHEDULE("Schedule", "🗓"),
    STATS("Stats", "📊"),
    SETTINGS("Settings", "⚙")
}

class MainActivity : ComponentActivity() {

    /** Bumped on every resume so the screen re-reads settings after the user comes back. */
    private val resumeCount = mutableIntStateOf(0)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        FocusBackendClient.registerNetworkMonitor(applicationContext)
        if (FocusPrefs.isPaired(applicationContext)) {
            FocusKeepAliveService.ensureRunning(applicationContext)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1001)
            }
        }
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(AndroidColor.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.dark(AndroidColor.TRANSPARENT)
        )
        setContent {
            FocusGuardTheme {
                FocusGuardHome(resumeCount = resumeCount.intValue)
            }
        }
    }

    override fun onResume() {
        super.onResume()
        resumeCount.intValue++
    }
}

data class AppEntry(val label: String, val pkg: String, val icon: ImageBitmap)

@Composable
fun FocusGuardHome(resumeCount: Int) {
    val context = LocalContext.current
    val state = remember { FocusUiState(context.applicationContext) }
    var tabIndex by rememberSaveable { mutableStateOf(0) }
    var apps by remember { mutableStateOf<List<AppEntry>?>(null) }

    // Re-read everything when the user returns (e.g. from the Accessibility settings screen).
    LaunchedEffect(resumeCount) { state.refresh() }

    LaunchedEffect(Unit) {
        apps = withContext(Dispatchers.Default) { loadApps(context) }
    }

    // Instruction-driven WebSocket push sync (battery-optimal: zero 5s HTTP polling loop).
    LaunchedEffect(state.deviceToken) {
        if (state.isPaired) {
            FocusPushSocket.setStateListener { state.refresh() }
            FocusKeepAliveService.ensureRunning(context.applicationContext)
            state.syncNow()
        } else {
            FocusKeepAliveService.stop(context.applicationContext)
        }
    }

    // One clock for the whole app. It also credits a session the moment it reaches zero.
    val now = produceState(initialValue = System.currentTimeMillis()) {
        while (true) {
            value = System.currentTimeMillis()
            if (state.sessionFinished(value)) state.settle()
            delay(1000)
        }
    }

    val tabs = Tab.entries
    Scaffold(
        bottomBar = {
            Surface(
                color = MaterialTheme.colorScheme.surface,
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(modifier = Modifier.fillMaxWidth()) {
                    HorizontalDivider(
                        thickness = 0.5.dp,
                        color = MaterialTheme.colorScheme.outlineVariant
                    )
                    Text(
                        text = "Made with ❤️ Md Yeanur Hossain Parvez(2203027)",
                        style = MaterialTheme.typography.labelSmall.copy(fontSize = 11.sp),
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        textAlign = TextAlign.Center,
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(vertical = 4.dp, horizontal = 12.dp)
                    )
                    NavigationBar(
                        containerColor = MaterialTheme.colorScheme.surface
                    ) {
                        tabs.forEachIndexed { index, tab ->
                            NavigationBarItem(
                                selected = tabIndex == index,
                                onClick = { tabIndex = index },
                                icon = { Text(tab.glyph) },
                                label = { Text(tab.label) },
                                colors = NavigationBarItemDefaults.colors(
                                    selectedIconColor = MaterialTheme.colorScheme.primary,
                                    selectedTextColor = MaterialTheme.colorScheme.primary,
                                    indicatorColor = MaterialTheme.colorScheme.primaryContainer
                                )
                            )
                        }
                    }
                }
            }
        }
    ) { innerPadding ->
        Box(modifier = Modifier.padding(innerPadding)) {
            when (tabs[tabIndex]) {
                Tab.FOCUS -> FocusScreen(state, now)
                Tab.APPS -> AppsScreen(state, now, apps)
                Tab.SCHEDULE -> ScheduleScreen(state, now)
                Tab.STATS -> StatsScreen(state, apps)
                Tab.SETTINGS -> SettingsScreen(state, now)
            }
        }
    }
}

/** Lists launchable apps (except FocusGuard itself) with their icons already rendered. */
private fun loadApps(context: Context): List<AppEntry> {
    val pm = context.packageManager
    val launcherIntent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)

    @Suppress("DEPRECATION")
    val resolved = pm.queryIntentActivities(launcherIntent, PackageManager.MATCH_ALL)

    return resolved
        .map { it.activityInfo.applicationInfo }
        .filter { it.packageName != context.packageName }
        .distinctBy { it.packageName }
        .map { info ->
            AppEntry(
                label = pm.getApplicationLabel(info).toString(),
                pkg = info.packageName,
                icon = info.loadIcon(pm).toBitmap(ICON_PX, ICON_PX).asImageBitmap()
            )
        }
        .sortedBy { it.label.lowercase() }
}

package com.focusguard.app

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.os.SystemClock
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Ultra-lightweight Foreground Service that keeps the instruction-driven WebSocket push channel
 * alive even when the user never opens FocusGuard or swipes it away from Recents.
 *
 * Battery design:
 * - Zero polling loop, zero continuous WakeLock.
 * - Holds only a single kernel-parked TCP socket (FocusPushSocket) that wakes strictly on server instructions.
 * - Uses IMPORTANCE_MIN silent notification so it is completely unobtrusive.
 * - Automatically stops itself if the device is unpaired.
 */
class FocusKeepAliveService : Service() {

    private val stateListener: () -> Unit = { updateNotificationIfChanged() }
    @Volatile
    private var lastNotificationBody: String = ""

    override fun onCreate() {
        super.onCreate()
        isRunning.set(true)
        ensureNotificationChannel(this)
        startForegroundSafe(buildNotification())
        FocusBackendClient.registerNetworkMonitor(applicationContext)
        FocusPushSocket.addStateListener(stateListener)
        scheduleWatchdog(applicationContext)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (!FocusPrefs.isPaired(applicationContext)) {
            cancelWatchdog(applicationContext)
            FocusPushSocket.stop()
            stopSelf()
            return START_NOT_STICKY
        }

        isRunning.set(true)
        startForegroundSafe(buildNotification())
        FocusBackendClient.registerNetworkMonitor(applicationContext)
        FocusPushSocket.start(applicationContext)
        updateNotificationIfChanged()
        return START_STICKY
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        super.onTaskRemoved(rootIntent)
        // If user swipes the app out of Recents, schedule a lightweight restart so server instructions keep working.
        if (FocusPrefs.isPaired(applicationContext)) {
            scheduleQuickRestart(applicationContext, 2_000L)
        }
    }

    override fun onDestroy() {
        isRunning.set(false)
        FocusPushSocket.removeStateListener(stateListener)
        if (FocusPrefs.isPaired(applicationContext)) {
            scheduleQuickRestart(applicationContext, 5_000L)
        } else {
            FocusPushSocket.stop()
        }
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun startForegroundSafe(notification: Notification) {
        runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                startForeground(
                    NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
                )
            } else {
                startForeground(NOTIFICATION_ID, notification)
            }
        }
    }

    private fun statusText(): String {
        val mode = FocusPrefs.connectionMode(applicationContext)
        return when {
            FocusPushSocket.isConnected && mode == "REMOTE_FALLBACK" ->
                "Connected (Remote) • Ready for server instructions"
            FocusPushSocket.isConnected ->
                "Connected (Wi-Fi) • Ready for server instructions"
            FocusPrefs.isServerOnline(applicationContext) ->
                "Online • Syncing instruction channel"
            else ->
                "Standby • Waiting for server connection"
        }
    }

    private fun buildNotification(): Notification {
        val body = statusText()
        lastNotificationBody = body
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
        }
        val piFlags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        val pendingIntent = PendingIntent.getActivity(this, 0, openIntent, piFlags)

        return Notification.Builder(this, CHANNEL_ID)
            .setContentTitle("FocusGuard Always-On")
            .setContentText(body)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentIntent(pendingIntent)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .apply {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_DEFERRED)
                }
            }
            .build()
    }

    private fun updateNotificationIfChanged() {
        if (!isRunning.get()) return
        val next = statusText()
        if (next == lastNotificationBody) return
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        runCatching { nm.notify(NOTIFICATION_ID, buildNotification()) }
    }

    companion object {
        const val ACTION_RESTART_KEEPALIVE = "com.focusguard.app.ACTION_RESTART_KEEPALIVE"
        private const val CHANNEL_ID = "focusguard_keepalive"
        private const val NOTIFICATION_ID = 4101
        private const val WATCHDOG_REQUEST_CODE = 4102
        private const val RESTART_REQUEST_CODE = 4103
        private const val WATCHDOG_INTERVAL_MS = 15L * 60L * 1000L

        private val isRunning = AtomicBoolean(false)

        fun isActive(): Boolean = isRunning.get()

        fun isBatteryOptimizationIgnored(context: Context): Boolean {
            val pm = context.getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return true
            return pm.isIgnoringBatteryOptimizations(context.packageName)
        }

        fun ensureRunning(context: Context) {
            val appCtx = context.applicationContext
            if (!FocusPrefs.isPaired(appCtx)) {
                stop(appCtx)
                return
            }
            FocusBackendClient.registerNetworkMonitor(appCtx)
            if (isRunning.get()) {
                FocusPushSocket.start(appCtx)
                return
            }
            val intent = Intent(appCtx, FocusKeepAliveService::class.java)
            runCatching {
                appCtx.startForegroundService(intent)
            }.onFailure {
                // Fallback if OS blocks background FGS launch transiently: keep socket running in-process
                FocusPushSocket.start(appCtx)
            }
        }

        fun stop(context: Context) {
            val appCtx = context.applicationContext
            cancelWatchdog(appCtx)
            FocusPushSocket.stop()
            runCatching { appCtx.stopService(Intent(appCtx, FocusKeepAliveService::class.java)) }
        }

        fun scheduleWatchdog(context: Context) {
            val appCtx = context.applicationContext
            val am = appCtx.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
            val pi = buildRestartPendingIntent(appCtx, WATCHDOG_REQUEST_CODE)
            runCatching {
                // Inexact repeating alarm is coalesced by Android with system maintenance windows (near-zero battery cost).
                am.setInexactRepeating(
                    AlarmManager.ELAPSED_REALTIME,
                    SystemClock.elapsedRealtime() + WATCHDOG_INTERVAL_MS,
                    WATCHDOG_INTERVAL_MS,
                    pi
                )
            }
        }

        fun cancelWatchdog(context: Context) {
            val appCtx = context.applicationContext
            val am = appCtx.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
            runCatching {
                am.cancel(buildRestartPendingIntent(appCtx, WATCHDOG_REQUEST_CODE))
                am.cancel(buildRestartPendingIntent(appCtx, RESTART_REQUEST_CODE))
            }
        }

        fun scheduleQuickRestart(context: Context, delayMs: Long) {
            val appCtx = context.applicationContext
            val am = appCtx.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
            val pi = buildRestartPendingIntent(appCtx, RESTART_REQUEST_CODE)
            val triggerAt = SystemClock.elapsedRealtime() + delayMs.coerceAtLeast(1_000L)
            runCatching {
                am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME, triggerAt, pi)
            }
        }

        private fun buildRestartPendingIntent(context: Context, requestCode: Int): PendingIntent {
            val intent = Intent(context, FocusBootReceiver::class.java).apply {
                action = ACTION_RESTART_KEEPALIVE
            }
            return PendingIntent.getBroadcast(
                context,
                requestCode,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
        }

        private fun ensureNotificationChannel(context: Context) {
            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
            if (nm.getNotificationChannel(CHANNEL_ID) != null) return
            val ch = NotificationChannel(
                CHANNEL_ID,
                "FocusGuard Always-On Connection",
                NotificationManager.IMPORTANCE_MIN
            ).apply {
                description = "Keeps FocusGuard ready for instant server instructions with minimal battery use"
                setShowBadge(false)
                setSound(null, null)
                enableVibration(false)
                enableLights(false)
            }
            nm.createNotificationChannel(ch)
        }
    }
}

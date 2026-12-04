package com.focusguard.app

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Automatically starts FocusGuard's low-power background instruction listener after:
 * - Device reboot (BOOT_COMPLETED / QUICKBOOT_POWERON)
 * - App update (MY_PACKAGE_REPLACED)
 * - Process/task eviction recovery (ACTION_RESTART_KEEPALIVE)
 */
class FocusBootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action ?: return
        val relevant = action == Intent.ACTION_BOOT_COMPLETED ||
            action == Intent.ACTION_MY_PACKAGE_REPLACED ||
            action == "android.intent.action.QUICKBOOT_POWERON" ||
            action == "com.htc.intent.action.QUICKBOOT_POWERON" ||
            action == FocusKeepAliveService.ACTION_RESTART_KEEPALIVE
        if (!relevant) return

        val appCtx = context.applicationContext
        if (FocusPrefs.isPaired(appCtx)) {
            FocusKeepAliveService.ensureRunning(appCtx)
            if (action == FocusKeepAliveService.ACTION_RESTART_KEEPALIVE) {
                FocusPushSocket.triggerImmediatePingOrReconnect(appCtx)
            }
        }
    }
}

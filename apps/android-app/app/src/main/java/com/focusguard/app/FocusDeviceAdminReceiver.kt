package com.focusguard.app

import android.app.admin.DeviceAdminReceiver
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.widget.Toast

/**
 * Android Device Administrator receiver that locks FocusGuard against accidental or impulsive
 * uninstallation in Android Settings / PackageInstaller / Launcher until explicitly deactivated.
 */
class FocusDeviceAdminReceiver : DeviceAdminReceiver() {

    override fun onEnabled(context: Context, intent: Intent) {
        super.onEnabled(context, intent)
        Toast.makeText(
            context,
            "FocusGuard Anti-Uninstall (Device Admin) enabled",
            Toast.LENGTH_SHORT
        ).show()
    }

    override fun onDisableRequested(context: Context, intent: Intent): CharSequence {
        if (FocusPrefs.isPaired(context)) {
            FocusBackendClient.reportSpecialBypassEvent(
                context,
                "Device Admin Uninstall Protection",
                "User opened deactivation screen for FocusGuard Device Admin"
            )
        }
        return "FocusGuard Anti-Uninstall protection is active. Make sure your focus session or controller lock is finished before disabling Device Administrator."
    }

    override fun onDisabled(context: Context, intent: Intent) {
        super.onDisabled(context, intent)
        if (FocusPrefs.isPaired(context)) {
            FocusBackendClient.reportSpecialBypassEvent(
                context,
                "Device Admin Uninstall Protection",
                "FocusGuard Device Admin was disabled on device"
            )
        }
    }

    companion object {
        fun componentName(context: Context): ComponentName =
            ComponentName(context.applicationContext, FocusDeviceAdminReceiver::class.java)

        fun isActive(context: Context): Boolean {
            val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager
                ?: return false
            return dpm.isAdminActive(componentName(context))
        }

        fun requestActivationIntent(context: Context): Intent =
            Intent(DevicePolicyManager.ACTION_ADD_DEVICE_ADMIN).apply {
                putExtra(DevicePolicyManager.EXTRA_DEVICE_ADMIN, componentName(context))
                putExtra(
                    DevicePolicyManager.EXTRA_ADD_EXPLANATION,
                    context.getString(R.string.device_admin_description)
                )
            }

        fun removeActiveAdmin(context: Context): Boolean {
            val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager
                ?: return false
            val cn = componentName(context)
            if (!dpm.isAdminActive(cn)) return true
            return runCatching {
                dpm.removeActiveAdmin(cn)
                true
            }.getOrDefault(false)
        }
    }
}

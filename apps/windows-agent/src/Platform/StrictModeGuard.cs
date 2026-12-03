using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text.Json;

namespace FocusGuard.Windows.Platform
{
    /// <summary>
    /// Windows Strict Mode Anti-Uninstall &amp; Chrome/Edge Extension Integrity Guard.
    /// Mirrors macOS StrictModeGuard using %USERPROFILE%\.focusguard_strict.json.
    /// </summary>
    public sealed class StrictModeGuard
    {
        private const string ExpectedExtensionId = "jnpljfmmmfopepjdgfipnmeicopamffl";
        private readonly string _statePath;
        private readonly string _installDir;

        public bool IsEnabled { get; private set; }

        public StrictModeGuard(string? installDir = null)
        {
            var home = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
            _statePath = Path.Combine(home, ".focusguard_strict.json");
            _installDir = installDir ?? AppContext.BaseDirectory;
            LoadState();
        }

        public void LoadState()
        {
            try
            {
                if (!File.Exists(_statePath)) { IsEnabled = false; return; }
                using var doc = JsonDocument.Parse(File.ReadAllText(_statePath));
                IsEnabled = doc.RootElement.TryGetProperty("enabled", out var en) && en.GetBoolean();
            }
            catch
            {
                IsEnabled = false;
            }
        }

        public bool SetStrictMode(bool enable, bool isFocusSessionActive = false)
        {
            if (!enable && isFocusSessionActive) return false;
            IsEnabled = enable;
            var json = JsonSerializer.Serialize(new
            {
                enabled = enable,
                protectAppUninstall = enable,
                enforceChromeExtension = enable,
                updatedAt = DateTime.UtcNow.ToString("O")
            });
            File.WriteAllText(_statePath, json);
            ApplyInstallDirProtection(enable);
            return true;
        }

        private void ApplyInstallDirProtection(bool lockDelete)
        {
            if (!OperatingSystem.IsWindows() || string.IsNullOrWhiteSpace(_installDir) || !Directory.Exists(_installDir))
                return;
            try
            {
                var user = Environment.UserName;
                var args = lockDelete
                    ? $"\"{_installDir}\" /deny \"{user}:(DE,DC)\""
                    : $"\"{_installDir}\" /remove:d \"{user}\"";
                Process.Start(new ProcessStartInfo("icacls", args)
                {
                    CreateNoWindow = true,
                    UseShellExecute = false
                })?.WaitForExit(3000);
            }
            catch { }
        }

        public bool IsExtensionEnabledInBrowser(string browserName)
        {
            var localApp = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            var userDataDir = browserName.Contains("Edge", StringComparison.OrdinalIgnoreCase)
                ? Path.Combine(localApp, "Microsoft", "Edge", "User Data")
                : Path.Combine(localApp, "Google", "Chrome", "User Data");

            if (!Directory.Exists(userDataDir)) return true;

            var foundProfile = false;
            foreach (var dir in Directory.GetDirectories(userDataDir))
            {
                foreach (var prefFile in new[] { "Preferences", "Secure Preferences" })
                {
                    var full = Path.Combine(dir, prefFile);
                    if (!File.Exists(full)) continue;
                    try
                    {
                        using var doc = JsonDocument.Parse(File.ReadAllText(full));
                        if (!doc.RootElement.TryGetProperty("extensions", out var exts) ||
                            !exts.TryGetProperty("settings", out var settings))
                            continue;
                        foundProfile = true;
                        foreach (var prop in settings.EnumerateObject())
                        {
                            var val = prop.Value;
                            var path = val.TryGetProperty("path", out var pEl) ? (pEl.GetString() ?? "").ToLowerInvariant() : "";
                            var name = val.TryGetProperty("manifest", out var mEl) && mEl.TryGetProperty("name", out var nEl)
                                ? (nEl.GetString() ?? "").ToLowerInvariant() : "";
                            if (prop.Name == ExpectedExtensionId || path.Contains("focusguard") || name.Contains("focusguard"))
                            {
                                var state = val.TryGetProperty("state", out var sEl) ? sEl.GetInt32() : 1;
                                if (state == 1) return true;
                            }
                        }
                    }
                    catch { }
                }
            }
            return !foundProfile;
        }

        public void EnforceBrowserExtensionIntegrity()
        {
            if (!IsEnabled || !OperatingSystem.IsWindows()) return;
            foreach (var procName in new[] { "chrome", "msedge" })
            {
                var procs = Process.GetProcessesByName(procName);
                if (procs.Length == 0) continue;
                var label = procName == "msedge" ? "Microsoft Edge" : "Google Chrome";
                if (!IsExtensionEnabledInBrowser(label))
                {
                    foreach (var p in procs)
                    {
                        try { p.CloseMainWindow(); if (!p.WaitForExit(1500)) p.Kill(); } catch { }
                    }
                }
            }
        }
    }
}

import Foundation
import AppKit

/// Consent-based macOS Strict Mode guard:
/// 1. Locks /Applications/FocusGuard.app with `chflags uchg` while Strict Mode is ON so it cannot be deleted.
/// 2. Verifies FocusGuard Chrome extension integrity; if deleted/disabled while Strict Mode is ON,
///    blocks Google Chrome until the extension is re-enabled.
public final class StrictModeGuard: ObservableObject {
    public static let shared = StrictModeGuard()

    @Published public var isEnabled: Bool = false
    @Published public var statusMessage: String = "Strict Mode Off — app can be uninstalled freely."

    private let stateURL: URL
    private let appBundlePath = "/Applications/FocusGuard.app"
    private let expectedExtensionId = "jnpljfmmmfopepjdgfipnmeicopamffl"
    private var watchdogTimer: Timer?

    private struct StrictState: Codable {
        var enabled: Bool
        var protectAppUninstall: Bool
        var enforceChromeExtension: Bool
        var updatedAt: String
    }

    private init() {
        self.stateURL = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".focusguard_strict.json")
        loadState()
        if isEnabled {
            startWatchdog()
        }
    }

    public func loadState() {
        guard let data = try? Data(contentsOf: stateURL),
              let decoded = try? JSONDecoder().decode(StrictState.self, from: data) else {
            isEnabled = false
            return
        }
        isEnabled = decoded.enabled
        updateStatusText()
    }

    public func setStrictMode(_ enable: Bool, isFocusSessionActive: Bool = false) -> Bool {
        if !enable && isFocusSessionActive {
            statusMessage = "Strict Mode cannot be turned off while a Focus Session is active."
            return false
        }
        isEnabled = enable
        let payload = StrictState(
            enabled: enable,
            protectAppUninstall: enable,
            enforceChromeExtension: enable,
            updatedAt: ISO8601DateFormatter().string(from: Date())
        )
        if let encoded = try? JSONEncoder().encode(payload) {
            try? encoded.write(to: stateURL, options: .atomic)
        }
        applyAppImmutableFlag(locked: enable)
        if enable {
            startWatchdog()
        } else {
            stopWatchdog()
        }
        updateStatusText()
        return true
    }

    private func updateStatusText() {
        statusMessage = isEnabled
            ? "🛡️ Strict Mode ON — FocusGuard.app deletion locked & Chrome requires FocusGuard Extension."
            : "Strict Mode Off — app can be uninstalled freely."
    }

    private func applyAppImmutableFlag(locked: Bool) {
        guard FileManager.default.fileExists(atPath: appBundlePath) else { return }
        let task = Process()
        task.executableURL = URL(fileURLWithPath: "/usr/bin/chflags")
        task.arguments = ["-R", locked ? "uchg" : "nouchg", appBundlePath]
        try? task.run()
        task.waitUntilExit()
    }

    private func startWatchdog() {
        stopWatchdog()
        watchdogTimer = Timer.scheduledTimer(withTimeInterval: 4.0, repeats: true) { [weak self] _ in
            self?.enforceChromeExtensionIntegrity()
        }
    }

    private func stopWatchdog() {
        watchdogTimer?.invalidate()
        watchdogTimer = nil
    }

    private func isChromeRunning() -> Bool {
        NSWorkspace.shared.runningApplications.contains {
            $0.bundleIdentifier == "com.google.Chrome" || $0.localizedName == "Google Chrome"
        }
    }

    private func isExtensionEnabledInChrome() -> Bool {
        let chromeBase = FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Application Support/Google/Chrome")
        let fm = FileManager.default
        guard let entries = try? fm.contentsOfDirectory(at: chromeBase, includingPropertiesForKeys: nil) else {
            return true
        }
        var foundProfile = false
        for dir in entries {
            for prefName in ["Preferences", "Secure Preferences"] {
                let prefFile = dir.appendingPathComponent(prefName)
                guard let data = try? Data(contentsOf: prefFile),
                      let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                      let exts = (root["extensions"] as? [String: Any])?["settings"] as? [String: Any] else {
                    continue
                }
                foundProfile = true
                for (eid, rawInfo) in exts {
                    guard let info = rawInfo as? [String: Any] else { continue }
                    let path = (info["path"] as? String ?? "").lowercased()
                    let name = ((info["manifest"] as? [String: Any])?["name"] as? String ?? "").lowercased()
                    if eid == expectedExtensionId || path.contains("focusguard") || name.contains("focusguard") {
                        let state = info["state"] as? Int ?? 1
                        if state == 1 {
                            return true
                        }
                    }
                }
            }
        }
        return !foundProfile
    }

    private func enforceChromeExtensionIntegrity() {
        guard isEnabled, isChromeRunning() else { return }
        if !isExtensionEnabledInChrome() {
            let script = """
            display notification "Strict Mode: Re-enable the FocusGuard Extension to use Google Chrome." with title "FocusGuard Strict Shield"
            tell application "Google Chrome" to quit
            """
            let task = Process()
            task.executableURL = URL(fileURLWithPath: "/usr/bin/osascript")
            task.arguments = ["-e", script]
            try? task.run()
        }
    }
}

#!/usr/bin/env bash
# FocusGuard — Auto-Start & Chrome Native Messaging Installer
# Registers the native messaging host so the browser extension automatically starts
# the local Go backend (:8080) and Web Dashboard (:3001) whenever needed, and installs
# a macOS LaunchAgent so FocusGuard starts automatically on login.

set -e

GREEN="\033[0;32m"
BLUE="\033[0;34m"
NC="\033[0m"

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
HOST_SCRIPT="$REPO_ROOT/scripts/native-host/focusguard-host.py"
HOST_NAME="com.focusguard.host"
DETERMINISTIC_EXT_ID="jnpljfmmmfopepjdgfipnmeicopamffl"

chmod +x "$HOST_SCRIPT"

echo -e "${BLUE}==> Installing FocusGuard Native Messaging Host ($HOST_NAME)...${NC}"

python3 - "$HOST_SCRIPT" "$HOST_NAME" "$DETERMINISTIC_EXT_ID" "$@" <<'PYEOF'
import glob
import json
import os
import platform
import sys

host_script = sys.argv[1]
host_name = sys.argv[2]
fixed_id = sys.argv[3]
extra_ids = [a.strip() for a in sys.argv[4:] if a.strip()]

allowed_ids = [fixed_id]
for eid in extra_ids:
    if eid not in allowed_ids:
        allowed_ids.append(eid)

# Also discover any already-installed FocusGuard extension IDs in Chromium profiles
profile_globs = [
    os.path.expanduser("~/Library/Application Support/Google/Chrome/*/Preferences"),
    os.path.expanduser("~/Library/Application Support/Google/Chrome/*/Secure Preferences"),
    os.path.expanduser("~/Library/Application Support/Chromium/*/Preferences"),
    os.path.expanduser("~/Library/Application Support/BraveSoftware/Brave-Browser/*/Preferences"),
    os.path.expanduser("~/Library/Application Support/Microsoft Edge/*/Preferences"),
    os.path.expanduser("~/Library/Application Support/Arc/User Data/*/Preferences"),
    os.path.expanduser("~/.config/google-chrome/*/Preferences"),
    os.path.expanduser("~/.config/chromium/*/Preferences"),
]
for pattern in profile_globs:
    for pref_path in glob.glob(pattern):
        try:
            with open(pref_path, "r", encoding="utf-8") as f:
                data = json.load(f)
            settings = data.get("extensions", {}).get("settings", {})
            for eid, info in settings.items():
                path_val = str(info.get("path", "")).lower()
                name_val = str((info.get("manifest") or {}).get("name", "")).lower()
                if "focusguard" in path_val or "focusguard" in name_val:
                    if eid not in allowed_ids:
                        allowed_ids.append(eid)
        except Exception:
            pass

chromium_manifest = {
    "name": host_name,
    "description": "FocusGuard Auto-Start Local Server Host",
    "path": host_script,
    "type": "stdio",
    "allowed_origins": [f"chrome-extension://{eid}/" for eid in allowed_ids],
}

firefox_manifest = {
    "name": host_name,
    "description": "FocusGuard Auto-Start Local Server Host",
    "path": host_script,
    "type": "stdio",
    "allowed_extensions": ["focusguard@focusguard.local"],
}

sys_name = platform.system()
if sys_name == "Darwin":
    chromium_dirs = [
        os.path.expanduser("~/Library/Application Support/Google/Chrome/NativeMessagingHosts"),
        os.path.expanduser("~/Library/Application Support/Chromium/NativeMessagingHosts"),
        os.path.expanduser("~/Library/Application Support/BraveSoftware/Brave-Browser/NativeMessagingHosts"),
        os.path.expanduser("~/Library/Application Support/Microsoft Edge/NativeMessagingHosts"),
        os.path.expanduser("~/Library/Application Support/Arc/User Data/NativeMessagingHosts"),
    ]
    firefox_dirs = [
        os.path.expanduser("~/Library/Application Support/Mozilla/NativeMessagingHosts"),
    ]
else:
    chromium_dirs = [
        os.path.expanduser("~/.config/google-chrome/NativeMessagingHosts"),
        os.path.expanduser("~/.config/chromium/NativeMessagingHosts"),
        os.path.expanduser("~/.config/BraveSoftware/Brave-Browser/NativeMessagingHosts"),
        os.path.expanduser("~/.config/microsoft-edge/NativeMessagingHosts"),
    ]
    firefox_dirs = [
        os.path.expanduser("~/.mozilla/native-messaging-hosts"),
    ]

for d in chromium_dirs:
    os.makedirs(d, exist_ok=True)
    out = os.path.join(d, f"{host_name}.json")
    with open(out, "w", encoding="utf-8") as f:
        json.dump(chromium_manifest, f, indent=2)
        f.write("\n")
    print(f"  ✓ Registered Chromium Native Host: {out}")

for d in firefox_dirs:
    os.makedirs(d, exist_ok=True)
    out = os.path.join(d, f"{host_name}.json")
    with open(out, "w", encoding="utf-8") as f:
        json.dump(firefox_manifest, f, indent=2)
        f.write("\n")
    print(f"  ✓ Registered Firefox Native Host: {out}")
PYEOF

if [ "$(uname -s)" = "Darwin" ]; then
  PLIST_DIR="$HOME/Library/LaunchAgents"
  PLIST_PATH="$PLIST_DIR/com.focusguard.server.plist"
  mkdir -p "$PLIST_DIR" "$REPO_ROOT/.pids"
  cat > "$PLIST_PATH" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.focusguard.server</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/bin/python3</string>
    <string>$HOST_SCRIPT</string>
    <string>--ensure</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>WorkingDirectory</key>
  <string>$REPO_ROOT</string>
  <key>StandardOutPath</key>
  <string>$REPO_ROOT/.pids/launchagent.log</string>
  <key>StandardErrorPath</key>
  <string>$REPO_ROOT/.pids/launchagent.log</string>
</dict>
</plist>
EOF
  launchctl unload "$PLIST_PATH" >/dev/null 2>&1 || true
  launchctl load "$PLIST_PATH" >/dev/null 2>&1 || true
  echo -e "  ${GREEN}✓ Installed macOS LaunchAgent:${NC} $PLIST_PATH"
fi

echo -e "${GREEN}✓ FocusGuard auto-server startup is now active!${NC}"
echo -e "  When Chrome / the Extension runs without a manual server started, it will automatically start :8080 & :3001."

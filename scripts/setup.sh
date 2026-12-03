#!/usr/bin/env bash
# FocusGuard — 1-Click Production Setup (macOS & Linux)
# Installs Backend, Native Messaging Auto-Start, macOS App, Extension Bundle, and serves Android APK on LAN.

set -e

GREEN="\033[0;32m"
BLUE="\033[0;34m"
CYAN="\033[0;36m"
YELLOW="\033[1;33m"
NC="\033[0m"

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

echo -e "${CYAN}=======================================================================${NC}"
echo -e "${CYAN}  🛡️  FOCUSGUARD — 1-CLICK PRODUCTION SETUP (macOS / Linux)            ${NC}"
echo -e "${CYAN}=======================================================================${NC}"

# 1. Build Go Backend
echo -e "\n${BLUE}[1/5] Building Go Backend (:8080)...${NC}"
(cd "$REPO_ROOT/backend" && mkdir -p bin && go build -o bin/server cmd/server/main.go)
echo -e "${GREEN}  ✓ Built backend/bin/server${NC}"

# 2. Register Browser Native Messaging Auto-Start + macOS LaunchAgent
echo -e "\n${BLUE}[2/5] Installing Auto-Start Native Messaging Host & Login Agent...${NC}"
chmod +x "$REPO_ROOT/scripts/install-autostart.sh" "$REPO_ROOT/scripts/native-host/focusguard-host.py"
"$REPO_ROOT/scripts/install-autostart.sh"

# 3. Package Browser Extension
echo -e "\n${BLUE}[3/5] Packaging Browser Extension (Chrome / Edge / Brave / Firefox)...${NC}"
chmod +x "$REPO_ROOT/scripts/package-extension.sh"
"$REPO_ROOT/scripts/package-extension.sh" >/dev/null
echo -e "${GREEN}  ✓ Ready: apps/extension (unpacked) & dist/focusguard-extension-v1.0.0.zip${NC}"

# 4. Install macOS Native App (if on macOS)
if [ "$(uname -s)" = "Darwin" ]; then
  echo -e "\n${BLUE}[4/5] Building & Installing macOS FocusGuard.app...${NC}"
  chmod +x "$REPO_ROOT/scripts/package_macos.sh"
  "$REPO_ROOT/scripts/package_macos.sh" || echo -e "${YELLOW}  ! Skipped macOS bundle (Swift toolchain optional)${NC}"
else
  echo -e "\n${BLUE}[4/5] Non-macOS host detected — skipping FocusGuard.app bundle.${NC}"
fi

# 5. Start Services & Display Ready Links
echo -e "\n${BLUE}[5/5] Starting FocusGuard Control Plane (:8080 & :3001)...${NC}"
chmod +x "$REPO_ROOT/scripts/start-all.sh" "$REPO_ROOT/scripts/stop-all.sh"
"$REPO_ROOT/scripts/stop-all.sh" >/dev/null 2>&1 || true
"$REPO_ROOT/scripts/start-all.sh" >/dev/null

LAN_IP="$(python3 -c "import socket; s=socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.connect(('8.8.8.8',80)); print(s.getsockname()[0]); s.close()" 2>/dev/null || echo '127.0.0.1')"

echo -e "\n${GREEN}=======================================================================${NC}"
echo -e "${GREEN}  🎉 FOCUSGUARD IS READY!                                              ${NC}"
echo -e "${GREEN}=======================================================================${NC}"
echo -e "  🌐 Web Command Center : ${CYAN}http://localhost:3001${NC}"
echo -e "  📱 Android APK (Phone): ${CYAN}http://${LAN_IP}:3001/download/android${NC}"
echo -e "  🧩 Chrome Extension   : Load unpacked -> ${CYAN}${REPO_ROOT}/apps/extension${NC}"
if [ "$(uname -s)" = "Darwin" ] && [ -d "/Applications/FocusGuard.app" ]; then
  echo -e "  💻 macOS Native App   : ${CYAN}/Applications/FocusGuard.app${NC}"
  open "/Applications/FocusGuard.app" 2>/dev/null || true
fi
echo -e "=======================================================================\n"

if [ "$(uname -s)" = "Darwin" ] && [ -d "/Applications/Google Chrome.app" ]; then
  open -a "Google Chrome" "http://localhost:3001" "chrome://extensions" 2>/dev/null || true
fi

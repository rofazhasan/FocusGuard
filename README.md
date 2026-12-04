<div align="center">
  <img src="apps/web/assets/logo.png" alt="FocusGuard Shield Logo" width="112" />
  <h1>FocusGuard</h1>
  <p><strong>One Policy. Every Protected Device.</strong></p>
  <p>
    <em>A consent-based, cross-platform distributed attention enforcement, screen-time analytics, and fleet control platform spanning Web, Browser Extension, Android, macOS, and Windows.</em>
  </p>

  <p>
    <img src="https://img.shields.io/badge/Go-1.22%2B-00ADD8?style=for-the-badge&logo=go&logoColor=white" alt="Go 1.22+" />
    <img src="https://img.shields.io/badge/Android-Kotlin%20%2B%20Compose-3DDC84?style=for-the-badge&logo=android&logoColor=black" alt="Android Kotlin" />
    <img src="https://img.shields.io/badge/Extension-Manifest%20V3%20DNR-4285F4?style=for-the-badge&logo=google-chrome&logoColor=white" alt="Manifest V3 DNR" />
    <img src="https://img.shields.io/badge/macOS-Swift%20Screen%20Time-111827?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Swift" />
    <img src="https://img.shields.io/badge/Windows-Tauri%20%2B%20Rust-F97316?style=for-the-badge&logo=rust&logoColor=white" alt="Windows Tauri" />
    <img src="https://img.shields.io/badge/License-Apache%202.0-2563EB?style=for-the-badge" alt="Apache 2.0 License" />
  </p>

  <p>
    <a href="#-1-click-production-setup">1-Click Setup</a> •
    <a href="#-live-platform-showcase">Showcase</a> •
    <a href="#-strict-mode--anti-tamper">Strict Mode</a> •
    <a href="#-system-architecture">Architecture</a> •
    <a href="#-api-reference">API</a> •
    <a href="#-media--showcase-kit">Promo Kit</a> •
    <a href="#-documentation--citation">Docs</a>
  </p>

  <img src="docs/promo/promo_hero_ecosystem.png" alt="FocusGuard across Mac, Windows, and Android" width="100%" />
</div>

---

## 🛡️ Overview

**FocusGuard** replaces easily bypassed local timers with a **consent-based, multi-layered attention enforcement ecosystem**. High-level rules, focus sessions, and per-app/website limits are authored in the Web Command Center (or directly on a device) and synchronized over WebSockets (`ws://` / `wss://`) to every paired node:

- **Zero-Manual-Server Auto-Start**: Chrome/Chromium/Firefox Native Messaging (`com.focusguard.host`) + macOS `LaunchAgent` automatically boot the local Go API (`:8080`) and Web Dashboard (`:3001`) whenever the browser extension runs — with immediate local `declarativeNetRequest` enforcement if no external server is reachable.
- **Zero-Config Same-Network Auto-Discovery**: Android automatically discovers the server on the same Wi-Fi/LAN via UDP broadcast (`:38491`), Wi-Fi-bound sockets (even when mobile data is also active), and parallel `/24` dual-port (`:3001` & `:8080`) probing — with automatic cross-network HTTPS fallback when leaving Wi-Fi.
- **Native Enforcement Per Platform**: Browser `declarativeNetRequest` dynamic & session rules, Android `AccessibilityService` + `DeviceAdminReceiver` anti-uninstall + `VpnService` DNS sinkhole proof, macOS `FamilyControls` / `ManagedSettings` + active app collector, and Windows Tauri/C# agents.

---

## 📸 Live Platform Showcase

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/report/figures/fig01_dashboard_overview.png" alt="FocusGuard Web Command Center Overview" /><br />
      <sub><strong>Web Command Center</strong> — Multi-device fleet health, screen-on telemetry &amp; live usage analytics</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/report/figures/fig02_active_focus_lockdown.png" alt="Active Focus Lockdown" /><br />
      <sub><strong>Active Focus Lockdown</strong> — Fleet-wide synchronized focus timer &amp; distraction shield</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/report/figures/fig03_app_controller.png" alt="Per-Device App Controller" /><br />
      <sub><strong>1-Click App &amp; Site Controller</strong> — Inspect installed apps, timed blocks &amp; indefinite locks</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/report/figures/fig05_pairing_qr_approval.png" alt="6-Character Pairing Approval Flow" /><br />
      <sub><strong>Consent-Based Pairing</strong> — 6-character TTL code (<code>FG-XXXXXX</code>) &amp; explicit owner approval</sub>
    </td>
  </tr>
</table>

<details>
<summary><strong>📱 Android App, Browser Extension &amp; 3D Simulator Screenshots</strong></summary>
<br />
<table>
  <tr>
    <td align="center" width="25%">
      <img src="docs/report/figures/real_android_focus_session.png" alt="Android Focus Session" /><br />
      <sub>Android Focus Timer</sub>
    </td>
    <td align="center" width="25%">
      <img src="docs/report/figures/real_android_apps.png" alt="Android Apps & Limits" /><br />
      <sub>App Picker &amp; Limits</sub>
    </td>
    <td align="center" width="25%">
      <img src="docs/report/figures/real_android_block_overlay.png" alt="Android Shield Overlay" /><br />
      <sub>Full-Screen Shield Overlay</sub>
    </td>
    <td align="center" width="25%">
      <img src="docs/report/figures/real_android_settings_sync.png" alt="Android Sync & Device Admin" /><br />
      <sub>Wi-Fi Sync &amp; Device Admin</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="33%">
      <img src="docs/report/figures/fig12_extension_popup.png" alt="Browser Extension Popup" /><br />
      <sub>Browser Extension Popup</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/report/figures/fig13_extension_block_screen.png" alt="Browser Extension Block Screen" /><br />
      <sub>DNR Block &amp; Unlock Request</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/report/figures/fig15_simulator_overview.png" alt="3D Fleet Simulator" /><br />
      <sub>Interactive Fleet Simulator</sub>
    </td>
  </tr>
</table>
</details>

---

## 🏗️ System Architecture

```mermaid
flowchart TB
    subgraph Browser["Browser Extension (Chrome / Edge / Firefox MV3)"]
        EXT_SW["Service Worker + Session Tracker"]
        EXT_DNR["DeclarativeNetRequest Engine (0ms Block)"]
        EXT_NM["Native Messaging Client"]
    end

    subgraph Host["Local Control Plane (Auto-Started on Demand)"]
        NM_HOST["Native Host (scripts/native-host/focusguard-host.py)"]
        GO_API["Go API + WebSocket Hub (:8080)<br/>SQLite WAL / PostgreSQL • UDP :38491"]
        WEB_UI["Web Command Center &amp; LAN Proxy (:3001)<br/>/api/lan-info • Tunnel Fallback"]
    end

    subgraph Devices["Enrolled Enforcement Nodes"]
        AND["Android App (Kotlin)<br/>Accessibility • Device Admin • RFC-6455 WS"]
        MAC["macOS Native Agent (Swift)<br/>FamilyControls • ManagedSettings"]
        WIN["Windows Agent (Tauri / C#)<br/>Process &amp; Policy Enforcement"]
    end

    EXT_NM -- "ENSURE_SERVER (stdio)" --> NM_HOST
    NM_HOST -- "Spawns detached if offline" --> GO_API
    NM_HOST -- "Spawns detached if offline" --> WEB_UI
    EXT_SW <--> |"REST + WS"| GO_API
    EXT_SW --> EXT_DNR
    WEB_UI <--> |"Reverse Proxy /api & /ws"| GO_API
    AND <--> |"Same-WiFi Auto-Discovery (UDP :38491 + /24)<br/>or HTTPS Fallback"| WEB_UI
    AND <--> |"Direct Fallback (:8080)"| GO_API
    MAC <--> |"REST + WS"| GO_API
    WIN <--> |"REST + WS"| GO_API
```

---

## ✨ Core Capabilities

| Subsystem | Key Engineering Features |
|---|---|
| **Zero-Manual-Server Startup** | Chrome/Firefox Native Messaging host (`com.focusguard.host`) + macOS `LaunchAgent` automatically build/start `:8080` and `:3001` whenever the extension runs, while `PolicyCache` + `DNRPolicyCompiler` enforce cached/local rules immediately with zero gap. |
| **Zero-Config Android LAN Sync** | Automatic Wi-Fi `Network` binding (works even when Cellular data is active), `WifiManager.MulticastLock` UDP `:38491` discovery, dual-port `:3001`/`:8080` `/24` fallback scan, `/api/lan-info` health verification, and seamless HTTPS relay fallback across networks. |
| **Browser MV3 DNR Shield** | PSL-aware domain normalization (`.co.uk`, `.ac.bd`, `.github.io`), priority-layered `declarativeNetRequest` dynamic (`100` Allow / `50` Block / `20` Category) and session (`300` Allow / `200` Lockdown) rules, 60s idle detection, and SPA navigation tracking. |
| **Android Always-On & Anti-Tamper** | Full-screen `AccessibilityService` overlay for blocked apps & in-browser domains, battery-optimal `FocusKeepAliveService` + `FocusBootReceiver` (~0% idle CPU WebSocket push listener that executes server instructions even when the app is closed or after reboot), `DeviceAdminReceiver` anti-uninstall protection, Dual-Auth System App Lock, and 15m offline wait timer. |
| **Fleet Command Center** | Live screen-on & per-app usage cards with uploaded app icons, 1-click app/site block & timed unlock, 6-char pairing (`FG-XXXXXX`), extension time-request approvals, policy simulator/explainer, 5-point diagnostics, and audit ledger. |
| **Dual Database Engine** | Zero-config embedded **SQLite** with WAL mode (`backend/focusguard.db`) for local runs, or **PostgreSQL 16** via Docker Compose / `DB_*` environment variables for multi-container production deployments. |

---

## 🔒 Strict Mode & Anti-Tamper

FocusGuard protects focus for **students, deep workers, and families/children** with consent-based Strict Mode across every platform:

| Platform | Anti-Uninstall Protection | Browser / Bypass Guard | Per-App & Website Quotas |
|---|---|---|---|
| **macOS** (`apps/macos`) | Locks `/Applications/FocusGuard.app` with `chflags -R uchg` while Strict Mode is ON (cannot drag to Trash until Strict Mode is turned off outside active sessions). | Monitors Chrome/Brave/Edge extension integrity (`StrictModeGuard.swift` + Go collector); if the FocusGuard extension is deleted or disabled in Strict Mode, Chrome is blocked until restored. | Native Screen Time (`FamilyControls` / `ManagedSettings`) + live app/website collector. |
| **Windows** (`apps/windows-agent`, `apps/windows`) | Denies install-folder deletion via `icacls` (`StrictModeGuard.cs`) while Strict Mode is ON and restores permissions cleanly when turned off. | Watches Chrome & Edge `Preferences` for `jnpljfmmmfopepjdgfipnmeicopamffl`; blocks browser bypass if the extension is removed/disabled during Strict Mode. | Windows process enforcement + Chrome/Edge MV3 DNR + server per-device caps. |
| **Android** (`apps/android-app`) | Android `DeviceAdminReceiver` disables app uninstallation + guards the Device Admin deactivation screen during focus/remote locks. | `AccessibilityService` blocks restricted apps and in-browser websites (Chrome, Samsung Internet, Firefox, Brave, Edge, Opera) + Dual-Auth System App Lock. | Independent per-app daily limits (e.g., YouTube `15m/day`, Contacts `5m/day`) + server per-device app & website allowances. |

---

## ⚡ 1-Click Production Setup

### macOS & Linux (1 Command)
```bash
git clone https://github.com/rofazhasan/FocusGuard.git
cd FocusGuard
make setup
```
This single command builds the Go backend (`:8080`), registers Chrome/Brave/Edge/Arc/Firefox Native Messaging Auto-Start + macOS Login Agent, builds `/Applications/FocusGuard.app`, packages the browser extension, starts the Web Command Center (`http://localhost:3001`), and opens Chrome.

### Windows 10 / 11 (1-Click PowerShell)
```powershell
git clone https://github.com/rofazhasan/FocusGuard.git
cd FocusGuard
powershell -ExecutionPolicy Bypass -File scripts\install-windows.ps1
```
Builds `backend\bin\server.exe`, registers Chrome/Edge/Brave Native Messaging Auto-Start & Windows Login Task, compiles the Windows agent (if `.NET` SDK is installed), and launches the Web Command Center.

### Browser Extension & Android Phone (Easy Setup)
- **Chrome / Edge / Brave**: Open `chrome://extensions` -> enable **Developer mode** -> **Load unpacked** -> select `apps/extension` (deterministic ID: `jnpljfmmmfopepjdgfipnmeicopamffl`). Once installed, Chrome automatically wakes the local FocusGuard server whenever needed.
- **Android Phone (Same Wi-Fi — 4 Quick Steps)**:
  1. **Install the App**: Open `http://<YOUR-COMPUTER-LAN-IP>:3001/download/android` on your phone (or transfer and install [`dist/FocusGuard-Android-v1.1.apk`](dist/FocusGuard-Android-v1.1.apk)).
  2. **Pair with Your Server**: Open FocusGuard -> go to **Settings** -> enter the 6-character code (`FG-XXXXXX`) from `http://localhost:3001` -> tap **Pair Device** (auto-discovers your computer on Wi-Fi — no IP needed).
  3. **Enable App & Web Blocking**: Tap **Turn on accessibility service** and enable **FocusGuard** so it can enforce focus locks and app/website limits.
  4. **Enable Always-On (No Battery Drain)**: Tap **Allow Always-On (1-Tap)** in Focus/Settings (sets battery to **Unrestricted**) and optionally tap **Enable Device Admin** to prevent accidental uninstall.
  > **Done!** You can close or swipe FocusGuard out of Recents — `FocusKeepAliveService` keeps a lightweight idle WebSocket connection (`~0%` idle CPU) and auto-starts on reboot (`FocusBootReceiver`), so any instruction sent from the server runs instantly without opening the app. *(Note: On Xiaomi/MIUI, Oppo, Vivo, or Huawei phones, also enable **Autostart** in App Info if prompted by your phone's battery manager.)*

### Docker Compose (Production Cluster)
```bash
make docker-up   # PostgreSQL 16 + Go Backend (:8080) + Web Dashboard (:3001)
make docker-down
```

---

## 📣 Media & Showcase Kit

Ready-to-publish device-framed visuals and a 1080p H.264 showcase video with Ken Burns camera motion & ambient audio are included in [`docs/promo/`](docs/promo/):
- **1080p Showcase Video (22.6s, H.264 + AAC)**: [`docs/promo/focusguard_linkedin_promo.mp4`](docs/promo/focusguard_linkedin_promo.mp4)
- **Promo Cards**: [`promo_hero_ecosystem.png`](docs/promo/promo_hero_ecosystem.png) • [`promo_01_live_fleet_control.png`](docs/promo/promo_01_live_fleet_control.png) • [`promo_02_per_app_quotas.png`](docs/promo/promo_02_per_app_quotas.png) • [`promo_03_strict_mode_shield.png`](docs/promo/promo_03_strict_mode_shield.png) • [`promo_linkedin_card.png`](docs/promo/promo_linkedin_card.png)

---

## 🗂️ Repository Structure

| Path | Description |
|---|---|
| [`backend/`](backend/) | Go API server (`cmd/server/main.go`), Chi router, WebSocket hub, pairing, policy evaluator, SQLite/Postgres store, UDP `:38491` discovery |
| [`apps/web/`](apps/web/) | Fleet Command Center UI (`index.html`, `app.js`, `companion.html`) & Node reverse proxy + LAN/tunnel helper (`server.js`) |
| [`apps/extension/`](apps/extension/) | Manifest V3 extension: `service-worker.js`, `dnr-compiler.js`, `domain-matcher.js`, `policy-engine.js`, popup & options |
| [`apps/android-app/`](apps/android-app/) | Kotlin + Jetpack Compose Android app: `AccessibilityService`, `FocusKeepAliveService`, `FocusBootReceiver`, `FocusDeviceAdminReceiver`, `FocusBackendClient`, `FocusPushSocket` |
| [`apps/macos/`](apps/macos/) | Native Swift macOS app (`FamilyControls` / `ManagedSettings`) and Proof A verification harness |
| [`apps/windows/`](apps/windows/) & [`apps/windows-agent/`](apps/windows-agent/) | Tauri/Rust desktop client and C# Windows agent |
| [`apps/simulator/`](apps/simulator/) | Interactive Vite/React 3D FocusGuard ecosystem simulator |
| [`scripts/`](scripts/) | `start-all.sh`, `stop-all.sh`, `install-autostart.sh`, `native-host/focusguard-host.py`, `launch-fleet.sh`, `package-extension.sh`, `doctor.sh` |
| [`tests/`](tests/) | Contract, unit, E2E pairing/budget/chaos suites (`tests/run_all_tests.sh`) |
| [`docs/`](docs/) | Architecture specs, pairing protocol, runbooks, security docs, and formal PDF report |

---

## 🛠️ Make Commands

| Command | Action |
|---|---|
| `make doctor` | Verify Go, Node, Swift, and Docker toolchain readiness |
| `make build` | Compile Go backend binary to `backend/bin/server` |
| `make install-autostart` | Register browser Native Messaging Host (`com.focusguard.host`) & macOS `LaunchAgent` |
| `make start` / `make stop` | Start or stop local Go backend (`:8080`) and Web UI (`:3001`) |
| `make test` | Run Go backend tests (13 packages), Extension DNR/PSL tests, and macOS/Android proofs |
| `make test-android-app` | Run Kotlin JVM unit tests in `apps/android-app` |
| `make package-ext` | Validate and bundle extension zip into `dist/focusguard-extension-v1.0.0.zip` |
| `make docker-up` / `make docker-down` | Launch or stop PostgreSQL + Go backend + Web dashboard stack |

---

## 📡 API Reference

| Endpoint | Method | Purpose |
|---|---|---|
| `/health`, `/ready`, `/api/lan-info` | `GET` | Health status, DB readiness, and prioritized LAN/remote endpoints |
| `/ws` | `GET` | Real-time WebSocket stream (`POLICY_UPDATED`, `REMOTE_COMMAND`, `FOCUS_STARTED`, `SYNC_NOW`) |
| `/api/v1/auth/register`, `/login`, `/refresh`, `/logout`, `/me` | `POST` / `GET` | Argon2id + JWT authentication |
| `/api/v1/pairing/sessions`, `/pairing/request`, `/sessions/{id}/status`, `/approve` | `POST` / `GET` | Consent-based 6-char device pairing lifecycle |
| `/api/v1/devices`, `/{id}/heartbeat`, `/{id}/apps`, `/{id}/apps/block`, `/{id}/apps/unblock` | `GET` / `POST` | Fleet telemetry, installed app discovery, and remote app/site control |
| `/api/v1/policies`, `/simulate`, `/explain`, `/device/policies/sync` | `GET` / `POST` / `DELETE` | Cross-device policy CRUD, dry-run simulator, and client sync |
| `/api/v1/commands/dispatch`, `/pending`, `/{id}/ack`, `/history` | `POST` / `GET` | Idempotent remote commands (`LOCKDOWN_DEVICE`, `STOP_APP`, `RESUME_APP`, `OPEN_URL`, `NUDGE`) |
| `/api/v1/requests/extension`, `/requests/pending`, `/requests/{id}/decide` | `POST` / `GET` | Device unlock / `+15m` grace requests & controller approval |
| `/api/v1/usage/sync`, `/events/batch`, `/analytics/daily`, `/weekly`, `/recommendations` | `POST` / `GET` | Idempotent usage delta ingestion and analytics |
| `/api/v1/focus/start`, `/end`, `/active`, `/presets` | `POST` / `GET` | Focus session orchestration and presets |
| `/api/v1/health/fleet`, `/diagnostics`, `/tamper`, `/audit/logs` | `GET` / `POST` | Protection scoring, self-diagnostics, tamper telemetry, and audit ledger |

---

## 🧪 Testing & Verification

```bash
# Run backend, browser extension, macOS Screen Time proof & Android sinkhole proof
make test

# Run Android Kotlin JVM unit tests
make test-android-app

# Build Android debug APK
cd apps/android-app && ./gradlew assembleDebug --no-daemon
```

---

## 📚 Documentation & Citation

- **Formal Project Report**: [`docs/report/CSE3200_FocusGuard_Final_Report.pdf`](docs/report/CSE3200_FocusGuard_Final_Report.pdf)
- **System & Architecture Docs**: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md), [`docs/PAIRING_PROTOCOL.md`](docs/PAIRING_PROTOCOL.md), [`docs/PRODUCTION_RUNBOOK.md`](docs/PRODUCTION_RUNBOOK.md), [`docs/SYSTEM_CONTRACT.md`](docs/SYSTEM_CONTRACT.md)
- **Citation Metadata**: [`CITATION.cff`](CITATION.cff)
- **Security Policy**: [`SECURITY.md`](SECURITY.md)

Licensed under the **[Apache License 2.0](LICENSE)**.

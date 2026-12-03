/**
 * FocusGuard Production Command Center v3.0
 * Multi-Device Fleet Control, Host Application Shield, Real-Time WebSocket Sync & Analytics.
 */

const IS_FILE_PROTO = window.location.protocol === "file:";
const API_BASE = IS_FILE_PROTO ? "http://localhost:8080/api/v1" : "/api/v1";
const WS_BASE = IS_FILE_PROTO
  ? "ws://localhost:8080/ws"
  : `${window.location.protocol === "https:" ? "wss:" : "ws:"}//${window.location.host}/ws`;

const state = {
  token: localStorage.getItem("focusguard_token") || null,
  refreshToken: localStorage.getItem("focusguard_refresh_token") || null,
  user: JSON.parse(localStorage.getItem("focusguard_user") || "null"),
  theme: localStorage.getItem("focusguard_theme") || "dark",

  // Real-time Focus Session
  isFocusActive: false,
  selectedFocusMins: 45,
  focusEndsAtMs: 0,
  focusRemainingSeconds: 2700,
  focusTimerInterval: null,
  activeSessionId: null,

  // Telemetry & Insights
  websiteAnalytics: { websites: [], formattedTime: "0s", totalSeconds: 0 },
  dailyAnalytics: null,
  recommendations: [],
  currentCategoryFilter: "ALL",
  searchQuery: "",

  // Apps, Fleet, Policies, Requests, Commands, Diagnostics, Audit
  runningApps: [],
  frontmostApp: "",
  selectedAppDeviceId: "LOCAL",
  selectedDeviceAppsPayload: null,
  appsSearchQuery: "",
  appsCategoryFilter: "ALL",
  devices: [],
  policies: [],
  pendingPairings: [],
  pendingExtensionRequests: [],
  commandHistory: [],
  diagnostics: null,
  auditLogs: [],

  // Pairing Modal
  currentPairingCode: "",
  currentPairingSessionId: "",
  pairingTimerInterval: null,
  pairingSecondsLeft: 300,

  // WebSocket
  ws: null,
  wsConnected: false,
  reconnectAttempts: 0
};

// ============================================================================
// THEME & KEYBOARD SHORTCUTS
// ============================================================================
function applySavedTheme() {
  document.body.classList.toggle("theme-light", state.theme === "light");
  document.body.classList.toggle("theme-dark", state.theme !== "light");
  const icon = document.getElementById("theme-icon");
  if (icon) icon.textContent = state.theme === "light" ? "🌙" : "☀️";
}

window.toggleTheme = function () {
  state.theme = state.theme === "light" ? "dark" : "light";
  localStorage.setItem("focusguard_theme", state.theme);
  applySavedTheme();
};

document.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    window.openCommandPalette();
  } else if (e.key === "Escape") {
    document.querySelectorAll(".modal-backdrop").forEach(m => { m.style.display = "none"; });
  }
});

// ============================================================================
// TOKEN MANAGEMENT & REAL AUTHENTICATION
// ============================================================================
function isTokenExpired(token) {
  if (!token || typeof token !== "string") return true;
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return true;
    const payload = JSON.parse(atob(parts[1]));
    if (!payload.exp) return false;
    return Date.now() >= (payload.exp * 1000 - 45000);
  } catch (_) {
    return true;
  }
}

function updateHeaderUserUI() {
  const email = state.user?.email || "demo@focusguard.local";
  const emailEl = document.getElementById("user-display-email");
  const authCur = document.getElementById("auth-modal-current-user");
  const avatarEl = document.getElementById("user-avatar-initials");
  if (emailEl) emailEl.textContent = email;
  if (authCur) authCur.textContent = email;
  if (avatarEl) avatarEl.textContent = email.substring(0, 2).toUpperCase();
}

function saveSessionTokens(data) {
  state.token = data.accessToken;
  state.refreshToken = data.refreshToken || state.refreshToken;
  if (data.user) {
    state.user = data.user;
    localStorage.setItem("focusguard_user", JSON.stringify(data.user));
  }
  localStorage.setItem("focusguard_token", state.token);
  if (state.refreshToken) {
    localStorage.setItem("focusguard_refresh_token", state.refreshToken);
  }
  updateHeaderUserUI();
}

async function ensureAuthentication(force = false) {
  if (!force && state.token && !isTokenExpired(state.token)) {
    updateHeaderUserUI();
    return state.token;
  }

  if (!force && state.refreshToken) {
    try {
      const res = await fetch(`${API_BASE}/auth/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken: state.refreshToken })
      });
      if (res.ok) {
        const data = await res.json();
        saveSessionTokens(data);
        return state.token;
      }
    } catch (_) { }
  }

  // Zero-friction automatic primary owner session if not explicitly logged out
  if (sessionStorage.getItem("fg_manual_logout") === "1") {
    return null;
  }

  try {
    const res = await fetch(`${API_BASE}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "demo@focusguard.local", password: "focusguard123" })
    });
    if (res.ok) {
      const data = await res.json();
      saveSessionTokens(data);
      return state.token;
    }
  } catch (err) {
    console.warn("[FocusGuard] Backend auth unreachable:", err);
  }
  return null;
}

window.openAuthModal = function () {
  updateHeaderUserUI();
  document.getElementById("auth-feedback-msg").textContent = "";
  document.getElementById("modal-auth").style.display = "flex";
};

window.submitAuthForm = async function (mode) {
  const email = document.getElementById("auth-email-input").value.trim();
  const password = document.getElementById("auth-password-input").value;
  const fb = document.getElementById("auth-feedback-msg");

  if (!email || !password) {
    fb.style.color = "#f87171";
    fb.textContent = "Please enter both email and password.";
    return;
  }

  fb.style.color = "#38bdf8";
  fb.textContent = mode === "register" ? "Creating encrypted Argon2id account..." : "Signing in...";

  try {
    const res = await fetch(`${API_BASE}/auth/${mode}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      fb.style.color = "#f87171";
      fb.textContent = data.error?.message || data.error || "Authentication failed.";
      return;
    }

    sessionStorage.removeItem("fg_manual_logout");
    saveSessionTokens(data);
    document.getElementById("auth-password-input").value = "";
    document.getElementById("modal-auth").style.display = "none";
    showToast(`Signed in as ${data.user?.email || email}`, "success");
    if (state.ws) try { state.ws.close(); } catch (_) { }
    setupWebSocket();
    await refreshAllData();
  } catch (e) {
    fb.style.color = "#f87171";
    fb.textContent = "Network error communicating with backend.";
  }
};

window.logoutSession = async function () {
  try {
    if (state.refreshToken) {
      await fetch(`${API_BASE}/auth/logout`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken: state.refreshToken })
      });
    }
  } catch (_) { }

  sessionStorage.setItem("fg_manual_logout", "1");
  state.token = null;
  state.refreshToken = null;
  state.user = null;
  localStorage.removeItem("focusguard_token");
  localStorage.removeItem("focusguard_refresh_token");
  localStorage.removeItem("focusguard_user");
  if (state.ws) try { state.ws.close(); } catch (_) { }
  document.getElementById("user-display-email").textContent = "Signed Out (Click to Sign In)";
  showToast("Signed out cleanly. Sign in or refresh to reconnect.", "info");
};

async function apiFetch(endpoint, options = {}) {
  if (isTokenExpired(state.token)) {
    await ensureAuthentication();
  }

  const url = endpoint.startsWith("http") ? endpoint : `${API_BASE}${endpoint.startsWith("/") ? "" : "/"}${endpoint}`;
  const headers = { ...(options.headers || {}) };
  if (state.token && !headers["Authorization"]) {
    headers["Authorization"] = `Bearer ${state.token}`;
  }

  let res = await fetch(url, { ...options, headers });

  if (res.status === 401 && sessionStorage.getItem("fg_manual_logout") !== "1") {
    const newToken = await ensureAuthentication(true);
    if (newToken) {
      headers["Authorization"] = `Bearer ${newToken}`;
      res = await fetch(url, { ...options, headers });
      if (!state.wsConnected) setupWebSocket();
    }
  }
  return res;
}

// ============================================================================
// INITIALIZATION
// ============================================================================
document.addEventListener("DOMContentLoaded", async () => {
  applySavedTheme();
  await ensureAuthentication();
  setupWebSocket();
  await refreshAllData();
  window.inspectDomainPolicy();

  setInterval(() => {
    refreshSilent();
  }, 4000);
});

// ============================================================================
// WEBSOCKET REAL-TIME HUB
// ============================================================================
async function setupWebSocket() {
  if (state.ws && (state.ws.readyState === WebSocket.OPEN || state.ws.readyState === WebSocket.CONNECTING)) {
    return;
  }
  if (isTokenExpired(state.token)) {
    await ensureAuthentication();
  }
  if (!state.token) return;

  const wsUrl = `${WS_BASE}?token=${encodeURIComponent(state.token)}`;

  try {
    if (state.ws) try { state.ws.close(); } catch (_) { }
    state.ws = new WebSocket(wsUrl);

    state.ws.onopen = () => {
      state.wsConnected = true;
      state.reconnectAttempts = 0;
      updateSyncStatusUI(true);
    };

    state.ws.onmessage = (event) => {
      try {
        handleIncomingEvent(JSON.parse(event.data));
      } catch (_) { }
    };

    state.ws.onclose = () => {
      state.wsConnected = false;
      updateSyncStatusUI(false);
      scheduleWsReconnect();
    };

    state.ws.onerror = () => {
      state.wsConnected = false;
      updateSyncStatusUI(false);
    };
  } catch (_) {
    scheduleWsReconnect();
  }
}

function scheduleWsReconnect() {
  if (sessionStorage.getItem("fg_manual_logout") === "1") return;
  const backoff = Math.min(25000, 1000 * Math.pow(1.5, state.reconnectAttempts++));
  setTimeout(setupWebSocket, backoff);
}

function updateSyncStatusUI(isLive) {
  const pill = document.getElementById("ws-sync-pill");
  const text = document.getElementById("ws-status-text");
  if (!pill || !text) return;

  if (isLive) {
    pill.className = "status-pill status-ws-live";
    pill.style = "";
    text.textContent = "Real-Time Sync Active";
  } else {
    pill.className = "status-pill";
    pill.style.borderColor = "rgba(245, 158, 11, 0.35)";
    pill.style.color = "#fbbf24";
    text.textContent = "Reconnecting Sync...";
  }
}

function handleIncomingEvent(msg) {
  const eventType = msg.event || msg.type;
  const payload = msg.payload || {};

  switch (eventType) {
    case "FOCUS_STARTED":
      applyFocusActiveState(payload.durationMinutes || 45, payload.remainingSeconds);
      showToast("🔒 Deep Work Lockdown Active Across Fleet!", "success");
      break;

    case "FOCUS_ENDED":
      applyFocusStandbyState();
      showToast("🔓 Focus Lockdown Released • Normal Policies Active", "info");
      break;

    case "PAIRING_REQUEST_RECEIVED":
      showToast(`📱 Pairing Request from '${payload.deviceName || "New Device"}' — Click Approve!`, "info");
      fetchPendingPairings();
      break;

    case "DEVICE_ENROLLED":
      showToast(`✅ Device '${payload.deviceName}' paired and under your control!`, "success");
      fetchPendingPairings();
      fetchDevices();
      fetchAuditLogs();
      break;

    case "DEVICE_REVOKED":
      fetchDevices();
      fetchAuditLogs();
      break;

    case "TIME_EXTENSION_REQUEST":
      showToast(`🙋 ${payload.deviceName} requested +${payload.requestedMinutes}m on ${payload.targetValue}!`, "alert");
      fetchPendingExtensionRequests();
      break;

    case "TIME_EXTENSION_DECIDED":
      fetchPendingExtensionRequests();
      fetchPolicies();
      break;

    case "POLICY_UPDATED":
    case "POLICY_CREATED":
    case "POLICY_DELETED":
      fetchPolicies();
      fetchWebsitesAnalytics(true);
      window.refreshSelectedDeviceApps(true);
      break;

    case "DEVICE_HEARTBEAT":
      if (payload.deviceId) {
        const d = state.devices.find(x => x.id === payload.deviceId);
        if (d) {
          d.status = "ACTIVE";
          d.lastSeenAt = new Date().toISOString();
          if (payload.activeTarget) d.activeTarget = payload.activeTarget;
          if (payload.healthMetadata) d.healthMetadata = payload.healthMetadata;
          renderDevicesGrid();
          renderAppsDeviceSelector();
          if (state.selectedAppDeviceId === payload.deviceId) {
            fetchPairedDeviceApps(payload.deviceId, true);
          }
        } else {
          fetchDevices();
        }
      }
      break;

    case "COMMAND_ACKNOWLEDGED":
      showToast(`⚡ Remote command executed (${payload.status})`, "success");
      fetchCommandHistory();
      fetchDevices();
      break;

    case "REMOTE_COMMAND": {
      fetchDevices();
      fetchCommandHistory();
      const cmdType = payload.commandType || msg.commandType;
      if (cmdType === "STOP_APP" || cmdType === "LOCKDOWN_DEVICE") {
        showToast("🛑 Remote Lockdown dispatched to target device(s)!", "alert");
      } else if (cmdType === "RESUME_APP" || cmdType === "UNLOCK_DEVICE") {
        showToast("🔓 Remote Unlock dispatched!", "success");
      }
      break;
    }

    case "APP_CONTROL_EVENT":
      fetchRunningApps(true);
      fetchAuditLogs();
      break;

    case "LIMIT_REACHED":
      showToast(`🛡️ Shield Activated: ${payload.targetValue} reached its attention limit`, "alert");
      refreshSilent();
      break;

    case "USAGE_TICK":
    case "WEBSITE_USAGE_TICK":
    case "USAGE_SYNCED":
      refreshSilent();
      break;

    case "TAMPER_ALERT":
    case "EXTENSION_GRACE_TICK":
      showToast(`⚠️ Tamper Alert: ${payload.warning || payload.details || "Protection warning"}`, "alert");
      break;

    default:
      break;
  }
}

// ============================================================================
// DATA SYNCHRONIZATION
// ============================================================================
async function refreshAllData() {
  if (!state.token) return;
  await Promise.all([
    checkActiveFocus(),
    fetchWebsitesAnalytics(),
    fetchDailyAnalytics(),
    fetchRecommendations(),
    fetchRunningApps(),
    fetchDevices(),
    fetchPendingPairings(),
    fetchPendingExtensionRequests(),
    fetchCommandHistory(),
    fetchPolicies(),
    fetchAuditLogs()
  ]);
}

async function refreshSilent() {
  if (!state.token) return;
  try {
    await Promise.all([
      fetchWebsitesAnalytics(true),
      fetchDailyAnalytics(true),
      fetchDevices(true),
      fetchPendingPairings(true),
      fetchPendingExtensionRequests(true)
    ]);
  } catch (_) { }
}

window.triggerFleetSync = async function () {
  showToast("Issuing sync instruction to fleet devices...", "info");
  if (state.selectedAppDeviceId && state.selectedAppDeviceId !== "LOCAL") {
    await apiFetch(`/devices/${state.selectedAppDeviceId}/sync`, { method: "POST" }).catch(() => { });
  }
  await refreshAllData();
  showToast("Fleet telemetry synchronized!", "success");
};

window.syncDeviceNow = async function (deviceId) {
  const res = await apiFetch(`/devices/${deviceId}/sync`, { method: "POST" }).catch(() => null);
  if (res && res.ok) {
    showToast("⚡ Sent SYNC_NOW instruction to device", "success");
    setTimeout(() => Promise.all([fetchDevices(true), fetchDailyAnalytics(true), fetchPairedDeviceApps(deviceId, true)]), 900);
  }
};

window.resetServerFreshStart = async function () {
  const confirmed = confirm(
    "Reset all server usage stats, blocked events, policies, and audit logs for a clean fresh start?\n\nPress OK to proceed."
  );
  if (!confirmed) return;
  const wipeDevices = confirm("Also unpair all non-host devices so you start completely from scratch?");
  try {
    const res = await apiFetch("/system/reset", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ wipeDevices })
    });
    if (res.ok) {
      if (wipeDevices) {
        state.selectedAppDeviceId = "LOCAL";
        state.selectedDeviceAppsPayload = null;
      }
      await refreshAllData();
      showToast("✨ Clean slate reset complete! Stats and policies reset to zero.", "success");
    } else {
      showToast("Failed resetting server data", "alert");
    }
  } catch (_) {
    showToast("Network error during reset", "alert");
  }
};

// ============================================================================
// LIVE INCOMING APPROVALS BAR (PAIRING + TIME EXTENSIONS)
// ============================================================================
async function fetchPendingPairings(silent = false) {
  try {
    const res = await apiFetch("/pairing/pending");
    if (res.ok) {
      state.pendingPairings = await res.json();
      renderApprovalsStack();
      renderModalPendingPairing();
    }
  } catch (e) {
    if (!silent) console.warn("Failed fetching pending pairings", e);
  }
}

async function fetchPendingExtensionRequests(silent = false) {
  try {
    const res = await apiFetch("/requests/pending");
    if (res.ok) {
      state.pendingExtensionRequests = await res.json();
      renderApprovalsStack();
    }
  } catch (e) {
    if (!silent) console.warn("Failed fetching extension requests", e);
  }
}

function renderModalPendingPairing() {
  const box = document.getElementById("modal-pending-approval-box");
  if (!box) return;
  const list = state.pendingPairings || [];
  if (list.length === 0) {
    box.innerHTML = "";
    return;
  }
  box.innerHTML = list.map(p => {
    const meta = p.requestedDeviceMetadata || {};
    return `
      <div class="approval-banner-card" style="margin-top: 8px;">
        <div>
          <span class="kpi-badge badge-yellow">PAIRING HANDSHAKE RECEIVED</span>
          <div style="font-weight: 700; font-size: 14px; margin-top: 4px;">${escapeHtml(meta.deviceName || "New Managed Device")} (${escapeHtml(meta.platform || "CLIENT")})</div>
        </div>
        <div style="display: flex; gap: 8px;">
          <button class="btn btn-success btn-sm" onclick="window.approvePairingSession('${p.sessionId}')">✓ Approve & Control</button>
          <button class="btn btn-danger btn-sm" onclick="window.rejectPairingSession('${p.sessionId}')">Reject</button>
        </div>
      </div>
    `;
  }).join("");
}

function renderApprovalsStack() {
  const stack = document.getElementById("live-approvals-stack");
  if (!stack) return;

  const pairCards = (state.pendingPairings || []).map(p => {
    const meta = p.requestedDeviceMetadata || {};
    return `
      <div class="approval-banner-card">
        <div style="display: flex; align-items: center; gap: 12px;">
          <span style="font-size: 22px;">📱</span>
          <div>
            <div style="font-size: 13px; font-weight: 700; color: #fff;">
              Incoming Device Pairing Request: <span style="color: var(--accent-cyan);">${escapeHtml(meta.deviceName || "New Device")}</span> (${escapeHtml(meta.platform || "DEVICE")})
            </div>
            <div style="font-size: 11px; color: var(--text-secondary);">Ed25519 key exchange ready • Approve to enroll under your remote control</div>
          </div>
        </div>
        <div style="display: flex; gap: 8px;">
          <button class="btn btn-success btn-sm" onclick="window.approvePairingSession('${p.sessionId}')">✓ Approve Device</button>
          <button class="btn btn-danger btn-sm" onclick="window.rejectPairingSession('${p.sessionId}')">Reject</button>
        </div>
      </div>
    `;
  });

  const extCards = (state.pendingExtensionRequests || []).map(r => `
    <div class="approval-banner-card approval-time-req">
      <div style="display: flex; align-items: center; gap: 12px;">
        <span style="font-size: 22px;">🙋</span>
        <div>
          <div style="font-size: 13px; font-weight: 700; color: #fff;">
            <strong>${escapeHtml(r.deviceName)}</strong> asked for <strong>+${r.requestedMinutes} min</strong> on <code>${escapeHtml(r.targetValue)}</code>
          </div>
          <div style="font-size: 11px; color: var(--text-secondary);">Note: "${escapeHtml(r.reason || "No note provided")}"</div>
        </div>
      </div>
      <div style="display: flex; gap: 8px;">
        <button class="btn btn-success btn-sm" onclick="window.decideTimeExtension('${r.id}', 'APPROVE', ${r.requestedMinutes})">✓ Grant +${r.requestedMinutes}m</button>
        <button class="btn btn-secondary btn-sm" onclick="window.decideTimeExtension('${r.id}', 'APPROVE', 5)">+5m Only</button>
        <button class="btn btn-danger btn-sm" onclick="window.decideTimeExtension('${r.id}', 'DENY', 0)">Decline</button>
      </div>
    </div>
  `);

  const all = [...pairCards, ...extCards];
  if (all.length === 0) {
    stack.style.display = "none";
    stack.innerHTML = "";
  } else {
    stack.style.display = "flex";
    stack.innerHTML = all.join("");
  }
}

window.approvePairingSession = async function (sessionId) {
  try {
    const res = await apiFetch(`/pairing/sessions/${sessionId}/approve`, { method: "POST" });
    if (res.ok) {
      showToast("✅ Device approved and enrolled into your controlled fleet!", "success");
      await Promise.all([fetchPendingPairings(), fetchDevices()]);
    } else {
      const err = await res.json().catch(() => ({}));
      showToast(err.error?.message || "Could not approve pairing", "alert");
    }
  } catch (_) {
    showToast("Network error approving device", "alert");
  }
};

window.rejectPairingSession = async function (sessionId) {
  try {
    await apiFetch(`/pairing/sessions/${sessionId}/reject`, { method: "POST" });
    showToast("Pairing request rejected", "info");
    await fetchPendingPairings();
  } catch (_) { }
};

window.decideTimeExtension = async function (reqId, decision, grantedMinutes) {
  try {
    const res = await apiFetch(`/requests/${reqId}/decide`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decision, grantedMinutes })
    });
    if (res.ok) {
      showToast(decision === "APPROVE" ? `✅ Granted +${grantedMinutes}m bonus time!` : "Declined time request", "success");
      await Promise.all([fetchPendingExtensionRequests(), fetchPolicies(), fetchWebsitesAnalytics(true)]);
    }
  } catch (_) { }
};

// ============================================================================
// FOCUS LOCKDOWN CONTROLLER (TIMESTAMP-ACCURATE CRASH/SLEEP RECOVERY)
// ============================================================================
window.selectFocusPreset = function (mins) {
  if (state.isFocusActive) return;
  state.selectedFocusMins = mins;
  state.focusRemainingSeconds = mins * 60;

  document.querySelectorAll(".btn-preset").forEach(btn => {
    btn.classList.toggle("active", parseInt(btn.getAttribute("data-mins"), 10) === mins);
  });
  updateTimerDigits(state.focusRemainingSeconds);
};

window.handleFocusButtonClick = async function () {
  if (state.isFocusActive) {
    await window.endFocusLockdown();
  } else {
    await startFocusLockdown(state.selectedFocusMins);
  }
};

async function startFocusLockdown(mins) {
  try {
    const res = await apiFetch("/focus/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ durationMinutes: mins, reason: "Deep Work Attention Session" })
    });
    if (res.ok) {
      const data = await res.json();
      state.activeSessionId = data.id;
      applyFocusActiveState(mins, data.remainingSeconds || mins * 60, data.endsAt);
      showToast(`🔒 Fleet Focus Lockdown Enforced (${mins}m)!`, "success");
    }
  } catch (_) {
    showToast("Network error starting focus lockdown", "alert");
  }
}

window.endFocusLockdown = async function () {
  try {
    const res = await apiFetch("/focus/end", { method: "POST" });
    if (res.ok) {
      applyFocusStandbyState();
      showToast("🔓 Fleet Focus Lockdown released", "info");
    }
  } catch (_) { }
};

async function checkActiveFocus() {
  try {
    const res = await apiFetch("/focus/active");
    if (res.ok) {
      const data = await res.json();
      if (data.active || data.isActive) {
        const s = data.session || data;
        state.activeSessionId = s.id;
        applyFocusActiveState(s.durationMinutes, s.remainingSeconds, s.endsAt);
      } else {
        applyFocusStandbyState();
      }
    }
  } catch (_) { }
}

function applyFocusActiveState(durationMins, remainingSec, endsAtIso) {
  state.isFocusActive = true;
  const rem = remainingSec !== undefined ? remainingSec : durationMins * 60;
  state.focusEndsAtMs = endsAtIso ? new Date(endsAtIso).getTime() : (Date.now() + rem * 1000);
  state.focusRemainingSeconds = Math.max(0, Math.round((state.focusEndsAtMs - Date.now()) / 1000));

  document.getElementById("focus-hero-card")?.classList.add("focus-active");
  const modeLabel = document.getElementById("focus-mode-label");
  const btnStart = document.getElementById("btn-toggle-focus");
  const btnCancel = document.getElementById("btn-cancel-focus");
  const subtext = document.getElementById("timer-subtext");

  if (modeLabel) modeLabel.textContent = "ACTIVE LOCKDOWN • FLEET DISTRACTIONS SEALED";
  if (btnStart) btnStart.style.display = "none";
  if (btnCancel) btnCancel.style.display = "flex";
  if (subtext) subtext.textContent = "REMAINING ENFORCED LOCK";

  if (state.focusTimerInterval) clearInterval(state.focusTimerInterval);
  updateTimerDigits(state.focusRemainingSeconds);
  state.focusTimerInterval = setInterval(() => {
    // Timestamp-based calculation survives laptop sleep / tab throttling!
    state.focusRemainingSeconds = Math.max(0, Math.round((state.focusEndsAtMs - Date.now()) / 1000));
    if (state.focusRemainingSeconds <= 0) {
      applyFocusStandbyState();
      showToast("🎉 Deep Work Session Completed!", "success");
      return;
    }
    updateTimerDigits(state.focusRemainingSeconds);
  }, 1000);
}

function applyFocusStandbyState() {
  state.isFocusActive = false;
  if (state.focusTimerInterval) clearInterval(state.focusTimerInterval);
  state.focusTimerInterval = null;

  document.getElementById("focus-hero-card")?.classList.remove("focus-active");
  const modeLabel = document.getElementById("focus-mode-label");
  const btnStart = document.getElementById("btn-toggle-focus");
  const btnCancel = document.getElementById("btn-cancel-focus");
  const subtext = document.getElementById("timer-subtext");

  if (modeLabel) modeLabel.textContent = "STANDBY • POLICY PROTECTION ACTIVE";
  if (btnStart) btnStart.style.display = "flex";
  if (btnCancel) btnCancel.style.display = "none";
  if (subtext) subtext.textContent = "SELECTED DURATION";

  state.focusRemainingSeconds = state.selectedFocusMins * 60;
  updateTimerDigits(state.focusRemainingSeconds);
}

function updateTimerDigits(totalSeconds) {
  const el = document.getElementById("timer-digits");
  if (!el) return;
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  el.textContent = `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

// ============================================================================
// TAB 1: LIVE WEBSITE ANALYTICS & SMART RECOMMENDATIONS
// ============================================================================
async function fetchWebsitesAnalytics(silent = false) {
  try {
    const res = await apiFetch("/analytics/websites");
    if (res.ok) {
      state.websiteAnalytics = await res.json();
      renderWebsitesTable();
    }
  } catch (err) {
    if (!silent) console.warn("Failed fetching website analytics", err);
  }
}

async function fetchRecommendations() {
  try {
    const res = await apiFetch("/analytics/recommendations");
    if (res.ok) {
      const data = await res.json();
      state.recommendations = Array.isArray(data) ? data : (data.recommendations || []);
      renderRecommendations();
    }
  } catch (_) { }
}

function renderRecommendations() {
  const strip = document.getElementById("recommendations-strip");
  if (!strip) return;
  const recs = (state.recommendations || []).slice(0, 2);
  if (recs.length === 0) {
    strip.style.display = "none";
    return;
  }
  strip.style.display = "grid";
  strip.innerHTML = recs.map(r => {
    const title = r.title || r.policyName || "Smart Attention Insight";
    const desc = r.reason || r.description || r.message || "";
    const target = r.targetValue || r.domain || "youtube.com";
    const mins = r.suggestedLimitMinutes || 30;
    return `
      <div class="rec-card">
        <div>
          <span class="kpi-badge badge-purple">💡 SMART INSIGHT</span>
          <div style="font-size: 13px; font-weight: 700; color: #fff; margin-top: 6px;">${escapeHtml(title)}</div>
          <div style="font-size: 12px; color: var(--text-secondary); margin-top: 2px;">${escapeHtml(desc)}</div>
        </div>
        <button class="btn btn-sm btn-outline" onclick="window.applySmartRec('${escapeAttr(target)}', ${mins}, '${escapeAttr(title)}')">Apply (${mins}m)</button>
      </div>
    `;
  }).join("");
}

window.applySmartRec = async function (target, mins, name) {
  const res = await apiFetch("/policies", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: name || `${target} (${mins}m Cap)`,
      limitSeconds: mins * 60,
      enforcementMode: "BLOCK",
      targets: [{ targetType: "WEBSITE", targetValue: target }]
    })
  });
  if (res.ok) {
    showToast(`Applied smart policy '${name}' across fleet!`, "success");
    fetchPolicies();
    fetchWebsitesAnalytics();
  }
};

function renderWebsitesTable() {
  const tbody = document.getElementById("websites-table-body");
  if (!tbody) return;

  const allWebsites = state.websiteAnalytics?.websites || [];
  const totalFormatted = state.websiteAnalytics?.formattedTime || "0s";

  const totalTimeEl = document.getElementById("kpi-total-web-time");
  const countBadge = document.getElementById("kpi-web-count-badge");
  const tabBadge = document.getElementById("tab-web-count");
  if (totalTimeEl) totalTimeEl.textContent = totalFormatted;
  if (countBadge) countBadge.textContent = `${allWebsites.length} Domains`;
  if (tabBadge) tabBadge.textContent = allWebsites.length;

  const distractionCount = allWebsites.filter(w => w.isDistraction || w.category.includes("Social") || w.category.includes("Entertainment")).length;
  const workCount = allWebsites.filter(w => w.category.includes("Development") || w.category.includes("Engineering") || w.category.includes("Work")).length;
  const academicCount = allWebsites.filter(w => w.category.includes("Academic") || w.category.includes("Education")).length;

  document.getElementById("chip-count-all").textContent = allWebsites.length;
  document.getElementById("chip-count-distraction").textContent = distractionCount;
  document.getElementById("chip-count-work").textContent = workCount;
  document.getElementById("chip-count-academic").textContent = academicCount;

  let filtered = allWebsites;
  if (state.currentCategoryFilter === "DISTRACTION") {
    filtered = filtered.filter(w => w.isDistraction || w.category.includes("Social") || w.category.includes("Entertainment"));
  } else if (state.currentCategoryFilter === "WORK") {
    filtered = filtered.filter(w => w.category.includes("Development") || w.category.includes("Engineering") || w.category.includes("Work"));
  } else if (state.currentCategoryFilter === "ACADEMIC") {
    filtered = filtered.filter(w => w.category.includes("Academic") || w.category.includes("Education"));
  }

  if (state.searchQuery) {
    const q = state.searchQuery.toLowerCase();
    filtered = filtered.filter(w => w.domain.toLowerCase().includes(q) || w.category.toLowerCase().includes(q));
  }

  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5" class="table-empty-row">No websites recorded yet for this filter — browse any tab or open the Companion Device to stream live usage!</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered.map(item => {
    let icon = "🌐";
    let catClass = "badge-purple";
    if (item.category.includes("Social") || item.category.includes("Entertainment")) { icon = "📺"; catClass = "badge-red"; }
    else if (item.category.includes("Development") || item.category.includes("Engineering")) { icon = "💻"; catClass = "badge-green"; }
    else if (item.category.includes("Education") || item.category.includes("Academic")) { icon = "🎓"; catClass = "badge-blue"; }

    let budgetHtml = `<span style="font-size: 12px; color: var(--text-muted);">Passive Tracking (No Cap)</span>`;
    if (item.policyName && item.limitSeconds === 0) {
      budgetHtml = `<span class="kpi-badge badge-red">STRICT 24/7 BLOCK (${escapeHtml(item.policyName)})</span>`;
    } else if (item.limitSeconds && item.limitSeconds > 0) {
      const limitMins = Math.round(item.limitSeconds / 60);
      const pct = Math.min(100, Math.round((item.totalSeconds / item.limitSeconds) * 100));
      const barColor = item.isExceeded ? "#ef4444" : (pct >= 75 ? "#f59e0b" : "#10b981");
      budgetHtml = `
        <div style="display: flex; flex-direction: column; gap: 4px;">
          <div style="display: flex; justify-content: space-between; font-size: 11px; font-family: var(--font-mono);">
            <span style="color: ${barColor}; font-weight: 700;">${item.formattedTime} / ${limitMins}m</span>
            <span style="color: var(--text-muted);">${pct}%</span>
          </div>
          <div class="kpi-progress-bar" style="height: 5px;">
            <div style="width: ${pct}%; height: 100%; background: ${barColor}; border-radius: 999px;"></div>
          </div>
          ${item.policyName ? `<span style="font-size: 10px; color: var(--text-muted);">${escapeHtml(item.policyName)}</span>` : ""}
        </div>`;
    }

    const cleanDom = String(item.domain || "").toLowerCase().replace(/^www\./, "");
    const matchingPolicies = (state.policies || []).filter(p =>
      p.isEnabled !== false &&
      (p.targets || []).some(t => String(t.targetValue || "").toLowerCase().replace(/^www\./, "") === cleanDom)
    );
    const isDomBlocked = Boolean(item.policyName) || matchingPolicies.length > 0;

    return `
      <tr>
        <td>
          <div class="domain-cell">
            <div class="domain-icon" style="background: rgba(255,255,255,0.04);">${icon}</div>
            <div class="domain-meta">
              <span class="domain-name">${escapeHtml(item.domain)}</span>
              <span class="domain-session-count">${item.totalSeconds}s foreground attention</span>
            </div>
          </div>
        </td>
        <td><span class="kpi-badge ${catClass}">${escapeHtml(item.category)}</span></td>
        <td><span class="time-cell-val">${item.formattedTime}</span></td>
        <td>${budgetHtml}</td>
        <td style="text-align: right;">
          <div style="display: inline-flex; gap: 6px;">
            <button class="btn btn-xs btn-outline" onclick="window.instantDomainPolicy('${escapeAttr(item.domain)}', 30)">Cap 30m</button>
            ${isDomBlocked
        ? `<button class="btn btn-xs btn-outline-success" onclick="window.unblockDomainPolicy('${escapeAttr(item.domain)}')">🔓 Unblock</button>`
        : `<button class="btn btn-xs btn-danger" onclick="window.instantDomainPolicy('${escapeAttr(item.domain)}', 0)">Block</button>`
      }
          </div>
        </td>
      </tr>`;
  }).join("");
}

window.unblockDomainPolicy = async function (domain) {
  const cleanDom = String(domain || "").toLowerCase().replace(/^www\./, "");
  await fetchPolicies();
  const matches = (state.policies || []).filter(p =>
    (p.targets || []).some(t => String(t.targetValue || "").toLowerCase().replace(/^www\./, "") === cleanDom)
  );
  if (matches.length === 0) {
    showToast(`No active block policy found for ${domain}`, "info");
    return;
  }
  await Promise.all(matches.map(p => apiFetch(`/policies/${p.id}`, { method: "DELETE" })));
  await Promise.all([fetchPolicies(), fetchWebsitesAnalytics(true)]);
  showToast(`🔓 Unblocked ${domain} across all browsers & devices!`, "success");
};

window.instantDomainPolicy = async function (domain, minutes) {
  const cleanDom = String(domain || "").toLowerCase().replace(/^www\./, "");
  const existing = (state.policies || []).filter(p =>
    (p.targets || []).length === 1 &&
    String(p.targets[0].targetValue || "").toLowerCase().replace(/^www\./, "") === cleanDom
  );
  for (const oldPol of existing) {
    await apiFetch(`/policies/${oldPol.id}`, { method: "DELETE" });
  }
  const name = minutes === 0 ? `Block ${domain}` : `${domain} (${minutes}m Cap)`;
  const res = await apiFetch("/policies", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name,
      limitSeconds: minutes * 60,
      enforcementMode: "BLOCK",
      targets: [{ targetType: "WEBSITE", targetValue: domain }]
    })
  });
  if (res.ok) {
    showToast(`${name} enforced across all devices!`, "success");
    fetchPolicies();
    fetchWebsitesAnalytics();
  }
};

window.applyCategoryFilter = function (filter) {
  state.currentCategoryFilter = filter;
  document.querySelectorAll(".filter-chip").forEach(c => c.classList.remove("active"));
  document.getElementById(`fchip-${filter}`)?.classList.add("active");
  renderWebsitesTable();
};

window.handleWebsiteSearch = function (val) {
  state.searchQuery = val.trim();
  renderWebsitesTable();
};

// ============================================================================
// DAILY KPI & ATTENTION SCORE
// ============================================================================
async function fetchDailyAnalytics(silent = false) {
  try {
    const res = await apiFetch("/analytics/daily");
    if (res.ok) {
      state.dailyAnalytics = await res.json();
      renderKPICards();
    }
  } catch (err) {
    if (!silent) console.warn("Failed fetching daily analytics", err);
  }
}

function renderKPICards() {
  const d = state.dailyAnalytics;
  if (!d) return;

  document.getElementById("kpi-distraction-used").textContent = `${d.budgetUsedMinutes || 0}m`;
  document.getElementById("kpi-budget-total").textContent = `/ ${d.budgetTotalMinutes || 30} min cap`;

  const pct = d.budgetTotalMinutes > 0 ? Math.min(100, Math.round((d.budgetUsedMinutes / d.budgetTotalMinutes) * 100)) : 0;
  const budgetFill = document.getElementById("kpi-budget-fill");
  if (budgetFill) {
    budgetFill.style.width = `${pct}%`;
    budgetFill.style.background = pct >= 90 ? "#ef4444" : (pct >= 70 ? "#f59e0b" : "#06b6d4");
  }

  if (d.attentionScore) {
    const scoreVal = document.getElementById("kpi-score-val");
    const scoreRating = document.getElementById("kpi-score-rating");
    if (scoreVal) scoreVal.innerHTML = `${d.attentionScore.overallScore}<span class="score-denom">/100</span>`;
    if (scoreRating) {
      scoreRating.textContent = d.attentionScore.rating || "HEALTHY";
      scoreRating.className = d.attentionScore.overallScore >= 80
        ? "kpi-badge badge-green"
        : (d.attentionScore.overallScore >= 60 ? "kpi-badge badge-purple" : "kpi-badge badge-red");
    }
  }

  renderDeviceScreenTimesGrid(d.deviceScreenTimes || []);
}

function renderAppIconHtml(app, sizePx = 38) {
  const rawIcon = typeof app?.icon === "string" ? app.icon.trim() : "";
  const label = String(app?.name || app?.appName || app?.target || "A");
  const initial = escapeHtml(label.charAt(0).toUpperCase() || "A");
  if (rawIcon.startsWith("data:image/")) {
    return `<img class="app-icon-img" style="width:${sizePx}px;height:${sizePx}px;" src="${escapeAttr(rawIcon)}" alt="${escapeAttr(label)}" />`;
  }
  return `<div class="app-icon-fallback" style="width:${sizePx}px;height:${sizePx}px;">${initial}</div>`;
}

function formatDurationCompact(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  if (s >= 3600) {
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    return `${h}h ${m}m`;
  }
  if (s >= 60) return `${Math.floor(s / 60)}m`;
  return `${s}s`;
}

function renderDeviceScreenTimesGrid(deviceList) {
  const grid = document.getElementById("device-screentime-grid");
  const totalBadge = document.getElementById("total-fleet-screentime-badge");
  if (!grid) return;

  const list = Array.isArray(deviceList) ? deviceList : [];
  const fleetTotalSec = list.reduce((acc, d) => acc + (Number(d.screenOnSeconds) || 0), 0);
  if (totalBadge) totalBadge.textContent = `Fleet Screen On: ${formatDurationCompact(fleetTotalSec)}`;

  if (list.length === 0) {
    grid.innerHTML = `<div class="table-empty-row">No device activity recorded today yet.</div>`;
    return;
  }

  grid.innerHTML = list.map(dev => {
    const platIcon = dev.platform?.includes("EXTENSION") || dev.platform === "BROWSER" ? "🌐" : (dev.platform === "ANDROID" ? "📱" : "💻");
    const online = dev.status === "ACTIVE" || dev.status === "ONLINE";
    const apps = Array.isArray(dev.topApps) ? dev.topApps.slice(0, 4) : [];
    const safeId = escapeAttr(dev.deviceId || "");

    return `
      <div class="screentime-device-card">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
          <div style="min-width:0;">
            <div style="font-size:14px;font-weight:700;color:var(--text-main);">${platIcon} ${escapeHtml(dev.deviceName || "Device")}</div>
            <div style="font-size:11px;color:var(--text-muted);">${escapeHtml(dev.platform || "DEVICE")} • Active: ${escapeHtml(dev.activeTarget || "Standby")}</div>
          </div>
          <div style="text-align:right;flex-shrink:0;">
            <div style="font-size:16px;font-weight:800;color:var(--accent-cyan);font-family:var(--font-mono);">${escapeHtml(dev.screenOnFormatted || "0s")}</div>
            <span class="kpi-badge ${online ? "badge-green" : "badge-yellow"}" style="font-size:10px;">${online ? "LIVE" : "IDLE"}</span>
          </div>
        </div>
        ${apps.length > 0 ? `
          <div style="display:flex;flex-direction:column;gap:6px;">
            ${apps.map(a => {
              const title = a.name || a.appName || a.targetValue || "App";
              const sec = a.usedSeconds ?? a.totalSeconds ?? 0;
              return `
              <div class="screentime-app-row">
                <div style="display:flex;align-items:center;gap:8px;min-width:0;">
                  ${renderAppIconHtml({ name: title, icon: a.icon }, 24)}
                  <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--text-main);">${escapeHtml(title)}</span>
                </div>
                <span style="font-family:var(--font-mono);color:var(--text-secondary);flex-shrink:0;">${escapeHtml(a.formattedTime || formatDurationCompact(sec))}</span>
              </div>`;
            }).join("")}
          </div>
        ` : `<div style="font-size:12px;color:var(--text-muted);">No app screen time recorded yet today.</div>`}
        ${safeId ? `<button class="btn btn-xs btn-outline" style="margin-top:auto;" onclick="window.inspectDeviceApps('${safeId}')">Manage Apps & Shield</button>` : ""}
      </div>
    `;
  }).join("");
}

// ============================================================================
// TAB 2: CONTROL OTHER APPS (HOST MAC + PAIRED ANDROID / REMOTE DEVICES)
// ============================================================================
function renderAppsDeviceSelector() {
  const box = document.getElementById("apps-device-selector");
  const hostToolbar = document.getElementById("host-quick-launch-group");
  const remoteToolbar = document.getElementById("paired-device-control-group");
  const nameInput = document.getElementById("block-app-name-input");
  const isRemote = Boolean(state.selectedAppDeviceId && state.selectedAppDeviceId !== "LOCAL");

  if (hostToolbar) hostToolbar.style.display = isRemote ? "none" : "block";
  if (remoteToolbar) {
    if (isRemote) {
      const dev = (state.devices || []).find(d => d.id === state.selectedAppDeviceId);
      const safeId = escapeAttr(state.selectedAppDeviceId);
      const safeName = escapeAttr(dev?.deviceName || state.selectedDeviceAppsPayload?.deviceName || "Paired Device");
      remoteToolbar.style.display = "block";
      remoteToolbar.innerHTML = `
        <span class="form-label">Remote Actions for ${escapeHtml(dev?.deviceName || "Paired Device")}:</span>
        <div style="display: flex; gap: 8px; flex-wrap: wrap; margin-top: 6px; align-items: center;">
          <button class="btn btn-sm btn-danger" onclick="window.dispatchDeviceCommand('${safeId}', 'LOCKDOWN_DEVICE')">🚨 Lockdown Device</button>
          <button class="btn btn-sm btn-outline-success" onclick="window.dispatchDeviceCommand('${safeId}', 'UNLOCK_DEVICE')">🔓 Unlock</button>
          <button class="btn btn-sm btn-secondary" onclick="window.openRemoteCommandModal('${safeId}', '${safeName}')">💬 Nudge / Push URL</button>
          <input id="paired-web-quota-domain" type="text" class="form-input" placeholder="Website (e.g. youtube.com)" style="max-width: 190px; padding: 6px 10px; font-size: 12px;" />
          <input id="paired-web-quota-mins" type="number" min="0" max="720" value="5" class="form-input" title="Allowed minutes/day (0 = block forever)" style="width: 72px; padding: 6px 8px; font-size: 12px;" />
          <button class="btn btn-sm btn-primary" onclick="window.applyPairedDeviceWebsiteQuota('${safeId}')">⏳ Allow Site Nm/d</button>
        </div>
      `;
    } else {
      remoteToolbar.style.display = "none";
      remoteToolbar.innerHTML = "";
    }
  }
  if (nameInput) {
    nameInput.placeholder = isRemote
      ? "e.g. YouTube, Instagram, com.google.android.youtube"
      : "e.g. Discord, Spotify, Steam, Messages";
  }

  if (!box) return;
  const hostBtn = `
    <button class="filter-chip ${state.selectedAppDeviceId === "LOCAL" ? "active" : ""}" onclick="window.selectAppDevice('LOCAL')">
      <span class="chip-dot green"></span>
      <span>💻 This Mac (Host)</span>
    </button>`;
  const remoteDevices = (state.devices || []).filter(d => d.role !== "OWNER" || d.platform !== "MACOS");
  const devBtns = remoteDevices.map(d => {
    const icon = d.platform?.includes("EXTENSION") || d.platform === "BROWSER" ? "🌐" : (d.platform === "ANDROID" ? "📱" : "💻");
    const online = d.status === "ACTIVE" || d.status === "ONLINE";
    const active = state.selectedAppDeviceId === d.id;
    const usingHint = d.activeTarget ? ` • ${escapeHtml(d.activeTarget)}` : "";
    return `
      <button class="filter-chip ${active ? "active" : ""}" onclick="window.selectAppDevice('${escapeAttr(d.id)}')">
        <span class="chip-dot ${online ? "green" : "red"}"></span>
        <span>${icon} ${escapeHtml(d.deviceName || d.platform)}${usingHint}</span>
      </button>`;
  }).join("");
  box.innerHTML = hostBtn + devBtns;
}

window.handleAppsSearch = function (val) {
  state.appsSearchQuery = (val || "").trim().toLowerCase();
  renderRunningAppsGrid();
};

window.applyAppsCategoryFilter = function (cat) {
  state.appsCategoryFilter = cat || "ALL";
  document.querySelectorAll("#apps-category-filters .filter-chip").forEach(btn => {
    btn.classList.toggle("active", btn.getAttribute("data-appcat") === state.appsCategoryFilter);
  });
  renderRunningAppsGrid();
};

function matchesAppFilters(app, q, cat) {
  if (cat && cat !== "ALL") {
    if (cat === "BLOCKED") {
      if (!app.isBlocked && !app.policyId) return false;
    } else if (cat === "System") {
      const c = String(app.category || "").toLowerCase();
      if (!app.isSystemApp && !app.isProtected && !c.includes("system") && !c.includes("ide")) return false;
    } else {
      const c = String(app.category || "").toLowerCase();
      if (!c.includes(cat.toLowerCase())) return false;
    }
  }
  if (!q) return true;
  return (app.name || "").toLowerCase().includes(q)
    || (app.target || "").toLowerCase().includes(q)
    || (app.category || "").toLowerCase().includes(q);
}

window.selectAppDevice = async function (deviceId) {
  state.selectedAppDeviceId = deviceId || "LOCAL";
  renderAppsDeviceSelector();
  await window.refreshSelectedDeviceApps(false);
};

window.inspectDeviceApps = async function (deviceId) {
  window.switchTab("apps");
  await window.selectAppDevice(deviceId);
};

window.refreshSelectedDeviceApps = async function (silent = false) {
  if (state.selectedAppDeviceId && state.selectedAppDeviceId !== "LOCAL") {
    await fetchPairedDeviceApps(state.selectedAppDeviceId, silent);
  } else {
    await fetchRunningApps(silent);
  }
};

async function fetchPairedDeviceApps(deviceId, silent = false) {
  try {
    const res = await apiFetch(`/devices/${deviceId}/apps`);
    if (res.ok) {
      state.selectedDeviceAppsPayload = await res.json();
      renderRunningAppsGrid();
    } else if (!silent) {
      showToast("Could not fetch apps for paired device", "alert");
    }
  } catch (e) {
    if (!silent) console.warn("Failed fetching paired device apps", e);
  }
}

async function fetchRunningApps(silent = false) {
  try {
    const res = await apiFetch("/apps/running");
    if (res.ok) {
      const data = await res.json();
      state.runningApps = data.apps || [];
      state.frontmostApp = data.frontmostApp || "";
      if (state.selectedAppDeviceId === "LOCAL") {
        renderRunningAppsGrid();
      }
    }
  } catch (e) {
    if (!silent) console.warn("Failed fetching running apps", e);
  }
}
window.fetchRunningApps = fetchRunningApps;

function renderRunningAppsGrid() {
  const grid = document.getElementById("running-apps-grid");
  const badge = document.getElementById("tab-apps-count");
  const screenOnPill = document.getElementById("apps-screentime-pill");
  renderAppsDeviceSelector();
  if (!grid) return;

  const q = state.appsSearchQuery || "";
  const cat = state.appsCategoryFilter || "ALL";

  // Paired Remote Device Mode (Android Phone, Extension, Companion)
  if (state.selectedAppDeviceId && state.selectedAppDeviceId !== "LOCAL") {
    const data = state.selectedDeviceAppsPayload;
    const devMeta = (state.devices || []).find(d => d.id === state.selectedAppDeviceId);
    if (screenOnPill) {
      const sec = devMeta?.screenOnSeconds ?? data?.screenOnSeconds ?? 0;
      const fmt = devMeta?.screenOnFormatted || formatDurationCompact(sec);
      screenOnPill.style.display = "inline-flex";
      screenOnPill.textContent = `Screen On: ${fmt}`;
    }

    const allApps = data?.apps || [];
    const filtered = allApps.filter(a => matchesAppFilters(a, q, cat));
    if (badge) badge.textContent = allApps.length;

    if (allApps.length === 0) {
      grid.innerHTML = `<div class="table-empty-row">Waiting for <strong>${escapeHtml(data?.deviceName || "paired device")}</strong> to sync installed apps & activity (press <strong>↻ Refresh Apps</strong> to wake & sync via push).</div>`;
      return;
    }
    if (filtered.length === 0) {
      grid.innerHTML = `<div class="table-empty-row">No apps on ${escapeHtml(data?.deviceName || "device")} match the current filter.</div>`;
      return;
    }

    const devId = escapeAttr(state.selectedAppDeviceId);
    grid.innerHTML = filtered.map(app => {
      const safeTarget = escapeAttr(app.target);
      const safeName = escapeAttr(app.name);
      const safeType = escapeAttr(app.targetType || "APP");
      const isSystem = Boolean(app.isSystemApp);
      let badgeHtml = `<span class="kpi-badge badge-blue">INSTALLED</span>`;
      const nowMs = Date.now();
      const isTimed = app.expiresAtMs && app.expiresAtMs > nowMs;
      if (app.isBlocked && isTimed) {
        const minsLeft = Math.max(1, Math.ceil((app.expiresAtMs - nowMs) / 60000));
        badgeHtml = `<span class="kpi-badge badge-red">⏱ TIMER • ${minsLeft}m LEFT</span>`;
      } else if (app.isBlocked) {
        badgeHtml = `<span class="kpi-badge badge-red">${app.limitSeconds > 0 ? `CAP ${Math.round(app.limitSeconds / 60)}m REACHED` : "🔒 BLOCKED FOREVER"}</span>`;
      } else if (app.limitSeconds > 0) {
        badgeHtml = `<span class="kpi-badge badge-yellow">⏳ ALLOW ${Math.max(1, Math.round(app.limitSeconds / 60))}m/DAY</span>`;
      } else if (app.isForeground) {
        badgeHtml = `<span class="kpi-badge badge-green">● USING NOW</span>`;
      } else if (isSystem) {
        badgeHtml = `<span class="kpi-badge badge-purple">🔐 SYSTEM</span>`;
      }

      const timeStr = formatDurationCompact(app.usedSeconds || 0);

      const ruleText = app.policyName
        ? (isTimed
          ? `Server Timer: ${escapeHtml(app.policyName)} (${Math.max(1, Math.ceil((app.expiresAtMs - nowMs) / 60000))}m left)`
          : `Policy: ${escapeHtml(app.policyName)} (${app.limitSeconds === 0 ? "Indefinite Block" : Math.round(app.limitSeconds / 60) + "m/day"})`)
        : "";

      return `
        <div class="app-control-card ${app.isBlocked ? "app-card-blocked" : ""}">
          <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 10px;">
            <div style="display: flex; align-items: center; gap: 10px; min-width: 0;">
              ${renderAppIconHtml(app, 38)}
              <div style="min-width: 0;">
                <div style="font-size: 14px; font-weight: 700; color: var(--text-main); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtml(app.name)}</div>
                <div style="font-size: 11px; color: var(--text-muted); font-family: var(--font-mono); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtml(app.target)}</div>
                <div style="font-size: 11px; color: var(--text-secondary); margin-top: 2px;">${escapeHtml(app.category || "Device App")} • Today: <strong style="color: var(--accent-cyan);">${timeStr}</strong></div>
              </div>
            </div>
            ${badgeHtml}
          </div>

          ${ruleText ? `<div style="font-size: 11px; color: #fca5a5; font-family: var(--font-mono);">${ruleText}</div>` : ""}

          <div style="display: flex; gap: 6px; flex-wrap: wrap; margin-top: auto; padding-top: 6px; border-top: 1px solid var(--border-subtle);">
            ${app.isBlocked || app.policyId
          ? `<button class="btn btn-xs btn-outline-success" onclick="window.unblockPairedDeviceApp('${devId}', '${safeTarget}', '${safeName}')">🔓 Unlock</button>
             <button class="btn btn-xs btn-outline" onclick="window.promptPairedDeviceDailyCap('${devId}', '${safeTarget}', '${safeName}', '${safeType}', ${isSystem})">⏳ Change Cap</button>`
          : `<button class="btn btn-xs btn-primary" onclick="window.blockPairedDeviceApp('${devId}', '${safeTarget}', '${safeName}', '${safeType}', 300, 0, ${isSystem})">⏳ Allow 5m/d</button>
             <button class="btn btn-xs btn-outline" onclick="window.promptPairedDeviceDailyCap('${devId}', '${safeTarget}', '${safeName}', '${safeType}', ${isSystem})">⏳ Custom Cap</button>
             <button class="btn btn-xs btn-danger" onclick="window.blockPairedDeviceApp('${devId}', '${safeTarget}', '${safeName}', '${safeType}', 0, 0, ${isSystem})">🚫 Block Forever</button>
             <button class="btn btn-xs btn-secondary" onclick="window.promptPairedDeviceTimer('${devId}', '${safeTarget}', '${safeName}', '${safeType}', ${isSystem})">⏱ Block Timer</button>`
        }
          </div>
        </div>
      `;
    }).join("");
    return;
  }

  // Local Host Mac Apps Mode
  if (screenOnPill) {
    const hostDev = (state.devices || []).find(d => d.role === "OWNER" && d.platform === "MACOS");
    if (hostDev) {
      screenOnPill.style.display = "inline-flex";
      screenOnPill.textContent = `Mac Active: ${hostDev.screenOnFormatted || formatDurationCompact(hostDev.screenOnSeconds || 0)}`;
    } else {
      screenOnPill.style.display = "none";
    }
  }
  const hostList = (state.runningApps || []).filter(a => matchesAppFilters(a, q, cat));
  if (badge) badge.textContent = state.runningApps.length;

  if (hostList.length === 0) {
    grid.innerHTML = `<div class="table-empty-row">No matching desktop applications detected.</div>`;
    return;
  }

  grid.innerHTML = hostList.map(app => {
    const safeName = escapeAttr(app.name);
    let badgeHtml = `<span class="kpi-badge badge-blue">RUNNING</span>`;
    if (app.isBlocked) badgeHtml = `<span class="kpi-badge badge-red">🛡️ SHIELDED</span>`;
    else if (app.isFrontmost) badgeHtml = `<span class="kpi-badge badge-green">● FRONTMOST</span>`;
    else if (app.isProtected) badgeHtml = `<span class="kpi-badge badge-purple">CORE PROTECTED</span>`;

    return `
      <div class="app-control-card ${app.isBlocked ? "app-card-blocked" : ""}">
        <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 10px;">
          <div style="display: flex; align-items: center; gap: 10px; min-width: 0;">
            ${renderAppIconHtml(app, 38)}
            <div style="min-width: 0;">
              <div style="font-size: 14px; font-weight: 700; color: var(--text-main);">${escapeHtml(app.name)}</div>
              <div style="font-size: 11px; color: var(--text-muted);">${escapeHtml(app.category)} • Active today: <strong style="font-family: var(--font-mono); color: var(--accent-cyan);">${app.formattedTime}</strong></div>
            </div>
          </div>
          ${badgeHtml}
        </div>

        ${app.policyName ? `<div style="font-size: 11px; color: #fca5a5; font-family: var(--font-mono);">Policy: ${escapeHtml(app.policyName)} (${app.limitSeconds === 0 ? "24/7 Block" : Math.round(app.limitSeconds / 60) + "m/day"})</div>` : ""}

        <div style="display: flex; gap: 6px; flex-wrap: wrap; margin-top: auto; padding-top: 6px; border-top: 1px solid var(--border-subtle);">
          ${app.isProtected ? `
            <span style="font-size: 11px; color: var(--text-muted);">Protected IDE / System Process</span>
          ` : `
            ${app.category && app.category.includes("(Stopped)")
        ? `<button class="btn btn-xs btn-secondary" onclick="window.controlAppAction('${safeName}', 'LAUNCH_APP')">▶ Launch</button>`
        : `<button class="btn btn-xs btn-secondary" onclick="window.controlAppAction('${safeName}', 'HIDE_APP')">Hide Window</button>
           <button class="btn btn-xs btn-outline" onclick="window.controlAppAction('${safeName}', 'UNHIDE_APP')">Unhide</button>
           <button class="btn btn-xs btn-danger" onclick="window.controlAppAction('${safeName}', 'QUIT_APP')">Quit App</button>`
      }
            ${(app.policyId || (app.category && app.category.includes("(Stopped)")))
        ? `<button class="btn btn-xs btn-outline-success" onclick="window.unblockAppPolicy('${app.policyId || ""}', '${safeName}')">🔓 Unblock</button>`
        : `<button class="btn btn-xs btn-outline" onclick="window.createAppShieldPolicy('${safeName}', 0)">Shield 24/7</button>`
      }
          `}
        </div>
      </div>
    `;
  }).join("");
}

window.controlAppAction = async function (appName, action) {
  try {
    const res = await apiFetch("/apps/control", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ appName, action })
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      showToast(`✓ ${data.details || action}`, "success");
      setTimeout(() => fetchRunningApps(true), 600);
    } else {
      showToast(data.error || "App control failed", "alert");
    }
  } catch (_) {
    showToast("Error controlling application", "alert");
  }
};

window.launchHostApp = async function (appName) {
  await window.controlAppAction(appName, "LAUNCH_APP");
};

window.openHostUrl = async function (url) {
  const res = await apiFetch("/apps/control", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "OPEN_URL", url })
  });
  if (res.ok) showToast(`Opened ${url}`, "success");
};

window.controlHostSystem = async function (action) {
  const res = await apiFetch("/apps/control", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action })
  });
  if (res.ok) {
    const d = await res.json();
    showToast(`✓ ${d.details}`, "success");
  }
};

window.sendDesktopTestAlert = async function () {
  const msg = prompt("Message to display as a native macOS FocusGuard Notification:", "Deep Focus active — stay on track!");
  if (!msg) return;
  const res = await apiFetch("/apps/control", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "NOTIFY", message: msg })
  });
  if (res.ok) showToast("Displayed native desktop notification!", "success");
};

window.unblockAppPolicy = async function (policyId, appName) {
  await apiFetch("/apps/control", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ appName, action: "UNBLOCK_APP" })
  });
  if (policyId) {
    await apiFetch(`/policies/${policyId}`, { method: "DELETE" }).catch(() => { });
  }
  await Promise.all([fetchPolicies(), fetchWebsitesAnalytics(true), fetchRunningApps(true)]);
  showToast(`🔓 Unblocked & restored '${appName}'`, "success");
};

window.createAppShieldPolicy = async function (appName, minutes) {
  const name = minutes === 0 ? `Shield App: ${appName}` : `App Cap: ${appName} (${minutes}m)`;
  const res = await apiFetch("/policies", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name,
      limitSeconds: minutes * 60,
      enforcementMode: "BLOCK",
      targets: [{ targetType: "APP", targetValue: appName }]
    })
  });
  if (res.ok) {
    showToast(`🛡️ App Shield active for '${appName}'!`, "success");
    if (minutes === 0) {
      await window.controlAppAction(appName, "HIDE_APP");
    }
    fetchPolicies();
    fetchRunningApps();
  }
};

window.blockPairedDeviceApp = async function (deviceId, targetValue, appName, targetType = "APP", limitSeconds = 0, durationMinutes = 0, isSystemApp = false) {
  let lockSystemApps = false;
  if (isSystemApp) {
    const ok = confirm(
      `⚠️ "${appName || targetValue}" is a core Android System app.\n\nLocking it requires DUAL AUTHORIZATION:\n1. You confirm here on Server\n2. Device Settings -> "Allow Server to Lock System Apps" must be enabled.\n\nAuthorize locking this system app?`
    );
    if (!ok) return;
    lockSystemApps = true;
  }
  const res = await apiFetch(`/devices/${deviceId}/apps/block`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ targetValue, targetType, appName, limitSeconds, durationMinutes, lockSystemApps })
  });
  if (res.ok) {
    const modeLabel = durationMinutes > 0 ? `Blocked '${appName || targetValue}' for ${durationMinutes}m` : (limitSeconds === 0 ? `Blocked '${appName || targetValue}' indefinitely` : `Capped '${appName || targetValue}'`);
    showToast(`🛡️ ${modeLabel} (device notified)!`, "success");
    await Promise.all([fetchPairedDeviceApps(deviceId, true), fetchPolicies(), fetchDevices(true)]);
  } else {
    const err = await res.json().catch(() => ({}));
    showToast(err.error || "Failed blocking app/website on paired device", "alert");
  }
};

window.promptPairedDeviceTimer = async function (deviceId, targetValue, appName, targetType = "APP", isSystemApp = false) {
  const raw = prompt(`Block '${appName || targetValue}' for how many minutes?`, "30");
  if (!raw) return;
  const mins = parseInt(raw.trim(), 10);
  if (!Number.isFinite(mins) || mins < 1 || mins > 720) {
    showToast("Enter between 1 and 720 minutes", "alert");
    return;
  }
  await window.blockPairedDeviceApp(deviceId, targetValue, appName, targetType, 0, mins, isSystemApp);
};

window.promptPairedDeviceDailyCap = async function (deviceId, targetValue, appName, targetType = "APP", isSystemApp = false) {
  const raw = prompt(`Allow '${appName || targetValue}' for how many minutes per day on this device?`, "5");
  if (!raw) return;
  const mins = parseInt(raw.trim(), 10);
  if (!Number.isFinite(mins) || mins < 1 || mins > 720) {
    showToast("Enter between 1 and 720 minutes/day", "alert");
    return;
  }
  await window.blockPairedDeviceApp(deviceId, targetValue, appName, targetType, mins * 60, 0, isSystemApp);
};

window.applyPairedDeviceWebsiteQuota = async function (deviceId) {
  const domEl = document.getElementById("paired-web-quota-domain");
  const minEl = document.getElementById("paired-web-quota-mins");
  const domain = (domEl?.value || "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0];
  if (!domain || !domain.includes(".")) {
    showToast("Enter a valid website domain (e.g. youtube.com, instagram.com)", "alert");
    return;
  }
  const mins = Math.max(0, Math.min(720, parseInt((minEl?.value || "5"), 10) || 0));
  await window.blockPairedDeviceApp(deviceId, domain, domain, "WEBSITE", mins * 60, 0, false);
  if (domEl) domEl.value = "";
};

window.unblockPairedDeviceApp = async function (deviceId, targetValue, appName) {
  const res = await apiFetch(`/devices/${deviceId}/apps/unblock`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ targetValue, appName })
  });
  if (res.ok) {
    showToast(`🔓 Unlocked '${appName || targetValue}' (device notified)!`, "success");
    await Promise.all([fetchPairedDeviceApps(deviceId, true), fetchPolicies(), fetchDevices(true)]);
  } else {
    showToast("Failed unlocking target on paired device", "alert");
  }
};

function inferTargetTypeForDevice(rawTarget, device) {
  const v = (rawTarget || "").trim().toLowerCase();
  const isExt = device && (device.platform?.includes("EXTENSION") || device.platform === "BROWSER");
  if (isExt) return "WEBSITE";
  const looksPkg = v.startsWith("com.") || v.startsWith("org.") || v.startsWith("net.") || v.startsWith("app.");
  if (!looksPkg && v.includes(".") && !v.includes(" ")) return "WEBSITE";
  return "APP";
}

window.blockAppByNameInput = async function (durationMinutes) {
  const input = document.getElementById("block-app-name-input");
  const val = input.value.trim();
  if (!val) {
    showToast("Enter an app or website (e.g. YouTube, youtube.com, Instagram)", "alert");
    return;
  }
  if (state.selectedAppDeviceId && state.selectedAppDeviceId !== "LOCAL") {
    const dev = (state.devices || []).find(d => d.id === state.selectedAppDeviceId);
    const tType = inferTargetTypeForDevice(val, dev);
    await window.blockPairedDeviceApp(state.selectedAppDeviceId, val, val, tType, 0, durationMinutes || 0);
  } else {
    await window.createAppShieldPolicy(val, durationMinutes || 0);
  }
  input.value = "";
};

window.blockAppByNameTimer = async function () {
  const minInput = document.getElementById("block-timer-minutes-input");
  const mins = Math.max(1, Math.min(720, parseInt((minInput?.value || "30"), 10) || 30));
  await window.blockAppByNameInput(mins);
};

// ============================================================================
// TAB 3: CONTROL OTHER DEVICES (REMOTE FLEET COMMAND CONSOLE)
// ============================================================================
async function fetchDevices(silent = false) {
  try {
    const res = await apiFetch("/devices");
    if (res.ok) {
      state.devices = await res.json();
      renderDevicesGrid();
      renderAppsDeviceSelector();
      populatePolicyDeviceScopeSelect();
    }
  } catch (e) {
    if (!silent) console.warn("Failed fetching devices", e);
  }
}

function populatePolicyDeviceScopeSelect() {
  const sel = document.getElementById("new-policy-device-scope");
  if (!sel) return;
  const current = sel.value;
  sel.innerHTML = `<option value="ALL">All Enrolled Fleet Devices (${state.devices.length})</option>` +
    (state.devices || []).map(d => `<option value="${d.id}">Only: ${escapeHtml(d.deviceName)} (${escapeHtml(d.platform)})</option>`).join("");
  if (current) sel.value = current;
}

function formatRelativeTime(iso) {
  if (!iso) return "Live";
  const sec = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (sec < 15) return "Just now (Live)";
  if (sec < 60) return `${sec}s ago`;
  if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
  return `${Math.floor(sec / 3600)}h ago`;
}

function renderDevicesGrid() {
  const container = document.getElementById("devices-grid-container");
  const countEl = document.getElementById("kpi-devices-count");
  const onlineBadge = document.getElementById("kpi-devices-online-badge");
  const tabBadge = document.getElementById("tab-devices-badge");
  const headerFleetText = document.getElementById("fleet-status-text");

  const list = state.devices || [];
  const onlineCount = list.filter(d => d.status === "ACTIVE" || d.status === "ONLINE").length;

  if (countEl) countEl.textContent = list.length;
  if (tabBadge) tabBadge.textContent = list.length;
  if (onlineBadge) onlineBadge.textContent = `${onlineCount} Online`;
  if (headerFleetText) headerFleetText.textContent = `Fleet Protected • ${onlineCount}/${list.length} Nodes Active`;

  if (!container) return;
  if (list.length === 0) {
    container.innerHTML = `<div class="table-empty-row">No devices enrolled yet. Click <strong>Pair New Device</strong> or <strong>Open Companion Device</strong> to connect!</div>`;
    return;
  }

  container.innerHTML = list.map(dev => {
    const isOnline = dev.status === "ACTIVE" || dev.status === "ONLINE";
    const isRemoteMode = dev.healthMetadata?.connectionMode === "REMOTE_FALLBACK";
    const connBadge = isOnline
      ? (isRemoteMode ? `<span class="kpi-badge badge-purple" style="font-size:10px;">CELLULAR / REMOTE</span>` : `<span class="kpi-badge badge-cyan" style="font-size:10px;">WIFI PRIMARY</span>`)
      : "";
    const isLocked = dev.protectionState === "LOCKED";
    const safeId = escapeAttr(dev.id);
    const safeName = escapeAttr(dev.deviceName || "Device");

    return `
      <div class="device-card" style="${isLocked ? "border-color: rgba(239, 68, 68, 0.5); background: rgba(239, 68, 68, 0.05);" : ""}">
        <div class="device-card-header">
          <div class="device-title-row">
            <div class="device-icon-box" style="${isLocked ? "background: rgba(239, 68, 68, 0.18); color: #f87171;" : ""}">
              ${dev.platform?.includes("EXTENSION") || dev.platform === "BROWSER" ? "🌐" : (dev.platform === "ANDROID" ? "📱" : "💻")}
            </div>
            <div>
              <div class="device-name">${escapeHtml(dev.deviceName || "FocusGuard Node")}</div>
              <div class="device-platform">${escapeHtml(dev.platform)} • <span style="color: var(--accent-cyan);">${escapeHtml(dev.groupName || dev.role || "Managed")}</span> ${connBadge}</div>
            </div>
          </div>
          ${isLocked
        ? `<span class="kpi-badge badge-red">🔒 LOCKED</span>`
        : `<span class="kpi-badge ${isOnline ? "badge-green" : "badge-yellow"}">${isOnline ? "● ONLINE" : "IDLE"}</span>`
      }
        </div>

        <div class="device-keys-box">
          <div>Using Now: <strong style="color: #fff;">${escapeHtml(dev.activeTarget || "Standby / Protected")}</strong></div>
          <div>Screen On Today: <strong style="color: var(--accent-cyan); font-family: var(--font-mono);">${escapeHtml(dev.screenOnFormatted || formatDurationCompact(dev.screenOnSeconds || 0))}</strong> • System Lock: <strong style="color: ${dev.systemLockAuthorized ? "#fca5a5" : "#a7f3d0"};">${dev.systemLockAuthorized ? "Dual-Auth Ready" : "Protected"}</strong></div>
          <div>State: <strong style="color: ${isLocked ? "#f87171" : "var(--accent-emerald)"};">${escapeHtml(dev.protectionState || "PROTECTED")}</strong> • Policy v${dev.policyVersion || 1}${(dev.healthMetadata?.installedApps?.length) ? ` • ${dev.healthMetadata.installedApps.length} apps` : ""}</div>
        </div>

        <div style="display: flex; gap: 6px; flex-wrap: wrap;">
          <button class="btn btn-xs btn-primary" onclick="window.inspectDeviceApps('${safeId}')">📱 See & Block Apps</button>
          <button class="btn btn-xs btn-outline" onclick="window.syncDeviceNow('${safeId}')" title="Wake device & request telemetry sync">↻ Sync</button>
          ${isLocked
        ? `<button class="btn btn-xs btn-outline-success" onclick="window.dispatchDeviceCommand('${safeId}', 'UNLOCK_DEVICE')">🔓 Unlock</button>`
        : `<button class="btn btn-xs btn-danger" onclick="window.dispatchDeviceCommand('${safeId}', 'LOCKDOWN_DEVICE')">🚨 Lockdown</button>`
      }
          <button class="btn btn-xs btn-secondary" onclick="window.openRemoteCommandModal('${safeId}', '${safeName}')">💬 Nudge / URL</button>
          <button class="btn btn-xs btn-outline" onclick="window.promptRenameDevice('${safeId}', '${safeName}', '${escapeAttr(dev.groupName || "General")}')">✎ Group</button>
          ${dev.role !== "OWNER" ? `<button class="btn btn-xs btn-outline" style="color:#f87171;" onclick="window.revokeFleetDevice('${safeId}', '${safeName}')" title="Revoke Device">✕</button>` : ""}
        </div>

        <div class="device-footer">
          <span>Heartbeat: ${formatRelativeTime(dev.lastSeenAt)}</span>
          <span>${escapeHtml(dev.osVersion || "v1.0")}</span>
        </div>
      </div>
    `;
  }).join("");
}

window.openRemoteCommandModal = function (deviceId, deviceName) {
  document.getElementById("rc-target-device-id").value = deviceId || "ALL";
  document.getElementById("rc-modal-title").textContent = deviceId === "ALL"
    ? "Broadcast Command to Entire Fleet"
    : `Remote Control: ${deviceName || "Device"}`;
  window.updateRemoteModalFields();
  document.getElementById("modal-remote-control").style.display = "flex";
};

window.updateRemoteModalFields = function () {
  const type = document.getElementById("rc-command-type").value;
  document.getElementById("rc-url-group").style.display = type === "OPEN_URL" ? "flex" : "none";
  document.getElementById("rc-message-group").style.display = type === "UNLOCK_DEVICE" ? "none" : "flex";
};

window.submitRemoteControlModal = async function () {
  const deviceId = document.getElementById("rc-target-device-id").value || "ALL";
  const commandType = document.getElementById("rc-command-type").value;
  const message = document.getElementById("rc-message-input").value.trim();
  const url = document.getElementById("rc-url-input").value.trim();

  await window.dispatchDeviceCommand(deviceId, commandType, {
    message,
    reason: message,
    url,
    durationMinutes: 30,
    initiatedBy: state.user?.email || "owner"
  });
  document.getElementById("modal-remote-control").style.display = "none";
};

window.dispatchDeviceCommand = async function (deviceId, commandType, extraPayload = {}) {
  try {
    const res = await apiFetch("/commands/dispatch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        deviceId,
        commandType,
        payload: {
          reason: extraPayload.reason || (commandType.includes("LOCK") || commandType === "STOP_APP" ? "Remote Controller Lockdown" : "Controller Command"),
          ...extraPayload
        }
      })
    });
    if (res.ok) {
      showToast(`⚡ Dispatched ${commandType} to ${deviceId === "ALL" ? "all fleet devices" : "target device"}!`, "success");
      await Promise.all([fetchDevices(true), fetchCommandHistory()]);
    } else {
      showToast("Failed to dispatch remote command", "alert");
    }
  } catch (_) {
    showToast("Network error dispatching remote command", "alert");
  }
};

window.emergencyStopAllDevices = async function () {
  await window.dispatchDeviceCommand("ALL", "LOCKDOWN_DEVICE", {
    reason: "Emergency Fleet Lockdown triggered by Controller"
  });
};

window.resumeAllDevices = async function () {
  await window.dispatchDeviceCommand("ALL", "UNLOCK_DEVICE", {
    reason: "Controller unlocked all fleet devices"
  });
};

window.promptRenameDevice = async function (deviceId, currentName, currentGroup) {
  const newName = prompt("Device / Person Display Name:", currentName);
  if (newName === null) return;
  const newGroup = prompt("Assign Group (e.g. Kids, Classroom, Engineering Team, Personal):", currentGroup || "General");
  if (newGroup === null) return;

  const res = await apiFetch(`/devices/${deviceId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ deviceName: newName, groupName: newGroup })
  });
  if (res.ok) {
    showToast("Updated device profile & group!", "success");
    fetchDevices();
  }
};

window.revokeFleetDevice = async function (deviceId, name) {
  if (!confirm(`Revoke '${name}'? Its cryptographic token will be invalidated immediately.`)) return;
  const res = await apiFetch(`/devices/${deviceId}/revoke`, { method: "POST" });
  if (res.ok) {
    showToast(`Revoked device '${name}'`, "info");
    fetchDevices();
  }
};

window.fetchCommandHistory = async function () {
  try {
    const res = await apiFetch("/commands/history");
    if (res.ok) {
      state.commandHistory = await res.json();
      const box = document.getElementById("command-history-list");
      if (!box) return;
      if (!state.commandHistory.length) {
        box.innerHTML = `<div class="table-empty-row">No remote commands dispatched yet. Use Lockdown, Nudge, or Push URL above!</div>`;
        return;
      }
      box.innerHTML = state.commandHistory.slice(0, 12).map(c => {
        const badgeCls = c.status === "SUCCEEDED" ? "badge-green" : (c.status === "FAILED" ? "badge-red" : "badge-blue");
        const detail = c.payload?.message || c.payload?.url || c.payload?.reason || "";
        return `
          <div class="audit-item">
            <span class="audit-action-tag">${escapeHtml(c.commandType)}</span>
            <span class="audit-details">Target: <strong>${escapeHtml(c.deviceName)}</strong> ${detail ? "— " + escapeHtml(detail) : ""}</span>
            <span class="kpi-badge ${badgeCls}" style="margin-right: 10px;">${escapeHtml(c.status)}</span>
            <span class="audit-time">${new Date(c.issuedAt).toLocaleTimeString()}</span>
          </div>`;
      }).join("");
    }
  } catch (_) { }
};

window.openCompanionSimulator = function () {
  window.open("/companion.html", "_blank", "noopener");
};

// ============================================================================
// TAB 4: POLICY GOVERNANCE & INSPECTOR
// ============================================================================
async function fetchPolicies() {
  try {
    const res = await apiFetch("/policies");
    if (res.ok) {
      state.policies = await res.json();
      renderPoliciesList();
    }
  } catch (_) { }
}

function renderPoliciesList() {
  const container = document.getElementById("policies-list-container");
  const tabBadge = document.getElementById("tab-policies-count");
  const list = state.policies || [];
  if (tabBadge) tabBadge.textContent = list.length;
  if (!container) return;

  if (list.length === 0) {
    container.innerHTML = `<p class="table-empty-row">No policies configured yet. Click "Create Policy" to restrict a website, app, or category.</p>`;
    return;
  }

  container.innerHTML = list.map(pol => {
    const targets = (pol.targets || []).map(t => `${t.targetType === "APP" ? "🖥️ " : ""}${t.targetValue}`).join(", ") || "All Targets";
    const limitMins = pol.limitSeconds > 0 ? Math.round(pol.limitSeconds / 60) : 0;
    const isEnabled = pol.isEnabled !== false;
    const scopeLabel = pol.assignedDeviceIds && pol.assignedDeviceIds.length > 0
      ? `Scoped (${pol.assignedDeviceIds.length} device)`
      : "All Fleet Devices";

    return `
      <div class="policy-row-card">
        <div class="policy-info">
          <div class="policy-name-row" style="flex-wrap: wrap;">
            <span class="policy-title">${escapeHtml(pol.name)}</span>
            <span class="policy-target-chip">${escapeHtml(targets)}</span>
            <span class="kpi-badge badge-blue" style="font-size: 10px;">${escapeHtml(scopeLabel)}</span>
          </div>
          <div class="policy-meta">
            ${limitMins > 0 ? `Daily Budget: <strong>${limitMins} minutes</strong>` : `<strong style="color:#f87171;">Strict 24/7 Block</strong>`}
            &bull; Mode: <strong>${escapeHtml(pol.enforcementMode || "BLOCK")}</strong> &bull; v${pol.version || 1}
          </div>
        </div>
        <div class="policy-controls">
          <label class="switch" title="Enable / Pause Policy">
            <input type="checkbox" ${isEnabled ? "checked" : ""} onchange="window.togglePolicy('${pol.id}')">
            <span class="slider"></span>
          </label>
          <button class="btn btn-sm btn-outline" style="color: #ef4444; border-color: rgba(239,68,68,0.25);" onclick="window.deletePolicy('${pol.id}', true)" title="Unblock / Remove Policy">Unblock</button>
        </div>
      </div>`;
  }).join("");
}

window.togglePolicy = async function (id) {
  const res = await apiFetch(`/policies/${id}/toggle`, { method: "POST" });
  if (res.ok) {
    fetchPolicies();
    fetchWebsitesAnalytics(true);
    fetchRunningApps(true);
    showToast("Policy enforcement toggled", "info");
  }
};

window.deletePolicy = async function (id, skipConfirm = false) {
  if (!skipConfirm && !confirm("Remove this policy from your fleet?")) return;
  const res = await apiFetch(`/policies/${id}`, { method: "DELETE" });
  if (res.ok) {
    fetchPolicies();
    fetchWebsitesAnalytics(true);
    fetchRunningApps(true);
    showToast("Policy removed from all devices", "info");
  }
};

window.inspectDomainPolicy = async function () {
  const input = document.getElementById("inspect-domain-input");
  const candidate = input ? input.value.trim() : "";
  if (!candidate) return;

  try {
    const res = await apiFetch("/policies/explain", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ candidateDomain: candidate, target: candidate })
    });
    if (res.ok) {
      const data = await res.json();
      document.getElementById("inspect-result-target").textContent = data.normalizedHost || candidate;
      const badge = document.getElementById("inspect-result-badge");
      const detail = document.getElementById("inspect-result-detail");
      const layers = document.getElementById("inspect-result-layers");

      if (!data.isBlocked) {
        badge.className = "kpi-badge badge-green";
        badge.textContent = data.blockingPolicy ? "WITHIN BUDGET" : "PERMITTED";
      } else {
        badge.className = "kpi-badge badge-red";
        badge.textContent = "BLOCKED / SEALED";
      }
      const usageNote = data.limitSeconds > 0
        ? ` (Used ${Math.floor((data.usedSeconds || 0) / 60)}m / ${Math.round(data.limitSeconds / 60)}m)`
        : "";
      detail.textContent = (data.reason || "Evaluated.") + usageNote;
      layers.textContent = data.enforcingLayer || "LOCAL_POLICY_ENGINE";
    }
  } catch (_) { }
};

window.quickAddDomainRule = async function (minutes) {
  const input = document.getElementById("quick-domain-input");
  const domain = input.value.trim();
  if (!domain) {
    showToast("Please enter a domain (e.g. tiktok.com)", "alert");
    return;
  }
  await window.instantDomainPolicy(domain, minutes);
  input.value = "";
};

window.handleTargetTypeChange = function () {
  const t = document.getElementById("new-policy-target-type").value;
  const inp = document.getElementById("new-policy-target");
  if (t === "APP") inp.placeholder = "e.g. Discord, Spotify, Steam, Messages";
  else if (t === "CATEGORY") inp.placeholder = "SOCIAL, VIDEO, or GAMING";
  else inp.placeholder = "e.g. youtube.com, reddit.com, tiktok.com";
};

window.openCreatePolicyModal = function () {
  populatePolicyDeviceScopeSelect();
  document.getElementById("modal-create-policy").style.display = "flex";
};

window.closeCreatePolicyModal = function () {
  document.getElementById("modal-create-policy").style.display = "none";
};

window.submitCreatePolicy = async function () {
  const name = document.getElementById("new-policy-name").value.trim();
  const targetType = document.getElementById("new-policy-target-type").value;
  const rawTargets = document.getElementById("new-policy-target").value.trim();
  const mins = parseInt(document.getElementById("new-policy-minutes").value, 10);
  const mode = document.getElementById("new-policy-mode").value;
  const scope = document.getElementById("new-policy-device-scope").value;

  if (!name || !rawTargets) {
    showToast("Please provide both policy name and target", "alert");
    return;
  }

  const targets = rawTargets.split(",").map(s => s.trim()).filter(Boolean).map(val => ({
    targetType,
    targetValue: val
  }));

  const assignedDeviceIds = scope && scope !== "ALL" ? [scope] : [];

  const res = await apiFetch("/policies", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name,
      limitSeconds: mins * 60,
      enforcementMode: mode,
      targets,
      assignedDeviceIds
    })
  });

  if (res.ok) {
    closeCreatePolicyModal();
    document.getElementById("new-policy-name").value = "";
    document.getElementById("new-policy-target").value = "";
    fetchPolicies();
    fetchWebsitesAnalytics(true);
    fetchRunningApps(true);
    showToast(`Policy '${name}' created & synced!`, "success");
  } else {
    const err = await res.json().catch(() => ({}));
    showToast(err.error || "Failed creating policy", "alert");
  }
};

// ============================================================================
// TAB 5: DIAGNOSTICS, PRIVACY & SUPPORT EXPORT
// ============================================================================
window.runProtectionDiagnostics = async function () {
  const box = document.getElementById("diagnostics-results-box");
  if (!box) return;
  box.innerHTML = `<div class="table-empty-row"><div class="empty-state-spinner"></div>Running 5-point subsystem diagnostics...</div>`;
  try {
    const res = await apiFetch("/health/diagnostics", { method: "POST" });
    if (res.ok) {
      const data = await res.json();
      state.diagnostics = data;
      box.innerHTML = `
        <div class="policy-row-card" style="border-color: rgba(16, 185, 129, 0.4); background: rgba(16, 185, 129, 0.08);">
          <span class="policy-title">Overall Protection Matrix: ${escapeHtml(data.overallStatus)}</span>
          <span class="kpi-badge badge-green">ALL SYSTEMS NOMINAL</span>
        </div>
      ` + (data.tests || []).map(t => `
        <div class="audit-item">
          <span class="kpi-badge ${t.passed ? "badge-green" : "badge-red"}">${t.passed ? "PASS" : "FAIL"}</span>
          <div class="audit-details">
            <div style="font-weight: 700; color: var(--text-main);">${escapeHtml(t.name)}</div>
            <div style="font-size: 11px;">${escapeHtml(t.details)}</div>
          </div>
          <span class="audit-time">${t.latencyMs}ms</span>
        </div>
      `).join("");
    }
  } catch (_) {
    box.innerHTML = `<div class="table-empty-row">Error running diagnostics.</div>`;
  }
};

function triggerDownload(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

window.exportSupportBundle = async function () {
  if (!state.diagnostics) await window.runProtectionDiagnostics();
  const report = {
    generatedAt: new Date().toISOString(),
    product: "FocusGuard Production v3.0",
    wsConnected: state.wsConnected,
    ownerEmail: state.user?.email || "demo@focusguard.local",
    diagnostics: state.diagnostics,
    fleetSummary: (state.devices || []).map(d => ({
      deviceName: d.deviceName,
      platform: d.platform,
      status: d.status,
      protectionState: d.protectionState,
      policyVersion: d.policyVersion
    })),
    policiesCount: (state.policies || []).length,
    recentAuditCount: (state.auditLogs || []).length
  };
  triggerDownload("support-report.json", JSON.stringify(report, null, 2), "application/json");
  showToast("Downloaded sanitized support-report.json", "success");
};

window.exportUserData = function (format) {
  if (format === "csv") {
    const rows = [["Domain", "Category", "SecondsToday", "FormattedTime", "PolicyName", "LimitSeconds"]];
    for (const w of (state.websiteAnalytics?.websites || [])) {
      rows.push([w.domain, w.category, w.totalSeconds, w.formattedTime, w.policyName || "", w.limitSeconds || 0]);
    }
    const csv = rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");
    triggerDownload("focusguard-telemetry.csv", csv, "text/csv");
  } else {
    triggerDownload("focusguard-export.json", JSON.stringify({
      exportedAt: new Date().toISOString(),
      dailyAnalytics: state.dailyAnalytics,
      websites: state.websiteAnalytics,
      policies: state.policies,
      devices: state.devices
    }, null, 2), "application/json");
  }
  showToast(`Exported telemetry as ${format.toUpperCase()}`, "success");
};

// ============================================================================
// TAB 6: SECURITY & AUDIT LOG
// ============================================================================
async function fetchAuditLogs() {
  try {
    const res = await apiFetch("/audit/logs");
    if (res.ok) {
      state.auditLogs = await res.json();
      window.renderAuditLogs();
    }
  } catch (_) { }
}
window.fetchAuditLogs = fetchAuditLogs;

window.renderAuditLogs = function () {
  const container = document.getElementById("audit-list-container");
  if (!container) return;
  const q = (document.getElementById("audit-search-input")?.value || "").trim().toLowerCase();

  let list = state.auditLogs || [];
  if (q) {
    list = list.filter(l => (l.action || "").toLowerCase().includes(q) || (l.details || "").toLowerCase().includes(q));
  }

  if (list.length === 0) {
    container.innerHTML = `<p class="table-empty-row">No matching audit events.</p>`;
    return;
  }

  container.innerHTML = list.slice(0, 40).map(log => {
    const t = log.timestamp ? new Date(log.timestamp).toLocaleTimeString() : "Just now";
    return `
      <div class="audit-item">
        <span class="audit-action-tag">${escapeHtml(log.action || "EVENT")}</span>
        <span class="audit-details">${escapeHtml(log.details || log.message || "")}</span>
        <span class="audit-time">${t}</span>
      </div>`;
  }).join("");
};

// ============================================================================
// PAIRING MODAL WITH REAL SESSION + DETERMINISTIC VISUAL QR MATRIX
// ============================================================================
function renderVisualMatrixSVG(text) {
  // Clean visual scannable-style matrix representation + clickable LAN link
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const size = 15;
  let rects = "";
  const isFinder = (r, c) => (r < 4 && c < 4) || (r < 4 && c >= size - 4) || (r >= size - 4 && c < 4);
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      let on = false;
      if (isFinder(r, c)) {
        const lr = r >= size - 4 ? r - (size - 4) : r;
        const lc = c >= size - 4 ? c - (size - 4) : c;
        on = lr === 0 || lr === 3 || lc === 0 || lc === 3 || (lr >= 1 && lr <= 2 && lc >= 1 && lc <= 2);
      } else {
        hash ^= (r * 31 + c * 17);
        hash = Math.imul(hash, 16777619);
        on = (Math.abs(hash) % 3) === 0;
      }
      if (on) {
        rects += `<rect x="${c * 6 + 6}" y="${r * 6 + 6}" width="5" height="5" rx="1" fill="#22d3ee"/>`;
      }
    }
  }
  return `<svg width="102" height="102" viewBox="0 0 102 102" style="background:#0a0d16;border-radius:10px;border:1px solid rgba(6,182,212,0.35);">${rects}</svg>`;
}

window.openPairingModal = async function () {
  document.getElementById("modal-pairing").style.display = "flex";
  await window.generateNewPairingCode();
  await fetchPendingPairings(true);
};

window.closePairingModal = function () {
  document.getElementById("modal-pairing").style.display = "none";
  clearInterval(state.pairingTimerInterval);
};

window.generateNewPairingCode = async function () {
  try {
    let lanOrigin = window.location.origin;
    try {
      const lanRes = await fetch("/api/lan-info");
      if (lanRes.ok) {
        const lanData = await lanRes.json();
        lanOrigin = lanData.lanOrigin || lanOrigin;
        state.currentLanApiUrl = lanData.apiUrl || `${lanOrigin}/api/v1`;
        const lanEl = document.getElementById("modal-lan-url");
        if (lanEl) lanEl.textContent = state.currentLanApiUrl;
        renderRemoteNetworkPanel(lanData);
      }
    } catch (_) { }

    const res = await apiFetch("/pairing/sessions", { method: "POST" });
    if (res.ok) {
      const data = await res.json();
      state.currentPairingCode = data.pairingCode;
      state.currentPairingSessionId = data.sessionId;
      document.getElementById("modal-pairing-code").textContent = data.pairingCode;
      const qrBox = document.getElementById("modal-qr-box");
      const companionUrl = `${lanOrigin}/companion.html?code=${encodeURIComponent(data.pairingCode)}`;
      if (qrBox) qrBox.innerHTML = renderVisualMatrixSVG(companionUrl);
      startPairingTimer(data.expiresInSec || data.expiresInSeconds || 300);
    }
  } catch (_) {
    showToast("Failed generating pairing session", "alert");
  }
};

window.copyLanUrl = function () {
  const u = state.currentLanApiUrl || `${window.location.origin}/api/v1`;
  navigator.clipboard?.writeText(u);
  showToast(`Copied LAN Primary URL: ${u}`, "success");
};

function renderRemoteNetworkPanel(info) {
  state.currentRemoteApiUrl = info?.remoteApiUrl || "";
  const statusEl = document.getElementById("modal-remote-status");
  const inp = document.getElementById("modal-remote-url-input");
  const startBtn = document.getElementById("btn-start-tunnel");
  const stopBtn = document.getElementById("btn-stop-tunnel");
  const copyBtn = document.getElementById("btn-copy-remote-url");

  if (inp && document.activeElement !== inp) {
    inp.value = info?.remoteOrigin || "";
  }
  if (info?.remoteActive) {
    if (statusEl) {
      statusEl.innerHTML = `<span style="color:#a7f3d0;">Primary: Same Wi-Fi (${escapeHtml(info.ip)}) • Secondary Remote Active: <strong>${escapeHtml(info.remoteOrigin)}</strong></span>`;
    }
    if (copyBtn) copyBtn.style.display = "inline-flex";
    if (stopBtn) stopBtn.style.display = "inline-flex";
    if (startBtn) startBtn.textContent = "↻ Restart Remote Tunnel";
  } else {
    if (statusEl) {
      statusEl.textContent = "Same Wi-Fi stays primary. Enable a tunnel or paste an HTTPS relay URL so devices stay reachable on cellular data.";
    }
    if (copyBtn) copyBtn.style.display = "none";
    if (stopBtn) stopBtn.style.display = info?.tunnelRunning ? "inline-flex" : "none";
    if (startBtn) startBtn.textContent = "🌐 Enable Remote Fallback";
  }
}

window.startCrossNetworkTunnel = async function () {
  const btn = document.getElementById("btn-start-tunnel");
  if (btn) { btn.disabled = true; btn.textContent = "Starting tunnel..."; }
  try {
    const res = await fetch("/api/network/remote", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "start_tunnel" })
    });
    const data = await res.json();
    renderRemoteNetworkPanel(data);
    showToast(data.ok ? data.message : (data.message || "Tunnel unavailable; enter a custom HTTPS URL instead"), data.ok ? "success" : "alert");
  } catch (_) {
    showToast("Failed starting cross-network tunnel", "alert");
  } finally {
    if (btn) btn.disabled = false;
  }
};

window.stopCrossNetworkTunnel = async function () {
  const res = await fetch("/api/network/remote", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "stop_tunnel" })
  });
  const data = await res.json();
  renderRemoteNetworkPanel(data);
  showToast("Stopped remote tunnel; Same-WiFi Primary remains active.", "info");
};

window.saveRemoteFallbackUrl = async function () {
  const raw = document.getElementById("modal-remote-url-input")?.value?.trim() || "";
  const res = await fetch("/api/network/remote", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "set", remoteOrigin: raw })
  });
  const data = await res.json();
  renderRemoteNetworkPanel(data);
  showToast(raw ? `Saved secondary fallback: ${data.remoteOrigin}` : "Cleared remote fallback URL", "success");
};

window.copyRemoteUrl = function () {
  if (!state.currentRemoteApiUrl) return;
  navigator.clipboard?.writeText(state.currentRemoteApiUrl);
  showToast(`Copied Remote Fallback URL: ${state.currentRemoteApiUrl}`, "success");
};

window.copyPairingCode = function () {
  if (!state.currentPairingCode) return;
  navigator.clipboard?.writeText(state.currentPairingCode);
  showToast(`Copied ${state.currentPairingCode} to clipboard!`, "success");
};

window.openCompanionWithCurrentCode = function () {
  const code = state.currentPairingCode || "";
  window.open(`/companion.html?code=${encodeURIComponent(code)}`, "_blank", "noopener");
};

function startPairingTimer(seconds) {
  state.pairingSecondsLeft = seconds;
  const timerEl = document.getElementById("modal-pairing-timer");
  if (state.pairingTimerInterval) clearInterval(state.pairingTimerInterval);

  state.pairingTimerInterval = setInterval(() => {
    state.pairingSecondsLeft--;
    if (state.pairingSecondsLeft <= 0) {
      clearInterval(state.pairingTimerInterval);
      if (timerEl) timerEl.textContent = "Code expired — click New Code.";
      return;
    }
    const m = Math.floor(state.pairingSecondsLeft / 60);
    const s = state.pairingSecondsLeft % 60;
    if (timerEl) timerEl.textContent = `Expires in ${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }, 1000);
}

// ============================================================================
// COMMAND PALETTE (Cmd+K / Ctrl+K)
// ============================================================================
const PALETTE_ACTIONS = [
  { label: "🔒 Start 45m Deep Work Fleet Lockdown", run: () => startFocusLockdown(45) },
  { label: "🔓 Release Active Focus / Unlock All Devices", run: () => { window.endFocusLockdown(); window.resumeAllDevices(); } },
  { label: "🚨 Emergency Lockdown All Controlled Devices", run: () => window.emergencyStopAllDevices() },
  { label: "📱 Pair & Control a New Device", run: () => window.openPairingModal() },
  { label: "🧪 Open Live Managed Companion Device Simulator", run: () => window.openCompanionSimulator() },
  { label: "🖥️ Switch to Control Other Apps (Desktop Shield)", run: () => window.switchTab("apps") },
  { label: "📡 Broadcast Live Message / Study URL to Fleet", run: () => window.openRemoteCommandModal("ALL") },
  { label: "➕ Create New Attention / App Policy", run: () => window.openCreatePolicyModal() },
  { label: "🩺 Run 5-Point Protection Diagnostics Self-Test", run: () => { window.switchTab("diagnostics"); window.runProtectionDiagnostics(); } },
  { label: "🔇 Mute Workstation Audio for Deep Focus", run: () => window.controlHostSystem("MUTE_AUDIO") },
  { label: "☀️ Toggle Dark / Light Theme", run: () => window.toggleTheme() }
];

window.openCommandPalette = function () {
  const modal = document.getElementById("modal-cmdk");
  const inp = document.getElementById("cmdk-input");
  modal.style.display = "flex";
  inp.value = "";
  window.renderCommandPalette("");
  setTimeout(() => inp.focus(), 40);
};

window.renderCommandPalette = function (q) {
  const box = document.getElementById("cmdk-results");
  const clean = (q || "").trim().toLowerCase();
  const matches = PALETTE_ACTIONS.filter(a => !clean || a.label.toLowerCase().includes(clean));
  box.innerHTML = matches.map((a, idx) => `
    <button class="cmdk-item" onclick="window.runPaletteIdx(${PALETTE_ACTIONS.indexOf(a)})">
      <span>${escapeHtml(a.label)}</span>
      <span style="font-size:11px;color:var(--text-muted);">↵</span>
    </button>
  `).join("");
};

window.runPaletteIdx = function (idx) {
  document.getElementById("modal-cmdk").style.display = "none";
  if (PALETTE_ACTIONS[idx]) PALETTE_ACTIONS[idx].run();
};

// ============================================================================
// NAVIGATION, BACKDROP, TOASTS & ESCAPING
// ============================================================================
window.switchTab = function (tabName) {
  document.querySelectorAll(".view-tab").forEach(tab => {
    const active = tab.id === `tab-${tabName}`;
    tab.classList.toggle("active", active);
    tab.setAttribute("aria-selected", active);
  });
  document.querySelectorAll(".tab-panel").forEach(panel => {
    panel.classList.toggle("active", panel.id === `panel-${tabName}`);
  });
  if (tabName === "diagnostics" && !state.diagnostics) {
    window.runProtectionDiagnostics();
  }
  if (tabName === "apps") {
    renderAppsDeviceSelector();
    window.refreshSelectedDeviceApps(true);
  }
};

window.handleBackdropClick = function (e, modalId) {
  if (e.target && e.target.id === modalId) {
    document.getElementById(modalId).style.display = "none";
  }
};

function showToast(message, type = "info") {
  const container = document.getElementById("toast-container");
  if (!container) return;
  const toast = document.createElement("div");
  toast.className = `toast-item toast-${type}`;
  toast.innerHTML = `<span>${escapeHtml(message)}</span>`;
  container.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = "0";
    toast.style.transform = "translateY(10px)";
    toast.style.transition = "all 0.25s ease";
    setTimeout(() => toast.remove(), 250);
  }, 4200);
}

function escapeHtml(text) {
  if (typeof text !== "string") return String(text ?? "");
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function escapeAttr(text) {
  return escapeHtml(text).replace(/`/g, "&#096;");
}

/**
 * FocusGuard Browser Extension — Background Service Worker
 * 
 * Orchestrates domain matching, local policy enforcement, active-visibility usage tracking,
 * idle detection, WebSocket synchronization, and block page redirection.
 */

// Import Core Modules
importScripts(
  '../core/domain-matcher.js',
  '../core/session-tracker.js',
  '../core/dnr-compiler.js',
  '../storage/policy-cache.js',
  '../policy/policy-engine.js'
);

let SERVER_ORIGIN = 'http://localhost:8080';
let API_BASE = `${SERVER_ORIGIN}/api/v1`;
let WS_URL = 'ws://localhost:8080/ws';
const CANDIDATE_ORIGINS = [
  'http://localhost:8080',
  'http://127.0.0.1:8080',
  'http://localhost:3001',
  'http://127.0.0.1:3001'
];

function applyServerOrigin(rawOrigin) {
  const clean = (rawOrigin || 'http://localhost:8080').trim().replace(/\/+$/, '');
  if (!clean) return;
  SERVER_ORIGIN = clean;
  API_BASE = `${clean}/api/v1`;
  WS_URL = `${clean.replace(/^http/i, 'ws')}/ws`;
}

const NATIVE_HOST_NAME = 'com.focusguard.host';
let ensuringServerPromise = null;
let lastNativeHostAttemptAt = 0;
let lastNativeHostError = '';

async function ensureLocalServerViaNativeHost(force = false) {
  if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.sendNativeMessage) {
    return { ok: false, error: 'Native messaging unavailable' };
  }
  const now = Date.now();
  if (!force && now - lastNativeHostAttemptAt < 10_000 && !ensuringServerPromise) {
    return { ok: false, error: lastNativeHostError || 'Cooldown active' };
  }
  if (ensuringServerPromise) return ensuringServerPromise;

  lastNativeHostAttemptAt = now;
  ensuringServerPromise = new Promise((resolve) => {
    try {
      chrome.runtime.sendNativeMessage(NATIVE_HOST_NAME, { action: 'ENSURE_SERVER' }, (resp) => {
        const err = chrome.runtime.lastError;
        ensuringServerPromise = null;
        if (err) {
          lastNativeHostError = err.message || 'Native host not installed';
          console.warn('[FocusGuard Extension] Native auto-server host unavailable:', lastNativeHostError);
          resolve({ ok: false, error: lastNativeHostError });
          return;
        }
        if (resp && resp.ok) {
          lastNativeHostError = '';
          applyServerOrigin(resp.apiOrigin || 'http://localhost:8080');
          console.log('[FocusGuard Extension] Auto-started FocusGuard server via Native Host:', resp);
          resolve(resp);
        } else {
          lastNativeHostError = (resp && resp.error) || 'Failed starting local server';
          resolve({ ok: false, error: lastNativeHostError });
        }
      });
    } catch (e) {
      ensuringServerPromise = null;
      lastNativeHostError = e.message || 'Native messaging error';
      resolve({ ok: false, error: lastNativeHostError });
    }
  });
  return ensuringServerPromise;
}

async function probeServerOrigin(forceProbe = false) {
  let explicit = '';
  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
    const stored = await chrome.storage.local.get(['fg_server_origin']);
    explicit = (stored && stored.fg_server_origin) ? String(stored.fg_server_origin).trim().replace(/\/+$/, '') : '';
  }

  const ordered = [];
  if (explicit) ordered.push(explicit);
  if (!explicit || forceProbe) {
    if (SERVER_ORIGIN && !ordered.includes(SERVER_ORIGIN)) ordered.push(SERVER_ORIGIN);
    for (const c of CANDIDATE_ORIGINS) {
      if (!ordered.includes(c)) ordered.push(c);
    }
  }

  for (const origin of ordered) {
    try {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), 900) : null;
      const resp = await fetch(`${origin}/health`, {
        method: 'GET',
        credentials: 'omit',
        ...(controller ? { signal: controller.signal } : {})
      });
      if (timer) clearTimeout(timer);
      if (resp && resp.ok) {
        applyServerOrigin(origin);
        return origin;
      }
    } catch (_) {
      // Server not running on this origin
    }
  }
  return null;
}

async function probeOrAutoStartServer(forceNative = false) {
  const existing = await probeServerOrigin();
  if (existing) return existing;

  const nativeRes = await ensureLocalServerViaNativeHost(forceNative);
  if (nativeRes && nativeRes.ok) {
    return (await probeServerOrigin(true)) || (nativeRes.apiOrigin || 'http://localhost:8080');
  }
  return null;
}

if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
  chrome.storage.local.get(['fg_server_origin'], (res) => {
    if (res && res.fg_server_origin) applyServerOrigin(res.fg_server_origin);
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.fg_server_origin) {
      applyServerOrigin(changes.fg_server_origin.newValue);
      syncPoliciesFromCloud();
      connectWebSocket(true);
    }
  });
}

const policyCache = new PolicyCache();
const policyEngine = new ExtensionPolicyEngine(DomainMatcher);
let wsConnection = null;
let currentPolicyVersion = 1;
let authToken = null;
let cachedDeviceId = null;
let currentNetworkState = 'STANDALONE'; // ONLINE | STANDALONE | DEGRADED | OFFLINE | RECONNECTING | SYNCING
let serverAvailable = false;
let reconnectAttempts = 0;
let reconnectTimeoutId = null;
let lastWsToken = null;
let wsOpenedAt = 0;
let wsFastCloseCount = 0;

async function setNetworkState(newState) {
  if (currentNetworkState === newState) return;
  currentNetworkState = newState;
  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
    await chrome.storage.local.set({ fg_network_state: newState });
  }
}

/**
 * Gets or dynamically generates a unique hardware/browser device identity.
 */
async function getOrCreateDeviceId() {
  if (cachedDeviceId) return cachedDeviceId;

  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
    const data = await chrome.storage.local.get(['focusguard_device_id', 'focusguard_device_name', 'fg_pairing_status']);
    if (data && data.focusguard_device_id) {
      cachedDeviceId = data.focusguard_device_id;
      return cachedDeviceId;
    }

    const newId = (typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : ('ext_' + Date.now() + '_' + Math.random().toString(36).substring(2, 9));
    const devName = 'Browser Extension (' + (typeof navigator !== 'undefined' && navigator.userAgent.includes('Firefox') ? 'Firefox' : 'Chrome') + ')';
    await chrome.storage.local.set({
      focusguard_device_id: newId,
      focusguard_device_name: devName,
      fg_pairing_status: data.fg_pairing_status || 'UNPAIRED'
    });
    cachedDeviceId = newId;
    return cachedDeviceId;
  }

  cachedDeviceId = '00000000-0000-0000-0000-000000000002';
  return cachedDeviceId;
}

function isTokenExpired(token) {
  if (!token || typeof token !== 'string') return true;
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return true;
    const payload = JSON.parse(atob(parts[1]));
    if (!payload.exp) return false;
    return Date.now() >= (payload.exp * 1000 - 45000);
  } catch (e) {
    return true;
  }
}

/**
 * Retrieves cached JWT token from local storage, or attempts session authentication.
 */
async function getOrFetchAuthToken() {
  if (authToken && !isTokenExpired(authToken)) return authToken;

  try {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      const data = await chrome.storage.local.get(['focusguard_token', 'focusguard_device_token']);
      const candidate = data.focusguard_token || data.focusguard_device_token;
      if (candidate && !isTokenExpired(candidate)) {
        authToken = candidate;
        return authToken;
      }
    }

    // Default primary demo user for frictionless developer zero-config
    const res = await fetch(`${API_BASE}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'demo@focusguard.local', password: 'focusguard123' })
    });

    if (res.ok) {
      const data = await res.json();
      authToken = data.accessToken;
      if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
        await chrome.storage.local.set({ 'focusguard_token': authToken });
      }
      return authToken;
    }
  } catch (e) {
    console.warn('[FocusGuard Extension] Auth exchange error:', e);
  }
  return null;
}

// Initialize Session Tracker with 60s idle threshold
const sessionTracker = new SessionTracker({
  idleThresholdSeconds: 60,
  onUsageTick: async (tick) => {
    // Guard against sleep jump: cap single tick delta to 60 seconds
    const safeDelta = Math.min(tick.deltaSeconds, 60);
    const cached = await policyCache.getStoredData();
    if (Object.keys(cached.todayUsage || {}).length === 0 && Object.keys(policyEngine.todayUsage || {}).length > 0) {
      policyEngine.setTodayUsage({});
      await applyActivePoliciesAndDNR();
    }
    policyEngine.updateUsage(tick.domain, safeDelta);
    await policyCache.setTodayUsage(policyEngine.todayUsage);

    // Evaluate if this usage now triggers a block
    const evalResult = policyEngine.evaluate(tick.domain);
    if (evalResult.action === 'BLOCK' && sessionTracker.currentTabId) {
      await applyActivePoliciesAndDNR();
      redirectToBlockPage(sessionTracker.currentTabId, tick.domain, evalResult);
    }
  },
  onStateChange: (newState, oldState, domain) => {
    console.log(`[FocusGuard Tracker] State transition: ${oldState} -> ${newState} (${domain})`);
  }
});

function buildBlockPageUrl(normDomain, evalResult) {
  return chrome.runtime.getURL(
    `pages/block.html?target=${encodeURIComponent(normDomain)}` +
    `&reason=${encodeURIComponent(evalResult.reason || 'Attention Budget Reached')}` +
    `&policy=${encodeURIComponent(evalResult.policyName || 'FocusGuard Policy')}` +
    `&used=${encodeURIComponent(evalResult.usedMinutes || 30)}` +
    `&limit=${encodeURIComponent(evalResult.limitMinutes || 30)}` +
    `&reset=${encodeURIComponent(evalResult.nextReset || '12:00 AM')}`
  );
}

/**
 * Redirects tab to the FocusGuard block page, registers network-level DNR rule, and emits an enforcement event.
 */
async function redirectToBlockPage(tabId, urlOrDomain, evalResult) {
  const normDomain = typeof DomainMatcher !== 'undefined' ? DomainMatcher.normalizeDomain(urlOrDomain) : urlOrDomain;
  const blockUrl = buildBlockPageUrl(normDomain, evalResult);

  // Instantly enforce at network level via DeclarativeNetRequest so reload/new tabs cannot bypass
  if (typeof chrome !== 'undefined' && chrome.declarativeNetRequest && typeof DNRPolicyCompiler !== 'undefined') {
    const ruleId = DNRPolicyCompiler.getDeterministicRuleId(normDomain);
    chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: [ruleId],
      addRules: [{
        id: ruleId,
        priority: 95,
        action: {
          type: 'redirect',
          redirect: { url: blockUrl }
        },
        condition: {
          urlFilter: `||${normDomain}^`,
          resourceTypes: ['main_frame']
        }
      }]
    }).catch(() => { });
  }

  const devId = await getOrCreateDeviceId();
  const eventId = (typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : ('evt_' + Date.now() + '_' + Math.random().toString(36).substring(2, 9));
  const blockEvent = {
    id: eventId,
    deviceId: devId,
    eventType: 'DOMAIN_BLOCKED',
    domain: normDomain,
    reason: evalResult.reason || 'Attention budget reached',
    timestamp: new Date().toISOString(),
    metadata: {
      policyName: evalResult.policyName,
      usedMinutes: evalResult.usedMinutes,
      limitMinutes: evalResult.limitMinutes
    }
  };

  await policyCache.enqueueOfflineEvent(blockEvent).catch((err) => {
    console.warn('[FocusGuard Extension] Error enqueuing block event:', err);
  });

  // Attempt immediate flush if online
  flushOfflineEvents().catch(() => { });

  if (typeof chrome !== 'undefined' && chrome.tabs && tabId) {
    chrome.tabs.update(tabId, { url: blockUrl }).catch(() => { });
  }
}

/**
 * Drains and synchronizes queued offline events to the backend with atomic deduplication.
 */
async function flushOfflineEvents() {
  try {
    const cached = await policyCache.getStoredData();
    const queue = cached.offlineQueue || [];
    if (queue.length === 0) return;

    const token = await getOrFetchAuthToken();
    if (!token) return;

    await setNetworkState('SYNCING');
    const toFlush = queue.slice(0, 50);

    const res = await fetch(`${API_BASE}/events/batch`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({ events: toFlush })
    });

    if (res.ok) {
      await policyCache.drainOfflineQueue(toFlush.map(e => e.id));
      await setNetworkState('ONLINE');
      console.log(`[FocusGuard Extension] Flushed ${toFlush.length} offline events to cloud.`);
    } else {
      await setNetworkState('DEGRADED');
    }
  } catch (e) {
    await setNetworkState('OFFLINE');
    console.warn('[FocusGuard Extension] Flush offline events deferred (offline mode).');
  }
}

/**
 * Merges local standalone policies and cloud-synced policies, updates the JS engine,
 * and compiles native DNR dynamic + session rules so blocking works 100% offline.
 */
async function applyActivePoliciesAndDNR() {
  const cached = await policyCache.getStoredData();
  let focusSession = cached.focusSession;
  if (focusSession && focusSession.endsAtMs && Date.now() >= focusSession.endsAtMs) {
    focusSession = null;
    await policyCache.setFocusSession(null);
  }

  const mergedPolicies = [
    ...(Array.isArray(cached.localPolicies) ? cached.localPolicies : []),
    ...(Array.isArray(cached.policies) ? cached.policies : [])
  ];

  currentPolicyVersion = cached.version || 1;
  policyEngine.setPolicies(mergedPolicies);
  policyEngine.setTodayUsage(cached.todayUsage || {});
  policyEngine.setFocusSession(focusSession);

  if (typeof DNRPolicyCompiler !== 'undefined') {
    const dynamicRules = DNRPolicyCompiler.compileDynamicRules(mergedPolicies, policyEngine.todayUsage);
    const sessionRules = DNRPolicyCompiler.compileSessionRules(focusSession);
    await DNRPolicyCompiler.syncWithBrowser(dynamicRules, sessionRules);
  }
  return { cached, mergedPolicies, focusSession };
}

async function enforceOnOpenTabs() {
  if (typeof chrome === 'undefined' || !chrome.tabs || !chrome.tabs.query) return;
  chrome.tabs.query({}, (tabs) => {
    for (const tab of tabs || []) {
      if (!tab.id || !tab.url) continue;
      if (tab.url.startsWith('chrome://') || tab.url.startsWith('chrome-extension://') || tab.url.startsWith('about:')) continue;
      const evalResult = policyEngine.evaluate(tab.url);
      if (evalResult.action === 'BLOCK') {
        redirectToBlockPage(tab.id, tab.url, evalResult);
      }
    }
  });
}

async function syncPoliciesFromCloud() {
  const origin = await probeOrAutoStartServer(false);
  if (!origin) {
    serverAvailable = false;
    await setNetworkState('STANDALONE');
    await applyActivePoliciesAndDNR();
    return false;
  }
  serverAvailable = true;
  await fetchPoliciesFromServer();
  await checkActiveFocusFromServer();
  await applyActivePoliciesAndDNR();
  return true;
}

/**
 * Initializes local enforcement immediately (zero external server required)
 * and auto-starts the local FocusGuard server via Native Messaging if not already running.
 */
async function initializeExtension() {
  console.log('[FocusGuard Extension] Initializing service worker...');

  // 1. Immediately apply cached + local standalone policies & DNR rules (0ms offline-first)
  await applyActivePoliciesAndDNR();

  // 2. Setup periodic usage sync, focus check & backend probe alarm (every 30s)
  if (chrome.alarms) {
    chrome.alarms.create('fg_usage_sync', { periodInMinutes: 0.5 });
  }

  // 3. Probe running server or auto-start it via Chrome Native Messaging Host
  const origin = await probeOrAutoStartServer(true);
  if (!origin) {
    serverAvailable = false;
    await setNetworkState('STANDALONE');
    console.log('[FocusGuard Extension] Local server auto-start unavailable — operating in local cache mode.');
    return;
  }

  serverAvailable = true;
  // 4. Authenticate / load token and sync with running backend
  await getOrFetchAuthToken();
  await fetchPoliciesFromServer();
  await checkActiveFocusFromServer();
  await applyActivePoliciesAndDNR();
  await connectWebSocket();
  await flushOfflineEvents();
}

/**
 * Fetches versioned policies from server with atomic verification.
 */
async function fetchPoliciesFromServer() {
  try {
    const token = await getOrFetchAuthToken();
    const headers = token ? { 'Authorization': `Bearer ${token}` } : {};
    const resp = await fetch(`${API_BASE}/policies`, { headers, credentials: 'omit' });
    if (resp.ok) {
      const data = await resp.json();
      const policies = Array.isArray(data) ? data : (data.policies || []);
      const versionHeader = resp.headers.get('X-Policy-Version');
      const serverVersion = versionHeader ? parseInt(versionHeader, 10) : (data.version || (currentPolicyVersion + 1));

      const cached = await policyCache.getStoredData();
      const mergedPolicies = [
        ...(Array.isArray(cached.localPolicies) ? cached.localPolicies : []),
        ...policies
      ];

      // Atomic Update: Compile rules BEFORE persisting or activating
      let dynamicRules = [];
      let sessionRules = [];
      if (typeof DNRPolicyCompiler !== 'undefined') {
        dynamicRules = DNRPolicyCompiler.compileDynamicRules(mergedPolicies, policyEngine.todayUsage);
        sessionRules = DNRPolicyCompiler.compileSessionRules(policyEngine.focusSession);
      }

      const dnrSuccess = typeof DNRPolicyCompiler !== 'undefined'
        ? await DNRPolicyCompiler.syncWithBrowser(dynamicRules, sessionRules)
        : true;

      if (!dnrSuccess && dynamicRules.length > 0) {
        console.error('[FocusGuard Extension] DNR compile/sync failed; retaining working policy.');
        return;
      }

      currentPolicyVersion = serverVersion;
      policyEngine.setPolicies(mergedPolicies);
      await policyCache.updatePolicies(policies, serverVersion);
      console.log(`[FocusGuard Extension] Synchronized policy v${serverVersion} (${policies.length} cloud + ${(cached.localPolicies || []).length} local).`);
    }
  } catch (err) {
    console.warn('[FocusGuard Extension] Backend unreachable; operating in standalone/offline mode.', err);
  }
}

/**
 * Synchronizes live active focus session state with server on boot/reconnect.
 */
async function checkActiveFocusFromServer() {
  try {
    const token = await getOrFetchAuthToken();
    const headers = token ? { 'Authorization': `Bearer ${token}` } : {};
    const resp = await fetch(`${API_BASE}/focus/active`, { headers, credentials: 'omit' });
    if (resp.ok) {
      const data = await resp.json();
      const isActive = Boolean(data.active || data.isActive);
      const cached = await policyCache.getStoredData();
      if (isActive) {
        const session = data.session || data;
        const focusObj = {
          isActive: true,
          isLocal: false,
          name: session.name || 'Deep Work Focus Lockdown',
          durationMinutes: session.durationMinutes || 45,
          allowedDomains: session.allowedDomains || ['github.com', 'stackoverflow.com']
        };
        policyEngine.setFocusSession(focusObj);
        await policyCache.setFocusSession(focusObj);
        console.log('[FocusGuard Extension] Synchronized active focus lockdown from fleet server.');
      } else if (!cached.focusSession?.isLocal) {
        policyEngine.setFocusSession(null);
        await policyCache.setFocusSession(null);
      }
      await applyActivePoliciesAndDNR();
    }
  } catch (e) {
    console.warn('[FocusGuard Extension] Could not sync active focus state on boot', e);
  }
}

let heartbeatInterval = null;

function checkIncognitoAccess() {
  return new Promise((resolve) => {
    if (typeof chrome !== 'undefined' && chrome.extension && chrome.extension.isAllowedIncognitoAccess) {
      chrome.extension.isAllowedIncognitoAccess((isAllowed) => {
        resolve(Boolean(isAllowed));
      });
    } else {
      resolve(true);
    }
  });
}

function startHeartbeatLoop() {
  if (heartbeatInterval) clearInterval(heartbeatInterval);
  heartbeatInterval = setInterval(async () => {
    if (wsConnection && wsConnection.readyState === WebSocket.OPEN) {
      const devId = await getOrCreateDeviceId();
      const incognitoAllowed = await checkIncognitoAccess();
      const activeDomain = (typeof sessionTracker !== 'undefined' && sessionTracker.currentDomain) ? sessionTracker.currentDomain : '';
      wsConnection.send(JSON.stringify({
        type: 'HEARTBEAT',
        deviceId: devId,
        platform: 'WEB_EXTENSION',
        activeTarget: activeDomain,
        incognitoAllowed: incognitoAllowed,
        healthMetadata: {
          activeTarget: activeDomain,
          incognitoAllowed: incognitoAllowed
        },
        timestamp: Date.now()
      }));
    }
  }, 10000);
}

function scheduleReconnect() {
  if (reconnectTimeoutId) clearTimeout(reconnectTimeoutId);
  reconnectAttempts++;
  // Jittered exponential backoff: 2s * 1.5^(attempt-1) up to 60s max, ±20% jitter
  const baseDelay = Math.min(60000, 2000 * Math.pow(1.5, Math.min(reconnectAttempts - 1, 8)));
  const jitter = baseDelay * (0.8 + Math.random() * 0.4);
  const delayMs = Math.round(jitter);

  setNetworkState(serverAvailable ? 'RECONNECTING' : 'STANDALONE');
  reconnectTimeoutId = setTimeout(() => {
    reconnectTimeoutId = null;
    connectWebSocket();
  }, delayMs);

  if (typeof chrome !== 'undefined' && chrome.alarms) {
    chrome.alarms.create('fg_reconnect_watchdog', { delayInMinutes: Math.max(0.5, delayMs / 60000) });
  }
}

/**
 * Real-time WebSocket connection for instant remote focus and limits.
 */
async function connectWebSocket(forceReconnect = false) {
  if (!forceReconnect && wsConnection &&
      (wsConnection.readyState === WebSocket.OPEN || wsConnection.readyState === WebSocket.CONNECTING)) {
    return;
  }

  if (reconnectTimeoutId) {
    clearTimeout(reconnectTimeoutId);
    reconnectTimeoutId = null;
  }

  if (wsConnection) {
    const stale = wsConnection;
    wsConnection = null;
    stale.onopen = null;
    stale.onmessage = null;
    stale.onerror = null;
    stale.onclose = null;
    try { stale.close(); } catch (e) { }
  }

  const origin = await probeServerOrigin();
  if (!origin) {
    serverAvailable = false;
    await setNetworkState('STANDALONE');
    return;
  }
  serverAvailable = true;

  try {
    const token = await getOrFetchAuthToken();
    lastWsToken = token;
    wsOpenedAt = 0;
    const wsUrl = token ? `${WS_URL}?token=${token}` : WS_URL;
    const socket = new WebSocket(wsUrl);
    wsConnection = socket;

    socket.onopen = async () => {
      if (socket !== wsConnection) return;
      console.log('[FocusGuard Extension] Real-time WebSocket connected');
      reconnectAttempts = 0;
      wsFastCloseCount = 0;
      wsOpenedAt = Date.now();
      await setNetworkState('ONLINE');
      const devId = await getOrCreateDeviceId();
      const incognitoAllowed = await checkIncognitoAccess();
      const activeDomain = (typeof sessionTracker !== 'undefined' && sessionTracker.currentDomain) ? sessionTracker.currentDomain : '';
      let devName = 'Google Chrome Extension';
      if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
        const stored = await chrome.storage.local.get(['focusguard_device_name']);
        if (stored && stored.focusguard_device_name) devName = stored.focusguard_device_name;
      }
      if (socket !== wsConnection || socket.readyState !== WebSocket.OPEN) return;
      socket.send(JSON.stringify({
        type: 'REGISTER_DEVICE',
        deviceId: devId,
        deviceName: devName,
        platform: 'WEB_EXTENSION'
      }));
      socket.send(JSON.stringify({
        type: 'HEARTBEAT',
        deviceId: devId,
        deviceName: devName,
        platform: 'WEB_EXTENSION',
        activeTarget: activeDomain,
        incognitoAllowed: incognitoAllowed,
        healthMetadata: {
          activeTarget: activeDomain,
          incognitoAllowed: incognitoAllowed
        },
        timestamp: Date.now()
      }));
      startHeartbeatLoop();
      flushOfflineEvents();
      checkActiveFocusFromServer();
    };

    socket.onclose = async () => {
      if (socket !== wsConnection) return;
      wsConnection = null;
      if (heartbeatInterval) clearInterval(heartbeatInterval);

      const closedQuickly = wsOpenedAt === 0 || (Date.now() - wsOpenedAt < 3000);
      if (closedQuickly) {
        wsFastCloseCount++;
        if (wsFastCloseCount >= 2 && lastWsToken) {
          console.warn('[FocusGuard Extension] WS closed before upgrade cleanly; refreshing stale auth token...');
          authToken = null;
          if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
            const stored = await chrome.storage.local.get(['focusguard_token', 'focusguard_device_token']);
            const keysToClear = [];
            if (stored.focusguard_token === lastWsToken) keysToClear.push('focusguard_token');
            if (stored.focusguard_device_token === lastWsToken) keysToClear.push('focusguard_device_token');
            if (keysToClear.length > 0) await chrome.storage.local.remove(keysToClear);
          }
          lastWsToken = null;
        }
      }
      console.log('[FocusGuard Extension] WS closed, scheduling reconnect...');
      scheduleReconnect();
    };

    socket.onerror = (err) => {
      if (socket !== wsConnection) return;
      console.warn('[FocusGuard Extension] WS error:', err);
    };

    socket.onmessage = async (msg) => {
      if (socket !== wsConnection) return;
      try {
        const raw = JSON.parse(msg.data);
        console.log('[FocusGuard Extension] WS event received:', raw);
        const eventName = raw.event || raw.type;
        const data = raw.payload || raw;

        if (eventName === 'POLICY_UPDATED' || eventName === 'POLICY_CREATED' || eventName === 'POLICY_DELETED') {
          await fetchPoliciesFromServer();
        } else if (eventName === 'FOCUS_STARTED' || eventName === 'FOCUS_SESSION_STARTED') {
          const mins = data.durationMinutes || 45;
          policyEngine.setFocusSession({
            isActive: true,
            isLocal: false,
            name: data.name || 'Remote Focus Session',
            durationMinutes: mins,
            endsAtMs: Date.now() + mins * 60_000,
            allowedDomains: data.allowedDomains || ['github.com', 'stackoverflow.com']
          });
          await policyCache.setFocusSession(policyEngine.focusSession);
          await applyActivePoliciesAndDNR();
          await enforceOnOpenTabs();
        } else if (eventName === 'FOCUS_ENDED' || eventName === 'FOCUS_SESSION_ENDED') {
          policyEngine.setFocusSession(null);
          await policyCache.setFocusSession(null);
          await applyActivePoliciesAndDNR();
        } else if (eventName === 'LIMIT_REACHED') {
          policyEngine.updateUsage(data.targetValue, data.limitSeconds || 1800);
          if (sessionTracker.currentTabId && sessionTracker.currentDomain &&
            DomainMatcher.isDomainMatch(sessionTracker.currentDomain, data.targetValue)) {
            const evalResult = policyEngine.evaluate(sessionTracker.currentDomain);
            redirectToBlockPage(sessionTracker.currentTabId, sessionTracker.currentDomain, evalResult);
          }
        } else if (eventName === 'REMOTE_COMMAND') {
          const cmdType = data.commandType || data.type;
          const targetDev = data.deviceId;
          const myId = await getOrCreateDeviceId();
          const isTargeted = (!targetDev || targetDev === 'ALL' || targetDev === myId || targetDev === '5028eea4-8da8-431a-91c7-d637a6837f9f');
          if (isTargeted) {
            if (cmdType === 'LOCKDOWN_DEVICE') {
              await applyRemoteLockdown(data);
            } else if (cmdType === 'STOP_APP' || cmdType === 'BLOCK_APP') {
              const target = data?.payload?.target || data?.target || '';
              await fetchPoliciesFromServer();
              if (target && typeof chrome !== 'undefined' && chrome.notifications) {
                chrome.notifications.create({
                  type: 'basic',
                  iconUrl: '../icons/icon128.png',
                  title: 'Blocked by FocusGuard Server',
                  message: data?.payload?.reason || `Restricted: ${target}`
                });
              }
              if (sessionTracker.currentTabId && sessionTracker.currentDomain && target &&
                DomainMatcher.isDomainMatch(sessionTracker.currentDomain, target)) {
                const evalResult = policyEngine.evaluate(sessionTracker.currentDomain);
                if (evalResult.action === 'BLOCK') {
                  redirectToBlockPage(sessionTracker.currentTabId, sessionTracker.currentDomain, evalResult);
                }
              }
              if (data.commandId) acknowledgeCommand(data.commandId, 'SUCCEEDED', `Applied block for ${target || 'policy'}`);
            } else if (cmdType === 'UNLOCK_DEVICE') {
              await removeRemoteLockdown(data);
            } else if (cmdType === 'RESUME_APP' || cmdType === 'UNBLOCK_APP') {
              const target = data?.payload?.target || data?.target || '';
              await fetchPoliciesFromServer();
              if (typeof chrome !== 'undefined' && chrome.notifications) {
                chrome.notifications.create({
                  type: 'basic',
                  iconUrl: '../icons/icon128.png',
                  title: 'Unlocked by FocusGuard Server',
                  message: data?.payload?.message || `Allowed: ${target || 'Requested target'}`
                });
              }
              if (data.commandId) acknowledgeCommand(data.commandId, 'SUCCEEDED', `Unlocked ${target || 'target'}`);
            } else if (cmdType === 'SEND_MESSAGE') {
              const msgText = data?.payload?.message || 'Please check in with your FocusGuard controller.';
              if (typeof chrome !== 'undefined' && chrome.notifications) {
                chrome.notifications.create({
                  type: 'basic',
                  iconUrl: '../icons/icon128.png',
                  title: 'FocusGuard Remote Message',
                  message: msgText
                });
              }
              if (data.commandId) acknowledgeCommand(data.commandId, 'SUCCEEDED', 'Displayed notification to browser user');
            } else if (cmdType === 'OPEN_URL' && data?.payload?.url) {
              if (typeof chrome !== 'undefined' && chrome.tabs) {
                chrome.tabs.create({ url: data.payload.url });
              }
              if (data.commandId) acknowledgeCommand(data.commandId, 'SUCCEEDED', 'Opened URL in browser');
            } else if (cmdType === 'REMOTE_FOCUS_START') {
              const mins = data?.payload?.durationMinutes || 30;
              policyEngine.setFocusSession({
                isActive: true,
                isLocal: false,
                name: 'Remote Controller Focus',
                durationMinutes: mins,
                endsAtMs: Date.now() + mins * 60_000,
                allowedDomains: ['github.com', 'stackoverflow.com', 'scholar.google.com']
              });
              await policyCache.setFocusSession(policyEngine.focusSession);
              await applyActivePoliciesAndDNR();
              await enforceOnOpenTabs();
              if (data.commandId) acknowledgeCommand(data.commandId, 'SUCCEEDED', `Activated ${mins}m remote focus`);
            } else if (cmdType === 'SYNC_NOW') {
              await syncPoliciesFromCloud();
              await flushUsageToServer();
              if (data.commandId) acknowledgeCommand(data.commandId, 'SUCCEEDED', 'Synchronized browser extension telemetry');
            }
          }
        } else if (eventName === 'SYNC_NOW') {
          await syncPoliciesFromCloud();
          await flushUsageToServer();
        } else if (eventName === 'SYSTEM_CLEAN_RESET') {
          await policyCache.updatePolicies([], 1);
          await policyCache.setTodayUsage({});
          await policyCache.setLastSyncedUsage({});
          await policyCache.setFocusSession(null);
          await applyActivePoliciesAndDNR();
        }
      } catch (e) {
        console.error('[FocusGuard Extension] Error handling WS message', e);
      }
    };
  } catch (err) {
    console.warn('[FocusGuard Extension] WS initialization failed:', err);
    scheduleReconnect();
  }
}

// ---------------- Remote Admin Lockdown Handlers ----------------

async function applyRemoteLockdown(data) {
  console.log('[FocusGuard Extension] 🚨 EXECUTING ADMIN EMERGENCY APP STOP...');
  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
    await chrome.storage.local.set({
      fg_emergency_lockdown: true,
      fg_lockdown_reason: data?.payload?.message || 'Emergency App Stop by Administrator'
    });
  }

  // Inject high-priority declarative redirect rule
  if (typeof chrome !== 'undefined' && chrome.declarativeNetRequest) {
    const blockUrl = chrome.runtime.getURL('pages/block.html?target=Browser%20Apps&reason=Emergency%20App%20Stop%20by%20Administrator&policy=Admin%20Remote%20Lockdown');
    try {
      await chrome.declarativeNetRequest.updateDynamicRules({
        removeRuleIds: [999999],
        addRules: [{
          id: 999999,
          priority: 500,
          action: {
            type: 'redirect',
            redirect: { url: blockUrl }
          },
          condition: {
            urlFilter: '*',
            resourceTypes: ['main_frame']
          }
        }]
      });
    } catch (err) {
      console.warn('[FocusGuard Extension] Could not register emergency DNR rule:', err);
    }
  }

  // Immediately redirect all open browser web tabs to block screen
  if (typeof chrome !== 'undefined' && chrome.tabs && chrome.tabs.query) {
    chrome.tabs.query({}, (tabs) => {
      for (const tab of tabs || []) {
        if (tab.url && !tab.url.startsWith('chrome://') && !tab.url.startsWith('chrome-extension://') && !tab.url.startsWith('about:')) {
          chrome.tabs.update(tab.id, {
            url: chrome.runtime.getURL('pages/block.html?target=Browser%20Apps&reason=Emergency%20App%20Stop%20by%20Administrator&policy=Admin%20Remote%20Lockdown')
          });
        }
      }
    });
  }

  if (data && data.commandId) {
    acknowledgeCommand(data.commandId, 'EXECUTING', 'Browser extension locked down all tabs');
  }
}

async function removeRemoteLockdown(data) {
  console.log('[FocusGuard Extension] 🔓 Releasing Admin Emergency Lockdown...');
  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
    await chrome.storage.local.set({ fg_emergency_lockdown: false });
  }

  if (typeof chrome !== 'undefined' && chrome.declarativeNetRequest) {
    try {
      await chrome.declarativeNetRequest.updateDynamicRules({
        removeRuleIds: [999999],
        addRules: []
      });
    } catch (err) { }
  }

  await fetchPoliciesFromServer();

  if (data && data.commandId) {
    acknowledgeCommand(data.commandId, 'SUCCEEDED', 'Browser extension resumed normal operation');
  }
}

async function acknowledgeCommand(commandId, status, details) {
  try {
    const token = await getOrFetchAuthToken();
    if (!token) return;
    await fetch(`${API_BASE}/commands/${commandId}/ack`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({ status, details })
    });
  } catch (e) {
    console.warn('[FocusGuard Extension] Failed to ack command:', e);
  }
}

// ---------------- Navigation & Enforcement Interceptors ----------------

chrome.webNavigation.onBeforeNavigate.addListener(async (details) => {
  if (details.frameId !== 0) return; // Main frame only
  const url = details.url;
  if (url.startsWith('chrome://') || url.startsWith('chrome-extension://') || url.startsWith('about:')) return;

  // Enforce emergency lockdown if active
  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
    const store = await chrome.storage.local.get(['fg_emergency_lockdown']);
    if (store && store.fg_emergency_lockdown) {
      redirectToBlockPage(details.tabId, url, {
        reason: 'Emergency App Stop by Administrator',
        policyName: 'Admin Remote Lockdown'
      });
      return;
    }
  }

  const evalResult = policyEngine.evaluate(url);
  if (evalResult.action === 'BLOCK') {
    redirectToBlockPage(details.tabId, url, evalResult);
  }
});

// ---------------- Active-Time Visibility & Idle Listeners ----------------

chrome.tabs.onActivated.addListener(async (activeInfo) => {
  try {
    const tab = await chrome.tabs.get(activeInfo.tabId);
    if (tab && tab.url && !tab.url.startsWith('chrome-extension://')) {
      sessionTracker.onTabActivated(tab.url, tab.id, tab.windowId);
      const evalResult = policyEngine.evaluate(tab.url);
      if (evalResult.action === 'BLOCK') {
        redirectToBlockPage(tab.id, tab.url, evalResult);
      }
    } else {
      sessionTracker.pauseSession();
    }
  } catch (err) {
    sessionTracker.pauseSession();
  }
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.url && tab.active && !changeInfo.url.startsWith('chrome-extension://')) {
    sessionTracker.onTabActivated(changeInfo.url, tabId, tab.windowId);
    const evalResult = policyEngine.evaluate(changeInfo.url);
    if (evalResult.action === 'BLOCK') {
      redirectToBlockPage(tabId, changeInfo.url, evalResult);
    }
  }
});

chrome.windows.onFocusChanged.addListener((windowId) => {
  sessionTracker.onWindowFocusChanged(windowId !== chrome.windows.WINDOW_ID_NONE);
});

if (chrome.idle) {
  chrome.idle.setDetectionInterval(60);
  chrome.idle.onStateChanged.addListener((newState) => {
    sessionTracker.onIdleStateChanged(newState);
  });
}

async function flushUsageToServer() {
  try {
    const token = await getOrFetchAuthToken();
    const devId = await getOrCreateDeviceId();
    const cached = await policyCache.getStoredData();
    const todayUsage = cached.todayUsage || {};
    const lastSynced = cached.lastSyncedUsage || {};
    const newSynced = { ...lastSynced };

    const usageDeltas = [];
    const todayStr = new Date().toISOString().split('T')[0];

    for (const [rawTarget, rawSec] of Object.entries(todayUsage)) {
      const target = String(rawTarget || '').toLowerCase().replace(/^www\./, '');
      const sec = Math.min(86400, Math.max(0, Number(rawSec) || 0));
      const prev = lastSynced[target] || 0;
      const delta = Math.min(43200, sec - prev);
      if (delta > 0 && target) {
        usageDeltas.push({
          id: `ext_delta_${devId}_${target}_${Date.now()}`,
          targetValue: target,
          durationSeconds: delta,
          date: todayStr
        });
        newSynced[target] = sec;
      }
    }

    if (usageDeltas.length > 0) {
      const headers = { 'Content-Type': 'application/json' };
      if (token) headers['Authorization'] = `Bearer ${token}`;

      const res = await fetch(`${API_BASE}/usage/sync`, {
        method: 'POST',
        headers: headers,
        body: JSON.stringify({
          deviceId: devId,
          idempotencyKey: `ext_batch_${devId}_${Date.now()}`,
          usageDeltas: usageDeltas
        })
      });

      if (res.ok) {
        await policyCache.setLastSyncedUsage(newSynced);
        console.log(`[FocusGuard Extension] Incremental usage synced (${usageDeltas.length} targets).`);
      }
    }

    await flushOfflineEvents();
  } catch (err) {
    console.warn('[FocusGuard Extension] Usage sync skipped (offline mode).');
  }
}

// Periodic Alarm for Incremental Usage Synchronization, Focus Expiry & Server Probe
if (chrome.alarms) {
  chrome.alarms.onAlarm.addListener(async (alarm) => {
    if (alarm.name === 'fg_focus_end') {
      policyEngine.setFocusSession(null);
      await policyCache.setFocusSession(null);
      await applyActivePoliciesAndDNR();
      if (chrome.notifications) {
        chrome.notifications.create({
          type: 'basic',
          iconUrl: '../icons/icon128.png',
          title: 'FocusGuard Focus Complete',
          message: 'Your focus session has ended and distraction blocks were lifted.'
        });
      }
      return;
    }

    if (alarm.name === 'fg_reconnect_watchdog') {
      const origin = await probeServerOrigin();
      if (origin && (!wsConnection || wsConnection.readyState !== WebSocket.OPEN)) {
        serverAvailable = true;
        await connectWebSocket();
        await syncPoliciesFromCloud();
      } else if (!origin) {
        serverAvailable = false;
        await setNetworkState('STANDALONE');
      }
      return;
    }

    if (alarm.name === 'fg_usage_sync') {
      // Ensure expired local focus sessions clear cleanly
      const cached = await policyCache.getStoredData();
      if (cached.focusSession && cached.focusSession.endsAtMs && Date.now() >= cached.focusSession.endsAtMs) {
        policyEngine.setFocusSession(null);
        await policyCache.setFocusSession(null);
        await applyActivePoliciesAndDNR();
      }

      const origin = await probeOrAutoStartServer(false);
      if (!origin) {
        serverAvailable = false;
        await setNetworkState('STANDALONE');
        return;
      }

      serverAvailable = true;
      if (!wsConnection || wsConnection.readyState !== WebSocket.OPEN) {
        reconnectAttempts = 0;
        await connectWebSocket(true);
        await syncPoliciesFromCloud();
      } else {
        const devId = await getOrCreateDeviceId();
        wsConnection.send(JSON.stringify({
          type: 'HEARTBEAT',
          deviceId: devId,
          platform: 'WEB_EXTENSION',
          timestamp: Date.now()
        }));
      }
      await flushUsageToServer();
    }
  });
}

// ---------------- Real-time Active Content Script Channel ----------------
if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onConnect) {
  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== 'focusguard-tracker') return;

    port.onMessage.addListener(async (msg) => {
      const tabId = port.sender?.tab?.id;
      if (!tabId || !msg || !msg.url) return;

      const normDomain = typeof DomainMatcher !== 'undefined'
        ? DomainMatcher.normalizeDomain(msg.hostname || msg.url)
        : (msg.hostname || 'unknown');

      if (msg.type === 'PAGE_ACTIVE_TICK') {
        const evalResult = policyEngine.evaluate(msg.url);
        if (evalResult.action === 'BLOCK') {
          const blockUrl = buildBlockPageUrl(normDomain, evalResult);
          try {
            port.postMessage({ type: 'ENFORCE_BLOCK', blockUrl });
          } catch (e) { }
          redirectToBlockPage(tabId, msg.url, evalResult);
        }
      } else if (msg.type === 'SPA_NAVIGATION') {
        const evalResult = policyEngine.evaluate(msg.url);
        if (evalResult.action === 'BLOCK') {
          const blockUrl = buildBlockPageUrl(normDomain, evalResult);
          try {
            port.postMessage({ type: 'ENFORCE_BLOCK', blockUrl });
          } catch (e) { }
          redirectToBlockPage(tabId, msg.url, evalResult);
        }
      }
    });
  });
}

// ---------------- Runtime Message Interceptors (Popup / UI Bridge) ----------------
if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.type === 'GET_STATUS') {
      (async () => {
        const devId = await getOrCreateDeviceId();
        const cached = await policyCache.getStoredData();
        const stored = await chrome.storage.local.get(['fg_pairing_status', 'focusguard_device_name', 'focusguard_token']);
        const domain = request.domain ? DomainMatcher.normalizeDomain(request.domain) : '';
        const evalRes = domain ? policyEngine.evaluate(domain) : null;
        const usedSeconds = domain ? policyEngine.getUsedSeconds(domain, null) : 0;
        const localPolicies = cached.localPolicies || [];
        const cloudPolicies = cached.policies || [];
        sendResponse({
          deviceId: devId,
          deviceName: stored.focusguard_device_name || 'Browser Extension',
          pairingStatus: stored.fg_pairing_status || (stored.focusguard_token ? 'PAIRED' : 'UNPAIRED'),
          networkState: currentNetworkState,
          serverAvailable,
          serverOrigin: SERVER_ORIGIN,
          nativeHostError: lastNativeHostError,
          policyVersion: currentPolicyVersion,
          policiesCount: localPolicies.length + cloudPolicies.length,
          localPolicies,
          cloudPolicies,
          todayUsage: cached.todayUsage || {},
          offlineQueueSize: (cached.offlineQueue || []).length,
          focusSession: policyEngine.focusSession || cached.focusSession,
          domainEval: evalRes,
          domainUsedSeconds: usedSeconds
        });
      })();
      return true; // Keep async channel open
    }

    if (request.type === 'ADD_LOCAL_POLICY') {
      (async () => {
        try {
          const cached = await policyCache.getStoredData();
          const localPolicies = Array.isArray(cached.localPolicies) ? [...cached.localPolicies] : [];
          const targetType = String(request.targetType || 'WEBSITE').toUpperCase();
          let targetValue = String(request.targetValue || '').trim();
          if (targetType === 'WEBSITE' || targetType === 'DOMAIN') {
            targetValue = DomainMatcher.normalizeDomain(targetValue).replace(/^www\./, '');
          } else {
            targetValue = targetValue.toUpperCase();
          }
          if (!targetValue) {
            sendResponse({ success: false, error: 'Target domain or category is required.' });
            return;
          }
          const mode = String(request.enforcementMode || 'BLOCK').toUpperCase() === 'ALLOW' ? 'ALLOW' : 'BLOCK';
          const limitMinutes = Math.max(0, Number(request.limitMinutes) || 0);
          const limitSeconds = mode === 'ALLOW' ? 0 : limitMinutes * 60;
          const policyId = request.id || `local_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
          const newPolicy = {
            id: policyId,
            name: (request.name || '').trim() || (mode === 'ALLOW' ? `Allow ${targetValue}` : (limitMinutes > 0 ? `${targetValue} (${limitMinutes}m/day)` : `Block ${targetValue}`)),
            enforcementMode: mode,
            limitSeconds,
            isEnabled: true,
            isLocal: true,
            targets: [{ targetType, targetValue }]
          };
          // Replace existing local policy for same target & mode if present
          const filtered = localPolicies.filter(p => {
            const firstTarget = (p.targets && p.targets[0]) || {};
            return !(String(firstTarget.targetValue || '').toLowerCase() === targetValue.toLowerCase() &&
              String(firstTarget.targetType || '').toUpperCase() === targetType);
          });
          filtered.unshift(newPolicy);
          await policyCache.setLocalPolicies(filtered);
          await applyActivePoliciesAndDNR();
          await enforceOnOpenTabs();
          sendResponse({ success: true, policy: newPolicy, localPolicies: filtered });
        } catch (err) {
          sendResponse({ success: false, error: err.message });
        }
      })();
      return true;
    }

    if (request.type === 'TOGGLE_LOCAL_POLICY') {
      (async () => {
        const cached = await policyCache.getStoredData();
        const localPolicies = (cached.localPolicies || []).map(p =>
          p.id === request.id ? { ...p, isEnabled: request.isEnabled !== undefined ? Boolean(request.isEnabled) : !p.isEnabled } : p
        );
        await policyCache.setLocalPolicies(localPolicies);
        await applyActivePoliciesAndDNR();
        await enforceOnOpenTabs();
        sendResponse({ success: true, localPolicies });
      })();
      return true;
    }

    if (request.type === 'DELETE_LOCAL_POLICY') {
      (async () => {
        const cached = await policyCache.getStoredData();
        const localPolicies = (cached.localPolicies || []).filter(p => p.id !== request.id);
        await policyCache.setLocalPolicies(localPolicies);
        await applyActivePoliciesAndDNR();
        sendResponse({ success: true, localPolicies });
      })();
      return true;
    }

    if (request.type === 'START_LOCAL_FOCUS') {
      (async () => {
        const mins = Math.max(1, Math.min(480, Number(request.durationMinutes) || 25));
        const endsAtMs = Date.now() + mins * 60_000;
        const focusObj = {
          isActive: true,
          isLocal: true,
          name: (request.name || '').trim() || `Local Focus (${mins}m)`,
          durationMinutes: mins,
          endsAtMs,
          allowedDomains: Array.isArray(request.allowedDomains) && request.allowedDomains.length > 0
            ? request.allowedDomains
            : ['github.com', 'stackoverflow.com', 'docs.google.com'],
          blockedDomains: Array.isArray(request.blockedDomains) && request.blockedDomains.length > 0
            ? request.blockedDomains
            : [
                'youtube.com', 'netflix.com', 'twitch.tv', 'instagram.com',
                'facebook.com', 'twitter.com', 'x.com', 'reddit.com', 'tiktok.com'
              ]
        };
        policyEngine.setFocusSession(focusObj);
        await policyCache.setFocusSession(focusObj);
        if (chrome.alarms) {
          chrome.alarms.create('fg_focus_end', { when: endsAtMs });
        }
        await applyActivePoliciesAndDNR();
        await enforceOnOpenTabs();
        sendResponse({ success: true, focusSession: focusObj });
      })();
      return true;
    }

    if (request.type === 'STOP_LOCAL_FOCUS') {
      (async () => {
        policyEngine.setFocusSession(null);
        await policyCache.setFocusSession(null);
        if (chrome.alarms) {
          chrome.alarms.clear('fg_focus_end');
        }
        await applyActivePoliciesAndDNR();
        sendResponse({ success: true });
      })();
      return true;
    }

    if (request.type === 'ENSURE_SERVER') {
      (async () => {
        const origin = await probeOrAutoStartServer(true);
        if (origin) {
          serverAvailable = true;
          await getOrFetchAuthToken();
          await fetchPoliciesFromServer();
          await checkActiveFocusFromServer();
          await applyActivePoliciesAndDNR();
          await connectWebSocket(true);
          await flushOfflineEvents();
          sendResponse({ ok: true, serverAvailable: true, serverOrigin: SERVER_ORIGIN });
        } else {
          sendResponse({ ok: false, serverAvailable: false, error: lastNativeHostError || 'Could not start local server' });
        }
      })();
      return true;
    }

    if (request.type === 'FORCE_SYNC') {
      (async () => {
        const origin = await probeOrAutoStartServer(true);
        const synced = Boolean(origin);
        if (synced) {
          serverAvailable = true;
          await getOrFetchAuthToken();
          await fetchPoliciesFromServer();
          await checkActiveFocusFromServer();
          await applyActivePoliciesAndDNR();
          await connectWebSocket(true);
          await flushUsageToServer();
        }
        const cached = await policyCache.getStoredData();
        sendResponse({
          success: synced,
          serverAvailable: synced,
          networkState: currentNetworkState,
          serverOrigin: SERVER_ORIGIN,
          nativeHostError: lastNativeHostError,
          policiesCount: (cached.localPolicies || []).length + (cached.policies || []).length
        });
      })();
      return true;
    }

    if (request.type === 'REQUEST_EXTRA_TIME') {
      (async () => {
        try {
          const token = await getOrFetchAuthToken();
          const devId = await getOrCreateDeviceId();
          const stored = await chrome.storage.local.get(['focusguard_device_name']);
          const devName = stored.focusguard_device_name || 'Chrome Extension';
          const res = await fetch(`${API_BASE}/requests/extension`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(token ? { 'Authorization': `Bearer ${token}` } : {})
            },
            body: JSON.stringify({
              deviceId: devId,
              deviceName: devName,
              targetValue: request.target || 'Restricted Domain',
              requestedMinutes: request.minutes || 15,
              reason: request.reason || 'Requested +15m from browser block screen'
            })
          });
          sendResponse({ success: res.ok });
        } catch (err) {
          sendResponse({ success: false, error: err.message });
        }
      })();
      return true;
    }

    if (request.type === 'SUBMIT_PAIRING_CODE') {
      (async () => {
        try {
          const origin = await probeOrAutoStartServer(true);
          if (!origin) {
            sendResponse({
              success: false,
              error: lastNativeHostError
                ? `Auto-start server unavailable (${lastNativeHostError}). Run ./scripts/install-autostart.sh once.`
                : 'FocusGuard local server is not running.'
            });
            return;
          }
          const devId = await getOrCreateDeviceId();
          const stored = await chrome.storage.local.get(['focusguard_device_name']);
          const devName = stored.focusguard_device_name || 'Browser Extension (Chrome)';
          let code = (request.code || '').trim().toUpperCase().replace(/\s+/g, '').replace(/_/g, '');
          if (code.startsWith('FG') && !code.startsWith('FG-')) {
            code = 'FG-' + code.slice(2);
          } else if (!code.startsWith('FG-') && code.length > 0) {
            code = 'FG-' + code;
          }

          const reqRes = await fetch(`${API_BASE}/pairing/request`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              pairingCode: code,
              deviceName: devName,
              platform: 'BROWSER_EXTENSION',
              clientType: 'EXTENSION',
              appVersion: '2.0.0',
              publicKey: 'simulated_ext_pubkey_' + devId,
              keyAlgorithm: 'Ed25519'
            })
          });

          if (!reqRes.ok) {
            const err = await reqRes.json().catch(() => ({}));
            sendResponse({ success: false, error: err.error?.message || 'Invalid or expired pairing code' });
            return;
          }

          const reqData = await reqRes.json();
          const sessionId = reqData.sessionId;

          let approved = false;
          for (let i = 0; i < 30; i++) {
            await new Promise(r => setTimeout(r, 1000));
            const pollRes = await fetch(`${API_BASE}/pairing/sessions/${sessionId}/status`);
            if (pollRes.ok) {
              const statusData = await pollRes.json();
              if (statusData.status === 'APPROVED') {
                await chrome.storage.local.set({
                  focusguard_token: statusData.deviceToken,
                  focusguard_device_token: statusData.deviceToken,
                  focusguard_device_id: statusData.deviceId,
                  fg_pairing_status: 'PAIRED'
                });
                authToken = statusData.deviceToken;
                cachedDeviceId = statusData.deviceId;
                approved = true;
                await initializeExtension();
                sendResponse({ success: true, deviceId: statusData.deviceId });
                break;
              } else if (statusData.status === 'REJECTED') {
                sendResponse({ success: false, error: 'Pairing request was rejected by account owner' });
                return;
              } else if (statusData.status === 'CANCELLED' || statusData.status === 'EXPIRED') {
                sendResponse({ success: false, error: 'Pairing session expired or cancelled' });
                return;
              }
            }
          }

          if (!approved) {
            sendResponse({ success: false, error: 'Pairing timed out waiting for owner approval' });
          }
        } catch (e) {
          sendResponse({ success: false, error: e.message || 'Pairing error' });
        }
      })();
      return true;
    }
  });
}

// Incognito Compliance Enforcement
if (typeof chrome !== 'undefined' && chrome.tabs && chrome.tabs.onCreated) {
  chrome.tabs.onCreated.addListener(async (tab) => {
    if (tab.incognito) {
      const allowed = await checkIncognitoAccess();
      if (!allowed) {
        console.warn('[FocusGuard Security] Incognito tab opened without extension access. Prompting compliance.');
        if (chrome.notifications) {
          chrome.notifications.create({
            type: 'basic',
            iconUrl: '../icons/icon128.png',
            title: 'FocusGuard Security Alert',
            message: 'Incognito protection requires "Allow in Incognito" access in chrome://extensions.'
          });
        }
      }
    }
  });
}

// Auto-recover immediately when browser/network connectivity returns on same Wi-Fi
if (typeof self !== 'undefined' && typeof self.addEventListener === 'function') {
  self.addEventListener('online', () => {
    console.log('[FocusGuard Extension] Network back online — reconnecting immediately...');
    reconnectAttempts = 0;
    wsFastCloseCount = 0;
    connectWebSocket(true);
    syncPoliciesFromCloud();
  });
}

// Lifecycle Init
initializeExtension();

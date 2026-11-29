/* FocusGuard 3D Real-OS Interactive Simulator
 * Real interactive macOS Sequoia, Windows 11 (Chrome MV3, Discord, VS Code),
 * Android 15 Pixel 8 Pro (Launcher, YouTube, Instagram, Chrome, FocusGuard Compose, VPN DNS),
 * Three.js 3D Studio Workstation, and 14-Step Viva Presenter.
 * CSE-3200 RUET · Roll 2203027 (Android, Windows) · Roll 2203036 (Web, Backend, macOS, Extension)
 */
'use strict';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const h = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => { const r = (Math.random() * 16) | 0; return (c === 'x' ? r : (r & 3) | 8).toString(16); }));
const pad = (n) => String(n).padStart(2, '0');
const fmt = (s) => `${pad(Math.floor(s / 60))}:${pad(s % 60)}`;
const shortU = (u) => u.slice(0, 8);

const PROTECTED = ['Finder', 'Terminal', 'VS Code', 'explorer.exe', 'code.exe', 'Xcode'];
const CATEGORY = {
  'youtube.com': 'entertainment', 'instagram.com': 'social', 'facebook.com': 'social', 'tiktok.com': 'entertainment',
  'netflix.com': 'entertainment', 'discord.exe': 'social', 'Discord': 'social', 'steam.exe': 'gaming',
  'github.com': 'productive', 'ruet.ac.bd': 'education', 'code.exe': 'productive', 'VS Code': 'productive',
  'Finder': 'system', 'explorer.exe': 'system', 'evil.com': 'unknown',
};
const DISTRACTION = new Set(['entertainment', 'social', 'gaming']);
const PSL = ['ac.bd', 'com.bd', 'edu.bd', 'co.uk', 'github.io', 'com', 'org', 'net', 'io', 'edu', 'bd'];

function normalizeHost(input) {
  let u = input.trim();
  if (!/^[a-z]+:\/\//i.test(u)) u = 'https://' + u;
  let host;
  try { host = new URL(u).hostname.toLowerCase().replace(/\.$/, ''); } catch { return null; }
  const labels = host.split('.');
  let suffix = '';
  for (let i = 0; i < labels.length; i++) { const cand = labels.slice(i).join('.'); if (PSL.includes(cand)) { suffix = cand; break; } }
  const sl = suffix ? suffix.split('.').length : 1;
  return { host, suffix: suffix || labels.slice(-1)[0], registrable: labels.slice(-(sl + 1)).join('.') };
}

function initialState() {
  return {
    mode: 'split',
    serverOnline: true,
    version: 7,
    budgetTotal: 90,
    focusMinsCompleted: 45,
    focus: null,
    lockdown: {},
    extra: {},
    policies: [
      { id: 'p1', name: 'YouTube Daily Cap', target: 'youtube.com', type: 'DOMAIN', limit: 30, enabled: true },
      { id: 'p2', name: 'Instagram Daily Cap', target: 'instagram.com', type: 'DOMAIN', limit: 20, enabled: true },
      { id: 'p3', name: 'Discord Desktop Cap', target: 'discord.exe', type: 'APP', limit: 30, enabled: true },
      { id: 'p4', name: 'TikTok 24/7 Block', target: 'tiktok.com', type: 'DOMAIN', limit: 0, enabled: true },
      { id: 'p5', name: 'Steam Gaming Cap', target: 'steam.exe', type: 'APP', limit: 15, enabled: true },
    ],
    allow: ['github.com', 'ruet.ac.bd', 'stackoverflow.com'],
    usage: { 'youtube.com': 28, 'instagram.com': 17, 'discord.exe': 26, 'github.com': 41, 'code.exe': 96, 'ruet.ac.bd': 12 },
    seen: [], seenSet: new Set(), events: 0, dedup: 0,
    pendingPair: [], pairCode: null, pairTTL: 0, pendingExt: [],
    audit: [
      { t: '00:10:04', msg: 'LOGIN_SUCCESS · Argon2id verified (demo@focusguard.local)' },
      { t: '00:12:18', msg: 'POLICY_SYNC · X-Policy-Version v7 broadcast to fleet' },
    ],
    authDemo: {
      email: 'demo@focusguard.local',
      hash: '$argon2id$v=19$m=65536,t=1,p=4$9fK2mP7xQ1sL4vR8$7a3c9e1d...',
      refreshSha: 'sha256:4d9e8a1b7c2f0e6a9d3b1c8e5f4a2d7c',
      rotations: 1,
    },
    lastAppResult: null,
    explain: '',
    rmTarget: 'all',

    /* Real OS states */
    mac: {
      app: 'FocusGuard', // FocusGuard | Finder | Discord | Safari | Terminal
      ownerTab: 'overview',
      closedApps: {},
      procs: ['FocusGuard', 'Finder', 'Discord', 'Safari', 'VS Code', 'Terminal'],
    },
    win: {
      net: true, paired: true, ver: 7, queue: [],
      app: 'chrome', // chrome | discord | vscode | steam | agent
      idle: false, crashed: false, killed: {},
      chromeUrl: 'https://github.com/rofazhasan/FocusGuard',
      chromeEval: null,
      extPopupOpen: false,
      discordMsgs: [
        { u: 'Rofaz', c: '#6366f1', t: 'Push the CSE-3200 viva build before 11 PM!' },
        { u: 'Teammate', c: '#10b981', t: 'Android FocusVpnService + Win32 tests 100% green.' },
        { u: 'GamingBot', c: '#ef4444', t: 'New match starting in 2 mins — join voice!' },
      ],
    },
    android: {
      net: true, paired: true, ver: 7, queue: [],
      screen: 'launcher', // launcher | youtube | instagram | chrome | focusguard | ruet
      fgTab: 'home', // home | vpn | device
      vpn: true, rebooting: false,
      browserUrl: 'https://www.ruet.ac.bd',
      ytPlaying: 'CSE-3200 System Design Lecture / Lo-Fi Beats',
      igLikes: 142, igLiked: false,
      overlay: null,
      toast: null,
      pkts: [
        { q: 'ruet.ac.bd', id: 0x4a19, block: false },
        { q: 'github.com', id: 0x4a25, block: false },
        { q: 'tiktokv.com', id: 0x4a2c, block: true },
      ],
    },
  };
}
let S = initialState();

/* ---------------- Core Decision & Score Engine ---------------- */
function budgetUsed() { let t = 0; for (const [k, v] of Object.entries(S.usage)) if (DISTRACTION.has(CATEGORY[k])) t += v; return t; }
function budgetTotal() { return S.budgetTotal + Object.values(S.extra).reduce((a, b) => a + b, 0); }
function policyFor(target) { return S.policies.find((p) => p.enabled && p.target === target); }
function calcScore() {
  const mDist = budgetUsed(), bCap = budgetTotal();
  const pFocus = Math.min(40, Math.floor((S.focusMinsCompleted / 60) * 40));
  const pAdh = Math.max(0, 30 - 2 * Math.max(0, mDist - bCap));
  const dDist = Math.min(20, 5 * Math.floor(mDist / 15));
  const pShield = Math.min(10, 2 * S.policies.filter((p) => p.enabled).length);
  return { score: Math.min(100, Math.max(0, pFocus + pAdh - dDist + pShield)), pFocus, pAdh, dDist, pShield };
}
function decide(target, devId) {
  const cat = CATEGORY[target] || 'unknown', dist = DISTRACTION.has(cat);
  const res = (action, reason, rule, priority) => ({ target, cat, action, reason, rule, priority });
  if (!target) return res('ALLOW', 'Idle', '—', 0);
  if (PROTECTED.includes(target) || cat === 'system') return res('ALLOW', 'Core-protected OS/IDE process.', 'PROTECTED', 999);
  if (devId && S.lockdown[devId] > 0 && !S.allow.includes(target)) return res('BLOCK', `Remote lockdown active (${fmt(S.lockdown[devId])} left).`, 'Emergency Lockdown', 500);
  if (S.focus && S.allow.includes(target)) return res('ALLOW', 'Permitted by Focus Allowlist.', 'Focus Allow', 300);
  if (S.focus && dist) return res('BLOCK', `Blocked during Deep Work Focus (${cat}).`, 'Focus Block', 200);
  if (S.allow.includes(target)) return res('ALLOW', 'Explicitly permitted by allowlist.', 'Allowlist', 150);
  const p = policyFor(target);
  if (p) {
    if (p.limit === 0) return res('BLOCK', `Strictly blocked 24/7 by '${p.name}'.`, 'Strict 24/7', 100);
    const lim = p.limit + (S.extra[target] || 0);
    if ((S.usage[target] || 0) >= lim) return res('BLOCK', `Daily budget exhausted (${S.usage[target]}/${lim}m).`, 'Budget Redirect', 95);
  }
  if (dist && budgetUsed() >= budgetTotal()) return res('BLOCK', `Shared cross-device budget exhausted (${budgetUsed()}/${budgetTotal()}m).`, 'Budget Redirect', 95);
  return res('ALLOW', p ? `Within daily budget (${S.usage[target] || 0}/${p.limit + (S.extra[target] || 0)}m).` : 'Traffic permitted.', 'Monitor', 50);
}

/* ---------------- Event Bus & Live Sync ---------------- */
function log(dir, msg) {
  const el = $('#log'); if (!el) return;
  const d = new Date(), ts = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  const cls = { up: 'up', dn: 'dn', sv: 'sv', er: 'er', wn: 'wn' }[dir] || '';
  const ar = { up: '▲', dn: '▼', sv: '●', er: '✕', wn: '!' }[dir] || '·';
  const div = document.createElement('div');
  div.innerHTML = `<span class="ts">${ts}</span> <span class="${cls}">${ar} ${h(msg)}</span>`;
  el.appendChild(div);
  while (el.children.length > 160) el.firstChild.remove();
  el.scrollTop = el.scrollHeight;
}
function audit(msg) { S.audit.unshift({ t: new Date().toLocaleTimeString(), msg }); S.audit.length = Math.min(S.audit.length, 20); }
function reachable(id) { const d = S[id]; return S.serverOnline && d.net && d.paired && !d.rebooting && !d.crashed; }

function emit(devId, type, payload, opts = {}) {
  const d = S[devId];
  const ev = { uuid: opts.uuid || uuid(), type, device: devId, payload };
  if (!reachable(devId)) {
    if (!d.paired) return null;
    d.queue.push(ev);
    log('wn', `${devId} offline → queued ${type} ${shortU(ev.uuid)} (FIFO=${d.queue.length})`);
    return ev;
  }
  if (window.FG3D) FG3D.spawnPacket(devId, 'up');
  log('up', `${devId} → POST /api/v1/events ${type} ${payload.target || ''} id=${shortU(ev.uuid)}`);
  serverIngest(ev);
  return ev;
}

function serverIngest(ev) {
  if (S.seenSet.has(ev.uuid)) {
    S.dedup++; S.seen.unshift({ uuid: ev.uuid, dup: true, type: ev.type });
    log('er', `server: duplicate UUID ${shortU(ev.uuid)} DROPPED (processed_usage_deltas PK)`);
    return;
  }
  S.seenSet.add(ev.uuid); S.seen.unshift({ uuid: ev.uuid, dup: false, type: ev.type });
  if (S.seen.length > 25) S.seen.length = 25;
  S.events++;
  if (ev.type === 'USAGE') {
    S.usage[ev.payload.target] = (S.usage[ev.payload.target] || 0) + ev.payload.minutes;
  } else if (ev.type === 'EXTENSION_REQUEST') {
    S.pendingExt.push({ id: 'ext_' + S.events, device: ev.device, target: ev.payload.target, minutes: 15 });
    log('sv', `server: +15m request from ${ev.device} for ${ev.payload.target} → notify MacBook Owner`);
  } else if (ev.type === 'PAIR_REQUEST') {
    if (ev.payload.code !== S.pairCode) return;
    S.pendingPair.push({ device: ev.device, code: ev.payload.code, name: 'Pixel 8 Pro (Android 15)' });
    log('sv', `server: PAIRING_REQUEST_RECEIVED → Owner approval banner shown on macOS`);
  }
}

function bumpPolicy(reason) {
  S.version++; audit(`POLICY_SYNC v${S.version}: ${reason}`);
  log('sv', `server: policy bumped → X-Policy-Version v${S.version}`);
  ['win', 'android'].forEach((id) => { if (reachable(id)) { S[id].ver = S.version; if (window.FG3D) FG3D.spawnPacket(id, 'dn'); } });
}

function dispatchCmd(target, cmd, args = {}) {
  const ids = target === 'all' ? ['win', 'android'] : [target];
  audit(`REMOTE_CMD ${cmd} → ${target}`);
  log('sv', `macOS Owner → POST /api/v1/commands ${cmd} target=${target}`);
  if (window.FG3D) FG3D.spawnPacket('mac', 'up');
  ids.forEach((id) => {
    if (!reachable(id)) { log('wn', `server: ${id} offline — command ${cmd} queued`); return; }
    if (window.FG3D) FG3D.spawnPacket(id, 'dn');
    log('dn', `ws → ${id}: COMMAND ${cmd} (ACK: SUCCEEDED)`);
    if (cmd === 'LOCKDOWN') S.lockdown[id] = (args.minutes || 25) * 60;
    else if (cmd === 'UNLOCK') { delete S.lockdown[id]; if (id === 'android' && S.android.overlay?.kind === 'lock') S.android.overlay = null; }
    else if (cmd === 'NUDGE') showToast(id, '💬 Controller Nudge', args.msg);
    else if (cmd === 'OPEN_URL') {
      if (id === 'win') { S.win.app = 'chrome'; winNavigate(args.url); }
      else { S.android.screen = 'chrome'; S.android.browserUrl = args.url; showToast('android', '🔗 Study URL Pushed', args.url); }
    } else if (cmd === 'GRANT') {
      showToast(id, '⏱ +15m Approved!', `Extra 15m granted for ${args.target}`);
      if (id === 'android') S.android.overlay = null;
    }
  });
}

function showToast(id, title, msg) {
  if (id === 'win') {
    const box = $('#win-toasts'); if (!box) return;
    const t = document.createElement('div'); t.className = 'toast'; t.innerHTML = `<b>${h(title)}</b><div>${h(msg)}</div>`;
    box.appendChild(t); setTimeout(() => t.remove(), 4500);
  } else if (id === 'android') {
    S.android.toast = { title, msg, until: Date.now() + 5000 };
  }
}

function reconnect(id) {
  if (!reachable(id)) return;
  const d = S[id];
  if (d.ver !== S.version) { log('dn', `server → ${id}: ETag catch-up v${d.ver} → v${S.version}`); d.ver = S.version; }
  while (d.queue.length) { const ev = d.queue.shift(); log('up', `${id} flush FIFO → ${ev.type} ${shortU(ev.uuid)}`); serverIngest(ev); }
}

function macControlApp(app, action) {
  log('sv', `macOS AppController → POST /api/v1/apps/control {"action":"${action}","app":"${app}"}`);
  if (PROTECTED.includes(app)) {
    log('er', `server → HTTP 403 Forbidden: CORE PROTECTED '${app}' cannot be terminated`);
    audit(`403 DENIED ${action} ${app} (CORE PROTECTED)`);
    S.lastAppResult = { ok: false, msg: `HTTP 403 CORE PROTECTED — '${app}' is on the immutable OS/IDE denylist!` };
    return;
  }
  if (app === 'discord.exe' || app === 'Discord') {
    S.mac.closedApps.Discord = action === 'QUIT_APP';
    if (action === 'QUIT_APP') { S.win.killed['discord.exe'] = true; if (S.win.app === 'discord') S.win.app = 'vscode'; showToast('win', '🛡 FocusGuard closed discord.exe', 'Remote QUIT_APP from macOS Owner'); }
    if (action === 'LAUNCH_APP') delete S.win.killed['discord.exe'];
  }
  S.lastAppResult = { ok: true, msg: `HTTP 200 OK — ${action} executed on ${app}` };
}

function winNavigate(url) {
  const n = normalizeHost(url); if (!n) return;
  S.win.chromeUrl = url.startsWith('http') ? url : 'https://' + url;
  const r = decide(n.registrable, 'win');
  S.win.chromeEval = { ...n, decision: r };
  log('sv', `Windows Chrome MV3: ${n.host} → PSL eTLD+1=${n.registrable} → ${r.action} (${r.rule} p${r.priority})`);
}

function pushDns(qname) {
  if (!S.android.vpn) return;
  const n = normalizeHost(qname); if (!n) return;
  let reg = n.registrable;
  if (reg === 'ytimg.com' || reg === 'googlevideo.com') reg = 'youtube.com';
  if (reg === 'tiktokv.com') reg = 'tiktok.com';
  const r = decide(reg, 'android');
  const block = r.action === 'BLOCK' && DISTRACTION.has(CATEGORY[reg]);
  S.android.pkts.push({ q: qname, id: (Math.random() * 65535) | 0, block });
  if (S.android.pkts.length > 32) S.android.pkts.shift();
}

function enforceAll() {
  // Android enforcement
  const a = S.android;
  if (S.lockdown.android > 0) a.overlay = { kind: 'lock' };
  else if (a.overlay?.kind === 'lock') a.overlay = null;
  if (!a.overlay && (a.screen === 'youtube' || a.screen === 'instagram')) {
    const tgt = a.screen === 'youtube' ? 'youtube.com' : 'instagram.com';
    const r = decide(tgt, 'android');
    if (r.action === 'BLOCK') { a.overlay = { kind: 'block', app: a.screen === 'youtube' ? 'YouTube' : 'Instagram', target: tgt, reason: r.reason }; pushDns(tgt); }
  }
  // Windows enforcement
  const w = S.win;
  if (!w.idle && !w.crashed && w.app === 'discord') {
    const r = decide('discord.exe', 'win');
    if (r.action === 'BLOCK') { w.killed['discord.exe'] = true; w.app = 'vscode'; showToast('win', '🛡 FocusGuard closed discord.exe', r.reason); log('sv', `Windows Agent: GetForegroundWindow=discord.exe → WM_CLOSE (${r.rule})`); }
  }
  if (w.app === 'chrome' && w.chromeUrl) {
    const n = normalizeHost(w.chromeUrl);
    if (n) w.chromeEval = { ...n, decision: decide(n.registrable, 'win') };
  }
}

/* ---------------- 14-STEP VIVA PRESENTER ---------------- */
const STEPS = [
  {
    short: '1. Arch', module: 'Part 1 · 3D & Multi-OS Architecture', owner: 'Roll 2203027 & 2203036', file: 'apps/web/server.js · backend/cmd/server/main.go',
    title: 'Real Multi-OS Ecosystem: macOS, Windows 11 & Android 15',
    desc: 'Try clicking ANY app right now! Open YouTube or Instagram on the Android Phone, chat in Discord or browse Chrome on Windows 11, or control the whole fleet from the MacBook Pro. Switch to "🌐 3D Studio" anytime to orbit the 3D workstation.',
    focus: ['mac', 'win', 'android'],
    wire: `Control Plane: Go :8080 (/api/v1/* + /ws) behind Node :3001 Single-Origin Proxy\nData Plane: Local enforcement on Android (VpnService), Windows (Win32), Chrome (MV3 DNR), macOS (App Shield)`,
    run() { S = initialState(); winNavigate('https://github.com/rofazhasan/FocusGuard'); log('sv', 'Step 1: All 3 real OSes live & synced at X-Policy-Version v7'); }
  },
  {
    short: '2. Auth', module: 'Part 2 · Security & Auth', owner: 'Roll 2203036', file: 'backend/internal/auth/service.go',
    title: 'Argon2id (64 MiB) Password Verification & JWT Refresh Rotation',
    desc: 'On the MacBook Owner Console (Auth tab), passwords verify with memory-hard Argon2id (m=64 MiB, t=1, p=4) in constant time. Refresh tokens are stored strictly as SHA-256 hashes and atomically rotated on every refresh.',
    focus: ['mac'],
    wire: `POST /api/v1/auth/login → Argon2idVerify(m=65536,t=1,p=4) [ConstantTimeCompare] = OK\nPOST /api/v1/auth/refresh → old token REVOKED, rotated #2`,
    run() { S = initialState(); S.mac.app = 'FocusGuard'; S.mac.ownerTab = 'auth'; S.authDemo.rotations = 2; S.authDemo.refreshSha = 'sha256:' + uuid().replace(/-/g, '').slice(0, 32); }
  },
  {
    short: '3. Pair', module: 'Part 3 · Cryptographic Pairing', owner: 'Roll 2203027 & 2203036', file: 'backend/internal/pairing/handler.go',
    title: 'Two-Phase Pairing (FG-RUET27 + Ed25519) Awaiting Owner Approval',
    desc: 'The MacBook generates a 5-min SHA-256 pairing code (FG-RUET27). The Pixel 8 Pro submits its Ed25519 public key. Watch the live Owner Approval Banner appear on macOS—click Approve live!',
    focus: ['mac', 'android'],
    wire: `MacBook → POST /api/v1/pairing/sessions → FG-RUET27 (SHA-256)\nAndroid → POST /api/v1/pairing/request (Ed25519 pubKey) → PAIRING_REQUEST_RECEIVED`,
    run() { S = initialState(); S.mac.app = 'FocusGuard'; S.mac.ownerTab = 'pair'; S.android.paired = false; S.android.screen = 'focusguard'; S.android.fgTab = 'device'; S.pairCode = 'FG-RUET27'; S.pairTTL = 290; S.pendingPair = [{ device: 'android', code: 'FG-RUET27', name: 'Pixel 8 Pro' }]; }
  },
  {
    short: '4. Sync', module: 'Part 3 · Policy Sync', owner: 'Roll 2203027 & 2203036', file: 'backend/internal/events/hub.go',
    title: 'Device Approved → Instant WebSocket Policy v7 Sync',
    desc: 'Owner approves Pixel 8 Pro → revocable 30-day credential issued, policies v7 pushed over WebSocket, and Android opens the real Jetpack Compose FocusGuard Dashboard showing 71/90m consumed.',
    focus: ['mac', 'android'],
    wire: `Owner → APPROVE FG-RUET27 → Ed25519 bound · WS POLICY_SYNC v7 → Pixel 8 Protected ●`,
    run() { S = initialState(); S.mac.ownerTab = 'pair'; S.android.screen = 'focusguard'; S.android.fgTab = 'home'; audit('PAIR_APPROVED · Pixel 8 Pro'); }
  },
  {
    short: '5. Real Phone', module: 'Part 4 · Real Android Usage', owner: 'Roll 2203027', file: 'apps/android/.../DashboardScreen.kt',
    title: 'Using Real YouTube on Android Drains the Shared Cross-Device Budget',
    desc: 'We tapped YouTube on the Pixel 8 Pro! You can literally click "+5m Watch" on the YouTube player to watch the shared budget tick up on the MacBook and Windows 11 in real time—until YouTube hits 30/30m and slams shut!',
    focus: ['android', 'mac'],
    wire: `Android YouTube foreground (28/30m) → emits USAGE delta UUID → Go Backend → MacBook Analytics updates live!`,
    run() { S = initialState(); S.android.screen = 'youtube'; S.mac.ownerTab = 'overview'; }
  },
  {
    short: '6. Exhaust', module: 'Part 4 · Simultaneous Block', owner: 'Roll 2203027 & 2203036', file: 'backend/internal/policies/simulator.go',
    title: 'Shared Budget Hits 90/90m → All 3 OSes Enforce Simultaneously!',
    desc: 'YouTube (30m) + Discord (35m) + Instagram (25m) = 90/90m! At the exact same moment: Android slams a block shield over YouTube, Windows sends WM_CLOSE to Discord (toast shown!), and Chrome MV3 redirects Instagram to block.html—while VS Code (96m) & GitHub (41m) stay untouched!',
    focus: ['android', 'win', 'mac'],
    wire: `Shared Budget = 90/90m (100%) → WS BROADCAST\n• Android: YouTube blocked  • Windows: discord.exe WM_CLOSE  • Chrome: DNR p95 block.html`,
    run() { S = initialState(); S.usage['youtube.com'] = 30; S.usage['discord.exe'] = 35; S.usage['instagram.com'] = 25; S.android.screen = 'youtube'; S.win.app = 'discord'; enforceAll(); S.win.app = 'chrome'; winNavigate('https://instagram.com'); }
  },
  {
    short: '7. macOS Shield', module: 'Part 5 · Control Other Apps', owner: 'Roll 2203036', file: 'backend/internal/appcontrol/handler.go',
    title: 'macOS App Controller: Quit Discord (200 OK) vs Finder (403 Protected)',
    desc: 'In MacBook FocusGuard (Apps tab), quitting Discord succeeds (200 OK & closes Discord), while attempting to quit Finder or explorer.exe triggers HTTP 403 CORE PROTECTED so the controller can never brick the OS!',
    focus: ['mac', 'win'],
    wire: `POST /api/v1/apps/control QUIT_APP Discord → 200 OK\nPOST /api/v1/apps/control QUIT_APP Finder  → 403 CORE PROTECTED (immutable denylist)`,
    run() { S = initialState(); S.mac.app = 'FocusGuard'; S.mac.ownerTab = 'apps'; macControlApp('Discord', 'QUIT_APP'); macControlApp('Finder', 'QUIT_APP'); }
  },
  {
    short: '8. Fleet Lock', module: 'Part 6 · Control Other Devices', owner: 'Roll 2203036 & 2203027', file: 'backend/internal/commands/handler.go',
    title: 'One-Click Remote Lockdown & Live Nudge Across Windows + Android',
    desc: 'From the MacBook Fleet tab, one click dispatches LOCKDOWN (25m) + a live banner nudge over WebSocket. Both the Windows 11 PC and Pixel 8 Pro lock immediately and reply ACK: SUCCEEDED.',
    focus: ['mac', 'win', 'android'],
    wire: `POST /api/v1/commands LOCKDOWN (25m) + NUDGE → Windows WS_EX_TOPMOST + Android Lock Shield`,
    run() { S = initialState(); S.mac.ownerTab = 'remote'; dispatchCmd('all', 'LOCKDOWN', { minutes: 25 }); dispatchCmd('all', 'NUDGE', { msg: 'CSE-3200 Viva Demo — Focus Mode Active!' }); enforceAll(); }
  },
  {
    short: '9. +15m Flow', module: 'Part 6 · Consent Extension', owner: 'Roll 2203027 & 2203036', file: 'backend/internal/appcontrol/handler.go · block.js',
    title: 'Student Requests "+15m" From Blocked Chrome → Live MacBook Approval',
    desc: 'YouTube is blocked in Windows Chrome. The student clicked "Ask Controller +15m". Look at the amber approval banner on the MacBook—click [Approve] right now to watch Chrome automatically unlock YouTube!',
    focus: ['win', 'mac'],
    wire: `Chrome block.html → POST /api/v1/requests/extension (+15m youtube.com)\nClick [Approve] on MacBook Owner banner to test live unlock!`,
    run() { S = initialState(); S.usage['youtube.com'] = 30; S.win.app = 'chrome'; winNavigate('https://www.youtube.com/watch?v=cse3200'); emit('win', 'EXTENSION_REQUEST', { target: 'youtube.com' }); }
  },
  {
    short: '10. VPN DNS', module: 'Part 7 · Android VpnService', owner: 'Roll 2203027', file: 'apps/android/.../FocusVpnService.kt',
    title: 'Android Local TUN (10.1.1.1/32) RFC 1035 NXDOMAIN DNS Sinkhole',
    desc: 'Open FocusGuard → VPN DNS on Pixel 8 Pro: FocusVpnService intercepts UDP :53 packets locally and synthesizes 31-byte RCODE=3 (NXDOMAIN) responses for youtube.com & tiktokv.com in ~4 ms while forwarding ruet.ac.bd & github.com.',
    focus: ['android'],
    wire: `TUN 10.1.1.1/32: ✕ Q youtube.com → RCODE=3 NXDOMAIN [31B] | → Q ruet.ac.bd → FORWARDED 8.8.8.8`,
    run() { S = initialState(); S.usage['youtube.com'] = 30; S.android.screen = 'focusguard'; S.android.fgTab = 'vpn'; S.android.pkts = [{ q: 'youtube.com', id: 0x4a12, block: true }, { q: 'ruet.ac.bd', id: 0x4a19, block: false }, { q: 'instagram.com', id: 0x4a21, block: true }, { q: 'github.com', id: 0x4a25, block: false }, { q: 'tiktokv.com', id: 0x4a2c, block: true }]; }
  },
  {
    short: '11. MV3 PSL', module: 'Part 8 · Chrome MV3 Extension', owner: 'Roll 2203036', file: 'apps/extension/background/service-worker.js',
    title: 'Chrome MV3 Public Suffix List Anti-Spoofing & Native DNR Popup',
    desc: 'In Windows Chrome, "youtube.com.evil.com" normalizes via PSL to eTLD+1 "evil.com" (no false positive), while "m.youtube.com" normalizes to "youtube.com" and triggers Chromium’s C++ DNR rule in 0–2 ms. Notice the live FG Extension Popup!',
    focus: ['win'],
    wire: `PSL: youtube.com.evil.com → evil.com (ALLOW) | m.youtube.com → youtube.com → DNR p95 BLOCK (0–2 ms)`,
    run() { S = initialState(); S.usage['youtube.com'] = 30; S.win.app = 'chrome'; S.win.extPopupOpen = true; winNavigate('https://youtube.com.evil.com'); winNavigate('https://m.youtube.com'); }
  },
  {
    short: '12. Win11', module: 'Part 9 · Windows 11 Native Client', owner: 'Roll 2203027', file: 'apps/windows/src-tauri · apps/windows-agent',
    title: 'Windows 11 Real VS Code, 60s Idle Pause, DPAPI & WAL Checkpoints',
    desc: 'Inside Windows 11, VS Code (code.exe) is productive and 403-protected. FocusGuard’s Win32 Agent tracks GetForegroundWindow(), pauses counting when GetLastInputInfo() > 60s idle, encrypts tokens with DPAPI, and writes 1s SQLite WAL checkpoints.',
    focus: ['win'],
    wire: `Win32 GetForegroundWindow()=code.exe (productive) · GetLastInputInfo() > 60s → IDLE PAUSED · DPAPI ✓`,
    run() { S = initialState(); S.win.app = 'agent'; S.win.idle = true; }
  },
  {
    short: '13. Offline', module: 'Part 10 · Offline & Idempotency', owner: 'Roll 2203027 & 2203036', file: 'backend/internal/usage/handler.go',
    title: 'Android Offline FIFO Queue + Lost-ACK Duplicate UUID Dropped (Dedup=1)',
    desc: 'Android went offline, queued 2 usage events locally, MacBook bumped policy to v8, Android reconnected (ETag catch-up + FIFO flush), and a simulated lost-ACK retry of the same UUID was dropped by processed_usage_deltas—ZERO double-counting!',
    focus: ['android', 'mac'],
    wire: `Offline FIFO flushed on reconnect → Lost-ACK retry of same UUID → PK conflict → DROPPED (Dedup = 1)`,
    run() { S = initialState(); S.android.net = false; const e1 = emit('android', 'USAGE', { target: 'instagram.com', minutes: 1 }); emit('android', 'USAGE', { target: 'instagram.com', minutes: 1 }); bumpPolicy('created netflix.com 24/7'); S.android.net = true; reconnect('android'); if (e1) { log('wn', `android: lost ACK → retrying UUID ${shortU(e1.uuid)}`); serverIngest(e1); } }
  },
  {
    short: '14. Limits', module: 'Part 11 · Diagnostics & Failure Modes', owner: 'Roll 2203027 & 2203036', file: 'Report Chapter 5 · 5-Point Diagnostics',
    title: '5-Point Diagnostics (5/5 PASS) + Honest Failure Modes (DoH + Outage)',
    desc: 'MacBook shows 5/5 PASS diagnostics (<10 ms). Android VPN shows opaque TCP 1.1.1.1:443 DoH traffic (mitigated by defense-in-depth DNR). Go Server is OFFLINE—yet Windows Chrome STILL FAILS CLOSED and blocks tiktok.com from local cache!',
    focus: ['mac', 'android', 'win'],
    wire: `Diagnostics: 5/5 PASS | DoH :443 opaque to UDP :53 (mitigated by DNR) | Go Server OFFLINE → Chrome Fail-Closed!`,
    run() { S = initialState(); S.mac.ownerTab = 'diag'; S.android.screen = 'focusguard'; S.android.fgTab = 'vpn'; S.android.pkts.push({ doh: true }); S.serverOnline = false; S.win.app = 'chrome'; winNavigate('https://tiktok.com'); }
  },
];

let CUR_STEP = 0, AUTO_TIMER = null;
function goStep(idx) {
  CUR_STEP = Math.max(0, Math.min(STEPS.length - 1, idx));
  const st = STEPS[CUR_STEP];
  $('#log').innerHTML = ''; $('#win-toasts').innerHTML = '';
  const prevMode = S.mode;
  st.run();
  S.mode = prevMode;
  $('#stepCounter').textContent = `${CUR_STEP + 1}/${STEPS.length}`;
  $('#stepModule').textContent = st.module;
  $('#stepOwner').textContent = st.owner;
  $('#stepFile').textContent = st.file;
  $('#stepTitle').textContent = st.title;
  $('#stepDesc').textContent = st.desc;
  $('#stepWire').textContent = st.wire;
  $('#btnPrev').disabled = CUR_STEP === 0;
  $('#btnNext').disabled = CUR_STEP === STEPS.length - 1;
  $$('.os-shell').forEach((p) => p.classList.remove('focus-ring'));
  (st.focus || []).forEach((f) => $('#shell-' + f)?.classList.add('focus-ring'));
  $('#chapterPills').innerHTML = STEPS.map((x, i) => `<button data-step="${i}" class="${i === CUR_STEP ? 'active' : i < CUR_STEP ? 'done' : ''}">${h(x.short)}</button>`).join('');
  render();
}

function setMode(m) {
  S.mode = m;
  $$('#modeBar button').forEach((b) => b.classList.toggle('on', b.dataset.mode === m));
  const is3d = m === '3d';
  $('#stage3d').hidden = !is3d;
  $('#desk').hidden = is3d;
  $('#desk').className = 'desk mode-' + (is3d ? 'split' : m);
  if (is3d && window.FG3D) {
    FG3D.init($('#canvas3d'), (picked) => setMode(picked));
    setTimeout(() => FG3D.resize(), 40);
  }
  render();
}

/* ---------------- RENDERING ALL 3 REAL OSES + 3D SCREENS ---------------- */
function render() {
  const used = budgetUsed(), tot = budgetTotal(), gs = calcScore();
  const now = new Date(), clk = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  $('#kServer').textContent = S.serverOnline ? 'ONLINE' : 'OFFLINE';
  $('#kServer').className = S.serverOnline ? 'ok' : 'bad';
  $('#kVersion').textContent = 'v' + S.version;
  $('#kBudget').textContent = `${used}/${tot}m`;
  $('#kBudget').className = 'mono ' + (used >= tot ? 'bad' : used >= tot * .8 ? 'warn' : '');
  $('#kEvents').textContent = S.events; $('#kDedup').textContent = S.dedup;
  $('#mac-ver').textContent = 'v' + S.version;
  $('#win-ver').textContent = 'v' + S.win.ver;
  $('#android-ver').textContent = S.android.paired ? 'v' + S.android.ver : 'unpaired';
  $('#win-dot').className = 'dot' + (reachable('win') ? '' : ' off');
  $('#android-dot').className = 'dot' + (reachable('android') ? '' : ' off');
  $('#win-net').checked = S.win.net; $('#android-net').checked = S.android.net;
  $('#mac-clock').textContent = clk; $('#android-clock').textContent = clk;

  renderMacOS(used, tot, gs);
  renderWindows11();
  renderAndroid(used, tot);
  renderInspector();

  if (window.FG3D) {
    FG3D.syncScreens({
      mac: { badge: `v${S.version} · ${gs.score}/100`, headline: `FocusGuard Command Center (${S.mac.app})`, rows: [`Shared Budget: ${used}/${tot} min`, `Fleet: Win11 + Pixel 8 + Chrome`, `Audit Events: ${S.audit.length}`], pct: used / tot },
      win: { locked: S.lockdown.win > 0, timer: fmt(S.lockdown.win || 0), badge: `v${S.win.ver}`, headline: `Active App: ${S.win.app.toUpperCase()}`, rows: [`URL: ${S.win.chromeUrl.replace('https://', '').slice(0, 26)}`, `Idle >60s: ${S.win.idle ? 'PAUSED' : 'Active'}`, `DPAPI + WAL: Verified`], pct: used / tot },
      android: { locked: S.lockdown.android > 0, timer: fmt(S.lockdown.android || 0), badge: S.android.vpn ? 'VPN ON' : 'VPN OFF', headline: `Screen: ${S.android.screen.toUpperCase()}`, rows: [`Budget: ${used}/${tot} min`, `YouTube: ${S.usage['youtube.com']}/30m`, `VPN NXDOMAIN: ${S.android.pkts.filter((p) => p.block).length}`], pct: used / tot },
    });
  }
}

/* 1. REAL MACOS SEQUOIA */
function renderMacOS(used, tot, gs) {
  $('#mac-active-menu').textContent = S.mac.app;
  const ban = [];
  S.pendingPair.forEach((p, i) => ban.push(`<div class="banner info">🔐 <b>Pairing:</b> ${h(p.name)} (${p.code}) <span class="grow"></span><button class="okb xs" data-pair-ok="${i}">Approve</button><button class="danger xs" data-pair-no="${i}">Reject</button></div>`));
  S.pendingExt.forEach((x, i) => ban.push(`<div class="banner warn">⏱ <b>+15m Request:</b> ${h(x.device)} (${h(x.target)}) <span class="grow"></span><button class="okb xs" data-ext-ok="${i}">Approve</button><button class="danger xs" data-ext-no="${i}">Deny</button></div>`));
  $('#mac-banners').innerHTML = ban.join('');

  const desk = $('#mac-desktop');
  const ae = document.activeElement;
  if (ae && desk.contains(ae) && /INPUT|SELECT/.test(ae.tagName)) return;

  if (S.mac.app === 'FocusGuard') {
    const tab = S.mac.ownerTab;
    let content = '';
    if (tab === 'overview') {
      content = `
        <div class="row" style="gap:7px">
          <div class="card" style="flex:1"><h4>Governance Score</h4><div class="metric ${gs.score < 45 ? 'bad' : 'ok'}">${gs.score}<span class="muted" style="font-size:12px">/100</span></div></div>
          <div class="card" style="flex:1.5"><h4>Shared Cross-Device Budget</h4><div class="metric mono">${used}<span class="muted" style="font-size:12px"> / ${tot}m</span></div><div class="bar ${used >= tot ? 'bad' : used >= tot * .8 ? 'warn' : ''}"><i style="width:${Math.min(100, used / tot * 100)}%"></i></div></div>
        </div>
        <div class="formula">S = P_focus(+${gs.pFocus}) + P_adh(+${gs.pAdh}) − D_dist(−${gs.dDist}) + P_shield(+${gs.pShield}) = <b class="ok">${gs.score}/100</b></div>
        <div class="card"><h4>Deep Work Fleet Focus</h4>${S.focus ? `<div class="row"><b class="mono warn">${fmt(S.focus.left)}</b><span class="grow"></span><button class="danger xs" id="focusEnd">End Focus</button></div>` : `<div class="row wrap">${[25, 45, 60].map((m) => `<button class="primary xs" data-focus="${m}">${m}m Lockdown</button>`).join('')}</div>`}</div>
        <div class="card"><h4>Live Telemetry (Productive Apps Excluded ✓)</h4><table class="t">${Object.entries(S.usage).sort((a, b) => b[1] - a[1]).map(([k, v]) => { const d = DISTRACTION.has(CATEGORY[k]); return `<tr><td class="mono">${h(k)}</td><td><span class="pill ${d ? 'warn' : 'ok'}">${CATEGORY[k]}</span></td><td class="mono">${v}m</td><td>${d ? '<span class="warn">counts</span>' : '<span class="ok">excluded ✓</span>'}</td></tr>`; }).join('')}</table></div>`;
    } else if (tab === 'apps') {
      content = `
        <div class="card"><h4>Host App Controller (AppleEvents / Win32)</h4><table class="t"><tr><th>Application</th><th>Guard</th><th>Control</th></tr>
        ${['Finder', 'VS Code', 'Discord', 'Safari', 'Terminal'].map((a) => `<tr><td class="mono">${a}</td><td>${PROTECTED.includes(a) ? '<span class="pill info">403 CORE</span>' : '<span class="pill warn">manageable</span>'}</td><td class="row"><button class="xs danger" data-mac-ac="QUIT_APP" data-app="${a}">Quit</button><button class="xs" data-mac-ac="LAUNCH_APP" data-app="${a}">Open</button></td></tr>`).join('')}</table>
        ${S.lastAppResult ? `<div class="banner ${S.lastAppResult.ok ? 'info' : 'bad'}">${h(S.lastAppResult.msg)}</div>` : ''}</div>`;
    } else if (tab === 'remote') {
      content = `
        <div class="card"><h4>Remote Multi-Device Fleet Control</h4><div class="row wrap">
          <select id="rmTarget">${[['all', 'All Enrolled Nodes'], ['win', 'Windows 11 PC'], ['android', 'Pixel 8 Pro']].map(([v, l]) => `<option value="${v}" ${S.rmTarget === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
          <button class="danger xs" data-rm="LOCKDOWN">🔒 Lockdown 25m</button><button class="okb xs" data-rm="UNLOCK">🔓 Unlock</button>
          <button class="primary xs" data-rm="NUDGE">💬 Nudge</button><button class="xs" data-rm="OPEN_URL">🔗 Push ruet.ac.bd</button></div></div>
        <div class="card"><h4>Immutable Security Audit Log</h4><div class="uuids" style="height:190px">${S.audit.map((a) => `<div><span class="muted">${a.t}</span> ${h(a.msg)}</div>`).join('')}</div></div>`;
    } else if (tab === 'pair') {
      content = `
        <div class="card"><h4>Cryptographic Pairing (SHA-256 + Ed25519)</h4>
          ${S.pairCode ? `<div class="row" style="gap:10px">${qrSvg(S.pairCode)}<div><div class="mono info" style="font-size:20px;font-weight:800">${S.pairCode}</div><div class="muted" style="font-size:10.5px">Single-use · 5m TTL · SHA-256 hashed</div></div></div>` : `<button class="primary xs" id="genCode">Generate FG-XXXXXX Code</button>`}
        </div>
        <div class="card"><h4>Paired Devices</h4><table class="t">
          <tr><td>DESKTOP-RUET-36 (Win 11)</td><td><span class="pill ok">paired v${S.win.ver}</span></td></tr>
          <tr><td>Pixel 8 Pro (Android 15)</td><td>${S.android.paired ? `<span class="pill ok">paired v${S.android.ver}</span>` : '<span class="pill warn">awaiting approval</span>'}</td></tr></table></div>`;
    } else if (tab === 'diag') {
      content = `<div class="card"><h4>5-Point Protection Diagnostics</h4><div style="margin-bottom:6px"><span class="pill ok">5 / 5 PASS</span> <span class="muted" style="font-size:10.5px">Go RSS: 24 MB / 0.3% CPU</span></div>
        ${[['Browser DNR Filter', '0–2 ms'], ['Android VPN DNS Sinkhole', '4 ms'], ['UsageStats Clock Norm.', '3 ms'], ['WebSocket Policy Fan-Out', '8 ms'], ['Offline Cache Lookup', '1 ms']].map(([n, m]) => `<div class="row" style="padding:4px 0;border-bottom:1px solid var(--border)"><b style="flex:1;font-size:11px">${n}</b><span class="mono info">${m}</span><span class="pill ok">PASS</span></div>`).join('')}</div>`;
    } else if (tab === 'auth') {
      content = `<div class="card"><h4>Argon2id + Refresh Token Rotation</h4>
        <div class="formula">Account: ${h(S.authDemo.email)}\nArgon2id: m=64 MiB, t=1, p=4 [ConstantTimeCompare=OK]\nRefresh: ${h(S.authDemo.refreshSha)}\nRotations: #${S.authDemo.rotations} (old session revoked)</div>
        <button class="primary xs" id="btnRotateJwt" style="margin-top:8px">↻ Rotate Refresh Token</button></div>`;
    }
    desk.innerHTML = `<div class="mac-win">
      <div class="mac-wtitle"><div class="lights"><i></i><i></i><i></i></div><b>FocusGuard Command Center v3.0</b><span class="grow"></span><span class="mono muted">:3001 → :8080</span></div>
      <div class="mac-wbody">
        <div class="tabs">${[['overview', 'Analytics'], ['apps', 'Apps'], ['remote', 'Fleet'], ['pair', 'Pairing'], ['diag', 'Diagnostics'], ['auth', 'Auth']].map(([k, l]) => `<button data-mtab="${k}" class="${tab === k ? 'on' : ''}">${l}</button>`).join('')}</div>
        ${content}
      </div></div>`;
  } else if (S.mac.app === 'Finder') {
    desk.innerHTML = `<div class="mac-win"><div class="mac-wtitle"><div class="lights"><i></i><i></i><i></i></div><b>Finder — FocusGuard Repository</b><span class="grow"></span><span class="pill info">403 CORE PROTECTED</span></div>
      <div class="mac-wbody"><div class="card"><h4>/Users/rofazhasan/coding/FocusGuard</h4>
        <div class="mono" style="font-size:11px;line-height:1.8">📁 apps/android/ (Roll 2203027)<br>📁 apps/windows/ (Roll 2203027)<br>📁 apps/web/ &amp; apps/extension/ &amp; apps/macos/ (Roll 2203036)<br>📁 backend/ (Go/Chi/WS · Roll 2203036)<br>📄 CSE3200_FocusGuard_Formal_Report.pdf (18 pages)</div>
      </div><div class="banner info">Finder is protected by FocusGuard's immutable HTTP 403 denylist.</div></div></div>`;
  } else if (S.mac.app === 'Discord') {
    desk.innerHTML = `<div class="mac-win"><div class="mac-wtitle"><div class="lights"><i></i><i></i><i></i></div><b>Discord (macOS)</b><span class="grow"></span><button class="danger xs" data-mac-ac="QUIT_APP" data-app="Discord">Test Shield Quit</button></div>
      <div class="mac-wbody" style="background:#313338"><div style="color:#fff;font-weight:700"># cse-3200-ruet</div><div style="color:#dbdee1;font-size:12px">FocusGuard's macOS AppleEvents collector monitors this window every 3s and can hide or quit it on demand!</div></div></div>`;
  } else {
    desk.innerHTML = `<div class="mac-win"><div class="mac-wtitle"><div class="lights"><i></i><i></i><i></i></div><b>${h(S.mac.app)} (macOS)</b></div><div class="mac-wbody"><div class="formula">$ make test\n✓ 14 Go backend packages PASS\n✓ 7 shared domain packages PASS\n✓ MV3 Extension + Proof A (macOS) + Proof B (Android) PASS</div></div></div>`;
  }

  $('#mac-dock').innerHTML = [
    ['FocusGuard', '🛡', '#3b82f6'], ['Finder', '😊', '#38bdf8'], ['Discord', '💬', '#6366f1'], ['Terminal', '❯_', '#1e293b'],
  ].map(([name, ico, bg]) => `<button class="dock-ico ${S.mac.app === name ? 'open' : ''} ${S.mac.closedApps[name] ? 'closed' : ''}" style="background:${bg}" data-mapp="${name}" title="${name}">${ico}</button>`).join('');
}

/* 2. REAL WINDOWS 11 PC */
function renderWindows11() {
  const w = S.win;
  const desk = $('#win-desktop');
  const ae = document.activeElement;
  if (!(ae && desk.contains(ae) && ae.tagName === 'INPUT')) {
    if (w.app === 'chrome') {
      const ev = w.chromeEval || { host: 'github.com', suffix: 'com', registrable: 'github.com', decision: decide('github.com', 'win') };
      const blocked = ev.decision.action === 'BLOCK';
      let pageHtml = '';
      if (ev.registrable === 'youtube.com') {
        pageHtml = `<div style="background:#0f0f0f;color:#fff;padding:12px;min-height:100%"><div class="row" style="margin-bottom:10px"><b style="color:#ef4444;font-size:15px">▶ YouTube</b><span class="grow"></span><button class="danger xs" data-watch="youtube.com">+5m Watch Video</button></div>
          <div style="height:150px;border-radius:10px;background:linear-gradient(135deg,#7f1d1d,#1e1b4b);display:grid;place-items:center;margin-bottom:10px"><div style="text-align:center"><div style="font-size:28px">▶</div><b>CSE-3200 Distributed Systems &amp; Chill</b><div style="font-size:11px;color:#cbd5e1">Used today: ${S.usage['youtube.com']} / ${30 + (S.extra['youtube.com'] || 0)} min</div></div></div></div>`;
      } else if (ev.registrable === 'ruet.ac.bd') {
        pageHtml = `<div style="padding:14px"><div style="background:#065f46;color:#fff;padding:12px;border-radius:9px;margin-bottom:10px"><b>Rajshahi University of Engineering &amp; Technology (RUET)</b><div style="font-size:11px">Department of Computer Science &amp; Engineering · Allow-Listed Education Portal ✓</div></div><p style="font-size:12px;color:#334155">CSE-3200 Software Development Project II — Submitted to Prof. Dr. Boshir Ahmed.</p></div>`;
      } else if (ev.registrable === 'github.com') {
        pageHtml = `<div style="padding:14px"><div class="row" style="margin-bottom:8px"><b>rofazhasan / FocusGuard</b><span class="pill ok">Public · Productive (Excluded ✓)</span></div><div class="formula" style="color:#e2e8f0">✓ Go Backend (:8080) · PostgreSQL 16 / SQLite WAL\n✓ Android Jetpack Compose + FocusVpnService\n✓ Windows 11 Tauri/Win32 · macOS App Shield · Chrome MV3</div></div>`;
      } else {
        pageHtml = `<div style="padding:14px"><h3 style="margin:0 0 6px">${h(ev.host)}</h3><div class="pill ok">PSL eTLD+1: ${h(ev.registrable)} · ${h(ev.decision.rule)}</div><p style="font-size:12px;color:#475569;margin-top:8px">Live webpage rendered inside Windows 11 Chrome with FocusGuard MV3 Extension active.</p></div>`;
      }

      const extPop = w.extPopupOpen ? `<div class="ext-pop"><div class="row" style="margin-bottom:6px"><b>🛡 FocusGuard MV3</b><span class="grow"></span><button class="xs ghost" id="closeExtPop">✕</button></div>
        <div class="mono" style="font-size:10px;color:#94a3b8;margin-bottom:6px">PSL: ${h(ev.host)} → <b class="info">${h(ev.registrable)}</b><br>DNR: <b class="${blocked ? 'bad' : 'ok'}">${h(ev.decision.rule)} (p${ev.decision.priority})</b></div>
        <div style="font-size:10.5px">YouTube: <b>${S.usage['youtube.com']}/${30 + (S.extra['youtube.com'] || 0)}m</b> · Instagram: <b>${S.usage['instagram.com']}/20m</b></div></div>` : '';

      desk.innerHTML = `<div class="win-app light">
        <div class="win-titlebar"><b>Google Chrome</b> · <span class="mono">${h(ev.registrable)}</span><span class="grow"></span><span>— ☐ ✕</span></div>
        <form class="ch-urlbar" id="winChromeForm"><span>🔒</span><input id="winChromeUrl" value="${h(w.chromeUrl)}" spellcheck="false"><button>Go</button><button type="button" class="ext-pill" id="toggleExtPop" title="FocusGuard MV3 Extension">FG</button></form>
        <div class="ch-bookmarks">${['youtube.com', 'm.youtube.com', 'youtube.com.evil.com', 'instagram.com', 'tiktok.com', 'ruet.ac.bd', 'github.com'].map((u) => `<button type="button" data-wgo="${u}">${u}</button>`).join('')}</div>
        <div class="win-body"><div class="ch-page">${pageHtml}${extPop}
          <div class="ch-overlay block-bg ${blocked ? 'show' : ''}">
            <div class="shield-ico">⛔</div><h3 style="margin:0">${h(ev.registrable)} Blocked by DNR</h3>
            <p style="margin:0;font-size:11.5px;color:#cbd5e1;max-width:260px">${h(ev.decision.reason)}</p>
            <span class="pill bad mono">DNR Priority ${ev.decision.priority} · 0–2 ms</span>
            <div class="row"><button class="primary xs" data-ask="win" data-target="${h(ev.registrable)}">Ask Controller +15m</button><button class="ghost xs" data-wgo="github.com">Back to GitHub</button></div>
          </div></div></div></div>`;
    } else if (w.app === 'discord') {
      desk.innerHTML = `<div class="win-app"><div class="win-titlebar"><b>Discord</b> · discord.exe (Win32 Foreground) <span class="grow"></span><button class="danger xs" data-watch="discord.exe">+5m Chat</button></div>
        <div class="discord-wrap"><div class="dc-side"><div class="dc-ch on"># cse-3200-ruet</div><div class="dc-ch"># gaming-lobby</div><div class="dc-ch"># memes</div><div class="mono muted" style="margin-top:auto;font-size:10px">Used: ${S.usage['discord.exe']}/30m</div></div>
        <div class="dc-chat">${w.discordMsgs.map((m) => `<div class="dc-msg"><div class="dc-av" style="background:${m.c}">${m.u[0]}</div><div><b>${m.u}</b><div style="font-size:11px">${h(m.t)}</div></div></div>`).join('')}
        <form class="row" id="dcForm" style="margin-top:auto"><input id="dcInput" placeholder="Message #cse-3200-ruet…" style="flex:1"><button class="primary xs">Send</button></form></div></div></div>`;
    } else if (w.app === 'vscode') {
      desk.innerHTML = `<div class="win-app"><div class="win-titlebar"><b>Visual Studio Code</b> · code.exe <span class="pill ok">Productive · 403 Protected</span></div>
        <div class="vscode-wrap"><span style="color:#6a9955">// backend/internal/usage/handler.go — Idempotent Delta Sync</span><br>insertDeltaQ := <span style="color:#ce9178">\`INSERT INTO processed_usage_deltas (id, device_id, target_value, date, duration_seconds) VALUES ($1,$2,$3,$4,$5)\`</span><br><span style="color:#569cd6">if</span> _, err := tx.ExecContext(ctx, insertDeltaQ, deltaID, ...); err != <span style="color:#569cd6">nil</span> {<br>&nbsp;&nbsp;logger.Info(<span style="color:#ce9178">"Duplicate retry dropped — zero double count!"</span>)<br>&nbsp;&nbsp;<span style="color:#569cd6">continue</span><br>}<br><br><span style="color:#6a9955">// Tracked time in code.exe: ${S.usage['code.exe']}m (strictly excluded from distraction budget!)</span></div></div>`;
    } else {
      desk.innerHTML = `<div class="win-app"><div class="win-titlebar"><b>FocusGuard Windows 11 Agent</b> · Rust/Tauri + Win32</div>
        <div class="win-body" style="padding:12px;gap:9px">
          <div class="card"><h4>Win32 Foreground &amp; Idle Monitor</h4><div class="mono" style="font-size:13px">${w.idle ? '<span class="warn">GetLastInputInfo() &gt; 60s → IDLE PAUSED</span>' : 'GetForegroundWindow() → active'}</div>
          <label class="row" style="margin-top:6px;font-size:11.5px"><input type="checkbox" id="wIdle" ${w.idle ? 'checked' : ''}> Simulate 60s Idle (AFK pause)</label></div>
          <div class="card"><h4>DPAPI Security &amp; WAL Crash Safety</h4><div class="formula">DPAPI Token: ✓ CryptProtectData (CurrentUser)\nSQLite WAL:  %LOCALAPPDATA%\\FocusGuard\\queue.db (1s checkpoint)\nPolicy Ver:  v${w.ver} · Offline Queue: ${w.queue.length}</div></div>
        </div></div>`;
    }
  }

  const ov = $('#win-overlay');
  if (S.lockdown.win > 0) {
    ov.className = 'win-overlay lock-bg show';
    ov.innerHTML = `<div class="shield-ico">🔒</div><h3 style="margin:0">Windows Workstation Locked</h3><div class="mono warn" style="font-size:28px;font-weight:800">${fmt(S.lockdown.win)}</div><p style="margin:0;font-size:12px;color:#cbd5e1">Remote lockdown from macOS Owner (WS_EX_TOPMOST).</p><button class="primary xs" data-ask="win" data-target="lockdown">Ask Controller +15m</button>`;
  } else ov.className = 'win-overlay';

  $('#win-taskbar').innerHTML = `<div class="tb-center">${[
    ['chrome', '🌐', 'Chrome MV3'], ['discord', '💬', 'Discord'], ['vscode', '💻', 'VS Code'], ['agent', '🛡', 'FocusGuard Agent'],
  ].map(([k, ic, title]) => `<button class="tb-btn ${w.app === k ? 'active' : ''} ${k === 'discord' && w.killed['discord.exe'] ? 'killed' : ''}" data-wapp="${k}" title="${title}">${ic}</button>`).join('')}</div>`;
}

/* 3. REAL ANDROID 15 PIXEL 8 PRO */
function renderAndroid(used, tot) {
  const a = S.android;
  $('#android-net-ico').textContent = a.net ? '5G ▂▄▆█' : '✈ Offline';
  $('#android-vpn-ico').textContent = a.vpn ? '🔑 VPN' : '';
  const toastEl = $('#android-toast');
  if (a.toast && a.toast.until > Date.now()) { toastEl.hidden = false; toastEl.innerHTML = `<b>${h(a.toast.title)}</b><div class="muted">${h(a.toast.msg)}</div>`; }
  else toastEl.hidden = true;

  const body = $('#android-body');
  if (a.screen === 'launcher') {
    const frac = Math.min(100, Math.round((used / tot) * 100));
    body.innerHTML = `<div class="a-launcher">
      <div class="a-widget"><div class="row"><b style="font-size:12px">🛡 FocusGuard</b><span class="grow"></span><span class="pill ${a.paired ? 'ok' : 'warn'}">${a.paired ? 'Protected' : 'Unpaired'}</span></div>
        <div class="mono" style="font-size:19px;font-weight:800;margin:4px 0">${used} / ${tot} min <span class="muted" style="font-size:11px">(${frac}%)</span></div>
        <div class="bar ${frac >= 100 ? 'bad' : frac >= 80 ? 'warn' : ''}"><i style="width:${frac}%"></i></div>
        <div class="muted" style="font-size:10px;margin-top:4px">Tap any app below to use this Pixel 8 Pro!</div></div>
      <div class="a-grid">
        <button class="a-appicon" data-aapp="youtube"><div class="sq" style="background:linear-gradient(135deg,#ef4444,#991b1b)">▶</div><span>YouTube</span></button>
        <button class="a-appicon" data-aapp="instagram"><div class="sq" style="background:linear-gradient(135deg,#f59e0b,#ec4899,#8b5cf6)">📷</div><span>Instagram</span></button>
        <button class="a-appicon" data-aapp="chrome"><div class="sq" style="background:linear-gradient(135deg,#3b82f6,#10b981)">🌐</div><span>Chrome</span></button>
        <button class="a-appicon" data-aapp="focusguard"><div class="sq" style="background:linear-gradient(135deg,#3b82f6,#6366f1)">🛡</div><span>FocusGuard</span></button>
        <button class="a-appicon" data-aapp="ruet"><div class="sq" style="background:linear-gradient(135deg,#059669,#064e3b)">🎓</div><span>RUET</span></button>
      </div></div>`;
  } else if (a.screen === 'youtube') {
    const lim = 30 + (S.extra['youtube.com'] || 0);
    body.innerHTML = `<div class="yt-app">
      <div class="yt-bar"><span style="color:#ef4444">▶</span> YouTube <span class="grow"></span><span class="mono pill warn">${S.usage['youtube.com']}/${lim}m</span></div>
      <div class="yt-player"><div style="font-size:32px">▶</div><div style="font-size:11.5px;font-weight:700;text-align:center;padding:0 10px">${h(a.ytPlaying)}</div>
        <button class="danger xs" data-watch="youtube.com">+2m Watch (Test Budget)</button></div>
      <div class="yt-card"><b>Up Next · Recommended</b><div class="muted" style="font-size:10.5px">Live UsageStatsManager tracks foreground time and syncs to MacBook &amp; Windows!</div></div></div>`;
  } else if (a.screen === 'instagram') {
    body.innerHTML = `<div class="ig-app">
      <div class="yt-bar">Instagram <span class="grow"></span><span class="mono pill warn">${S.usage['instagram.com']}/20m</span></div>
      <div class="ig-stories">${['RUET', 'CSE', 'Dev', 'AI', 'News'].map((s) => `<div class="ig-ring"><div>${s}</div></div>`).join('')}</div>
      <div style="height:175px;background:linear-gradient(135deg,#4c1d95,#be185d);display:grid;place-items:center;font-weight:800;font-size:15px">📱 Reels Feed · Live</div>
      <div style="padding:10px" class="row"><button class="xs" id="igLike">${a.igLiked ? '❤️' : '🤍'} ${a.igLikes}</button><span class="grow"></span><button class="danger xs" data-watch="instagram.com">+3m Scroll</button></div></div>`;
  } else if (a.screen === 'chrome') {
    const n = normalizeHost(a.browserUrl) || { host: 'ruet.ac.bd', registrable: 'ruet.ac.bd' };
    const r = decide(n.registrable, 'android');
    body.innerHTML = `<div style="flex:1;background:#fff;color:#111;display:flex;flex-direction:column">
      <form class="ch-urlbar" id="aChromeForm"><input id="aChromeUrl" value="${h(a.browserUrl)}" style="font-size:10.5px"><button class="xs">Go</button></form>
      <div class="ch-bookmarks">${['ruet.ac.bd', 'm.youtube.com', 'tiktok.com', 'github.com'].map((u) => `<button type="button" data-ago="${u}">${u}</button>`).join('')}</div>
      <div style="padding:14px;flex:1">${r.action === 'BLOCK' ? `<div style="text-align:center;padding-top:30px"><div style="font-size:32px">🛡️</div><b>DNS_PROBE_FINISHED_NXDOMAIN</b><p style="font-size:11px;color:#475569">FocusVpnService (10.1.1.1/32) returned RCODE=3 NXDOMAIN [31B] for ${h(n.registrable)}.</p></div>`
        : `<h3 style="margin:0 0 6px">${h(n.host)}</h3><span class="pill ok">DNS FORWARDED (8.8.8.8)</span><p style="font-size:11.5px;color:#475569;margin-top:8px">Browsing permitted by FocusGuard Android VpnService.</p>`}</div></div>`;
  } else if (a.screen === 'ruet') {
    body.innerHTML = `<div style="flex:1;background:#064e3b;color:#fff;padding:18px;display:flex;flex-direction:column;gap:10px"><h3>🎓 RUET Student Portal</h3><span class="pill ok">Allow-Listed Education App</span><p style="font-size:11.5px;color:#d1fae5">Never blocked during Focus Mode or Remote Lockdown.</p></div>`;
  } else {
    // Real FocusGuard Jetpack Compose App
    const frac = Math.min(1, used / tot), C = 2 * Math.PI * 30, col = frac >= 1 ? '#EF4444' : frac >= .8 ? '#F59E0B' : '#3B82F6';
    body.innerHTML = `<div style="padding:10px;display:flex;flex-direction:column;gap:9px;flex:1">
      <div class="tabs">${[['home', 'Compose'], ['vpn', 'VPN DNS'], ['device', 'Pair/Boot']].map(([k, l]) => `<button data-afg="${k}" class="${a.fgTab === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      ${a.fgTab === 'home' ? `
        <div class="card row" style="gap:12px"><svg width="68" height="68" style="transform:rotate(-90deg);flex:none"><circle cx="34" cy="34" r="30" stroke="#293650" stroke-width="7" fill="none"/><circle cx="34" cy="34" r="30" stroke="${col}" stroke-width="7" fill="none" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - frac)}"/></svg>
        <div><div class="mono muted" style="font-size:9px">ATTENTION BUDGET</div><div style="font-size:22px;font-weight:800;color:${col}">${used}<span class="muted" style="font-size:12px">/${tot}m</span></div><div class="muted" style="font-size:10px">${Math.max(0, tot - used)}m left today</div></div></div>
        <div class="card"><h4>Top Applications</h4>
          <div class="row" style="margin-bottom:5px"><b>YouTube</b><span class="grow"></span><span class="mono">${S.usage['youtube.com']}/${30 + (S.extra['youtube.com'] || 0)}m</span><button class="xs" data-aapp="youtube">Open</button></div>
          <div class="row"><b>Instagram</b><span class="grow"></span><span class="mono">${S.usage['instagram.com']}/20m</span><button class="xs" data-aapp="instagram">Open</button></div></div>`
        : a.fgTab === 'vpn' ? `
        <div class="card"><div class="row"><b>VpnService TUN (10.1.1.1/32)</b><span class="grow"></span><label class="sw"><input type="checkbox" id="aVpn" ${a.vpn ? 'checked' : ''}><i></i></label></div>
          <div class="mono ok" style="font-size:9.5px;margin-top:4px">● FocusGuardVpnThread · RFC 1035 NXDOMAIN</div></div>
        <div class="pkt">${a.pkts.slice(-18).map((p) => p.doh ? `<div class="warn">⚠ TCP 1.1.1.1:443 TLS (DoH) — opaque</div>` : `<div style="color:${p.block ? '#fca5a5' : '#94a3b8'}">${p.block ? '✕' : '→'} Q ${h(p.q)} ${p.block ? '<b>NXDOMAIN [31B]</b>' : 'FORWARDED'}</div>`).join('')}</div>
        <div class="row"><button class="xs" id="aDig">Query youtube.com</button><button class="xs warnb" id="aDoh">Test DoH :443</button></div>`
          : `<div class="card"><h4>Pairing &amp; BootReceiver</h4><div class="mono muted" style="font-size:10px">${a.paired ? 'Paired (Ed25519) · Room cache v' + a.ver : 'Awaiting MacBook Owner Approval (FG-RUET27)…'}</div>
          <button class="xs" id="aReboot" style="margin-top:8px">⟳ Simulate Reboot (BootReceiver)</button></div>`}
    </div>`;
  }

  const ov = $('#android-overlay');
  if (a.overlay?.kind === 'lock') {
    ov.className = 'phone-overlay lock-bg show';
    ov.innerHTML = `<div class="shield-ico">🔒</div><h3 style="margin:0">Locked by Controller</h3><div class="mono warn" style="font-size:26px;font-weight:800">${fmt(S.lockdown.android || 0)}</div><button class="primary xs" data-ask="android" data-target="lockdown">Ask Controller +15m</button>`;
  } else if (a.overlay?.kind === 'block') {
    ov.className = 'phone-overlay block-bg show';
    ov.innerHTML = `<div class="shield-ico">⛔</div><h3 style="margin:0">${h(a.overlay.app)} Blocked</h3><p style="margin:0;font-size:11px;color:#cbd5e1">${h(a.overlay.reason)}</p><button class="primary xs" data-ask="android" data-target="${h(a.overlay.target)}">Ask Controller +15m</button><button class="ghost xs" id="aGoLauncher">Home Screen</button>`;
  } else ov.className = 'phone-overlay';
}

function renderInspector() {
  $('#inspector').innerHTML = `<div class="row" style="gap:8px">
    <div style="flex:1"><b style="font-size:10.5px">Android FIFO</b><div class="q">${S.android.queue.length ? S.android.queue.map((e) => `<span>${shortU(e.uuid)}</span>`).join('') : '<span class="muted">synced</span>'}</div></div>
    <div style="flex:1"><b style="font-size:10.5px">Windows FIFO</b><div class="q">${S.win.queue.length ? S.win.queue.map((e) => `<span>${shortU(e.uuid)}</span>`).join('') : '<span class="muted">synced</span>'}</div></div></div>
    <div class="uuids">${S.seen.slice(0, 15).map((s) => `<div class="${s.dup ? 'bad' : 'ok'}">${s.dup ? '✕ DUP ' : '✓ NEW '}${s.uuid} <span class="muted">${s.type}</span></div>`).join('') || '<span class="muted">Use any app or click Next ▶ to watch live UUID ingestion…</span>'}</div>`;
}

function qrSvg(code) {
  let seed = [...code].reduce((a, c) => a * 31 + c.charCodeAt(0), 7) >>> 0;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
  let c = '';
  for (let y = 0; y < 21; y++) for (let x = 0; x < 21; x++) {
    const f = (x < 7 && y < 7) || (x > 13 && y < 7) || (x < 7 && y > 13);
    let b = f ? (x % 14 === 0 || x % 14 === 6 || y % 14 === 0 || y % 14 === 6 || (x % 14 > 1 && x % 14 < 5 && y % 14 > 1 && y % 14 < 5)) : rnd() > .5;
    c += `<i class="${b ? 'b' : ''}"></i>`;
  }
  return `<div class="qr">${c}</div>`;
}

/* ---------------- EVENTS & INTERACTIONS ---------------- */
document.addEventListener('click', (e) => {
  const t = e.target.closest('button'); if (!t) return;
  const ds = t.dataset;
  if (ds.mode) { setMode(ds.mode); return; }
  if (ds.step !== undefined) { goStep(+ds.step); return; }
  if (t.id === 'btnPrev') { goStep(CUR_STEP - 1); return; }
  if (t.id === 'btnNext') { goStep(CUR_STEP + 1); return; }
  if (t.id === 'btnReset') { goStep(0); return; }
  if (t.id === 'btnTogglePres') { $('#presBody').classList.toggle('collapsed'); return; }
  if (t.id === 'btnAuto') {
    if (AUTO_TIMER) { clearInterval(AUTO_TIMER); AUTO_TIMER = null; t.textContent = '▶ Auto'; }
    else { t.textContent = '⏸ Pause'; AUTO_TIMER = setInterval(() => { if (CUR_STEP < STEPS.length - 1) goStep(CUR_STEP + 1); else { clearInterval(AUTO_TIMER); AUTO_TIMER = null; t.textContent = '▶ Auto'; } }, 5000); }
    return;
  }
  if (t.id === 'hud3dLock') { dispatchCmd('all', 'LOCKDOWN', { minutes: 25 }); enforceAll(); render(); return; }
  if (t.id === 'hud3dUnlock') { dispatchCmd('all', 'UNLOCK'); enforceAll(); render(); return; }
  if (t.id === 'btnClearLog') { $('#log').innerHTML = ''; return; }
  if (ds.mtab) { S.mac.ownerTab = ds.mtab; render(); return; }
  if (ds.mapp) { S.mac.app = ds.mapp; render(); return; }
  if (ds.macAc) { macControlApp(ds.app, ds.macAc); enforceAll(); render(); return; }
  if (ds.focus) { S.focus = { left: +ds.focus * 60 }; bumpPolicy(`Focus ${ds.focus}m`); enforceAll(); render(); return; }
  if (t.id === 'focusEnd') { S.focus = null; bumpPolicy('Focus ended'); render(); return; }
  if (ds.rm) {
    if (ds.rm === 'NUDGE') dispatchCmd(S.rmTarget, 'NUDGE', { msg: 'CSE-3200 Viva — Keep Focusing!' });
    else if (ds.rm === 'OPEN_URL') dispatchCmd(S.rmTarget, 'OPEN_URL', { url: 'https://www.ruet.ac.bd' });
    else dispatchCmd(S.rmTarget, ds.rm, { minutes: 25 });
    enforceAll(); render(); return;
  }
  if (t.id === 'genCode') { S.pairCode = 'FG-' + Math.random().toString(36).slice(2, 8).toUpperCase(); S.pairTTL = 300; render(); return; }
  if (ds.pairOk !== undefined) { S.pendingPair.splice(+ds.pairOk, 1); S.android.paired = true; S.android.ver = S.version; S.pairCode = null; audit('PAIR_APPROVED · Pixel 8 Pro'); render(); return; }
  if (ds.pairNo !== undefined) { S.pendingPair.splice(+ds.pairNo, 1); render(); return; }
  if (ds.extOk !== undefined) {
    const x = S.pendingExt.splice(+ds.extOk, 1)[0];
    if (x.target === 'lockdown') { delete S.lockdown[x.device]; if (x.device === 'android') S.android.overlay = null; }
    else { S.extra[x.target] = (S.extra[x.target] || 0) + 15; bumpPolicy(`+15m granted for ${x.target}`); }
    dispatchCmd(x.device, 'GRANT', { target: x.target });
    enforceAll(); render(); return;
  }
  if (ds.extNo !== undefined) { S.pendingExt.splice(+ds.extNo, 1); render(); return; }
  if (t.id === 'btnRotateJwt') { S.authDemo.rotations++; S.authDemo.refreshSha = 'sha256:' + uuid().replace(/-/g, '').slice(0, 32); audit('JWT_ROTATED'); render(); return; }

  // Windows actions
  if (ds.wapp) { S.win.app = ds.wapp; enforceAll(); render(); return; }
  if (ds.wgo) { winNavigate(ds.wgo); enforceAll(); render(); return; }
  if (t.id === 'toggleExtPop') { S.win.extPopupOpen = !S.win.extPopupOpen; render(); return; }
  if (t.id === 'closeExtPop') { S.win.extPopupOpen = false; render(); return; }

  // Android actions
  if (ds.aapp) { S.android.screen = ds.aapp; S.android.overlay = null; if (ds.aapp === 'youtube') pushDns('youtube.com'); if (ds.aapp === 'instagram') pushDns('instagram.com'); enforceAll(); render(); return; }
  if (ds.afg) { S.android.fgTab = ds.afg; render(); return; }
  if (ds.ago) { S.android.browserUrl = 'https://' + ds.ago; pushDns(ds.ago); render(); return; }
  if (t.id === 'aNavHome' || t.id === 'aGoLauncher') { S.android.screen = 'launcher'; S.android.overlay = null; render(); return; }
  if (t.id === 'aNavBack') { S.android.screen = 'launcher'; S.android.overlay = null; render(); return; }
  if (t.id === 'aNavFG') { S.android.screen = 'focusguard'; S.android.overlay = null; render(); return; }
  if (t.id === 'igLike') { S.android.igLiked = !S.android.igLiked; S.android.igLikes += S.android.igLiked ? 1 : -1; render(); return; }
  if (t.id === 'aDig') { pushDns('youtube.com'); render(); return; }
  if (t.id === 'aDoh') { S.android.pkts.push({ doh: true }); log('wn', 'android: DoH TCP 1.1.1.1:443 opaque to UDP :53'); render(); return; }
  if (t.id === 'aReboot') { showToast('android', '⟳ BootReceiver', 'ACTION_BOOT_COMPLETED → FocusVpnService restored!'); log('sv', 'android: BootReceiver restored FocusVpnService'); render(); return; }

  // Live usage watching & +15m extension requests
  if (ds.watch) {
    const dev = ds.watch === 'discord.exe' ? 'win' : (S.android.screen === 'youtube' || S.android.screen === 'instagram') ? 'android' : 'win';
    const mins = ds.watch === 'youtube.com' ? 2 : 3;
    emit(dev, 'USAGE', { target: ds.watch, minutes: mins });
    enforceAll(); render(); return;
  }
  if (ds.ask) { emit(ds.ask, 'EXTENSION_REQUEST', { target: ds.target }); showToast(ds.ask, '⌛ Request Sent', 'Check MacBook Owner Console!'); render(); return; }
});

document.addEventListener('change', (e) => {
  const id = e.target.id;
  if (id === 'win-net') { S.win.net = e.target.checked; if (S.win.net) reconnect('win'); render(); }
  if (id === 'android-net') { S.android.net = e.target.checked; if (S.android.net) reconnect('android'); render(); }
  if (id === 'wIdle') { S.win.idle = e.target.checked; render(); }
  if (id === 'aVpn') { S.android.vpn = e.target.checked; render(); }
  if (id === 'rmTarget') S.rmTarget = e.target.value;
});

document.addEventListener('submit', (e) => {
  e.preventDefault();
  if (e.target.id === 'winChromeForm') { winNavigate($('#winChromeUrl').value); enforceAll(); render(); }
  if (e.target.id === 'aChromeForm') { S.android.browserUrl = $('#aChromeUrl').value; pushDns(S.android.browserUrl); render(); }
  if (e.target.id === 'dcForm') { const v = $('#dcInput').value.trim(); if (v) { S.win.discordMsgs.push({ u: 'You', c: '#38bdf8', t: v }); emit('win', 'USAGE', { target: 'discord.exe', minutes: 2 }); enforceAll(); render(); } }
});

$('#kpiServerBox').addEventListener('click', () => {
  S.serverOnline = !S.serverOnline;
  log(S.serverOnline ? 'sv' : 'er', S.serverOnline ? 'server: Go backend ONLINE' : 'server: Go backend OFFLINE (Fail-Closed active)');
  if (S.serverOnline) { reconnect('win'); reconnect('android'); }
  render();
});

document.addEventListener('keydown', (e) => {
  if (/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) return;
  if (e.key === 'ArrowRight') { e.preventDefault(); goStep(CUR_STEP + 1); }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); goStep(CUR_STEP - 1); }
  else if (e.key === 'r' || e.key === 'R') goStep(0);
});

goStep(0);
window.FG = { S: () => S, STEPS, goStep, setMode, render };

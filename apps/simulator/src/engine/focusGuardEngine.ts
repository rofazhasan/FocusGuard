export type WorkspaceMode = '3d' | 'split' | 'mac' | 'win' | 'android';
export type MacApp = 'FocusGuard' | 'Finder' | 'Discord' | 'Terminal';
export type OwnerTab = 'overview' | 'apps' | 'remote' | 'pair' | 'diag' | 'auth';
export type WinApp = 'chrome' | 'discord' | 'vscode' | 'agent';
export type AndroidScreen = 'launcher' | 'focusguard' | 'youtube' | 'instagram' | 'chrome' | 'ruet';
export type AndroidFgTab = 'home' | 'apps' | 'schedule' | 'stats' | 'vpn' | 'device';

export interface SimEvent {
  uuid: string;
  type: 'USAGE' | 'EXTENSION_REQUEST';
  device: 'win' | 'android';
  payload: Record<string, unknown>;
}

export interface PolicyRule {
  id: string;
  name: string;
  target: string;
  type: 'DOMAIN' | 'APP';
  limit: number;
  enabled: boolean;
}

export interface PolicyDecision {
  target: string;
  cat: string;
  action: 'ALLOW' | 'BLOCK';
  reason: string;
  rule: string;
  priority: number;
}

export interface SimState {
  serverOnline: boolean;
  version: number;
  budgetTotal: number;
  focusMinsCompleted: number;
  focusLeft: number | null;
  lockdown: Record<string, number>;
  extra: Record<string, number>;
  policies: PolicyRule[];
  allow: string[];
  usage: Record<string, number>;
  seen: Array<{ uuid: string; dup: boolean; type: string }>;
  seenIds: string[];
  events: number;
  dedup: number;
  pendingPair: Array<{ device: 'win' | 'android'; code: string; name: string }>;
  pairCode: string | null;
  pendingExt: Array<{ id: string; device: 'win' | 'android'; target: string; minutes: number }>;
  audit: Array<{ t: string; msg: string }>;
  logs: Array<{ id: string; ts: string; dir: 'up' | 'dn' | 'sv' | 'er' | 'wn'; msg: string }>;
  authDemo: {
    email: string;
    hash: string;
    refreshSha: string;
    rotations: number;
  };
  lastAppResult: { ok: boolean; msg: string } | null;
  rmTarget: 'all' | 'win' | 'android';
  mac: {
    app: MacApp;
    ownerTab: OwnerTab;
    closedApps: Record<string, boolean>;
  };
  win: {
    net: boolean;
    paired: boolean;
    ver: number;
    queue: SimEvent[];
    app: WinApp;
    idle: boolean;
    killed: Record<string, boolean>;
    chromeUrl: string;
    extPopupOpen: boolean;
    toasts: Array<{ id: string; title: string; msg: string }>;
    discordMsgs: Array<{ u: string; c: string; t: string }>;
  };
  android: {
    net: boolean;
    paired: boolean;
    ver: number;
    queue: SimEvent[];
    screen: AndroidScreen;
    fgTab: AndroidFgTab;
    vpn: boolean;
    browserUrl: string;
    igLikes: number;
    igLiked: boolean;
    overlay: { kind: 'lock' | 'block'; app?: string; target?: string; reason?: string } | null;
    toast: { title: string; msg: string } | null;
    pkts: Array<{ id: number; q?: string; block?: boolean; doh?: boolean }>;
    blockedApps: string[];
    alwaysOn: boolean;
    strict: boolean;
    protectSettings: boolean;
    focusLeft: number | null;
    blocksToday: number;
    sessionsDone: number;
    focusMinutesToday: number;
    schedules: Array<{ id: string; name: string; window: string; days: string; enabled: boolean }>;
  };
}

export interface VivaStep {
  short: string;
  module: string;
  owner: string;
  file: string;
  title: string;
  desc: string;
  focus: Array<'mac' | 'win' | 'android'>;
  wire: string;
}

export const PROTECTED_APPS = ['Finder', 'Terminal', 'VS Code', 'explorer.exe', 'code.exe', 'Xcode'];

export const CATEGORY: Record<string, string> = {
  'youtube.com': 'entertainment',
  'instagram.com': 'social',
  'facebook.com': 'social',
  'tiktok.com': 'entertainment',
  'netflix.com': 'entertainment',
  'discord.exe': 'social',
  Discord: 'social',
  'steam.exe': 'gaming',
  'github.com': 'productive',
  'ruet.ac.bd': 'education',
  'code.exe': 'productive',
  'VS Code': 'productive',
  Finder: 'system',
  'explorer.exe': 'system',
  'evil.com': 'unknown',
};

export const DISTRACTION = new Set(['entertainment', 'social', 'gaming']);

const PUBLIC_SUFFIXES = ['ac.bd', 'com.bd', 'edu.bd', 'co.uk', 'github.io', 'com', 'org', 'net', 'io', 'edu', 'bd'];

export function makeUuid(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

export function fmtTime(secs: number): string {
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function normalizeHost(raw: string): { host: string; suffix: string; registrable: string } | null {
  let u = raw.trim();
  if (!/^[a-z]+:\/\//i.test(u)) u = 'https://' + u;
  let host: string;
  try {
    host = new URL(u).hostname.toLowerCase().replace(/\.$/, '');
  } catch {
    return null;
  }
  const parts = host.split('.');
  let suffix = '';
  for (let i = 0; i < parts.length; i++) {
    const cand = parts.slice(i).join('.');
    if (PUBLIC_SUFFIXES.includes(cand)) {
      suffix = cand;
      break;
    }
  }
  const suffixParts = suffix ? suffix.split('.').length : 1;
  return {
    host,
    suffix: suffix || parts[parts.length - 1],
    registrable: parts.slice(-(suffixParts + 1)).join('.'),
  };
}

export function createInitialState(): SimState {
  return {
    serverOnline: true,
    version: 7,
    budgetTotal: 90,
    focusMinsCompleted: 45,
    focusLeft: null,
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
    usage: {
      'youtube.com': 28,
      'instagram.com': 17,
      'discord.exe': 26,
      'github.com': 41,
      'code.exe': 96,
      'ruet.ac.bd': 12,
    },
    seen: [],
    seenIds: [],
    events: 0,
    dedup: 0,
    pendingPair: [],
    pairCode: null,
    pendingExt: [],
    audit: [
      { t: '00:10:04', msg: 'LOGIN_SUCCESS · Argon2id verified (demo@focusguard.local)' },
      { t: '00:12:18', msg: 'POLICY_SYNC · X-Policy-Version v7 broadcast to fleet' },
    ],
    logs: [{ id: 'init1', ts: '00:12:18', dir: 'sv', msg: 'FocusGuard React 3D Simulator ready · Go :8080 Hub ONLINE · v7 synced' }],
    authDemo: {
      email: 'demo@focusguard.local',
      hash: '$argon2id$v=19$m=65536,t=1,p=4$9fK2mP7xQ1sL4vR8$7a3c9e1d...',
      refreshSha: 'sha256:4d9e8a1b7c2f0e6a9d3b1c8e5f4a2d7c',
      rotations: 1,
    },
    lastAppResult: null,
    rmTarget: 'all',
    mac: {
      app: 'FocusGuard',
      ownerTab: 'overview',
      closedApps: {},
    },
    win: {
      net: true,
      paired: true,
      ver: 7,
      queue: [],
      app: 'chrome',
      idle: false,
      killed: {},
      chromeUrl: 'https://github.com/rofazhasan/FocusGuard',
      extPopupOpen: false,
      toasts: [],
      discordMsgs: [
        { u: 'Rofaz', c: '#6366f1', t: 'Push the CSE-3200 viva build before 11 PM!' },
        { u: 'Teammate', c: '#10b981', t: 'Android FocusVpnService + Win32 tests 100% green.' },
        { u: 'GamingBot', c: '#ef4444', t: 'New match starting in 2 mins — join voice!' },
      ],
    },
    android: {
      net: true,
      paired: true,
      ver: 7,
      queue: [],
      screen: 'launcher',
      fgTab: 'home',
      vpn: true,
      browserUrl: 'https://www.ruet.ac.bd',
      igLikes: 142,
      igLiked: false,
      overlay: null,
      toast: null,
      pkts: [
        { id: 18969, q: 'ruet.ac.bd', block: false },
        { id: 18981, q: 'github.com', block: false },
        { id: 18988, q: 'tiktokv.com', block: true },
      ],
      blockedApps: ['youtube.com', 'instagram.com'],
      alwaysOn: false,
      strict: false,
      protectSettings: true,
      focusLeft: null,
      blocksToday: 2,
      sessionsDone: 1,
      focusMinutesToday: 25,
      schedules: [
        { id: 's1', name: 'Study', window: '6:00 PM – 9:00 PM', days: 'Every day', enabled: true },
        { id: 's2', name: 'Work', window: '9:00 AM – 5:00 PM', days: 'Weekdays', enabled: false },
      ],
    },
  };
}

export function getBudgetUsed(state: SimState): number {
  let sum = 0;
  for (const [target, mins] of Object.entries(state.usage)) {
    if (DISTRACTION.has(CATEGORY[target])) sum += mins;
  }
  return sum;
}

export function getBudgetTotal(state: SimState): number {
  return state.budgetTotal + Object.values(state.extra).reduce((a, b) => a + b, 0);
}

export function calcGovernanceScore(state: SimState) {
  const used = getBudgetUsed(state);
  const total = getBudgetTotal(state);
  const pFocus = Math.min(40, Math.floor((state.focusMinsCompleted / 60) * 40));
  const pAdh = Math.max(0, 30 - 2 * Math.max(0, used - total));
  const dDist = Math.min(20, 5 * Math.floor(used / 15));
  const pShield = Math.min(10, 2 * state.policies.filter((p) => p.enabled).length);
  return {
    score: Math.min(100, Math.max(0, pFocus + pAdh - dDist + pShield)),
    pFocus,
    pAdh,
    dDist,
    pShield,
  };
}

export function decidePolicy(state: SimState, target: string, devId?: 'win' | 'android'): PolicyDecision {
  const cat = CATEGORY[target] || 'unknown';
  const isDist = DISTRACTION.has(cat);
  const res = (action: 'ALLOW' | 'BLOCK', reason: string, rule: string, priority: number): PolicyDecision => ({
    target,
    cat,
    action,
    reason,
    rule,
    priority,
  });

  if (!target) return res('ALLOW', 'Idle', '—', 0);
  if (PROTECTED_APPS.includes(target) || cat === 'system') {
    return res('ALLOW', 'Core-protected OS/IDE process.', 'PROTECTED', 999);
  }
  if (devId && (state.lockdown[devId] || 0) > 0 && !state.allow.includes(target)) {
    return res('BLOCK', `Remote lockdown active (${fmtTime(state.lockdown[devId] || 0)} left).`, 'Emergency Lockdown', 500);
  }
  if (devId === 'android' && (state.android.focusLeft || state.android.alwaysOn) && state.android.blockedApps.includes(target)) {
    const label = state.android.focusLeft ? `Focus session (${fmtTime(state.android.focusLeft)})` : 'Always-on blocking';
    return res('BLOCK', `${label} via AccessibilityService.`, 'Android App Shield', 400);
  }
  if (state.focusLeft && state.allow.includes(target)) {
    return res('ALLOW', 'Permitted by Focus Allowlist.', 'Focus Allow', 300);
  }
  if (state.focusLeft && isDist) {
    return res('BLOCK', `Blocked during Deep Work Focus (${cat}).`, 'Focus Block', 200);
  }
  if (state.allow.includes(target)) {
    return res('ALLOW', 'Explicitly permitted by allowlist.', 'Allowlist', 150);
  }
  const pol = state.policies.find((p) => p.enabled && p.target === target);
  if (pol) {
    if (pol.limit === 0) {
      return res('BLOCK', `Strictly blocked 24/7 by '${pol.name}'.`, 'Strict 24/7', 100);
    }
    const cap = pol.limit + (state.extra[target] || 0);
    if ((state.usage[target] || 0) >= cap) {
      return res('BLOCK', `Daily budget exhausted (${state.usage[target]}/${cap}m).`, 'Budget Redirect', 95);
    }
  }
  if (isDist && getBudgetUsed(state) >= getBudgetTotal(state)) {
    return res('BLOCK', `Shared cross-device budget exhausted (${getBudgetUsed(state)}/${getBudgetTotal(state)}m).`, 'Budget Redirect', 95);
  }
  return res(
    'ALLOW',
    pol ? `Within daily budget (${state.usage[target] || 0}/${pol.limit + (state.extra[target] || 0)}m).` : 'Traffic permitted.',
    'Monitor',
    50
  );
}

export const VIVA_STEPS: VivaStep[] = [
  {
    short: '1. Arch',
    module: 'Part 1 · 3D & Multi-OS Architecture',
    owner: 'Roll 2203027 & 2203036',
    file: 'apps/web/server.js · backend/cmd/server/main.go',
    title: 'Real Multi-OS Ecosystem: macOS, Windows 11 & Android 15',
    desc: 'Try clicking ANY app right now! Open YouTube or Instagram on Pixel 8 Pro, chat in Discord or browse Chrome on Windows 11, or control the whole fleet from MacBook Pro. Switch to "3D Studio" anytime to orbit the Three.js workstation.',
    focus: ['mac', 'win', 'android'],
    wire: `Control Plane: Go :8080 (/api/v1/* + /ws) behind Node :3001 Single-Origin Proxy\nData Plane: Local enforcement on Android (VpnService), Windows (Win32), Chrome (MV3 DNR), macOS (App Shield)`,
  },
  {
    short: '2. Auth',
    module: 'Part 2 · Security & Auth',
    owner: 'Roll 2203036',
    file: 'backend/internal/auth/service.go',
    title: 'Argon2id (64 MiB) Password Verification & JWT Refresh Rotation',
    desc: 'On the MacBook Owner Console (Auth tab), passwords verify with memory-hard Argon2id (m=64 MiB, t=1, p=4) in constant time. Refresh tokens are stored strictly as SHA-256 digests and atomically rotated.',
    focus: ['mac'],
    wire: `POST /api/v1/auth/login → Argon2idVerify(m=65536,t=1,p=4) [ConstantTimeCompare] = OK\nPOST /api/v1/auth/refresh → old token REVOKED, rotated #2`,
  },
  {
    short: '3. Pair',
    module: 'Part 3 · Cryptographic Pairing',
    owner: 'Roll 2203027 & 2203036',
    file: 'backend/internal/pairing/handler.go',
    title: 'Two-Phase Pairing (FG-RUET27 + Ed25519) Awaiting Owner Approval',
    desc: 'MacBook generates a 5-min SHA-256 pairing code (FG-RUET27). Pixel 8 Pro submits its Ed25519 public key. Watch the live Owner Approval Banner appear on macOS—click Approve live!',
    focus: ['mac', 'android'],
    wire: `MacBook → POST /api/v1/pairing/sessions → FG-RUET27 (SHA-256)\nAndroid → POST /api/v1/pairing/request (Ed25519 pubKey) → PAIRING_REQUEST_RECEIVED`,
  },
  {
    short: '4. Sync',
    module: 'Part 3 · Policy Sync',
    owner: 'Roll 2203027 & 2203036',
    file: 'backend/internal/events/hub.go',
    title: 'Device Approved → Instant WebSocket Policy v7 Sync',
    desc: 'Owner approves Pixel 8 Pro → revocable 30-day credential issued, policies v7 pushed over WebSocket, and Android opens the real Jetpack Compose Dashboard showing 71/90m consumed.',
    focus: ['mac', 'android'],
    wire: 'Owner → APPROVE FG-RUET27 → Ed25519 bound · WS POLICY_SYNC v7 → Pixel 8 Protected ●',
  },
  {
    short: '5. Real Phone',
    module: 'Part 4 · Real Android Usage',
    owner: 'Roll 2203027',
    file: 'apps/android/.../DashboardScreen.kt',
    title: 'Using Real YouTube on Android Drains the Shared Cross-Device Budget',
    desc: 'We tapped YouTube on Pixel 8 Pro! Click "+2m Watch" on the YouTube player to watch the shared budget update live on MacBook and Windows 11—until YouTube hits 30/30m and FocusGuard slams a block overlay!',
    focus: ['android', 'mac'],
    wire: 'Android YouTube foreground (28/30m) → emits USAGE delta UUID → Go Backend → MacBook Analytics updates live!',
  },
  {
    short: '6. Exhaust',
    module: 'Part 4 · Simultaneous Block',
    owner: 'Roll 2203027 & 2203036',
    file: 'backend/internal/policies/simulator.go',
    title: 'Shared Budget Hits 90/90m → All 3 OSes Enforce Simultaneously!',
    desc: 'YouTube (30m) + Discord (35m) + Instagram (25m) = 90/90m! Android blocks YouTube, Windows closes discord.exe via WM_CLOSE, and Chrome MV3 redirects Instagram to block.html—while VS Code (96m) & GitHub (41m) stay untouched!',
    focus: ['android', 'win', 'mac'],
    wire: `Shared Budget = 90/90m (100%) → WS BROADCAST\n• Android: YouTube blocked  • Windows: discord.exe WM_CLOSE  • Chrome: DNR p95 block.html`,
  },
  {
    short: '7. macOS Shield',
    module: 'Part 5 · Control Other Apps',
    owner: 'Roll 2203036',
    file: 'backend/internal/appcontrol/handler.go',
    title: 'macOS App Controller: Quit Discord (200 OK) vs Finder (403 Protected)',
    desc: 'In MacBook FocusGuard (Apps tab), quitting Discord succeeds (200 OK & closes Discord), while attempting to quit Finder or explorer.exe returns HTTP 403 CORE PROTECTED so the host can never be bricked!',
    focus: ['mac', 'win'],
    wire: `POST /api/v1/apps/control QUIT_APP Discord → 200 OK\nPOST /api/v1/apps/control QUIT_APP Finder  → 403 CORE PROTECTED (immutable denylist)`,
  },
  {
    short: '8. Fleet Lock',
    module: 'Part 6 · Control Other Devices',
    owner: 'Roll 2203036 & 2203027',
    file: 'backend/internal/commands/handler.go',
    title: 'One-Click Remote Lockdown & Live Nudge Across Windows + Android',
    desc: 'From the MacBook Fleet tab, one click dispatches LOCKDOWN (25m) + a live banner nudge over WebSocket. Both the Windows 11 PC and Pixel 8 Pro lock immediately and reply ACK: SUCCEEDED.',
    focus: ['mac', 'win', 'android'],
    wire: 'POST /api/v1/commands LOCKDOWN (25m) + NUDGE → Windows WS_EX_TOPMOST + Android Lock Shield',
  },
  {
    short: '9. +15m Flow',
    module: 'Part 6 · Consent Extension',
    owner: 'Roll 2203027 & 2203036',
    file: 'backend/internal/appcontrol/handler.go · block.js',
    title: 'Student Requests "+15m" From Blocked Chrome → Live MacBook Approval',
    desc: 'YouTube is blocked in Windows Chrome. The student clicked "Ask Controller +15m". Look at the amber approval banner on MacBook—click [Approve] right now to watch Chrome automatically unlock YouTube!',
    focus: ['win', 'mac'],
    wire: `Chrome block.html → POST /api/v1/requests/extension (+15m youtube.com)\nClick [Approve] on MacBook Owner banner to test live unlock!`,
  },
  {
    short: '10. VPN DNS',
    module: 'Part 7 · Android VpnService',
    owner: 'Roll 2203027',
    file: 'apps/android/.../FocusVpnService.kt',
    title: 'Android Local TUN (10.1.1.1/32) RFC 1035 NXDOMAIN DNS Sinkhole',
    desc: 'Open FocusGuard → VPN DNS on Pixel 8 Pro: FocusVpnService intercepts UDP :53 locally and synthesizes 31-byte RCODE=3 (NXDOMAIN) responses for youtube.com & tiktokv.com in ~4 ms while forwarding ruet.ac.bd & github.com.',
    focus: ['android'],
    wire: 'TUN 10.1.1.1/32: ✕ Q youtube.com → RCODE=3 NXDOMAIN [31B] | → Q ruet.ac.bd → FORWARDED 8.8.8.8',
  },
  {
    short: '11. MV3 PSL',
    module: 'Part 8 · Chrome MV3 Extension',
    owner: 'Roll 2203036',
    file: 'apps/extension/background/service-worker.js',
    title: 'Chrome MV3 Public Suffix List Anti-Spoofing & Native DNR Popup',
    desc: 'In Windows Chrome, "youtube.com.evil.com" normalizes via PSL to eTLD+1 "evil.com" (no false positive), while "m.youtube.com" normalizes to "youtube.com" and triggers Chromium’s C++ DNR rule in 0–2 ms.',
    focus: ['win'],
    wire: 'PSL: youtube.com.evil.com → evil.com (ALLOW) | m.youtube.com → youtube.com → DNR p95 BLOCK (0–2 ms)',
  },
  {
    short: '12. Win11',
    module: 'Part 9 · Windows 11 Native Client',
    owner: 'Roll 2203027',
    file: 'apps/windows/src-tauri · apps/windows-agent',
    title: 'Windows 11 Real VS Code, 60s Idle Pause, DPAPI & WAL Checkpoints',
    desc: 'Inside Windows 11, VS Code (code.exe) is productive and 403-protected. FocusGuard’s Win32 Agent tracks GetForegroundWindow(), pauses when GetLastInputInfo() > 60s idle, encrypts tokens with DPAPI, and writes 1s SQLite WAL checkpoints.',
    focus: ['win'],
    wire: 'Win32 GetForegroundWindow()=code.exe (productive) · GetLastInputInfo() > 60s → IDLE PAUSED · DPAPI ✓',
  },
  {
    short: '13. Offline',
    module: 'Part 10 · Offline & Idempotency',
    owner: 'Roll 2203027 & 2203036',
    file: 'backend/internal/usage/handler.go',
    title: 'Android Offline FIFO Queue + Lost-ACK Duplicate UUID Dropped (Dedup=1)',
    desc: 'Android went offline, queued 2 usage events locally, MacBook bumped policy to v8, Android reconnected (ETag catch-up + FIFO flush), and a simulated lost-ACK retry of the same UUID was dropped—ZERO double-counting!',
    focus: ['android', 'mac'],
    wire: 'Offline FIFO flushed on reconnect → Lost-ACK retry of same UUID → PK conflict → DROPPED (Dedup = 1)',
  },
  {
    short: '14. Limits',
    module: 'Part 11 · Diagnostics & Failure Modes',
    owner: 'Roll 2203027 & 2203036',
    file: 'Report Chapter 5 · 5-Point Diagnostics',
    title: '5-Point Diagnostics (5/5 PASS) + Honest Failure Modes (DoH + Outage)',
    desc: 'MacBook shows 5/5 PASS diagnostics (<10 ms). Android VPN shows opaque TCP 1.1.1.1:443 DoH traffic (mitigated by defense-in-depth DNR). Go Server is OFFLINE—yet Windows Chrome STILL FAILS CLOSED and blocks tiktok.com!',
    focus: ['mac', 'android', 'win'],
    wire: 'Diagnostics: 5/5 PASS | DoH :443 opaque to UDP :53 (mitigated by DNR) | Go Server OFFLINE → Chrome Fail-Closed!',
  },
];

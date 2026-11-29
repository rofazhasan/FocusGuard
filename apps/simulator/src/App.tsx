import React, { useCallback, useEffect, useState } from 'react';
import {
  Box,
  ChevronLeft,
  ChevronRight,
  Laptop,
  LayoutGrid,
  Monitor,
  Play,
  Pause,
  RotateCcw,
  Smartphone,
  GraduationCap,
  Volume2,
  VolumeX,
  Activity,
  X,
} from 'lucide-react';
import {
  CATEGORY,
  DISTRACTION,
  PROTECTED_APPS,
  VIVA_STEPS,
  calcGovernanceScore,
  createInitialState,
  decidePolicy,
  fmtTime,
  getBudgetTotal,
  getBudgetUsed,
  makeUuid,
  normalizeHost,
  type AndroidFgTab,
  type AndroidScreen,
  type MacApp,
  type OwnerTab,
  type SimEvent,
  type SimState,
  type WinApp,
  type WorkspaceMode,
} from './engine/focusGuardEngine';
import { playTone, setSoundEnabled } from './engine/sound';
import { Studio3D } from './components/Studio3D';
import { MacOSDesktop } from './components/MacOSDesktop';
import { Windows11Desktop } from './components/Windows11Desktop';
import { AndroidPhone } from './components/AndroidPhone';

function nowStr() {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}
function addLog(s: SimState, dir: 'up' | 'dn' | 'sv' | 'er' | 'wn', msg: string) {
  s.logs = [...s.logs.slice(-120), { id: makeUuid(), ts: nowStr(), dir, msg }];
}
function addAudit(s: SimState, msg: string) {
  s.audit = [{ t: nowStr(), msg }, ...s.audit.slice(0, 19)];
}
function isReachable(s: SimState, dev: 'win' | 'android') {
  return s.serverOnline && s[dev].net && s[dev].paired;
}

function enforce(s: SimState): boolean {
  let triggeredBlock = false;
  if ((s.lockdown.android || 0) > 0) {
    s.android.overlay = { kind: 'lock' };
  } else if (s.android.overlay?.kind === 'lock') {
    s.android.overlay = null;
  }
  if (!s.android.overlay && (s.android.screen === 'youtube' || s.android.screen === 'instagram' || s.android.screen === 'chrome')) {
    const tgt =
      s.android.screen === 'youtube'
        ? 'youtube.com'
        : s.android.screen === 'instagram'
          ? 'instagram.com'
          : 'chrome';
    const appLabel =
      s.android.screen === 'youtube'
        ? 'YouTube'
        : s.android.screen === 'instagram'
          ? 'Instagram'
          : 'WebView Shell';
    const r = decidePolicy(s, tgt, 'android');
    if (r.action === 'BLOCK') {
      s.android.overlay = { kind: 'block', app: appLabel, target: tgt, reason: r.reason };
      s.android.blocksToday += 1;
      triggeredBlock = true;
    }
  }
  if (!s.win.idle && s.win.app === 'discord') {
    const r = decidePolicy(s, 'discord.exe', 'win');
    if (r.action === 'BLOCK') {
      s.win.killed['discord.exe'] = true;
      s.win.app = 'vscode';
      s.win.toasts = [...s.win.toasts.slice(-2), { id: makeUuid(), title: 'FocusGuard closed discord.exe', msg: r.reason }];
      addLog(s, 'sv', `Windows Agent: GetForegroundWindow=discord.exe → WM_CLOSE (${r.rule})`);
      triggeredBlock = true;
    }
  }
  return triggeredBlock;
}

function ingestEvent(s: SimState, ev: SimEvent) {
  if (s.seenIds.includes(ev.uuid)) {
    s.dedup += 1;
    s.seen = [{ uuid: ev.uuid, dup: true, type: ev.type }, ...s.seen.slice(0, 20)];
    addLog(s, 'er', `server: duplicate UUID ${ev.uuid.slice(0, 8)} DROPPED (processed_usage_deltas PK)`);
    return;
  }
  s.seenIds = [...s.seenIds, ev.uuid];
  s.seen = [{ uuid: ev.uuid, dup: false, type: ev.type }, ...s.seen.slice(0, 20)];
  s.events += 1;
  if (ev.type === 'USAGE') {
    const t = String(ev.payload.target);
    const m = Number(ev.payload.minutes || 1);
    s.usage = { ...s.usage, [t]: (s.usage[t] || 0) + m };
  } else if (ev.type === 'EXTENSION_REQUEST') {
    s.pendingExt = [...s.pendingExt, { id: 'ext_' + s.events, device: ev.device, target: String(ev.payload.target), minutes: 15 }];
    addLog(s, 'sv', `server: +15m request from ${ev.device} (${String(ev.payload.target)}) → MacBook approval banner`);
  }
}

function emitEvent(s: SimState, dev: 'win' | 'android', type: SimEvent['type'], payload: Record<string, unknown>, customUuid?: string) {
  const ev: SimEvent = { uuid: customUuid || makeUuid(), type, device: dev, payload };
  if (!isReachable(s, dev)) {
    if (s[dev].paired) {
      s[dev].queue = [...s[dev].queue, ev];
      addLog(s, 'wn', `${dev} offline → queued ${type} ${ev.uuid.slice(0, 8)} (FIFO=${s[dev].queue.length})`);
    }
    return ev;
  }
  addLog(s, 'up', `${dev} → POST /api/v1/events ${type} ${String(payload.target || '')} id=${ev.uuid.slice(0, 8)}`);
  ingestEvent(s, ev);
  return ev;
}

function buildStepState(idx: number): SimState {
  const s = createInitialState();
  s.logs = [];
  if (idx === 0) {
    addLog(s, 'sv', 'Step 1: Real macOS, Windows 11 & Android 15 synced at X-Policy-Version v7');
  } else if (idx === 1) {
    s.mac.ownerTab = 'auth';
    s.authDemo.rotations = 2;
    s.authDemo.refreshSha = 'sha256:' + makeUuid().replace(/-/g, '').slice(0, 32);
    addLog(s, 'sv', 'Step 2: Argon2id (64 MiB) verified + SHA-256 refresh token rotated #2');
  } else if (idx === 2) {
    s.mac.ownerTab = 'pair';
    s.android.paired = false;
    s.android.screen = 'focusguard';
    s.android.fgTab = 'device';
    s.pairCode = 'FG-RUET27';
    s.pendingPair = [{ device: 'android', code: 'FG-RUET27', name: 'Pixel 8 Pro' }];
    addLog(s, 'up', 'android → POST /api/v1/pairing/request (FG-RUET27 + Ed25519)');
  } else if (idx === 3) {
    s.mac.ownerTab = 'pair';
    s.android.screen = 'focusguard';
    s.android.fgTab = 'home';
    addAudit(s, 'PAIR_APPROVED · Pixel 8 Pro enrolled (Ed25519)');
    addLog(s, 'dn', 'ws → android: POLICY_SYNC X-Policy-Version v7 (Protected ●)');
  } else if (idx === 4) {
    s.android.screen = 'youtube';
    s.mac.ownerTab = 'overview';
    addLog(s, 'sv', 'Step 5: Pixel 8 playing real YouTube (auto-tracking usage live!)');
  } else if (idx === 5) {
    s.usage['youtube.com'] = 30;
    s.usage['discord.exe'] = 35;
    s.usage['instagram.com'] = 25;
    s.android.screen = 'youtube';
    s.win.app = 'discord';
    enforce(s);
    s.win.app = 'chrome';
    s.win.chromeUrl = 'https://instagram.com';
    addLog(s, 'sv', 'Step 6: Shared budget hit 90/90m → simultaneous enforcement across Android, Windows & Chrome');
  } else if (idx === 6) {
    s.mac.ownerTab = 'apps';
    s.mac.closedApps.Discord = true;
    s.win.killed['discord.exe'] = true;
    s.lastAppResult = { ok: false, msg: "HTTP 403 CORE PROTECTED — 'Finder' is on the immutable OS/IDE denylist!" };
    addAudit(s, '403 DENIED QUIT_APP Finder (CORE PROTECTED)');
    addLog(s, 'er', 'POST /api/v1/apps/control QUIT_APP Finder → HTTP 403 CORE PROTECTED');
  } else if (idx === 7) {
    s.mac.ownerTab = 'remote';
    s.lockdown = { win: 1500, android: 1500 };
    s.win.toasts = [{ id: 'n1', title: 'Controller Nudge', msg: 'CSE-3200 Viva Demo — Focus Mode Active!' }];
    s.android.toast = { title: 'Controller Nudge', msg: 'CSE-3200 Viva Demo — Focus Mode Active!' };
    enforce(s);
    addAudit(s, 'REMOTE_CMD LOCKDOWN 25m → ALL');
  } else if (idx === 8) {
    s.usage['youtube.com'] = 30;
    s.win.app = 'chrome';
    s.win.chromeUrl = 'https://www.youtube.com/watch?v=cse3200';
    emitEvent(s, 'win', 'EXTENSION_REQUEST', { target: 'youtube.com' });
  } else if (idx === 9) {
    s.usage['youtube.com'] = 30;
    s.android.screen = 'focusguard';
    s.android.fgTab = 'vpn';
    s.android.pkts = [
      { id: 0x4a12, q: 'youtube.com', block: true },
      { id: 0x4a19, q: 'ruet.ac.bd', block: false },
      { id: 0x4a21, q: 'instagram.com', block: true },
      { id: 0x4a25, q: 'github.com', block: false },
      { id: 0x4a2c, q: 'tiktokv.com', block: true },
    ];
  } else if (idx === 10) {
    s.usage['youtube.com'] = 30;
    s.win.app = 'chrome';
    s.win.extPopupOpen = true;
    s.win.chromeUrl = 'https://m.youtube.com';
  } else if (idx === 11) {
    s.win.app = 'agent';
    s.win.idle = true;
  } else if (idx === 12) {
    s.android.net = false;
    const e1 = emitEvent(s, 'android', 'USAGE', { target: 'instagram.com', minutes: 1 });
    emitEvent(s, 'android', 'USAGE', { target: 'instagram.com', minutes: 1 });
    s.version = 8;
    s.win.ver = 8;
    s.android.net = true;
    s.android.ver = 8;
    while (s.android.queue.length) ingestEvent(s, s.android.queue.shift()!);
    addLog(s, 'wn', `android: lost ACK → retrying already-stored UUID ${e1.uuid.slice(0, 8)}`);
    ingestEvent(s, e1);
  } else if (idx === 13) {
    s.mac.ownerTab = 'diag';
    s.android.screen = 'focusguard';
    s.android.fgTab = 'vpn';
    s.android.pkts = [...s.android.pkts, { id: 0x443, doh: true }];
    s.serverOnline = false;
    s.win.app = 'chrome';
    s.win.chromeUrl = 'https://tiktok.com';
  }
  return s;
}

export default function App() {
  const [mode, setMode] = useState<WorkspaceMode>('3d');
  const [stepIdx, setStepIdx] = useState(0);
  const [state, setState] = useState<SimState>(() => buildStepState(0));
  const [autoPlay, setAutoPlay] = useState(false);
  const [vivaOpen, setVivaOpen] = useState(true);
  const [traceOpen, setTraceOpen] = useState(false);
  const [soundOn, setSoundOn] = useState(true);
  const [packetPulse, setPacketPulse] = useState(0);

  const goStep = useCallback((idx: number) => {
    const clamped = Math.max(0, Math.min(VIVA_STEPS.length - 1, idx));
    setStepIdx(clamped);
    setState(buildStepState(clamped));
    setPacketPulse((p) => p + 1);
  }, []);

  useEffect(() => {
    if (!autoPlay) return;
    const t = setInterval(() => {
      setStepIdx((prev) => {
        if (prev >= VIVA_STEPS.length - 1) {
          setAutoPlay(false);
          return prev;
        }
        const next = prev + 1;
        setState(buildStepState(next));
        setPacketPulse((p) => p + 1);
        return next;
      });
    }, 5200);
    return () => clearInterval(t);
  }, [autoPlay]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (document.activeElement as HTMLElement | null)?.tagName;
      if (tag && /INPUT|SELECT|TEXTAREA/.test(tag)) return;
      if (e.key === 'ArrowRight') goStep(stepIdx + 1);
      else if (e.key === 'ArrowLeft') goStep(stepIdx - 1);
      else if (e.key === 'r' || e.key === 'R') goStep(0);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [goStep, stepIdx]);

  useEffect(() => {
    (window as unknown as Record<string, unknown>).FG = {
      goStep,
      setMode,
      stepCount: VIVA_STEPS.length,
      getState: () => state,
    };
  }, [goStep, state]);

  const mutate = useCallback((fn: (draft: SimState) => void) => {
    setState((prev) => {
      const next: SimState = structuredClone(prev);
      fn(next);
      if (enforce(next)) playTone('block');
      return next;
    });
    setPacketPulse((p) => p + 1);
  }, []);

  // Tick active Android/Fleet focus countdowns and lockdowns every second
  useEffect(() => {
    const hasTimer =
      (state.android.focusLeft ?? 0) > 0 ||
      (state.focusLeft ?? 0) > 0 ||
      (state.lockdown.android ?? 0) > 0 ||
      (state.lockdown.win ?? 0) > 0;
    if (!hasTimer) return;
    const t = setInterval(() => {
      setState((prev) => {
        const next: SimState = structuredClone(prev);
        if ((next.android.focusLeft ?? 0) > 1) {
          next.android.focusLeft = (next.android.focusLeft ?? 1) - 1;
        } else if (next.android.focusLeft === 1) {
          next.android.focusLeft = null;
          next.android.sessionsDone += 1;
          next.android.focusMinutesToday += 1;
          if (next.android.overlay?.kind === 'block') next.android.overlay = null;
        }
        if ((next.focusLeft ?? 0) > 1) next.focusLeft = (next.focusLeft ?? 1) - 1;
        else if (next.focusLeft === 1) next.focusLeft = null;
        if ((next.lockdown.android ?? 0) > 1) next.lockdown.android -= 1;
        else if (next.lockdown.android === 1) {
          delete next.lockdown.android;
          if (next.android.overlay?.kind === 'lock') next.android.overlay = null;
        }
        if ((next.lockdown.win ?? 0) > 1) next.lockdown.win -= 1;
        else if (next.lockdown.win === 1) delete next.lockdown.win;
        return next;
      });
    }, 1000);
    return () => clearInterval(t);
  }, [state.android.focusLeft, state.focusLeft, state.lockdown.android, state.lockdown.win]);

  const step = VIVA_STEPS[stepIdx];
  const used = getBudgetUsed(state);
  const tot = getBudgetTotal(state);
  const gs = calcGovernanceScore(state);

  return (
    <div className="flex min-h-screen flex-col text-slate-100">
      {/* SLIM APPLE-STYLE GLASSMORPHIC TOP DOCK */}
      <header className="sticky top-0 z-40 flex flex-wrap items-center gap-2.5 border-b border-slate-800/80 bg-[#070b14]/88 px-3.5 py-2 backdrop-blur-xl">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-blue-500 to-violet-600 font-mono text-xs font-extrabold shadow-[0_0_16px_rgba(99,102,241,0.5)]">
            FG
          </div>
          <div className="leading-tight">
            <div className="text-xs font-extrabold tracking-tight sm:text-sm">
              FocusGuard <span className="font-semibold text-sky-400">3D Studio</span>
            </div>
            <div className="hidden text-[9.5px] text-slate-400 md:block">
              CSE-3200 RUET · Roll <b className="text-slate-200">2203027</b>, <b className="text-slate-200">2203036</b> · Prof. Dr. Boshir Ahmed
            </div>
          </div>
        </div>

        {/* Clean Mode Tabs */}
        <nav className="mx-auto flex gap-1 rounded-xl border border-slate-800 bg-slate-900/90 p-1">
          {(
            [
              ['3d', '3D Studio', Box],
              ['split', 'Live 3-OS Desk', LayoutGrid],
              ['mac', 'macOS', Laptop],
              ['win', 'Windows 11', Monitor],
              ['android', 'Android', Smartphone],
            ] as [WorkspaceMode, string, React.FC<{ className?: string }>][]
          ).map(([m, label, Icon]) => (
            <button
              key={m}
              onClick={() => setMode(m)}
              className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${mode === m
                  ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow'
                  : 'text-slate-400 hover:bg-slate-800 hover:text-white'
                }`}
            >
              <Icon className="h-3.5 w-3.5" /> {label}
            </button>
          ))}
        </nav>

        {/* Compact Status & Utility Toggles */}
        <div className="flex items-center gap-1.5">
          <button
            onClick={() =>
              mutate((d) => {
                d.serverOnline = !d.serverOnline;
                playTone(d.serverOnline ? 'unlock' : 'error');
                addLog(d, d.serverOnline ? 'sv' : 'er', d.serverOnline ? 'Go backend ONLINE' : 'Go backend OFFLINE (Fail-Closed)');
              })
            }
            className="rounded-lg border border-slate-800 bg-slate-900 px-2 py-1 font-mono text-[10.5px] font-bold hover:border-blue-500"
            title="Toggle Go Backend Online/Offline"
          >
            <span className={state.serverOnline ? 'text-emerald-400' : 'text-red-400'}>● {state.serverOnline ? 'v' + state.version : 'OFFLINE'}</span>
            <span className="mx-1.5 text-slate-600">|</span>
            <span className={used >= tot ? 'text-red-400' : used >= tot * 0.8 ? 'text-amber-400' : 'text-slate-200'}>
              {used}/{tot}m
            </span>
          </button>

          <button
            onClick={() => setVivaOpen((v) => !v)}
            className={`flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-bold transition ${vivaOpen ? 'border-blue-500/50 bg-blue-500/20 text-sky-300' : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-white'
              }`}
          >
            <GraduationCap className="h-3.5 w-3.5" /> Viva ({stepIdx + 1}/14)
          </button>

          <button
            onClick={() => setTraceOpen((t) => !t)}
            className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-bold transition ${traceOpen ? 'border-emerald-500/50 bg-emerald-500/20 text-emerald-300' : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-white'
              }`}
            title="Toggle Live WebSocket & UUID Idempotency Trace"
          >
            <Activity className="h-3.5 w-3.5" /> Trace
          </button>

          <button
            onClick={() => {
              const next = !soundOn;
              setSoundOn(next);
              setSoundEnabled(next);
            }}
            className="rounded-lg border border-slate-800 bg-slate-900 p-1.5 text-slate-400 hover:text-white"
            title="Toggle Sound Effects"
          >
            {soundOn ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
          </button>

          <button onClick={() => goStep(0)} className="rounded-lg border border-slate-800 bg-slate-900 p-1.5 text-slate-400 hover:text-white" title="Reset (R)">
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {/* SLEEK COMPACT VIVA PRESENTER STRIP (Toggleable!) */}
      {vivaOpen && (
        <section className="mx-3 mt-2 rounded-xl border border-blue-500/35 bg-slate-900/90 px-3 py-2 backdrop-blur-md">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-1 flex-wrap gap-1">
              {VIVA_STEPS.map((st, i) => (
                <button
                  key={st.short}
                  onClick={() => {
                    setAutoPlay(false);
                    if (mode === '3d' && i > 0) setMode('split');
                    goStep(i);
                  }}
                  className={`rounded px-1.5 py-0.5 text-[10px] font-semibold transition ${i === stepIdx
                      ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow'
                      : i < stepIdx
                        ? 'border border-emerald-500/35 bg-slate-950 text-emerald-300'
                        : 'border border-slate-800 bg-slate-950 text-slate-400 hover:text-white'
                    }`}
                >
                  {st.short}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1">
              <button
                onClick={() => {
                  if (mode === '3d') setMode('split');
                  goStep(stepIdx - 1);
                }}
                disabled={stepIdx === 0}
                className="rounded border border-slate-700 bg-slate-800 px-1.5 py-1 disabled:opacity-35"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <button
                onClick={() => {
                  if (mode === '3d') setMode('split');
                  goStep(stepIdx + 1);
                }}
                disabled={stepIdx === VIVA_STEPS.length - 1}
                className="flex items-center gap-0.5 rounded bg-gradient-to-r from-blue-600 to-indigo-600 px-2.5 py-1 text-[11px] font-bold text-white disabled:opacity-35"
              >
                Next <ChevronRight className="h-3.5 w-3.5" />
              </button>
              <button
                onClick={() => {
                  if (mode === '3d') setMode('split');
                  setAutoPlay((a) => !a);
                }}
                className="flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/15 px-2 py-1 text-[11px] font-bold text-emerald-300"
              >
                {autoPlay ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />} {autoPlay ? 'Pause' : 'Auto'}
              </button>
            </div>
          </div>

          <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 pt-1.5">
            <div className="min-w-0 flex-1">
              <span className="mr-2 rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[9.5px] font-bold text-emerald-300">{step.owner}</span>
              <b className="text-xs text-white">{step.title}</b>
              <span className="ml-2 text-[11.5px] text-slate-300">— {step.desc}</span>
            </div>
            <span className="hidden rounded bg-[#05080f] px-2 py-0.5 font-mono text-[9.5px] text-cyan-300 xl:inline">{step.file}</span>
          </div>
        </section>
      )}

      {/* MAIN FULL-VIEWPORT 3D STUDIO OR REAL INTERACTIVE OS DESK */}
      <div className="flex-1">
        {mode === '3d' ? (
          <Studio3D
            macInfo={{
              badge: `v${state.version} · ${gs.score}/100`,
              headline: `FocusGuard Console (${state.mac.app})`,
              rows: [`Shared Budget: ${used}/${tot} min`, 'Fleet: Win11 + Pixel 8 + Chrome', `Audit Events: ${state.audit.length}`],
              pct: used / tot,
            }}
            winInfo={{
              locked: (state.lockdown.win || 0) > 0,
              timer: fmtTime(state.lockdown.win || 0),
              badge: `v${state.win.ver}`,
              headline: `Active App: ${state.win.app.toUpperCase()}`,
              rows: [`URL: ${state.win.chromeUrl.replace('https://', '').slice(0, 26)}`, `Idle >60s: ${state.win.idle ? 'PAUSED' : 'Active'}`, 'DPAPI + WAL: Verified'],
              pct: used / tot,
            }}
            androidInfo={{
              locked: (state.lockdown.android || 0) > 0,
              timer: fmtTime(state.lockdown.android || 0),
              badge: state.android.vpn ? 'VPN ON' : 'VPN OFF',
              headline: `Screen: ${state.android.screen.toUpperCase()}`,
              rows: [`Budget: ${used}/${tot} min`, `YouTube: ${state.usage['youtube.com']}/30m`, `VPN NXDOMAIN: ${state.android.pkts.filter((p) => p.block).length}`],
              pct: used / tot,
            }}
            packetPulse={packetPulse}
            onSelectMode={setMode}
            onLockAll={() => {
              playTone('lock');
              mutate((d) => {
                d.lockdown = { win: 1500, android: 1500 };
                addAudit(d, 'REMOTE_CMD LOCKDOWN 25m → ALL');
              });
            }}
            onUnlockAll={() => {
              playTone('unlock');
              mutate((d) => {
                d.lockdown = {};
                d.android.overlay = null;
                addAudit(d, 'REMOTE_CMD UNLOCK → ALL');
              });
            }}
          />
        ) : (
          <main
            className={`grid gap-3 px-3 py-2.5 ${mode === 'split' ? 'grid-cols-1 xl:grid-cols-[1.18fr_1.18fr_0.78fr]' : 'grid-cols-1'
              }`}
          >
            {(mode === 'split' || mode === 'mac') && (
              <MacOSDesktop
                state={state}
                focused={step.focus.includes('mac')}
                fullHeight={mode === 'mac'}
                onZoom={() => setMode(mode === 'mac' ? 'split' : 'mac')}
                onSelectApp={(app: MacApp) => mutate((d) => { d.mac.app = app; })}
                onSelectTab={(tab: OwnerTab) => mutate((d) => { d.mac.ownerTab = tab; })}
                onStartFocus={(mins) => {
                  playTone('lock');
                  mutate((d) => {
                    d.focusLeft = mins * 60;
                    d.version += 1;
                    d.win.ver = d.version;
                    d.android.ver = d.version;
                    addAudit(d, `FOCUS_STARTED (${mins}m)`);
                  });
                }}
                onEndFocus={() => {
                  playTone('unlock');
                  mutate((d) => { d.focusLeft = null; addAudit(d, 'FOCUS_ENDED'); });
                }}
                onControlApp={(app, action) =>
                  mutate((d) => {
                    if (PROTECTED_APPS.includes(app)) {
                      playTone('error');
                      d.lastAppResult = { ok: false, msg: `HTTP 403 CORE PROTECTED — '${app}' is on the immutable OS/IDE denylist!` };
                      addAudit(d, `403 DENIED ${action} ${app}`);
                      addLog(d, 'er', `POST /api/v1/apps/control ${action} ${app} → HTTP 403 CORE PROTECTED`);
                      return;
                    }
                    playTone('block');
                    d.mac.closedApps[app] = action === 'QUIT_APP';
                    if (app === 'Discord' && action === 'QUIT_APP') {
                      d.win.killed['discord.exe'] = true;
                      if (d.win.app === 'discord') d.win.app = 'vscode';
                      d.win.toasts = [...d.win.toasts.slice(-2), { id: makeUuid(), title: 'FocusGuard closed discord.exe', msg: 'Remote QUIT_APP from macOS Owner' }];
                    }
                    d.lastAppResult = { ok: true, msg: `HTTP 200 OK — ${action} executed on ${app}` };
                    addLog(d, 'sv', `POST /api/v1/apps/control ${action} ${app} → 200 OK`);
                  })
                }
                onDispatchCmd={(target, cmd) => {
                  playTone(cmd === 'LOCKDOWN' ? 'lock' : cmd === 'UNLOCK' ? 'unlock' : 'nudge');
                  mutate((d) => {
                    const targets = target === 'all' ? (['win', 'android'] as const) : ([target] as const);
                    addAudit(d, `REMOTE_CMD ${cmd} → ${target}`);
                    targets.forEach((id) => {
                      if (cmd === 'LOCKDOWN') d.lockdown[id] = 1500;
                      else if (cmd === 'UNLOCK') {
                        delete d.lockdown[id];
                        if (id === 'android') d.android.overlay = null;
                      } else if (cmd === 'NUDGE') {
                        if (id === 'win') d.win.toasts = [...d.win.toasts.slice(-2), { id: makeUuid(), title: 'Controller Nudge', msg: 'CSE-3200 Viva — Keep Focusing!' }];
                        else d.android.toast = { title: 'Controller Nudge', msg: 'CSE-3200 Viva — Keep Focusing!' };
                      } else if (cmd === 'OPEN_URL') {
                        if (id === 'win') {
                          d.win.app = 'chrome';
                          d.win.chromeUrl = 'https://www.ruet.ac.bd';
                        } else {
                          d.android.screen = 'chrome';
                          d.android.browserUrl = 'https://www.ruet.ac.bd';
                        }
                      }
                    });
                  });
                }}
                onSetRmTarget={(t) => mutate((d) => { d.rmTarget = t; })}
                onGenCode={() => mutate((d) => { d.pairCode = 'FG-' + Math.random().toString(36).slice(2, 8).toUpperCase(); })}
                onApprovePair={(idx, ok) => {
                  playTone(ok ? 'unlock' : 'error');
                  mutate((d) => {
                    d.pendingPair.splice(idx, 1);
                    if (ok) {
                      d.android.paired = true;
                      d.android.ver = d.version;
                      d.pairCode = null;
                      addAudit(d, 'PAIR_APPROVED · Pixel 8 Pro');
                    }
                  });
                }}
                onDecideExt={(idx, ok) => {
                  playTone(ok ? 'unlock' : 'error');
                  mutate((d) => {
                    const x = d.pendingExt.splice(idx, 1)[0];
                    if (!x || !ok) return;
                    if (x.target === 'lockdown') {
                      delete d.lockdown[x.device];
                      if (x.device === 'android') d.android.overlay = null;
                    } else {
                      d.extra[x.target] = (d.extra[x.target] || 0) + 15;
                      d.version += 1;
                      d.win.ver = d.version;
                      d.android.ver = d.version;
                      if (x.device === 'android') d.android.overlay = null;
                    }
                    addAudit(d, `APPROVED +15m for ${x.target}`);
                  });
                }}
                onRotateJwt={() =>
                  mutate((d) => {
                    d.authDemo.rotations += 1;
                    d.authDemo.refreshSha = 'sha256:' + makeUuid().replace(/-/g, '').slice(0, 32);
                    addAudit(d, `JWT_ROTATED (#${d.authDemo.rotations})`);
                  })
                }
              />
            )}

            {(mode === 'split' || mode === 'win') && (
              <Windows11Desktop
                state={state}
                focused={step.focus.includes('win')}
                fullHeight={mode === 'win'}
                onZoom={() => setMode(mode === 'win' ? 'split' : 'win')}
                onToggleNet={() =>
                  mutate((d) => {
                    d.win.net = !d.win.net;
                    if (d.win.net && d.serverOnline) {
                      d.win.ver = d.version;
                      while (d.win.queue.length) ingestEvent(d, d.win.queue.shift()!);
                    }
                  })
                }
                onSelectApp={(app: WinApp) => mutate((d) => { d.win.app = app; })}
                onNavigate={(url) =>
                  mutate((d) => {
                    const full = url.startsWith('http') ? url : 'https://' + url;
                    d.win.chromeUrl = full;
                    const n = normalizeHost(full);
                    if (n) {
                      const r = decidePolicy(d, n.registrable, 'win');
                      if (r.action === 'BLOCK') playTone('block');
                      addLog(d, 'sv', `Windows Chrome MV3: ${n.host} → PSL eTLD+1=${n.registrable} → ${r.action} (${r.rule})`);
                    }
                  })
                }
                onToggleExtPopup={() => mutate((d) => { d.win.extPopupOpen = !d.win.extPopupOpen; })}
                onToggleIdle={() => mutate((d) => { d.win.idle = !d.win.idle; })}
                onWatch={(target, mins) => mutate((d) => { emitEvent(d, 'win', 'USAGE', { target, minutes: mins }); })}
                onSendDiscord={(text) =>
                  mutate((d) => {
                    d.win.discordMsgs = [...d.win.discordMsgs, { u: 'You', c: '#38bdf8', t: text }];
                    emitEvent(d, 'win', 'USAGE', { target: 'discord.exe', minutes: 2 });
                  })
                }
                onAskExtension={(target) => {
                  playTone('nudge');
                  mutate((d) => {
                    emitEvent(d, 'win', 'EXTENSION_REQUEST', { target });
                    d.win.toasts = [...d.win.toasts.slice(-2), { id: makeUuid(), title: 'Request Sent', msg: 'Check MacBook Owner Console!' }];
                  });
                }}
              />
            )}

            {(mode === 'split' || mode === 'android') && (
              <AndroidPhone
                state={state}
                focused={step.focus.includes('android')}
                fullHeight={mode === 'android'}
                onZoom={() => setMode(mode === 'android' ? 'split' : 'android')}
                onToggleNet={() =>
                  mutate((d) => {
                    d.android.net = !d.android.net;
                    if (d.android.net && d.serverOnline) {
                      d.android.ver = d.version;
                      while (d.android.queue.length) ingestEvent(d, d.android.queue.shift()!);
                    }
                  })
                }
                onSelectScreen={(scr: AndroidScreen) =>
                  mutate((d) => {
                    d.android.screen = scr;
                    d.android.overlay = null;
                  })
                }
                onSelectFgTab={(t: AndroidFgTab) => mutate((d) => { d.android.fgTab = t; })}
                onToggleVpn={() => mutate((d) => { d.android.vpn = !d.android.vpn; })}
                onBrowse={(url) =>
                  mutate((d) => {
                    const full = url.startsWith('http') ? url : 'https://' + url;
                    d.android.browserUrl = full;
                    const n = normalizeHost(full);
                    if (n && d.android.vpn) {
                      const r = decidePolicy(d, n.registrable, 'android');
                      d.android.pkts = [...d.android.pkts.slice(-24), { id: (Math.random() * 65535) | 0, q: n.host, block: r.action === 'BLOCK' && DISTRACTION.has(CATEGORY[n.registrable]) }];
                    }
                  })
                }
                onWatch={(target, mins) => mutate((d) => { emitEvent(d, 'android', 'USAGE', { target, minutes: mins }); })}
                onLikeIg={() =>
                  mutate((d) => {
                    d.android.igLiked = !d.android.igLiked;
                    d.android.igLikes += d.android.igLiked ? 1 : -1;
                  })
                }
                onDig={() =>
                  mutate((d) => {
                    d.android.pkts = [...d.android.pkts.slice(-24), { id: (Math.random() * 65535) | 0, q: 'youtube.com', block: decidePolicy(d, 'youtube.com', 'android').action === 'BLOCK' }];
                  })
                }
                onTestDoh={() =>
                  mutate((d) => {
                    d.android.pkts = [...d.android.pkts.slice(-24), { id: 443, doh: true }];
                    addLog(d, 'wn', 'android: TCP 1.1.1.1:443 TLS (DoH) opaque to UDP :53');
                  })
                }
                onReboot={() => {
                  playTone('unlock');
                  mutate((d) => {
                    d.android.vpn = true;
                    d.android.toast = { title: 'BootReceiver', msg: 'ACTION_BOOT_COMPLETED → FocusVpnService restored!' };
                    addLog(d, 'sv', 'android: BootReceiver restored FocusVpnService + Room cache');
                  });
                }}
                onAskExtension={(target) => {
                  playTone('nudge');
                  mutate((d) => {
                    emitEvent(d, 'android', 'EXTENSION_REQUEST', { target });
                    d.android.toast = { title: 'Request Sent', msg: 'Check MacBook Owner Console!' };
                  });
                }}
                onStartFocus={(mins) => {
                  playTone('lock');
                  mutate((d) => {
                    d.android.focusLeft = mins * 60;
                    addLog(d, 'sv', `android: started ${mins}m FocusGuard session (AccessibilityService armed)`);
                  });
                }}
                onStopFocus={() => {
                  playTone('unlock');
                  mutate((d) => {
                    d.android.focusLeft = null;
                    if (d.android.overlay?.kind === 'block') d.android.overlay = null;
                    addLog(d, 'sv', 'android: Focus session ended via Emergency Unlock');
                  });
                }}
                onToggleAlwaysOn={() =>
                  mutate((d) => {
                    d.android.alwaysOn = !d.android.alwaysOn;
                    addLog(d, 'sv', `android: Always-on blocking ${d.android.alwaysOn ? 'ENABLED' : 'DISABLED'}`);
                  })
                }
                onToggleStrict={() => mutate((d) => { d.android.strict = !d.android.strict; })}
                onToggleProtect={() => mutate((d) => { d.android.protectSettings = !d.android.protectSettings; })}
                onToggleBlockedApp={(pkg) =>
                  mutate((d) => {
                    const has = d.android.blockedApps.includes(pkg);
                    d.android.blockedApps = has ? d.android.blockedApps.filter((x) => x !== pkg) : [...d.android.blockedApps, pkg];
                  })
                }
                onToggleSchedule={(id) =>
                  mutate((d) => {
                    d.android.schedules = d.android.schedules.map((sc) => (sc.id === id ? { ...sc, enabled: !sc.enabled } : sc));
                  })
                }
                onSyncNow={() => {
                  playTone('unlock');
                  mutate((d) => {
                    d.android.ver = d.version;
                    while (d.android.queue.length) ingestEvent(d, d.android.queue.shift()!);
                    d.android.toast = { title: 'Fleet Synced', msg: `Policy v${d.version} & stats synced with :8080` };
                    addLog(d, 'up', `android → POST /heartbeat + GET /device/policies/sync (v${d.version})`);
                  });
                }}
                onRequestPair={(code) => {
                  playTone('nudge');
                  mutate((d) => {
                    const c = (code || d.pairCode || 'FG-RUET27').trim().toUpperCase();
                    d.pairCode = c;
                    if (!d.pendingPair.some((p) => p.device === 'android')) {
                      d.pendingPair = [...d.pendingPair, { device: 'android', code: c, name: 'Pixel 8 Pro (2203027)' }];
                    }
                    d.android.toast = { title: 'Pairing Requested', msg: `Approve ${c} on MacBook Owner Console!` };
                    addLog(d, 'up', `android → POST /api/v1/pairing/request (${c})`);
                  });
                }}
              />
            )}
          </main>
        )}
      </div>

      {/* ON-DEMAND FLOATING LIVE TRACE & UUID IDEMPOTENCY DRAWER */}
      {traceOpen && (
        <section className="fixed right-3 bottom-3 left-3 z-50 grid gap-3 rounded-2xl border border-blue-500/40 bg-slate-950/95 p-3 shadow-2xl backdrop-blur-xl lg:grid-cols-[1.35fr_1fr]">
          <div>
            <div className="mb-1.5 flex items-center justify-between text-xs font-bold">
              <span>
                Real-Time WebSocket &amp; Protocol Stream <span className="font-mono text-[10px] text-slate-400">Go :8080 /ws</span>
              </span>
              <button onClick={() => setTraceOpen(false)} className="text-slate-400 hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="h-32 overflow-y-auto rounded-lg border border-slate-800 bg-[#05080f] p-2 font-mono text-[10.5px]">
              {state.logs.map((l) => (
                <div key={l.id} className="truncate">
                  <span className="text-slate-500">{l.ts}</span>{' '}
                  <span className={l.dir === 'up' ? 'text-sky-400' : l.dir === 'dn' ? 'text-violet-300' : l.dir === 'er' ? 'text-red-400' : l.dir === 'wn' ? 'text-amber-400' : 'text-emerald-400'}>
                    {l.msg}
                  </span>
                </div>
              ))}
            </div>
          </div>
          <div>
            <div className="mb-1.5 text-xs font-bold">
              Offline FIFO Queue &amp; UUID Idempotency Ledger <span className="font-mono text-[10px] text-amber-300">(Events: {state.events} · Dedup: {state.dedup})</span>
            </div>
            <div className="h-32 overflow-y-auto rounded-lg border border-slate-800 bg-[#05080f] p-2 font-mono text-[10px]">
              {state.seen.length ? (
                state.seen.map((s, i) => (
                  <div key={i} className={s.dup ? 'text-red-400' : 'text-emerald-400'}>
                    {s.dup ? '✕ DUP ' : '✓ NEW '}
                    {s.uuid} <span className="text-slate-500">{s.type}</span>
                  </div>
                ))
              ) : (
                <span className="text-slate-500">Interact with any OS app or click Next ▶ to watch UUID deduplication…</span>
              )}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}

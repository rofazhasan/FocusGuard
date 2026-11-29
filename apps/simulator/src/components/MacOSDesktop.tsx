import React from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Maximize2,
  Shield,
  KeyRound,
  Lock,
  LockOpen,
  Send,
  Link2,
  CircleCheck,
  RotateCw,
  Folder,
  MessageSquare,
  Terminal,
} from 'lucide-react';
import {
  CATEGORY,
  DISTRACTION,
  PROTECTED_APPS,
  calcGovernanceScore,
  fmtTime,
  getBudgetTotal,
  getBudgetUsed,
  type MacApp,
  type OwnerTab,
  type SimState,
} from '../engine/focusGuardEngine';

interface MacOSDesktopProps {
  state: SimState;
  focused: boolean;
  fullHeight: boolean;
  onZoom: () => void;
  onSelectApp: (app: MacApp) => void;
  onSelectTab: (tab: OwnerTab) => void;
  onStartFocus: (mins: number) => void;
  onEndFocus: () => void;
  onControlApp: (app: string, action: 'QUIT_APP' | 'LAUNCH_APP') => void;
  onDispatchCmd: (target: 'all' | 'win' | 'android', cmd: 'LOCKDOWN' | 'UNLOCK' | 'NUDGE' | 'OPEN_URL') => void;
  onSetRmTarget: (target: 'all' | 'win' | 'android') => void;
  onGenCode: () => void;
  onApprovePair: (idx: number, ok: boolean) => void;
  onDecideExt: (idx: number, ok: boolean) => void;
  onRotateJwt: () => void;
}

const MiniQR: React.FC<{ code: string }> = ({ code }) => {
  let seed = [...code].reduce((acc, ch) => acc * 31 + ch.charCodeAt(0), 7) >>> 0;
  const nextRand = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
  const cells: boolean[] = [];
  for (let r = 0; r < 15; r++) {
    for (let c = 0; c < 15; c++) {
      const finder = (c < 5 && r < 5) || (c > 9 && r < 5) || (c < 5 && r > 9);
      cells.push(
        finder
          ? c % 10 === 0 || c % 10 === 4 || r % 10 === 0 || r % 10 === 4 || (c % 10 === 2 && r % 10 === 2)
          : nextRand() > 0.5
      );
    }
  }
  return (
    <div className="grid h-[72px] w-[72px] shrink-0 grid-cols-15 rounded bg-white p-1">
      {cells.map((on, i) => (
        <span key={i} className={on ? 'bg-slate-950' : 'bg-white'} />
      ))}
    </div>
  );
};

export const MacOSDesktop: React.FC<MacOSDesktopProps> = ({
  state: S,
  focused,
  fullHeight,
  onZoom,
  onSelectApp,
  onSelectTab,
  onStartFocus,
  onEndFocus,
  onControlApp,
  onDispatchCmd,
  onSetRmTarget,
  onGenCode,
  onApprovePair,
  onDecideExt,
  onRotateJwt,
}) => {
  const used = getBudgetUsed(S);
  const total = getBudgetTotal(S);
  const score = calcGovernanceScore(S);
  const now = new Date();
  const clock = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

  return (
    <section
      className={`flex min-w-0 flex-col rounded-2xl border bg-slate-900/90 p-2.5 transition-all ${
        focused
          ? 'border-amber-400 shadow-[0_0_0_2px_rgba(245,158,11,0.35),0_0_28px_rgba(245,158,11,0.16)]'
          : 'border-slate-700/80'
      }`}
    >
      <div className="mb-2 flex items-center gap-2">
        <span className="h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_8px_#10b981]" />
        <b className="text-xs font-bold">MacBook Pro · macOS Sequoia</b>
        <span className="hidden text-[10px] text-slate-400 sm:inline">Owner Console &amp; App Shield · Roll 2203036</span>
        <span className="ml-auto rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-sky-400">v{S.version}</span>
        <button
          onClick={onZoom}
          className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
          title="Full-screen macOS"
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </button>
      </div>

      <div
        className={`relative flex flex-col overflow-hidden rounded-xl border-2 border-slate-700 shadow-inner ${
          fullHeight ? 'h-[680px]' : 'h-[610px]'
        }`}
        style={{
          background:
            'radial-gradient(circle at 20% 15%, #3b1d6e, transparent 48%), radial-gradient(circle at 80% 80%, #0e4c64, transparent 50%), linear-gradient(135deg, #0f172a, #1e1b4b)',
        }}
      >
        <div className="flex items-center gap-3 border-b border-white/10 bg-slate-950/70 px-3 py-1 text-[11px] text-slate-100 backdrop-blur-md">
          <span className="text-xs"></span>
          <b className="font-semibold">{S.mac.app}</b>
          <span className="text-slate-300">File</span>
          <span className="text-slate-300">Edit</span>
          <span className="text-slate-300">View</span>
          <span className="ml-auto flex items-center gap-2 font-mono text-[10px] text-emerald-300">
            <Shield className="h-3 w-3" /> Shield ON
          </span>
          <span className="text-slate-300">{clock}</span>
        </div>

        <div className="space-y-1 px-2 pt-1">
          <AnimatePresence>
            {S.pendingPair.map((p, idx) => (
              <motion.div
                key={p.code}
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                className="flex items-center gap-2 rounded-lg border border-blue-400/50 bg-blue-500/20 px-2.5 py-1.5 text-[11px] backdrop-blur-md"
              >
                <KeyRound className="h-3.5 w-3.5 text-sky-300" />
                <span>
                  <b>Pairing Request:</b> {p.name} (<span className="font-mono">{p.code}</span>)
                </span>
                <div className="ml-auto flex gap-1">
                  <button
                    onClick={() => onApprovePair(idx, true)}
                    className="rounded bg-emerald-500/25 px-2 py-0.5 text-[10px] font-bold text-emerald-300 ring-1 ring-emerald-400/50 hover:bg-emerald-500/35"
                  >
                    Approve
                  </button>
                  <button
                    onClick={() => onApprovePair(idx, false)}
                    className="rounded bg-red-500/25 px-2 py-0.5 text-[10px] font-bold text-red-300 ring-1 ring-red-400/50"
                  >
                    Reject
                  </button>
                </div>
              </motion.div>
            ))}

            {S.pendingExt.map((x, idx) => (
              <motion.div
                key={x.id}
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                className="flex items-center gap-2 rounded-lg border border-amber-400/50 bg-amber-500/20 px-2.5 py-1.5 text-[11px] backdrop-blur-md"
              >
                <span>
                  <b>+15m Request:</b> {x.device} (<span className="font-mono">{x.target}</span>)
                </span>
                <div className="ml-auto flex gap-1">
                  <button
                    data-ext-approve={idx}
                    onClick={() => onDecideExt(idx, true)}
                    className="rounded bg-emerald-500/25 px-2 py-0.5 text-[10px] font-bold text-emerald-300 ring-1 ring-emerald-400/50 hover:bg-emerald-500/35"
                  >
                    Approve
                  </button>
                  <button
                    onClick={() => onDecideExt(idx, false)}
                    className="rounded bg-red-500/25 px-2 py-0.5 text-[10px] font-bold text-red-300 ring-1 ring-red-400/50"
                  >
                    Deny
                  </button>
                </div>
              </motion.div>
            ))}
          </AnimatePresence>
        </div>

        <div className="flex flex-1 flex-col overflow-hidden p-2.5">
          <motion.div
            key={S.mac.app}
            initial={{ opacity: 0, scale: 0.98 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.16 }}
            className="flex flex-1 flex-col overflow-hidden rounded-xl border border-white/15 bg-slate-950/90 shadow-2xl backdrop-blur-xl"
          >
            <div className="flex items-center gap-2 border-b border-white/10 bg-slate-900/90 px-3 py-1.5 text-[11px]">
              <div className="flex gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-[#ff5f56]" />
                <span className="h-2.5 w-2.5 rounded-full bg-[#ffbd2e]" />
                <span className="h-2.5 w-2.5 rounded-full bg-[#27c93f]" />
              </div>
              <b className="ml-1 font-semibold text-slate-100">
                {S.mac.app === 'FocusGuard' ? 'FocusGuard Command Center v3.0' : `${S.mac.app} (macOS)`}
              </b>
              <span className="ml-auto font-mono text-[10px] text-slate-400">
                {S.mac.app === 'FocusGuard' ? ':3001 → :8080' : S.mac.app === 'Finder' ? '403 PROTECTED' : 'AppleEvents'}
              </span>
            </div>

            <div className="no-scrollbar flex flex-1 flex-col gap-2 overflow-y-auto p-2.5">
              {S.mac.app === 'FocusGuard' && (
                <>
                  <div className="flex flex-wrap gap-1 rounded-lg border border-slate-800 bg-slate-900/90 p-1">
                    {(
                      [
                        ['overview', 'Analytics'],
                        ['apps', 'Apps'],
                        ['remote', 'Fleet'],
                        ['pair', 'Pairing'],
                        ['diag', 'Diagnostics'],
                        ['auth', 'Auth'],
                      ] as Array<[OwnerTab, string]>
                    ).map(([k, label]) => (
                      <button
                        key={k}
                        onClick={() => onSelectTab(k)}
                        className={`flex-1 rounded-md px-2 py-1 text-[10.5px] font-semibold transition ${
                          S.mac.ownerTab === k ? 'bg-slate-800 text-white shadow' : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  {S.mac.ownerTab === 'overview' && (
                    <>
                      <div className="grid grid-cols-5 gap-2">
                        <div className="col-span-2 rounded-lg border border-slate-800 bg-slate-900/80 p-2.5">
                          <div className="text-[9px] font-bold tracking-wider text-slate-400 uppercase">Governance Score</div>
                          <div className={`text-2xl font-extrabold ${score.score < 45 ? 'text-red-400' : 'text-emerald-400'}`}>
                            {score.score}
                            <span className="text-xs font-medium text-slate-500">/100</span>
                          </div>
                        </div>
                        <div className="col-span-3 rounded-lg border border-slate-800 bg-slate-900/80 p-2.5">
                          <div className="text-[9px] font-bold tracking-wider text-slate-400 uppercase">
                            Shared Cross-Device Budget
                          </div>
                          <div className="font-mono text-xl font-extrabold">
                            {used} <span className="text-xs text-slate-400">/ {total} min</span>
                          </div>
                          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-800">
                            <div
                              className={`h-full transition-all duration-300 ${
                                used >= total
                                  ? 'bg-red-500'
                                  : used >= total * 0.8
                                    ? 'bg-amber-400'
                                    : 'bg-gradient-to-r from-blue-500 to-violet-500'
                              }`}
                              style={{ width: `${Math.min(100, (used / total) * 100)}%` }}
                            />
                          </div>
                        </div>
                      </div>

                      <div className="rounded-lg border border-slate-800 bg-[#05080f] px-2.5 py-1.5 font-mono text-[10px] text-slate-300">
                        S = P_focus(+{score.pFocus}) + P_adh(+{score.pAdh}) − D_dist(−{score.dDist}) + P_shield(+{score.pShield}) ={' '}
                        <b className="text-emerald-400">{score.score}/100</b>
                      </div>

                      <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-2">
                        <div className="mb-1.5 text-[9px] font-bold tracking-wider text-slate-400 uppercase">
                          Deep Work Fleet Lockdown
                        </div>
                        {S.focusLeft ? (
                          <div className="flex items-center justify-between">
                            <span className="font-mono text-lg font-bold text-amber-400">{fmtTime(S.focusLeft)}</span>
                            <button
                              onClick={onEndFocus}
                              className="rounded-md bg-red-500/20 px-2.5 py-1 text-[11px] font-bold text-red-300 ring-1 ring-red-500/40"
                            >
                              End Focus
                            </button>
                          </div>
                        ) : (
                          <div className="flex flex-wrap gap-1.5">
                            {[25, 45, 60].map((m) => (
                              <button
                                key={m}
                                onClick={() => onStartFocus(m)}
                                className="rounded-md bg-gradient-to-r from-blue-600 to-indigo-600 px-2.5 py-1 text-[11px] font-bold text-white hover:brightness-110"
                              >
                                {m}m Lockdown
                              </button>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-2">
                        <div className="mb-1 text-[9px] font-bold tracking-wider text-slate-400 uppercase">
                          Live Telemetry (Productive Excluded ✓)
                        </div>
                        <table className="w-full text-left text-[11px]">
                          <tbody>
                            {Object.entries(S.usage)
                              .sort((a, b) => b[1] - a[1])
                              .map(([target, mins]) => {
                                const isDist = DISTRACTION.has(CATEGORY[target]);
                                return (
                                  <tr key={target} className="border-b border-slate-800/80 last:border-0">
                                    <td className="py-1 font-mono">{target}</td>
                                    <td>
                                      <span
                                        className={`rounded px-1.5 py-0.5 text-[9.5px] font-bold ${
                                          isDist ? 'bg-amber-500/15 text-amber-300' : 'bg-emerald-500/15 text-emerald-300'
                                        }`}
                                      >
                                        {CATEGORY[target]}
                                      </span>
                                    </td>
                                    <td className="font-mono">{mins}m</td>
                                    <td className={isDist ? 'text-amber-300' : 'text-emerald-400'}>
                                      {isDist ? 'counts' : 'excluded ✓'}
                                    </td>
                                  </tr>
                                );
                              })}
                          </tbody>
                        </table>
                      </div>
                    </>
                  )}

                  {S.mac.ownerTab === 'apps' && (
                    <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-2.5">
                      <div className="mb-2 text-[9.5px] font-bold tracking-wider text-slate-400 uppercase">
                        Host App Controller (AppleEvents / Win32)
                      </div>
                      <table className="w-full text-left text-[11px]">
                        <tbody>
                          {['Finder', 'VS Code', 'Discord', 'Safari', 'Terminal'].map((app) => (
                            <tr key={app} className="border-b border-slate-800/70">
                              <td className="py-1.5 font-mono">{app}</td>
                              <td>
                                {PROTECTED_APPS.includes(app) ? (
                                  <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[9.5px] font-bold text-sky-300">
                                    403 CORE
                                  </span>
                                ) : (
                                  <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[9.5px] font-bold text-amber-300">
                                    manageable
                                  </span>
                                )}
                              </td>
                              <td className="flex justify-end gap-1 py-1">
                                <button
                                  onClick={() => onControlApp(app, 'QUIT_APP')}
                                  className="rounded bg-red-500/20 px-2 py-0.5 text-[10px] font-bold text-red-300 ring-1 ring-red-500/40 hover:bg-red-500/30"
                                >
                                  Quit
                                </button>
                                <button
                                  onClick={() => onControlApp(app, 'LAUNCH_APP')}
                                  className="rounded bg-slate-800 px-2 py-0.5 text-[10px] font-semibold text-slate-200 hover:bg-slate-700"
                                >
                                  Open
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      {S.lastAppResult && (
                        <div
                          className={`mt-2 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium ${
                            S.lastAppResult.ok
                              ? 'border-blue-500/40 bg-blue-500/15 text-blue-200'
                              : 'border-red-500/50 bg-red-500/15 text-red-200'
                          }`}
                        >
                          {S.lastAppResult.msg}
                        </div>
                      )}
                    </div>
                  )}

                  {S.mac.ownerTab === 'remote' && (
                    <>
                      <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-2.5">
                        <div className="mb-2 text-[9.5px] font-bold tracking-wider text-slate-400 uppercase">
                          Remote Multi-Device Fleet Dispatch
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          <select
                            value={S.rmTarget}
                            onChange={(e) => onSetRmTarget(e.target.value as 'all' | 'win' | 'android')}
                            className="rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-[11px]"
                          >
                            <option value="all">All Enrolled Nodes</option>
                            <option value="win">Windows 11 PC</option>
                            <option value="android">Pixel 8 Pro</option>
                          </select>
                          <button
                            onClick={() => onDispatchCmd(S.rmTarget, 'LOCKDOWN')}
                            className="flex items-center gap-1 rounded-md bg-red-500/20 px-2 py-1 text-[11px] font-bold text-red-300 ring-1 ring-red-500/40"
                          >
                            <Lock className="h-3 w-3" /> Lockdown
                          </button>
                          <button
                            onClick={() => onDispatchCmd(S.rmTarget, 'UNLOCK')}
                            className="flex items-center gap-1 rounded-md bg-emerald-500/20 px-2 py-1 text-[11px] font-bold text-emerald-300 ring-1 ring-emerald-500/40"
                          >
                            <LockOpen className="h-3 w-3" /> Unlock
                          </button>
                          <button
                            onClick={() => onDispatchCmd(S.rmTarget, 'NUDGE')}
                            className="flex items-center gap-1 rounded-md bg-blue-600 px-2 py-1 text-[11px] font-bold text-white"
                          >
                            <Send className="h-3 w-3" /> Nudge
                          </button>
                          <button
                            onClick={() => onDispatchCmd(S.rmTarget, 'OPEN_URL')}
                            className="flex items-center gap-1 rounded-md bg-slate-800 px-2 py-1 text-[11px] font-semibold"
                          >
                            <Link2 className="h-3 w-3" /> ruet.ac.bd
                          </button>
                        </div>
                      </div>
                      <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-2.5">
                        <div className="mb-1 text-[9.5px] font-bold tracking-wider text-slate-400 uppercase">
                          Immutable Security Audit Log
                        </div>
                        <div className="h-44 space-y-1 overflow-y-auto rounded bg-[#05080f] p-2 font-mono text-[10px]">
                          {S.audit.map((a, i) => (
                            <div key={i}>
                              <span className="text-slate-500">{a.t}</span> {a.msg}
                            </div>
                          ))}
                        </div>
                      </div>
                    </>
                  )}

                  {S.mac.ownerTab === 'pair' && (
                    <div className="space-y-2">
                      <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-2.5">
                        <div className="mb-2 text-[9.5px] font-bold tracking-wider text-slate-400 uppercase">
                          Cryptographic Pairing (SHA-256 + Ed25519)
                        </div>
                        {S.pairCode ? (
                          <div className="flex items-center gap-3">
                            <MiniQR code={S.pairCode} />
                            <div>
                              <div className="font-mono text-xl font-extrabold tracking-widest text-sky-400">{S.pairCode}</div>
                              <div className="text-[10.5px] text-slate-400">Single-use · 5m TTL · SHA-256 hashed at rest</div>
                            </div>
                          </div>
                        ) : (
                          <button
                            onClick={onGenCode}
                            className="rounded-lg bg-gradient-to-r from-blue-600 to-indigo-600 px-3 py-1.5 text-xs font-bold text-white"
                          >
                            Generate FG-XXXXXX Code
                          </button>
                        )}
                      </div>
                      <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-2.5 text-[11px]">
                        <div className="mb-1.5 text-[9.5px] font-bold tracking-wider text-slate-400 uppercase">
                          Paired Fleet Identities
                        </div>
                        <div className="flex justify-between border-b border-slate-800 py-1.5">
                          <span>DESKTOP-RUET-36 (Windows 11)</span>
                          <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-emerald-300">
                            paired v{S.win.ver}
                          </span>
                        </div>
                        <div className="flex justify-between py-1.5">
                          <span>Pixel 8 Pro (Android 15)</span>
                          <span
                            className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                              S.android.paired ? 'bg-emerald-500/15 text-emerald-300' : 'bg-amber-500/15 text-amber-300'
                            }`}
                          >
                            {S.android.paired ? `paired v${S.android.ver}` : 'awaiting approval'}
                          </span>
                        </div>
                      </div>
                    </div>
                  )}

                  {S.mac.ownerTab === 'diag' && (
                    <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-2.5">
                      <div className="mb-2 flex items-center justify-between">
                        <span className="text-[9.5px] font-bold tracking-wider text-slate-400 uppercase">
                          5-Point Protection Diagnostics
                        </span>
                        <span className="flex items-center gap-1 rounded bg-emerald-500/15 px-2 py-0.5 text-[10.5px] font-bold text-emerald-300">
                          <CircleCheck className="h-3 w-3" /> 5 / 5 PASS
                        </span>
                      </div>
                      {[
                        ['Browser DNR Request Filter', '0–2 ms'],
                        ['Android VPN DNS Sinkhole', '4 ms'],
                        ['UsageStats Clock Normalizer', '3 ms'],
                        ['WebSocket Policy Fan-Out', '8 ms'],
                        ['Offline Local Cache Lookup', '1 ms'],
                      ].map(([label, lat]) => (
                        <div
                          key={label}
                          className="flex items-center justify-between border-b border-slate-800/80 py-1.5 text-[11px] last:border-0"
                        >
                          <span className="font-medium">{label}</span>
                          <span className="font-mono text-sky-400">{lat}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  {S.mac.ownerTab === 'auth' && (
                    <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-2.5">
                      <div className="mb-2 text-[9.5px] font-bold tracking-wider text-slate-400 uppercase">
                        Argon2id + Refresh Token Rotation
                      </div>
                      <pre className="rounded bg-[#05080f] p-2 font-mono text-[10px] leading-relaxed text-slate-300">
                        {`Account:   ${S.authDemo.email}
Argon2id:  m=64 MiB, t=1, p=4 [ConstantTimeCompare = OK]
Refresh:   ${S.authDemo.refreshSha}
Rotations: #${S.authDemo.rotations} (previous token atomically revoked)`}
                      </pre>
                      <button
                        onClick={onRotateJwt}
                        className="mt-2 flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-blue-600 to-indigo-600 px-3 py-1.5 text-xs font-bold text-white"
                      >
                        <RotateCw className="h-3.5 w-3.5" /> Rotate Refresh Token
                      </button>
                    </div>
                  )}
                </>
              )}

              {S.mac.app === 'Finder' && (
                <div className="space-y-2">
                  <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-3 font-mono text-[11px] leading-7">
                    <div>📁 apps/android/ (Roll 2203027)</div>
                    <div>📁 apps/windows/ (Roll 2203027)</div>
                    <div>📁 apps/web/, apps/macos/, apps/extension/ (Roll 2203036)</div>
                    <div>📁 backend/ (Go/Chi/WS · Roll 2203036)</div>
                    <div>📄 CSE3200_FocusGuard_Formal_Report.pdf (18 pages)</div>
                  </div>
                  <div className="rounded-lg border border-sky-500/40 bg-sky-500/15 p-2 text-[11px] text-sky-200">
                    Finder is protected by FocusGuard’s immutable HTTP 403 denylist.
                  </div>
                </div>
              )}

              {S.mac.app === 'Discord' && (
                <div className="flex flex-1 flex-col gap-2 rounded-lg bg-[#313338] p-3 text-slate-100">
                  <div className="flex items-center justify-between">
                    <b># cse-3200-ruet</b>
                    <button
                      onClick={() => onControlApp('Discord', 'QUIT_APP')}
                      className="rounded bg-red-500/20 px-2 py-0.5 text-[10.5px] font-bold text-red-300 ring-1 ring-red-500/40"
                    >
                      Test Shield Quit
                    </button>
                  </div>
                  <p className="text-xs text-slate-300">
                    FocusGuard’s macOS AppleEvents collector monitors foreground apps every 3s and can hide or quit distractors safely.
                  </p>
                </div>
              )}

              {S.mac.app === 'Terminal' && (
                <pre className="flex-1 rounded-lg bg-[#05080f] p-3 font-mono text-[11px] text-emerald-300">
                  {`$ make test
✓ 14 Go backend packages PASS
✓ 7 shared domain packages PASS
✓ MV3 Extension DNR/PSL PASS
✓ Proof A (macOS) & Proof B (Android) PASS`}
                </pre>
              )}
            </div>
          </motion.div>
        </div>

        <div className="mx-auto mb-2 flex items-center gap-2 rounded-2xl border border-white/15 bg-slate-950/60 px-3 py-1.5 backdrop-blur-xl">
          {(
            [
              ['FocusGuard', Shield, 'from-blue-500 to-indigo-600'],
              ['Finder', Folder, 'from-sky-400 to-blue-500'],
              ['Discord', MessageSquare, 'from-indigo-500 to-violet-600'],
              ['Terminal', Terminal, 'from-slate-700 to-slate-900'],
            ] as const
          ).map(([app, Icon, grad]) => (
              <button
                key={app}
                onClick={() => onSelectApp(app)}
                title={app}
                className={`relative flex h-9 w-9 items-center justify-center rounded-xl ${
                  app === 'FocusGuard' ? 'overflow-hidden shadow-lg' : `bg-gradient-to-br ${grad} text-white shadow-lg`
                } transition hover:-translate-y-1 hover:scale-110 ${
                  S.mac.closedApps[app] ? 'opacity-35 grayscale' : ''
                }`}
              >
                {app === 'FocusGuard' ? (
                  <img src="/focusguard-logo.png" alt="FocusGuard" className="h-9 w-9 rounded-xl" />
                ) : (
                  <Icon className="h-4.5 w-4.5" />
                )}
                {S.mac.app === app && <span className="absolute -bottom-1 h-1 w-1 rounded-full bg-white" />}
              </button>
          ))}
        </div>
      </div>
    </section>
  );
};

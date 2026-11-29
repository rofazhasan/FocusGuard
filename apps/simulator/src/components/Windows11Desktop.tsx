import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Globe, MessageSquare, Code2, Shield, Lock, Maximize2, Wifi, WifiOff, Play, X, Ban, Plus } from 'lucide-react';
import { decidePolicy, fmtTime, normalizeHost, type SimState, type WinApp } from '../engine/focusGuardEngine';

interface Windows11DesktopProps {
  state: SimState;
  focused: boolean;
  fullHeight: boolean;
  onZoom: () => void;
  onToggleNet: () => void;
  onSelectApp: (app: WinApp) => void;
  onNavigate: (url: string) => void;
  onToggleExtPopup: () => void;
  onToggleIdle: () => void;
  onWatch: (target: string, mins: number) => void;
  onSendDiscord: (text: string) => void;
  onAskExtension: (target: string) => void;
}

export const Windows11Desktop: React.FC<Windows11DesktopProps> = ({
  state: S,
  focused,
  fullHeight,
  onZoom,
  onToggleNet,
  onSelectApp,
  onNavigate,
  onToggleExtPopup,
  onToggleIdle,
  onWatch,
  onSendDiscord,
  onAskExtension,
}) => {
  const [tabs, setTabs] = useState<string[]>(['https://github.com/rofazhasan/FocusGuard', 'https://www.ruet.ac.bd']);
  const [activeTab, setActiveTab] = useState(0);
  const [urlDraft, setUrlDraft] = useState(S.win.chromeUrl);
  const [chatDraft, setChatDraft] = useState('');
  const [dcChannel, setDcChannel] = useState('#cse-3200-ruet');

  useEffect(() => {
    setUrlDraft(S.win.chromeUrl);
    setTabs((prev) => prev.map((u, i) => (i === activeTab ? S.win.chromeUrl : u)));
  }, [S.win.chromeUrl, activeTab]);

  // Auto-tick Discord usage while actively chatting in Discord on Windows 11!
  useEffect(() => {
    if (S.win.app !== 'discord' || S.win.idle || (S.lockdown.win || 0) > 0) return;
    const t = setInterval(() => onWatch('discord.exe', 1), 3500);
    return () => clearInterval(t);
  }, [S.win.app, S.win.idle, S.lockdown.win, onWatch]);

  const w = S.win;
  const parsed = normalizeHost(w.chromeUrl) || { host: 'github.com', suffix: 'com', registrable: 'github.com' };
  const decision = decidePolicy(S, parsed.registrable, 'win');
  const blocked = decision.action === 'BLOCK';
  const online = S.serverOnline && w.net && w.paired;
  const ytLimit = 30 + (S.extra['youtube.com'] || 0);

  return (
    <section
      className={`flex min-w-0 flex-col rounded-2xl border bg-slate-900/90 p-2.5 transition-all ${focused ? 'border-amber-400 shadow-[0_0_0_2px_rgba(245,158,11,0.35),0_0_28px_rgba(245,158,11,0.16)]' : 'border-slate-700/80'
        }`}
    >
      <div className="mb-2 flex items-center gap-2">
        <span className={`h-2 w-2 rounded-full ${online ? 'bg-emerald-400 shadow-[0_0_8px_#10b981]' : 'bg-red-500 shadow-[0_0_8px_#ef4444]'}`} />
        <b className="text-xs font-bold">DESKTOP-RUET-36 · Windows 11</b>
        <span className="hidden text-[10px] text-slate-400 sm:inline">Win32 (2203027) &amp; Chrome MV3 (2203036)</span>
        <span className="ml-auto rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-sky-400">v{w.ver}</span>
        <button
          onClick={onToggleNet}
          className={`rounded p-1 ${w.net ? 'text-emerald-400 hover:bg-slate-800' : 'text-red-400 hover:bg-slate-800'}`}
          title="Toggle Windows Wi-Fi"
        >
          {w.net ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
        </button>
        <button onClick={onZoom} className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white" title="Full-screen Windows 11">
          <Maximize2 className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Windows 11 Bloom Wallpaper */}
      <div
        className={`relative flex flex-col overflow-hidden rounded-xl border-2 border-slate-700 ${fullHeight ? 'h-[calc(100vh-175px)] min-h-[600px]' : 'h-[615px]'
          }`}
        style={{
          background: 'radial-gradient(circle at 50% 45%, #1d4ed8 0%, #1e3a8a 26%, #0c1938 62%, #060b19 100%)',
        }}
      >
        <div className="flex flex-1 flex-col overflow-hidden p-2.5">
          {w.app === 'chrome' && (
            <div className="flex flex-1 flex-col overflow-hidden rounded-xl border border-white/15 bg-white text-slate-900 shadow-2xl">
              {/* Real Multi-Tab Strip */}
              <div className="flex items-end gap-1 bg-[#dee1e6] px-2 pt-1.5 text-[10.5px] text-slate-700">
                {tabs.map((u, idx) => {
                  const n = normalizeHost(u);
                  return (
                    <button
                      key={idx}
                      onClick={() => {
                        setActiveTab(idx);
                        onNavigate(u);
                      }}
                      className={`flex max-w-[140px] items-center gap-1.5 rounded-t-lg px-2.5 py-1 font-medium transition ${idx === activeTab ? 'bg-white text-slate-900 shadow-sm' : 'hover:bg-white/50'
                        }`}
                    >
                      <Globe className="h-3 w-3 shrink-0 text-blue-600" />
                      <span className="truncate">{n?.registrable || 'New Tab'}</span>
                    </button>
                  );
                })}
                <button
                  onClick={() => {
                    const nextTabs = [...tabs, 'https://youtube.com'];
                    setTabs(nextTabs);
                    setActiveTab(nextTabs.length - 1);
                    onNavigate('https://youtube.com');
                  }}
                  className="mb-1 rounded-full p-1 hover:bg-black/10"
                  title="New Tab"
                >
                  <Plus className="h-3 w-3" />
                </button>
                <span className="ml-auto pb-1 pr-1 text-slate-500">— ☐ ✕</span>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  onNavigate(urlDraft);
                }}
                className="flex items-center gap-1.5 border-b border-slate-200 bg-white px-2.5 py-1.5"
              >
                <Lock className="h-3.5 w-3.5 text-slate-500" />
                <input
                  value={urlDraft}
                  onChange={(e) => setUrlDraft(e.target.value)}
                  className="flex-1 rounded-full bg-slate-100 px-3 py-1 text-[11.5px] text-slate-900 outline-none focus:ring-2 focus:ring-blue-500"
                />
                <button type="submit" className="rounded-full bg-blue-600 px-3 py-1 text-[11px] font-bold text-white hover:bg-blue-700">
                  Go
                </button>
                <button
                  type="button"
                  onClick={onToggleExtPopup}
                  className="rounded-md bg-gradient-to-br from-blue-600 to-violet-600 px-2 py-1 font-mono text-[10px] font-extrabold text-white shadow"
                  title="FocusGuard MV3 Extension Popup"
                >
                  FG
                </button>
              </form>
              <div className="flex flex-wrap gap-1 border-b border-slate-200 bg-slate-50 px-2 py-1">
                {['youtube.com', 'm.youtube.com', 'youtube.com.evil.com', 'instagram.com', 'tiktok.com', 'ruet.ac.bd', 'github.com'].map((u) => (
                  <button
                    key={u}
                    type="button"
                    onClick={() => onNavigate(u)}
                    className="rounded-full border border-slate-300 bg-white px-2 py-0.5 font-mono text-[10px] text-slate-700 hover:border-blue-500 hover:text-blue-600"
                  >
                    {u}
                  </button>
                ))}
              </div>

              <div className="relative flex-1 overflow-y-auto">
                {parsed.registrable === 'youtube.com' ? (
                  <div className="min-h-full bg-[#0f0f0f] p-3 text-white">
                    <div className="mb-2.5 flex items-center justify-between">
                      <span className="flex items-center gap-1 text-sm font-extrabold text-red-500">
                        <Play className="h-4 w-4 fill-red-500" /> YouTube
                      </span>
                      <button onClick={() => onWatch('youtube.com', 2)} className="rounded-md bg-red-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-red-700">
                        +2m Watch Video
                      </button>
                    </div>
                    <div className="flex h-44 flex-col items-center justify-center rounded-xl bg-gradient-to-br from-red-900/90 to-indigo-950 p-4 text-center">
                      <Play className="mb-2 h-10 w-10 fill-white text-white" />
                      <b className="text-sm">CSE-3200 Distributed Systems &amp; Chill</b>
                      <span className="mt-1 font-mono text-[11px] text-slate-300">
                        Daily YouTube Budget: {S.usage['youtube.com']} / {ytLimit} min
                      </span>
                    </div>
                  </div>
                ) : parsed.registrable === 'ruet.ac.bd' ? (
                  <div className="p-4">
                    <div className="mb-3 rounded-xl bg-emerald-800 p-3 text-white">
                      <b className="text-sm">Rajshahi University of Engineering &amp; Technology (RUET)</b>
                      <div className="text-[11px] text-emerald-200">Department of CSE · Allow-Listed Education Portal ✓</div>
                    </div>
                    <p className="text-xs text-slate-600">CSE-3200 Software Development Project II — Submitted to Prof. Dr. Boshir Ahmed.</p>
                  </div>
                ) : parsed.registrable === 'github.com' ? (
                  <div className="p-4">
                    <div className="mb-2 flex items-center gap-2">
                      <b className="text-sm">rofazhasan / FocusGuard</b>
                      <span className="rounded bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">Productive (Excluded ✓)</span>
                    </div>
                    <pre className="rounded-lg bg-slate-900 p-3 font-mono text-[10.5px] leading-relaxed text-sky-300">
                      {`✓ Go Backend (:8080) · PostgreSQL 16 / SQLite WAL
✓ Android Jetpack Compose + FocusVpnService (Roll 2203027)
✓ Windows 11 Tauri/Win32 Agent (Roll 2203027)
✓ Web Command Center · macOS Shield · Chrome MV3 (Roll 2203036)`}
                    </pre>
                  </div>
                ) : (
                  <div className="p-4">
                    <h3 className="text-base font-bold">{parsed.host}</h3>
                    <span className="mt-1 inline-block rounded bg-emerald-100 px-2 py-0.5 font-mono text-[10.5px] font-bold text-emerald-800">
                      PSL eTLD+1: {parsed.registrable} · {decision.rule} (ALLOW)
                    </span>
                    <p className="mt-2 text-xs text-slate-600">Live webpage rendered inside Windows 11 Chrome with FocusGuard MV3 Extension active.</p>
                  </div>
                )}

                {/* MV3 Extension Popup */}
                <AnimatePresence>
                  {w.extPopupOpen && (
                    <motion.div
                      initial={{ opacity: 0, y: -8, scale: 0.96 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: -8, scale: 0.96 }}
                      className="absolute top-2 right-2 z-20 w-64 rounded-xl border border-blue-500/60 bg-slate-950/95 p-3 text-slate-100 shadow-2xl backdrop-blur-md"
                    >
                      <div className="mb-2 flex items-center justify-between">
                        <span className="flex items-center gap-1.5 text-xs font-bold">
                          <img src="/focusguard-logo.png" alt="FocusGuard" className="h-4 w-4 rounded" /> FocusGuard MV3
                        </span>
                        <button onClick={onToggleExtPopup} className="text-slate-400 hover:text-white">
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <div className="mb-2 rounded bg-slate-900 p-2 font-mono text-[10px]">
                        <div>
                          PSL: {parsed.host} → <b className="text-sky-400">{parsed.registrable}</b>
                        </div>
                        <div>
                          DNR: <b className={blocked ? 'text-red-400' : 'text-emerald-400'}>{decision.rule} (p{decision.priority})</b>
                        </div>
                      </div>
                      <div className="text-[10.5px] text-slate-300">
                        YouTube: <b>{S.usage['youtube.com']}/{ytLimit}m</b> · Instagram: <b>{S.usage['instagram.com']}/20m</b>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>

                {/* DNR Block Screen */}
                <AnimatePresence>
                  {blocked && (
                    <motion.div
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2.5 bg-gradient-to-b from-slate-950/95 to-purple-950/95 p-6 text-center text-white backdrop-blur-md"
                    >
                      <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-red-500/50 bg-red-500/20 text-red-400">
                        <Ban className="h-7 w-7" />
                      </div>
                      <h3 className="text-lg font-extrabold">{parsed.registrable} Blocked by DNR</h3>
                      <p className="max-w-xs text-xs text-slate-300">{decision.reason}</p>
                      <span className="rounded bg-red-500/20 px-2 py-0.5 font-mono text-[10.5px] font-bold text-red-300">
                        DNR Priority {decision.priority} · 0–2 ms
                      </span>
                      <div className="mt-1 flex gap-2">
                        <button
                          onClick={() => onAskExtension(parsed.registrable)}
                          className="rounded-lg bg-gradient-to-r from-blue-600 to-indigo-600 px-3 py-1.5 text-xs font-bold text-white"
                        >
                          Ask Controller +15m
                        </button>
                        <button
                          onClick={() => onNavigate('github.com')}
                          className="rounded-lg border border-slate-600 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-800"
                        >
                          Back to GitHub
                        </button>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </div>
          )}

          {w.app === 'discord' && (
            <div className="flex flex-1 flex-col overflow-hidden rounded-xl border border-white/15 bg-[#313338] text-slate-100 shadow-2xl">
              <div className="flex items-center justify-between bg-[#1e1f22] px-3 py-1.5 text-[11px]">
                <b>Discord · discord.exe (Auto-tracking foreground…)</b>
                <button onClick={() => onWatch('discord.exe', 3)} className="rounded bg-red-500/20 px-2 py-0.5 text-[10.5px] font-bold text-red-300 ring-1 ring-red-500/40">
                  +3m Chat
                </button>
              </div>
              <div className="grid flex-1 grid-cols-[118px_1fr] overflow-hidden">
                <div className="flex flex-col gap-1 bg-[#2b2d31] p-2 text-[11px]">
                  {['#cse-3200-ruet', '#gaming-lobby', '#memes'].map((ch) => (
                    <button
                      key={ch}
                      onClick={() => setDcChannel(ch)}
                      className={`rounded px-2 py-1 text-left font-semibold ${dcChannel === ch ? 'bg-[#404249] text-white' : 'text-slate-400 hover:text-slate-200'}`}
                    >
                      {ch}
                    </button>
                  ))}
                  <div className="mt-auto font-mono text-[10px] text-amber-300">Used: {S.usage['discord.exe']}/30m</div>
                </div>
                <div className="flex flex-col p-3">
                  <div className="mb-2 border-b border-white/10 pb-1 text-xs font-bold text-slate-300">{dcChannel}</div>
                  <div className="flex-1 space-y-2.5 overflow-y-auto">
                    {w.discordMsgs.map((m, i) => (
                      <div key={i} className="flex gap-2">
                        <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10px] font-bold text-white" style={{ background: m.c }}>
                          {m.u[0]}
                        </div>
                        <div>
                          <b className="text-xs">{m.u}</b>
                          <div className="text-[11.5px] text-slate-200">{m.t}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!chatDraft.trim()) return;
                      onSendDiscord(chatDraft.trim());
                      setChatDraft('');
                    }}
                    className="mt-2 flex gap-1.5"
                  >
                    <input
                      value={chatDraft}
                      onChange={(e) => setChatDraft(e.target.value)}
                      placeholder={`Message ${dcChannel}…`}
                      className="flex-1 rounded-lg bg-[#383a40] px-2.5 py-1.5 text-xs text-white outline-none"
                    />
                    <button type="submit" className="rounded-lg bg-indigo-600 px-3 py-1 text-xs font-bold text-white">
                      Send
                    </button>
                  </form>
                </div>
              </div>
            </div>
          )}

          {w.app === 'vscode' && (
            <div className="flex flex-1 flex-col overflow-hidden rounded-xl border border-white/15 bg-[#1e1e1e] text-slate-200 shadow-2xl">
              <div className="flex items-center justify-between bg-[#252526] px-3 py-1.5 text-[11px]">
                <b>Visual Studio Code · code.exe</b>
                <span className="rounded bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-300">Productive · 403 Protected</span>
              </div>
              <pre className="flex-1 overflow-y-auto p-3.5 font-mono text-[11px] leading-relaxed">
                {`// backend/internal/usage/handler.go — Idempotent Delta Sync
insertDeltaQ := \`INSERT INTO processed_usage_deltas
  (id, device_id, target_value, date, duration_seconds)
  VALUES ($1, $2, $3, $4, $5)\`

if _, err := tx.ExecContext(ctx, insertDeltaQ, deltaID, ...); err != nil {
  logger.Info("Duplicate network retry dropped — zero double count!")
  continue
}

// Tracked time in code.exe: ${S.usage['code.exe']}m (excluded from distraction budget ✓)`}
              </pre>
            </div>
          )}

          {w.app === 'agent' && (
            <div className="flex flex-1 flex-col gap-2.5 overflow-hidden rounded-xl border border-white/15 bg-slate-950/95 p-3.5 text-slate-100 shadow-2xl">
              <b className="text-xs">FocusGuard Windows 11 Agent · Rust/Tauri + Win32 (Roll 2203027)</b>
              <div className="rounded-lg border border-slate-800 bg-slate-900 p-3">
                <div className="text-[10px] font-bold tracking-wider text-slate-400 uppercase">Win32 Foreground &amp; Idle Monitor</div>
                <div className={`mt-1 font-mono text-sm font-bold ${w.idle ? 'text-amber-400' : 'text-emerald-400'}`}>
                  {w.idle ? 'GetLastInputInfo() > 60s → IDLE PAUSED' : 'GetForegroundWindow() → Active Tracking (1 Hz)'}
                </div>
                <label className="mt-2 flex cursor-pointer items-center gap-2 text-xs text-slate-300">
                  <input type="checkbox" checked={w.idle} onChange={onToggleIdle} className="accent-blue-500" />
                  Simulate 60s Idle (AFK pause)
                </label>
              </div>
              <pre className="rounded-lg border border-slate-800 bg-[#05080f] p-3 font-mono text-[10.5px] text-sky-300">
                {`DPAPI Token: ✓ CryptProtectData (CurrentUser scope)
SQLite WAL:  %LOCALAPPDATA%\\FocusGuard\\queue.db (1s checkpoint)
Policy Ver:  v${w.ver} · Offline FIFO Queue: ${w.queue.length}`}
              </pre>
            </div>
          )}
        </div>

        {/* Windows Notification Toasts */}
        <div className="pointer-events-none absolute right-2.5 bottom-12 z-20 flex flex-col gap-1.5">
          <AnimatePresence>
            {w.toasts.map((t) => (
              <motion.div
                key={t.id}
                initial={{ opacity: 0, x: 24 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 24 }}
                className="w-60 rounded-lg border border-blue-500/50 border-l-4 border-l-amber-400 bg-slate-900/95 p-2.5 text-[11px] shadow-2xl backdrop-blur-md"
              >
                <b className="block text-slate-100">{t.title}</b>
                <span className="text-slate-300">{t.msg}</span>
              </motion.div>
            ))}
          </AnimatePresence>
        </div>

        {/* Windows Remote Lockdown Overlay */}
        <AnimatePresence>
          {(S.lockdown.win || 0) > 0 && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-2.5 bg-gradient-to-b from-rose-950/95 to-slate-950/98 p-6 text-center backdrop-blur-md"
            >
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-red-500/50 bg-red-500/20 text-red-400">
                <Lock className="h-7 w-7" />
              </div>
              <h3 className="text-lg font-extrabold">Windows Workstation Locked</h3>
              <div className="font-mono text-3xl font-extrabold text-amber-400">{fmtTime(S.lockdown.win)}</div>
              <p className="max-w-xs text-xs text-slate-300">Remote lockdown dispatched by macOS Owner (WS_EX_TOPMOST).</p>
              <button
                onClick={() => onAskExtension('lockdown')}
                className="rounded-lg bg-gradient-to-r from-blue-600 to-indigo-600 px-3.5 py-1.5 text-xs font-bold text-white"
              >
                Ask Controller +15m
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Real Windows 11 Centered Taskbar */}
        <div className="flex h-10 items-center justify-center gap-1.5 border-t border-white/10 bg-slate-950/85 backdrop-blur-xl">
          {(
            [
              ['chrome', Globe, 'Chrome MV3', 'text-sky-400'],
              ['discord', MessageSquare, 'Discord', 'text-indigo-400'],
              ['vscode', Code2, 'VS Code', 'text-blue-400'],
              ['agent', Shield, 'FocusGuard Agent', 'text-emerald-400'],
            ] as [WinApp, React.FC<{ className?: string }>, string, string][]
          ).map(([k, Icon, title, clr]) => (
            <button
              key={k}
              onClick={() => onSelectApp(k)}
              title={title}
              className={`relative flex h-8 w-9 items-center justify-center rounded-lg transition hover:bg-white/10 ${w.app === k ? 'bg-white/15' : ''
                } ${k === 'discord' && w.killed['discord.exe'] ? 'opacity-30' : ''}`}
            >
              {k === 'agent' ? (
                <img src="/focusguard-logo.png" alt="FocusGuard Agent" className="h-5 w-5 rounded" />
              ) : (
                <Icon className={`h-4 w-4 ${clr}`} />
              )}
              {w.app === k && <span className="absolute bottom-0.5 h-0.5 w-3.5 rounded-full bg-sky-400" />}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
};

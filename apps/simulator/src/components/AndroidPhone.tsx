import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Play,
  Pause,
  Camera,
  Globe,
  Shield,
  GraduationCap,
  Heart,
  Lock,
  Ban,
  Wifi,
  WifiOff,
  Maximize2,
  RotateCw,
  ChevronLeft,
  Circle,
  ThumbsUp,
  Share2,
  MessageCircle,
  Search,
  FastForward,
  Clock,
  AppWindow,
  CalendarDays,
  BarChart3,
  Settings as SettingsIcon,
  CheckCircle2,
  RefreshCw,
} from 'lucide-react';
import {
  decidePolicy,
  fmtTime,
  getBudgetTotal,
  getBudgetUsed,
  normalizeHost,
  type AndroidFgTab,
  type AndroidScreen,
  type SimState,
} from '../engine/focusGuardEngine';

interface AndroidPhoneProps {
  state: SimState;
  focused: boolean;
  fullHeight: boolean;
  onZoom: () => void;
  onToggleNet: () => void;
  onSelectScreen: (s: AndroidScreen) => void;
  onSelectFgTab: (t: AndroidFgTab) => void;
  onToggleVpn: () => void;
  onBrowse: (url: string) => void;
  onWatch: (target: string, mins: number) => void;
  onLikeIg: () => void;
  onDig: () => void;
  onTestDoh: () => void;
  onReboot: () => void;
  onAskExtension: (target: string) => void;
  onStartFocus: (mins: number) => void;
  onStopFocus: () => void;
  onToggleAlwaysOn: () => void;
  onToggleStrict: () => void;
  onToggleProtect: () => void;
  onToggleBlockedApp: (pkg: string) => void;
  onToggleSchedule: (id: string) => void;
  onSyncNow: () => void;
  onRequestPair: (code?: string) => void;
}

const YT_VIDEOS = [
  { id: 'v1', title: 'CSE-3200 Distributed Systems Architecture', ch: 'RUET CSE Lab', views: '18K views', dur: '14:22', grad: 'from-red-900 via-rose-900 to-indigo-950' },
  { id: 'v2', title: 'Late Night Lo-Fi Beats for Coding', ch: 'CodeFlow Radio', views: '2.1M views', dur: 'LIVE', grad: 'from-indigo-900 via-purple-900 to-slate-950' },
  { id: 'v3', title: 'Top 10 Football Goals of the Season', ch: 'Sports HD', views: '840K views', dur: '08:45', grad: 'from-emerald-900 via-teal-900 to-slate-950' },
];

export const AndroidPhone: React.FC<AndroidPhoneProps> = ({
  state: S,
  focused,
  fullHeight,
  onZoom,
  onToggleNet,
  onSelectScreen,
  onSelectFgTab,
  onToggleVpn,
  onBrowse,
  onWatch,
  onLikeIg,
  onDig,
  onTestDoh,
  onReboot,
  onAskExtension,
  onStartFocus,
  onStopFocus,
  onToggleAlwaysOn,
  onToggleStrict,
  onToggleProtect,
  onToggleBlockedApp,
  onToggleSchedule,
  onSyncNow,
  onRequestPair,
}) => {
  const a = S.android;
  const [urlDraft, setUrlDraft] = useState(a.browserUrl);
  const [ytIdx, setYtIdx] = useState(0);
  const [ytPlaying, setYtPlaying] = useState(true);
  const [ytProgress, setYtProgress] = useState(28);
  const [ytLiked, setYtLiked] = useState(false);
  const [focusMins, setFocusMins] = useState(25);
  const [pairDraft, setPairDraft] = useState(S.pairCode || 'FG-RUET27');

  useEffect(() => {
    setUrlDraft(a.browserUrl);
  }, [a.browserUrl]);

  // Real live video progress scrubber when watching YouTube on Android
  useEffect(() => {
    if (a.screen !== 'youtube' || !ytPlaying || a.overlay) return;
    const t = setInterval(() => {
      setYtProgress((p) => (p >= 100 ? 0 : p + 3));
    }, 350);
    return () => clearInterval(t);
  }, [a.screen, ytPlaying, a.overlay]);

  // Auto-tick usage (+1m every 3.5s) while actively watching YouTube or scrolling Instagram!
  useEffect(() => {
    if (a.overlay) return;
    if (a.screen === 'youtube' && ytPlaying) {
      const t = setInterval(() => onWatch('youtube.com', 1), 3500);
      return () => clearInterval(t);
    }
    if (a.screen === 'instagram') {
      const t = setInterval(() => onWatch('instagram.com', 1), 3500);
      return () => clearInterval(t);
    }
  }, [a.screen, ytPlaying, a.overlay, onWatch]);

  const used = getBudgetUsed(S);
  const tot = getBudgetTotal(S);
  const frac = Math.min(1, used / tot);
  const ringColor = frac >= 1 ? '#EF4444' : frac >= 0.8 ? '#F59E0B' : '#3B82F6';
  const C = 2 * Math.PI * 30;
  const online = S.serverOnline && a.net && a.paired;
  const ytLimit = 30 + (S.extra['youtube.com'] || 0);
  const now = new Date();
  const clock = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

  const parsedBrowser = normalizeHost(a.browserUrl) || { host: 'ruet.ac.bd', registrable: 'ruet.ac.bd' };
  const browserDec = decidePolicy(S, parsedBrowser.registrable, 'android');
  const curVid = YT_VIDEOS[ytIdx];

  return (
    <section
      className={`flex min-w-0 flex-col rounded-2xl border bg-slate-900/90 p-2.5 transition-all ${focused ? 'border-amber-400 shadow-[0_0_0_2px_rgba(245,158,11,0.35),0_0_28px_rgba(245,158,11,0.16)]' : 'border-slate-700/80'
        }`}
    >
      <div className="mb-2 flex items-center gap-2">
        <span className={`h-2 w-2 rounded-full ${online ? 'bg-emerald-400 shadow-[0_0_8px_#10b981]' : 'bg-red-500 shadow-[0_0_8px_#ef4444]'}`} />
        <b className="text-xs font-bold">Pixel 8 Pro · Android 15</b>
        <span className="ml-auto rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-sky-400">
          {a.paired ? `v${a.ver}` : 'unpaired'}
        </span>
        <button
          onClick={onToggleNet}
          className={`rounded p-1 ${a.net ? 'text-emerald-400 hover:bg-slate-800' : 'text-red-400 hover:bg-slate-800'}`}
          title="Toggle Android 5G / Airplane Mode"
        >
          {a.net ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
        </button>
        <button onClick={onZoom} className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white" title="Full-screen Android">
          <Maximize2 className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* 3D Titanium Pixel 8 Pro Frame */}
      <div className="flex flex-1 items-center justify-center py-0.5 [perspective:1100px]">
        <div
          className={`relative flex w-full flex-col overflow-hidden rounded-[38px] border-[8px] border-[#090d16] bg-[#0B0F17] shadow-[0_0_0_2px_#3b465e,0_24px_55px_rgba(0,0,0,0.7)] transition-transform duration-300 ${fullHeight ? 'h-[calc(100vh-175px)] min-h-[600px] max-w-[390px]' : 'h-[615px] max-w-[308px] [transform:rotateY(-3deg)_rotateX(1deg)] hover:[transform:none]'
            }`}
        >
          <div className="absolute top-2 left-1/2 z-10 h-3 w-3 -translate-x-1/2 rounded-full bg-black" />

          {/* Status Bar */}
          <div className="z-10 flex items-center gap-1.5 bg-black/50 px-4 pt-2 pb-1 text-[10px] font-semibold">
            <span>{clock}</span>
            <span className="ml-auto text-emerald-400">{a.vpn ? 'VPN' : ''}</span>
            <span>{a.net ? '5G ▂▄▆█' : '✈ Offline'}</span>
            <span>87%</span>
          </div>

          {/* Notification Banner */}
          <AnimatePresence>
            {a.toast && (
              <motion.div
                initial={{ opacity: 0, y: -12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -12 }}
                className="absolute top-7 right-2.5 left-2.5 z-20 rounded-xl border border-blue-500/60 bg-slate-950/95 p-2.5 text-[11px] shadow-2xl"
              >
                <b className="block">{a.toast.title}</b>
                <span className="text-slate-300">{a.toast.msg}</span>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Screen Body */}
          <div className="no-scrollbar relative flex flex-1 flex-col overflow-y-auto">
            {a.screen === 'launcher' && (
              <div
                className="flex flex-1 flex-col gap-4 p-4"
                style={{
                  background:
                    'radial-gradient(circle at 25% 18%, #1d4ed8, transparent 52%), radial-gradient(circle at 82% 82%, #6b21a8, transparent 52%), #090e1c',
                }}
              >
                <div className="pt-2 text-center">
                  <div className="text-3xl font-light tracking-tight text-white">{clock}</div>
                  <div className="text-[10.5px] text-slate-300">RUET Campus · Pixel 8 Pro</div>
                </div>

                {/* Live FocusGuard Widget */}
                <button
                  onClick={() => onSelectScreen('focusguard')}
                  className="rounded-2xl border border-white/15 bg-slate-950/65 p-3 text-left backdrop-blur-md transition hover:border-blue-400/50"
                >
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-xs font-bold">
                      <img src="/focusguard-logo.png" alt="FocusGuard" className="h-4 w-4 rounded" /> FocusGuard
                    </span>
                    <span className={`rounded px-1.5 py-0.5 text-[9.5px] font-bold ${a.paired ? 'bg-emerald-500/20 text-emerald-300' : 'bg-amber-500/20 text-amber-300'}`}>
                      {a.paired ? 'Protected' : 'Unpaired'}
                    </span>
                  </div>
                  <div className="mt-1 font-mono text-xl font-extrabold">
                    {used} / {tot}m <span className="text-xs font-medium text-slate-400">({Math.round(frac * 100)}%)</span>
                  </div>
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-800">
                    <div className="h-full transition-all" style={{ width: `${frac * 100}%`, background: ringColor }} />
                  </div>
                </button>

                {/* Android App Grid */}
                <div className="mt-auto grid grid-cols-3 gap-3.5 pb-2">
                  {(
                    [
                      ['youtube', 'YouTube', Play, 'from-red-500 to-red-700'],
                      ['instagram', 'Instagram', Camera, 'from-amber-500 via-pink-500 to-purple-600'],
                      ['chrome', 'Chrome', Globe, 'from-blue-500 to-emerald-500'],
                      ['focusguard', 'FocusGuard', Shield, 'from-blue-500 to-indigo-600'],
                      ['ruet', 'RUET', GraduationCap, 'from-emerald-600 to-emerald-900'],
                    ] as [AndroidScreen, string, React.FC<{ className?: string }>, string][]
                  ).map(([scr, label, Icon, grad]) => (
                    <button key={scr} onClick={() => onSelectScreen(scr)} className="group flex flex-col items-center gap-1">
                      {scr === 'focusguard' ? (
                        <img
                          src="/focusguard-logo.png"
                          alt="FocusGuard"
                          className="h-12 w-12 rounded-2xl shadow-lg transition group-hover:scale-110"
                        />
                      ) : (
                        <div className={`flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br ${grad} text-white shadow-lg transition group-hover:scale-110`}>
                          <Icon className="h-5 w-5" />
                        </div>
                      )}
                      <span className="text-[10.5px] font-semibold text-slate-100">{label}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* REAL INTERACTIVE YOUTUBE MOBILE APP */}
            {a.screen === 'youtube' && (
              <div className="flex flex-1 flex-col bg-[#0f0f0f] text-white">
                <div className="flex items-center justify-between border-b border-neutral-800 px-3 py-2">
                  <span className="flex items-center gap-1 text-xs font-extrabold text-red-500">
                    <Play className="h-3.5 w-3.5 fill-red-500" /> YouTube
                  </span>
                  <div className="flex items-center gap-1.5">
                    <span className="rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-[9.5px] font-bold text-amber-300">
                      {S.usage['youtube.com']}/{ytLimit}m
                    </span>
                    <Search className="h-3.5 w-3.5 text-neutral-400" />
                  </div>
                </div>

                {/* Live Video Player with Scrubber */}
                <div className={`relative flex h-40 flex-col items-center justify-center bg-gradient-to-br ${curVid.grad} p-3 text-center`}>
                  <button
                    onClick={() => setYtPlaying((p) => !p)}
                    className="flex h-11 w-11 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur-sm transition hover:scale-110"
                  >
                    {ytPlaying ? <Pause className="h-5 w-5" /> : <Play className="h-5 w-5 fill-white" />}
                  </button>
                  <span className="mt-1.5 rounded bg-black/50 px-2 py-0.5 font-mono text-[9px] text-emerald-300">
                    {ytPlaying ? '● PLAYING · Auto-tracking usage…' : 'PAUSED'}
                  </span>
                  <div className="absolute right-0 bottom-0 left-0 h-1 bg-white/20">
                    <div className="h-full bg-red-600 transition-all duration-300" style={{ width: `${ytProgress}%` }} />
                  </div>
                </div>

                <div className="border-b border-neutral-800 p-2.5">
                  <b className="block text-xs leading-snug">{curVid.title}</b>
                  <div className="mt-0.5 text-[10px] text-neutral-400">
                    {curVid.ch} · {curVid.views}
                  </div>
                  <div className="mt-2 flex items-center gap-1.5">
                    <button
                      onClick={() => setYtLiked((l) => !l)}
                      className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-[10px] font-semibold ${ytLiked ? 'bg-blue-600 text-white' : 'bg-neutral-800 text-neutral-200'
                        }`}
                    >
                      <ThumbsUp className="h-3 w-3" /> {ytLiked ? '1.3K' : '1.2K'}
                    </button>
                    <button className="flex items-center gap-1 rounded-full bg-neutral-800 px-2.5 py-1 text-[10px] text-neutral-200">
                      <Share2 className="h-3 w-3" /> Share
                    </button>
                    <button
                      data-android-watch="youtube.com"
                      onClick={() => onWatch('youtube.com', 2)}
                      className="ml-auto flex items-center gap-1 rounded-full bg-red-600 px-2.5 py-1 text-[10px] font-bold text-white hover:bg-red-700"
                    >
                      <FastForward className="h-3 w-3" /> +2m
                    </button>
                  </div>
                </div>

                {/* Clickable Up-Next Videos */}
                <div className="flex-1 space-y-2 overflow-y-auto p-2.5">
                  <div className="text-[10px] font-bold text-neutral-400 uppercase">Up Next</div>
                  {YT_VIDEOS.map((v, i) => (
                    <button
                      key={v.id}
                      onClick={() => {
                        setYtIdx(i);
                        setYtPlaying(true);
                        setYtProgress(5);
                      }}
                      className={`flex w-full gap-2 rounded-lg p-1.5 text-left transition ${i === ytIdx ? 'bg-neutral-800/90 ring-1 ring-red-500/40' : 'hover:bg-neutral-900'
                        }`}
                    >
                      <div className={`flex h-11 w-18 shrink-0 items-end justify-end rounded bg-gradient-to-br ${v.grad} p-1 font-mono text-[8px]`}>
                        {v.dur}
                      </div>
                      <div className="min-w-0">
                        <div className="truncate text-[10.5px] font-semibold">{v.title}</div>
                        <div className="text-[9.5px] text-neutral-400">{v.ch}</div>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* REAL INTERACTIVE INSTAGRAM MOBILE APP */}
            {a.screen === 'instagram' && (
              <div className="flex flex-1 flex-col bg-black text-white">
                <div className="flex items-center justify-between border-b border-neutral-800 px-3 py-2 text-xs font-bold">
                  <span className="italic">Instagram</span>
                  <span className="rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-[9.5px] text-amber-300">
                    {S.usage['instagram.com']}/20m
                  </span>
                </div>
                <div className="flex gap-2 border-b border-neutral-800 px-3 py-2">
                  {['RUET', 'CSE22', 'Tech', 'Reels'].map((st) => (
                    <div key={st} className="flex flex-col items-center gap-0.5">
                      <div className="rounded-full bg-gradient-to-tr from-amber-500 via-pink-500 to-purple-600 p-0.5">
                        <div className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-900 text-[9px] font-bold">{st}</div>
                      </div>
                      <span className="text-[8.5px] text-neutral-400">{st}</span>
                    </div>
                  ))}
                </div>
                <div
                  onDoubleClick={onLikeIg}
                  className="relative flex h-48 cursor-pointer flex-col items-center justify-center bg-gradient-to-br from-purple-900 via-fuchsia-800 to-amber-700 p-4 text-center"
                >
                  <span className="text-sm font-extrabold">RUET Campus Tech Fest</span>
                  <span className="mt-1 text-[10px] text-white/80">Double-tap to like · Auto-tracking scroll time…</span>
                </div>
                <div className="flex items-center gap-3 p-3">
                  <button onClick={onLikeIg} className="flex items-center gap-1 text-xs font-semibold">
                    <Heart className={`h-4 w-4 ${a.igLiked ? 'fill-red-500 text-red-500' : 'text-white'}`} /> {a.igLikes}
                  </button>
                  <MessageCircle className="h-4 w-4 text-neutral-300" />
                  <Share2 className="h-4 w-4 text-neutral-300" />
                  <button onClick={() => onWatch('instagram.com', 3)} className="ml-auto rounded-full bg-pink-600 px-2.5 py-1 text-[10px] font-bold text-white">
                    +3m Scroll
                  </button>
                </div>
              </div>
            )}

            {/* REAL CHROME MOBILE WITH VPN DNS */}
            {a.screen === 'chrome' && (
              <div className="flex flex-1 flex-col bg-white text-slate-900">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    onBrowse(urlDraft);
                  }}
                  className="flex gap-1 border-b border-slate-200 p-2"
                >
                  <input
                    value={urlDraft}
                    onChange={(e) => setUrlDraft(e.target.value)}
                    className="flex-1 rounded-full bg-slate-100 px-2.5 py-1 text-[10.5px] outline-none"
                  />
                  <button className="rounded-full bg-blue-600 px-2.5 py-1 text-[10px] font-bold text-white">Go</button>
                </form>
                <div className="flex flex-wrap gap-1 border-b border-slate-200 bg-slate-50 p-1.5">
                  {['ruet.ac.bd', 'm.youtube.com', 'tiktok.com', 'github.com'].map((u) => (
                    <button key={u} onClick={() => onBrowse(u)} className="rounded-full border border-slate-300 bg-white px-2 py-0.5 font-mono text-[9.5px]">
                      {u}
                    </button>
                  ))}
                </div>
                <div className="flex-1 p-3.5">
                  {browserDec.action === 'BLOCK' ? (
                    <div className="pt-8 text-center">
                      <Shield className="mx-auto mb-2 h-8 w-8 text-red-500" />
                      <b className="block font-mono text-xs">DNS_PROBE_FINISHED_NXDOMAIN</b>
                      <p className="mt-1 text-[11px] text-slate-600">
                        FocusVpnService (10.1.1.1/32) returned RCODE=3 NXDOMAIN [31B] for {parsedBrowser.registrable}.
                      </p>
                    </div>
                  ) : (
                    <div>
                      <b className="text-sm">{parsedBrowser.host}</b>
                      <div className="mt-1 inline-block rounded bg-emerald-100 px-2 py-0.5 font-mono text-[9.5px] font-bold text-emerald-800">
                        DNS FORWARDED (8.8.8.8)
                      </div>
                      <p className="mt-2 text-[11px] text-slate-600">Browsing allowed by FocusGuard Android VpnService.</p>
                    </div>
                  )}
                </div>
              </div>
            )}

            {a.screen === 'ruet' && (
              <div className="flex flex-1 flex-col gap-2 bg-emerald-950 p-4 text-white">
                <GraduationCap className="h-8 w-8 text-emerald-400" />
                <h3 className="text-base font-bold">RUET Student Portal</h3>
                <span className="w-fit rounded bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-300">Allow-Listed Education App ✓</span>
                <p className="text-xs text-emerald-100/80">Always accessible even during Focus Mode or Remote Lockdown.</p>
              </div>
            )}

            {a.screen === 'focusguard' && (
              <div className="flex flex-1 flex-col bg-[#090a0f]">
                <div className="flex-1 space-y-2.5 overflow-y-auto p-3">
                  {/* Top App Header + Quick VPN DNS Toggle Pill */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <img src="/focusguard-logo.png" alt="FocusGuard" className="h-7 w-7 rounded-lg border border-cyan-500/40" />
                      <div>
                        <div className="text-sm font-extrabold tracking-tight text-white">FOCUSGUARD</div>
                        <div className="text-[9.5px] text-slate-400">
                          {a.fgTab === 'apps'
                            ? `${a.blockedApps.length} blocked (${S.policies.filter((p) => p.enabled).length} fleet synced)`
                            : a.fgTab === 'schedule'
                              ? 'Block apps automatically, every week.'
                              : a.fgTab === 'stats'
                                ? 'See how your focus is going.'
                                : a.fgTab === 'device'
                                  ? 'Fleet sync & anti-tamper guards.'
                                  : a.fgTab === 'vpn'
                                    ? 'VpnService 10.1.1.1/32 DNS Sinkhole'
                                    : 'Block distracting apps while you work.'}
                        </div>
                      </div>
                    </div>
                    <button
                      onClick={() => onSelectFgTab(a.fgTab === 'vpn' ? 'device' : 'vpn')}
                      className={`rounded-full border px-2 py-0.5 font-mono text-[9px] font-bold transition ${a.fgTab === 'vpn'
                          ? 'border-emerald-400 bg-emerald-500/20 text-emerald-300'
                          : 'border-slate-700 bg-slate-900 text-slate-300 hover:border-emerald-500/50'
                        }`}
                    >
                      {a.vpn ? 'VPN ●' : 'VPN OFF'}
                    </button>
                  </div>

                  {/* TAB 1: FOCUS (home) */}
                  {a.fgTab === 'home' && (
                    <>
                      {(S.lockdown.android || 0) > 0 && (
                        <div className="space-y-1.5 rounded-xl border border-red-500/50 bg-red-950/70 p-2.5">
                          <div className="text-[11px] font-bold text-red-200">Remote Controller Lockdown</div>
                          <div className="text-[10px] text-red-200/80">
                            Command Center lock · {fmtTime(S.lockdown.android || 0)}
                          </div>
                          <button
                            onClick={() => onAskExtension('lockdown')}
                            className="rounded-full bg-indigo-300 px-2.5 py-1 text-[10px] font-bold text-indigo-950"
                          >
                            Ask Controller (+15m)
                          </button>
                        </div>
                      )}

                      {a.paired && (
                        <div className="flex items-center justify-between rounded-xl bg-indigo-950/90 px-2.5 py-2 ring-1 ring-indigo-500/30">
                          <div className="min-w-0">
                            <div className="text-[10.5px] font-bold text-indigo-200">Fleet Synced · v{a.ver}</div>
                            <div className="truncate text-[9px] text-indigo-300/80">
                              Pixel 8 Pro (2203027) · {a.blockedApps.length} targets
                            </div>
                          </div>
                          <button
                            onClick={onSyncNow}
                            className="flex items-center gap-1 rounded-lg bg-indigo-500/20 px-2 py-1 text-[10px] font-bold text-indigo-200 hover:bg-indigo-500/35"
                          >
                            <RefreshCw className="h-2.5 w-2.5" /> Sync
                          </button>
                        </div>
                      )}

                      {/* Active Countdown Ring OR Session Duration Launcher */}
                      <div className="rounded-xl border border-slate-800 bg-slate-900/90 p-2.5 text-center">
                        {(a.focusLeft ?? 0) > 0 || (S.focusLeft ?? 0) > 0 ? (
                          <div className="space-y-2">
                            <div className="text-[11px] font-semibold text-slate-200">Focus session running</div>
                            <div className="mx-auto flex h-24 w-24 items-center justify-center rounded-full border-[5px] border-teal-500/80 bg-slate-950 font-mono text-xl font-extrabold text-white">
                              {fmtTime(a.focusLeft || S.focusLeft || 0)}
                            </div>
                            <div className="text-[9.5px] text-slate-400">
                              Blocked apps stay locked until the timer reaches zero.
                            </div>
                            <button
                              onClick={onStopFocus}
                              disabled={a.strict}
                              className="text-[10px] font-semibold text-indigo-300 disabled:opacity-40"
                            >
                              {a.strict ? 'Strict mode locked' : 'Emergency unlock'}
                            </button>
                          </div>
                        ) : (
                          <div className="space-y-2">
                            <div className="text-[11px] font-semibold text-slate-200">
                              {a.alwaysOn ? 'Always-on blocking is on' : 'Ready to focus'}
                            </div>
                            <div className="grid grid-cols-4 gap-1">
                              {[15, 25, 45, 60].map((m) => (
                                <button
                                  key={m}
                                  onClick={() => setFocusMins(m)}
                                  className={`rounded-lg border py-1 text-[10px] font-bold ${focusMins === m
                                      ? 'border-teal-500 bg-teal-900/50 text-teal-200'
                                      : 'border-slate-700 bg-slate-950 text-slate-300'
                                    }`}
                                >
                                  {m === 60 ? '1h' : `${m}m`}
                                </button>
                              ))}
                            </div>
                            <button
                              onClick={() => onStartFocus(focusMins)}
                              className="w-full rounded-full bg-indigo-300 py-1.5 text-[11px] font-extrabold text-indigo-950 hover:bg-indigo-200"
                            >
                              Start {focusMins}-minute focus
                            </button>
                          </div>
                        )}
                      </div>

                      {/* Stat Tiles matching FocusScreen */}
                      <div className="grid grid-cols-3 gap-1.5">
                        <div className="rounded-xl border border-slate-800 bg-slate-900 p-2">
                          <div className="font-mono text-sm font-extrabold text-white">1</div>
                          <div className="text-[8.5px] text-slate-400">Day streak</div>
                        </div>
                        <div className="rounded-xl border border-slate-800 bg-slate-900 p-2">
                          <div className="font-mono text-sm font-extrabold" style={{ color: ringColor }}>
                            {used}/{tot}m
                          </div>
                          <div className="text-[8.5px] text-slate-400">Shared budget</div>
                        </div>
                        <div className="rounded-xl border border-slate-800 bg-slate-900 p-2">
                          <div className="font-mono text-sm font-extrabold text-white">{a.blocksToday}</div>
                          <div className="text-[8.5px] text-slate-400">Blocks today</div>
                        </div>
                      </div>

                      {/* Always-On Toggle + Quick App Launchers */}
                      <label className="flex cursor-pointer items-center justify-between rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-[10.5px]">
                        <div>
                          <div className="font-semibold text-white">Always-on blocking</div>
                          <div className="text-[9px] text-slate-400">Accessibility service armed</div>
                        </div>
                        <input
                          type="checkbox"
                          checked={a.alwaysOn}
                          onChange={onToggleAlwaysOn}
                          className="accent-indigo-400"
                        />
                      </label>

                      <div className="flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-900 p-2 text-[10px]">
                        <svg width="38" height="38" className="-rotate-90 shrink-0">
                          <circle cx="19" cy="19" r="15" stroke="#293650" strokeWidth="4" fill="none" />
                          <circle
                            cx="19"
                            cy="19"
                            r="15"
                            stroke={ringColor}
                            strokeWidth="4"
                            fill="none"
                            strokeLinecap="round"
                            strokeDasharray={2 * Math.PI * 15}
                            strokeDashoffset={2 * Math.PI * 15 * (1 - frac)}
                          />
                        </svg>
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex justify-between">
                            <span>YouTube</span>
                            <span className="font-mono text-slate-300">{S.usage['youtube.com']}/{ytLimit}m</span>
                          </div>
                          <div className="flex justify-between">
                            <span>Instagram</span>
                            <span className="font-mono text-slate-300">{S.usage['instagram.com']}/20m</span>
                          </div>
                        </div>
                        <button
                          onClick={() => onSelectScreen('youtube')}
                          className="rounded-lg bg-slate-800 px-2 py-1 text-[9.5px] font-bold text-white hover:bg-slate-700"
                        >
                          Test YT
                        </button>
                      </div>
                    </>
                  )}

                  {/* TAB 2: APPS */}
                  {a.fgTab === 'apps' && (
                    <div className="space-y-1.5">
                      {[
                        { pkg: 'youtube.com', name: 'YouTube', fleet: true },
                        { pkg: 'instagram.com', name: 'Instagram', fleet: true },
                        { pkg: 'chrome', name: 'WebView Shell', fleet: true },
                        { pkg: 'ruet.ac.bd', name: 'RUET Portal (Allow)', fleet: false },
                      ].map((item) => {
                        const checked = a.blockedApps.includes(item.pkg);
                        return (
                          <label
                            key={item.pkg}
                            className="flex cursor-pointer items-center justify-between rounded-xl border border-slate-800 bg-slate-900 px-3 py-2"
                          >
                            <div>
                              <div className="text-[11px] font-semibold text-white">{item.name}</div>
                              {item.fleet && checked && (
                                <div className="text-[9px] text-indigo-300">Synced by fleet policy</div>
                              )}
                            </div>
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => onToggleBlockedApp(item.pkg)}
                              className="accent-indigo-400"
                            />
                          </label>
                        );
                      })}
                    </div>
                  )}

                  {/* TAB 3: SCHEDULE */}
                  {a.fgTab === 'schedule' && (
                    <div className="space-y-2">
                      {a.schedules.map((sc) => (
                        <div
                          key={sc.id}
                          className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900 p-2.5"
                        >
                          <div>
                            <div className="text-xs font-bold text-white">{sc.name}</div>
                            <div className="text-[10px] text-slate-300">{sc.window}</div>
                            <div className="text-[9px] text-slate-400">{sc.days}</div>
                          </div>
                          <input
                            type="checkbox"
                            checked={sc.enabled}
                            onChange={() => onToggleSchedule(sc.id)}
                            className="accent-indigo-400"
                          />
                        </div>
                      ))}
                    </div>
                  )}

                  {/* TAB 4: STATS */}
                  {a.fgTab === 'stats' && (
                    <div className="space-y-2">
                      <div className="grid grid-cols-2 gap-1.5">
                        <div className="rounded-xl border border-slate-800 bg-slate-900 p-2">
                          <div className="font-mono text-sm font-extrabold">{a.sessionsDone}</div>
                          <div className="text-[9px] text-slate-400">Sessions done</div>
                        </div>
                        <div className="rounded-xl border border-slate-800 bg-slate-900 p-2">
                          <div className="font-mono text-sm font-extrabold">{a.blocksToday}</div>
                          <div className="text-[9px] text-slate-400">Distractions blocked</div>
                        </div>
                      </div>
                      <div className="rounded-xl border border-slate-800 bg-slate-900 p-2.5">
                        <div className="mb-2 text-[10.5px] font-bold">Focus minutes, last 7 days</div>
                        <div className="flex h-20 items-end gap-1.5">
                          {[
                            { d: 'M', h: 25 },
                            { d: 'T', h: 45 },
                            { d: 'W', h: 20 },
                            { d: 'T', h: 60 },
                            { d: 'F', h: 35 },
                            { d: 'S', h: 15 },
                            { d: 'S', h: Math.min(100, a.focusMinutesToday * 2), today: true },
                          ].map((b, i) => (
                            <div key={i} className="flex flex-1 flex-col items-center gap-1">
                              <div
                                className={`w-full rounded-t ${b.today ? 'bg-indigo-300' : 'bg-indigo-400/35'}`}
                                style={{ height: `${Math.max(10, b.h)}%` }}
                              />
                              <span className={`text-[8.5px] ${b.today ? 'font-bold text-white' : 'text-slate-400'}`}>
                                {b.d}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                      <div className="rounded-xl border border-slate-800 bg-slate-900 p-2.5 text-[10px]">
                        <div className="mb-1 font-bold text-white">Most blocked apps</div>
                        <div className="flex justify-between text-slate-300">
                          <span>YouTube</span>
                          <span className="font-mono font-bold text-indigo-300">{a.blocksToday}×</span>
                        </div>
                        <div className="flex justify-between text-slate-300">
                          <span>WebView Shell</span>
                          <span className="font-mono font-bold text-indigo-300">1×</span>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* SUB-VIEW: VPN DNS (Preserved for Viva Step 10 & Step 14) */}
                  {a.fgTab === 'vpn' && (
                    <>
                      <div className="rounded-xl border border-slate-800 bg-slate-900 p-2.5">
                        <div className="flex items-center justify-between text-xs font-bold">
                          <span>VpnService TUN (10.1.1.1/32)</span>
                          <input type="checkbox" checked={a.vpn} onChange={onToggleVpn} className="accent-emerald-500" />
                        </div>
                        <div className="mt-1 font-mono text-[9.5px] text-emerald-400">● FocusGuardVpnThread · RFC 1035 NXDOMAIN</div>
                      </div>
                      <div className="h-44 overflow-y-auto rounded-lg border border-slate-800 bg-[#05080f] p-2 font-mono text-[9.5px] leading-relaxed">
                        {a.pkts.slice(-16).map((p, i) =>
                          p.doh ? (
                            <div key={i} className="text-amber-400">
                              ⚠ TCP 1.1.1.1:443 TLS (DoH) — opaque
                            </div>
                          ) : (
                            <div key={i} className={p.block ? 'text-red-300' : 'text-slate-400'}>
                              {p.block ? '✕' : '→'} Q {p.q} {p.block ? <b>NXDOMAIN [31B]</b> : 'FORWARDED'}
                            </div>
                          )
                        )}
                      </div>
                      <div className="flex gap-1.5">
                        <button onClick={onDig} className="flex-1 rounded bg-slate-800 py-1 text-[10px] font-semibold">
                          Query youtube.com
                        </button>
                        <button onClick={onTestDoh} className="flex-1 rounded bg-amber-500/20 py-1 text-[10px] font-bold text-amber-300">
                          Test DoH :443
                        </button>
                      </div>
                    </>
                  )}

                  {/* TAB 5: SETTINGS (device) */}
                  {a.fgTab === 'device' && (
                    <div className="space-y-2 text-[10.5px]">
                      <div className={`rounded-xl border p-2.5 ${a.paired ? 'border-teal-500/40 bg-teal-950/60' : 'border-slate-800 bg-slate-900'}`}>
                        <div className="flex items-center gap-1.5 font-bold text-white">
                          <CheckCircle2 className={`h-3.5 w-3.5 ${a.paired ? 'text-teal-300' : 'text-amber-300'}`} />
                          {a.paired ? 'FocusGuard Fleet Connected' : 'Pair with FocusGuard Backend'}
                        </div>
                        {a.paired ? (
                          <>
                            <div className="mt-1 font-mono text-[9px] text-teal-200/80">
                              Pixel 8 Pro (2203027) · Policy v{a.ver} · {a.blockedApps.length} targets
                            </div>
                            <div className="mt-2 flex gap-1.5">
                              <button onClick={onSyncNow} className="flex-1 rounded-full bg-indigo-300 py-1 text-[10px] font-bold text-indigo-950">
                                Sync Now
                              </button>
                              <button onClick={() => onAskExtension('youtube.com')} className="flex-1 rounded-full border border-teal-400/50 py-1 text-[10px] font-bold text-teal-200">
                                Ask +15m
                              </button>
                            </div>
                          </>
                        ) : (
                          <div className="mt-2 space-y-1.5">
                            <input
                              value={pairDraft}
                              onChange={(e) => setPairDraft(e.target.value.toUpperCase())}
                              className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-[10px]"
                              placeholder="FG-XXXXXX"
                            />
                            <button
                              onClick={() => onRequestPair(pairDraft)}
                              className="w-full rounded-full bg-indigo-300 py-1 text-[10px] font-bold text-indigo-950"
                            >
                              Pair Device
                            </button>
                          </div>
                        )}
                      </div>

                      <div className="space-y-1.5 rounded-xl border border-slate-800 bg-slate-900 p-2.5">
                        <label className="flex cursor-pointer items-center justify-between">
                          <span>Strict mode</span>
                          <input type="checkbox" checked={a.strict} onChange={onToggleStrict} className="accent-indigo-400" />
                        </label>
                        <label className="flex cursor-pointer items-center justify-between">
                          <span>Protect FocusGuard</span>
                          <input type="checkbox" checked={a.protectSettings} onChange={onToggleProtect} className="accent-indigo-400" />
                        </label>
                        <div className="text-[9.5px] text-emerald-400">● Accessibility service: on</div>
                      </div>

                      <div className="flex gap-1.5">
                        <button onClick={() => onSelectFgTab('vpn')} className="flex-1 rounded-lg bg-slate-800 py-1.5 text-[10px] font-bold hover:bg-slate-700">
                          VPN DNS Inspector
                        </button>
                        <button onClick={onReboot} className="flex items-center justify-center gap-1 rounded-lg bg-slate-800 px-2 py-1.5 text-[10px] font-bold hover:bg-slate-700">
                          <RotateCw className="h-3 w-3" /> Boot
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Real Material 3 5-Tab Bottom Bar inside FocusGuard App */}
                <div className="grid grid-cols-5 border-t border-slate-800 bg-[#0d1426] py-1 text-center">
                  {(
                    [
                      ['home', 'Focus', Clock],
                      ['apps', 'Apps', AppWindow],
                      ['schedule', 'Schedule', CalendarDays],
                      ['stats', 'Stats', BarChart3],
                      ['device', 'Settings', SettingsIcon],
                    ] as [AndroidFgTab, string, React.FC<{ className?: string }>][]
                  ).map(([tabKey, lbl, Icon]) => {
                    const active = a.fgTab === tabKey || (tabKey === 'device' && a.fgTab === 'vpn');
                    return (
                      <button
                        key={tabKey}
                        onClick={() => onSelectFgTab(tabKey)}
                        className={`flex flex-col items-center gap-0.5 py-0.5 text-[8.5px] font-semibold ${active ? 'text-teal-300' : 'text-slate-400'
                          }`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                        {lbl}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Android Block / Lockdown Overlay */}
          <AnimatePresence>
            {a.overlay && (
              <motion.div
                initial={{ opacity: 0, scale: 1.04 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0 }}
                className={`absolute inset-0 z-30 flex flex-col items-center justify-center gap-2.5 p-5 text-center backdrop-blur-md ${a.overlay.kind === 'lock'
                    ? 'bg-gradient-to-b from-rose-950/95 to-slate-950/98'
                    : 'bg-gradient-to-b from-slate-950/95 to-purple-950/95'
                  }`}
              >
                <div className="flex h-13 w-13 items-center justify-center rounded-2xl border border-indigo-400/40 bg-indigo-500/20 text-indigo-300">
                  {a.overlay.kind === 'lock' ? <Lock className="h-6 w-6" /> : <Ban className="h-6 w-6" />}
                </div>
                <div className="font-mono text-[9.5px] font-bold tracking-[0.2em] text-indigo-300">STAY FOCUSED</div>
                <h3 className="text-base font-extrabold">
                  {a.overlay.kind === 'lock' ? 'Remote Controller Lockdown' : `${a.overlay.app} is blocked`}
                </h3>
                {a.overlay.kind === 'lock' ? (
                  <div className="font-mono text-2xl font-extrabold text-teal-300">{fmtTime(S.lockdown.android || 0)}</div>
                ) : (
                  <p className="text-[11px] text-slate-300">{a.overlay.reason}</p>
                )}
                {a.overlay.kind === 'block' && (
                  <button
                    onClick={() => onSelectScreen('launcher')}
                    className="w-full rounded-full bg-indigo-500 py-1.5 text-xs font-bold text-white hover:bg-indigo-400"
                  >
                    Go home
                  </button>
                )}
                <button
                  onClick={() => onAskExtension(a.overlay?.target || 'lockdown')}
                  className="w-full rounded-full border border-indigo-400/50 bg-indigo-950/90 py-1.5 text-xs font-bold text-indigo-100 hover:bg-indigo-900"
                >
                  Ask Controller (+15m)
                </button>
                <button
                  onClick={() => onSelectScreen('focusguard')}
                  className="text-[10px] text-slate-400 hover:text-white"
                >
                  Need to get out? Open FocusGuard
                </button>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Android Navigation Bar */}
          <div className="flex items-center justify-around border-t border-slate-800 bg-[#090d16] py-1.5 text-slate-400">
            <button onClick={() => onSelectScreen('launcher')} className="rounded px-4 py-0.5 hover:bg-white/10 hover:text-white" title="Back">
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button onClick={() => onSelectScreen('launcher')} className="rounded px-4 py-0.5 hover:bg-white/10 hover:text-white" title="Home Launcher">
              <Circle className="h-3.5 w-3.5" />
            </button>
            <button onClick={() => onSelectScreen('focusguard')} className="rounded px-4 py-0.5 hover:bg-white/10 hover:text-blue-400" title="Open FocusGuard App">
              <Shield className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>
    </section>
  );
};

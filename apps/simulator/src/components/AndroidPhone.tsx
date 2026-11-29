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
}) => {
  const a = S.android;
  const [urlDraft, setUrlDraft] = useState(a.browserUrl);
  const [ytIdx, setYtIdx] = useState(0);
  const [ytPlaying, setYtPlaying] = useState(true);
  const [ytProgress, setYtProgress] = useState(28);
  const [ytLiked, setYtLiked] = useState(false);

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
                    <span className="flex items-center gap-1 text-xs font-bold">
                      <Shield className="h-3.5 w-3.5 text-blue-400" /> FocusGuard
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
                      <div className={`flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br ${grad} text-white shadow-lg transition group-hover:scale-110`}>
                        <Icon className="h-5 w-5" />
                      </div>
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
              <div className="flex flex-1 flex-col gap-2.5 p-3">
                <div className="flex gap-1 rounded-lg border border-slate-800 bg-slate-900 p-1">
                  {(
                    [
                      ['home', 'Compose'],
                      ['vpn', 'VPN DNS'],
                      ['device', 'Pair/Boot'],
                    ] as [AndroidFgTab, string][]
                  ).map(([k, lbl]) => (
                    <button
                      key={k}
                      onClick={() => onSelectFgTab(k)}
                      className={`flex-1 rounded py-1 text-[10px] font-bold ${a.fgTab === k ? 'bg-slate-800 text-white' : 'text-slate-400'}`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>

                {a.fgTab === 'home' && (
                  <>
                    <div className="flex items-center gap-3 rounded-xl border border-slate-800 bg-slate-900 p-3">
                      <svg width="68" height="68" className="-rotate-90 shrink-0">
                        <circle cx="34" cy="34" r="30" stroke="#293650" strokeWidth="7" fill="none" />
                        <circle
                          cx="34"
                          cy="34"
                          r="30"
                          stroke={ringColor}
                          strokeWidth="7"
                          fill="none"
                          strokeLinecap="round"
                          strokeDasharray={C}
                          strokeDashoffset={C * (1 - frac)}
                        />
                      </svg>
                      <div>
                        <div className="font-mono text-[9px] text-slate-400">ATTENTION BUDGET</div>
                        <div className="text-2xl font-extrabold" style={{ color: ringColor }}>
                          {used}
                          <span className="text-xs text-slate-400">/{tot}m</span>
                        </div>
                        <div className="text-[10px] text-slate-400">{Math.max(0, tot - used)}m remaining today</div>
                      </div>
                    </div>
                    <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-900 p-3 text-xs">
                      <div className="flex items-center justify-between">
                        <b>YouTube</b>
                        <span className="font-mono text-[11px]">{S.usage['youtube.com']}/{ytLimit}m</span>
                        <button onClick={() => onSelectScreen('youtube')} className="rounded bg-slate-800 px-2 py-0.5 text-[10px] font-bold">
                          Open
                        </button>
                      </div>
                      <div className="flex items-center justify-between">
                        <b>Instagram</b>
                        <span className="font-mono text-[11px]">{S.usage['instagram.com']}/20m</span>
                        <button onClick={() => onSelectScreen('instagram')} className="rounded bg-slate-800 px-2 py-0.5 text-[10px] font-bold">
                          Open
                        </button>
                      </div>
                    </div>
                  </>
                )}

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

                {a.fgTab === 'device' && (
                  <div className="rounded-xl border border-slate-800 bg-slate-900 p-3 text-xs">
                    <b>Pairing &amp; BootReceiver</b>
                    <div className="mt-1 font-mono text-[10px] text-slate-400">
                      {a.paired ? `Paired (Ed25519) · Room DB cache v${a.ver}` : 'Awaiting MacBook Owner Approval (FG-RUET27)…'}
                    </div>
                    <button onClick={onReboot} className="mt-3 flex items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-1.5 text-[11px] font-bold hover:bg-slate-700">
                      <RotateCw className="h-3.5 w-3.5" /> Simulate Reboot (BootReceiver)
                    </button>
                  </div>
                )}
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
                <div className="flex h-13 w-13 items-center justify-center rounded-2xl border border-red-500/50 bg-red-500/20 text-red-400">
                  {a.overlay.kind === 'lock' ? <Lock className="h-6 w-6" /> : <Ban className="h-6 w-6" />}
                </div>
                <h3 className="text-base font-extrabold">
                  {a.overlay.kind === 'lock' ? 'Locked by Controller' : `${a.overlay.app} Blocked`}
                </h3>
                {a.overlay.kind === 'lock' ? (
                  <div className="font-mono text-2xl font-extrabold text-amber-400">{fmtTime(S.lockdown.android || 0)}</div>
                ) : (
                  <p className="text-[11px] text-slate-300">{a.overlay.reason}</p>
                )}
                <button
                  onClick={() => onAskExtension(a.overlay?.target || 'lockdown')}
                  className="rounded-lg bg-gradient-to-r from-blue-600 to-indigo-600 px-3 py-1.5 text-xs font-bold text-white"
                >
                  Ask Controller +15m
                </button>
                {a.overlay.kind === 'block' && (
                  <button onClick={() => onSelectScreen('launcher')} className="text-[11px] text-slate-400 hover:text-white">
                    Home Screen
                  </button>
                )}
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

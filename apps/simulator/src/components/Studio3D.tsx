import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { Laptop, Monitor, Smartphone, Lock, Unlock, Sparkles } from 'lucide-react';
import type { WorkspaceMode } from '../engine/focusGuardEngine';

interface ScreenInfo {
  locked?: boolean;
  timer?: string;
  badge: string;
  headline: string;
  rows: string[];
  pct: number;
}

interface Studio3DProps {
  macInfo: ScreenInfo;
  winInfo: ScreenInfo;
  androidInfo: ScreenInfo;
  packetPulse: number;
  onSelectMode: (m: WorkspaceMode) => void;
  onLockAll: () => void;
  onUnlockAll: () => void;
}

function createHiResScreen(title: string, bg1: string, bg2: string, accent: string, w = 640, h = 400) {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const ctx = cv.getContext('2d')!;
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;

  const draw = (info: ScreenInfo) => {
    const locked = Boolean(info.locked);
    const g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, locked ? '#4c0519' : bg1);
    g.addColorStop(1, locked ? '#090d16' : bg2);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);

    // Subtle glass header
    ctx.fillStyle = 'rgba(255,255,255,0.10)';
    ctx.fillRect(0, 0, w, 46);
    ctx.fillStyle = locked ? '#ef4444' : accent;
    ctx.beginPath();
    ctx.arc(24, 23, 7, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 20px Inter, system-ui, sans-serif';
    ctx.fillText(title, 44, 30);
    ctx.fillStyle = '#cbd5e1';
    ctx.font = 'bold 15px monospace';
    ctx.fillText(info.badge, w - 165, 29);

    if (locked) {
      ctx.fillStyle = 'rgba(239,68,68,0.18)';
      ctx.fillRect(40, 88, w - 80, h - 140);
      ctx.strokeStyle = 'rgba(239,68,68,0.65)';
      ctx.lineWidth = 3;
      ctx.strokeRect(40, 88, w - 80, h - 140);

      ctx.fillStyle = '#fecaca';
      ctx.font = 'bold 34px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('LOCKED BY CONTROLLER', w / 2, 168);
      ctx.fillStyle = '#fbbf24';
      ctx.font = 'bold 46px monospace';
      ctx.fillText(info.timer || '25:00', w / 2, 232);
      ctx.fillStyle = '#94a3b8';
      ctx.font = '17px Inter, system-ui, sans-serif';
      ctx.fillText('Click device to interact or request +15m', w / 2, 286);
      ctx.textAlign = 'left';
    } else {
      // Main card
      ctx.fillStyle = 'rgba(15,23,42,0.72)';
      ctx.fillRect(28, 72, w - 56, 235);
      ctx.strokeStyle = 'rgba(148,163,184,0.28)';
      ctx.lineWidth = 2;
      ctx.strokeRect(28, 72, w - 56, 235);

      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 26px Inter, system-ui, sans-serif';
      ctx.fillText(info.headline, 48, 120);

      ctx.fillStyle = '#e2e8f0';
      ctx.font = '19px monospace';
      info.rows.forEach((ln, i) => ctx.fillText(ln, 48, 168 + i * 38));

      // Progress bar
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.fillRect(28, h - 68, w - 56, 36);
      ctx.fillStyle = info.pct >= 1 ? '#ef4444' : info.pct >= 0.8 ? '#f59e0b' : accent;
      ctx.fillRect(28, h - 68, Math.min(w - 56, Math.max(24, info.pct * (w - 56))), 36);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 16px Inter, system-ui, sans-serif';
      ctx.fillText('Click to use this real OS live →', 44, h - 44);
    }
    tex.needsUpdate = true;
  };
  return { tex, draw };
}

export const Studio3D: React.FC<Studio3DProps> = ({
  macInfo,
  winInfo,
  androidInfo,
  packetPulse,
  onSelectMode,
  onLockAll,
  onUnlockAll,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawersRef = useRef<{
    mac?: (i: ScreenInfo) => void;
    win?: (i: ScreenInfo) => void;
    android?: (i: ScreenInfo) => void;
    spawn?: () => void;
  }>({});
  const [hoverText, setHoverText] = useState('Drag to orbit 3D workstation · Click any device to use its real OS');

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    } catch {
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.25;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b1120);
    scene.fog = new THREE.FogExp2(0x0b1120, 0.028);

    const camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.1, 100);
    camera.position.set(0, 4.1, 10.2);

    // Rich 3-point Apple-keynote studio lighting
    scene.add(new THREE.HemisphereLight(0xc7d2fe, 0x0f172a, 1.05));
    const keyLight = new THREE.DirectionalLight(0xf8fafc, 1.9);
    keyLight.position.set(4, 9, 7);
    scene.add(keyLight);
    const blueRim = new THREE.PointLight(0x3b82f6, 3.2, 22);
    blueRim.position.set(-5.5, 4.2, -2.5);
    scene.add(blueRim);
    const emeraldRim = new THREE.PointLight(0x10b981, 2.6, 20);
    emeraldRim.position.set(5.5, 3.5, -2);
    scene.add(emeraldRim);
    const deskGlow = new THREE.PointLight(0x6366f1, 2.2, 12);
    deskGlow.position.set(0, 1.2, -2.8);
    scene.add(deskGlow);

    // Architectural studio desk with glowing LED edge strip
    const deskTop = new THREE.Mesh(
      new THREE.BoxGeometry(14.4, 0.32, 6.4),
      new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.32, metalness: 0.38 })
    );
    deskTop.position.set(0, -0.16, 0);
    scene.add(deskTop);

    const ledStrip = new THREE.Mesh(
      new THREE.BoxGeometry(14.3, 0.05, 0.08),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8 })
    );
    ledStrip.position.set(0, -0.02, -3.18);
    scene.add(ledStrip);

    // Desk mat
    const mat = new THREE.Mesh(
      new THREE.BoxGeometry(11.6, 0.025, 3.8),
      new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.78, metalness: 0.08 })
    );
    mat.position.set(0, 0.015, 0.45);
    scene.add(mat);

    const grid = new THREE.GridHelper(32, 32, 0x334155, 0x1e293b);
    grid.position.y = -0.35;
    scene.add(grid);

    const aluminum = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.22, metalness: 0.88 });
    const spaceBlack = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.28, metalness: 0.78 });
    const titanium = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.25, metalness: 0.85 });

    // 1. 3D MACBOOK PRO (Left) with backlit keyboard deck
    const macGrp = new THREE.Group();
    macGrp.position.set(-4.0, 0.03, 0.55);
    macGrp.rotation.y = 0.34;
    const macBase = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.1, 2.05), aluminum);
    macBase.position.y = 0.05;
    macBase.userData.device = 'mac';
    macGrp.add(macBase);
    const macKb = new THREE.Mesh(new THREE.PlaneGeometry(2.55, 1.05), new THREE.MeshBasicMaterial({ color: 0x0f172a }));
    macKb.rotation.x = -Math.PI / 2;
    macKb.position.set(0, 0.105, -0.2);
    macGrp.add(macKb);
    const macLid = new THREE.Mesh(new THREE.BoxGeometry(3.0, 1.98, 0.07), aluminum);
    macLid.position.set(0, 1.02, -0.98);
    macLid.rotation.x = -0.15;
    macLid.userData.device = 'mac';
    macGrp.add(macLid);
    const macScreen = createHiResScreen('macOS Sequoia · MacBook Pro', '#2e1065', '#0f172a', '#818cf8');
    const macScrMesh = new THREE.Mesh(new THREE.PlaneGeometry(2.82, 1.78), new THREE.MeshBasicMaterial({ map: macScreen.tex }));
    macScrMesh.position.set(0, 1.02, -0.94);
    macScrMesh.rotation.x = -0.15;
    macScrMesh.userData.device = 'mac';
    macGrp.add(macScrMesh);
    scene.add(macGrp);

    // 2. 3D WINDOWS 11 ULTRAWIDE STUDIO DISPLAY (Center)
    const winGrp = new THREE.Group();
    winGrp.position.set(0.25, 0.03, -0.45);
    const winNeck = new THREE.Mesh(new THREE.BoxGeometry(0.32, 1.15, 0.16), aluminum);
    winNeck.position.set(0, 0.58, -0.1);
    winGrp.add(winNeck);
    const winFoot = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.06, 0.9), aluminum);
    winFoot.position.y = 0.03;
    winGrp.add(winFoot);
    const winBezel = new THREE.Mesh(new THREE.BoxGeometry(4.65, 2.65, 0.14), spaceBlack);
    winBezel.position.set(0, 1.95, 0);
    winBezel.userData.device = 'win';
    winGrp.add(winBezel);
    const winScreen = createHiResScreen('Windows 11 · DESKTOP-RUET-36', '#1e3a8a', '#0c1938', '#38bdf8');
    const winScrMesh = new THREE.Mesh(new THREE.PlaneGeometry(4.42, 2.42), new THREE.MeshBasicMaterial({ map: winScreen.tex }));
    winScrMesh.position.set(0, 1.95, 0.075);
    winScrMesh.userData.device = 'win';
    winGrp.add(winScrMesh);
    const winKb = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.07, 0.85), spaceBlack);
    winKb.position.set(0, 0.035, 1.45);
    winGrp.add(winKb);
    const mouseMesh = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.1, 0.72), spaceBlack);
    mouseMesh.position.set(1.75, 0.05, 1.48);
    winGrp.add(mouseMesh);
    scene.add(winGrp);

    // 3. 3D PIXEL 8 PRO ON ALUMINUM CHARGING STAND (Right)
    const phGrp = new THREE.Group();
    phGrp.position.set(4.15, 0.03, 0.75);
    phGrp.rotation.y = -0.38;
    const phBase = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.68, 0.08, 32), aluminum);
    phBase.position.y = 0.04;
    phGrp.add(phBase);
    const phArm = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.9, 0.12), aluminum);
    phArm.position.set(0, 0.45, -0.2);
    phArm.rotation.x = 0.2;
    phGrp.add(phArm);
    const phBody = new THREE.Mesh(new THREE.BoxGeometry(1.18, 2.28, 0.13), titanium);
    phBody.position.set(0, 1.24, 0);
    phBody.rotation.x = -0.16;
    phBody.userData.device = 'android';
    phGrp.add(phBody);
    const phScreen = createHiResScreen('Pixel 8 Pro · Android 15', '#064e3b', '#0f172a', '#10b981', 420, 760);
    const phScrMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.06, 2.12), new THREE.MeshBasicMaterial({ map: phScreen.tex }));
    phScrMesh.position.set(0, 1.24, 0.07);
    phScrMesh.rotation.x = -0.16;
    phScrMesh.userData.device = 'android';
    phGrp.add(phScrMesh);
    scene.add(phGrp);

    // 4. FLOATING GO CLOUD SYNC SERVER (:8080 /ws) with orbital ring
    const srvPos = new THREE.Vector3(0.15, 4.45, -0.7);
    const srvOuter = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.56, 1),
      new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x2563eb, emissiveIntensity: 0.9, wireframe: true })
    );
    srvOuter.position.copy(srvPos);
    scene.add(srvOuter);
    const srvCore = new THREE.Mesh(new THREE.SphereGeometry(0.26, 24, 24), new THREE.MeshBasicMaterial({ color: 0x60a5fa }));
    srvCore.position.copy(srvPos);
    scene.add(srvCore);
    const srvRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.82, 0.025, 12, 48),
      new THREE.MeshBasicMaterial({ color: 0x818cf8, transparent: true, opacity: 0.75 })
    );
    srvRing.position.copy(srvPos);
    srvRing.rotation.x = Math.PI / 2.4;
    scene.add(srvRing);

    const endpoints = [
      new THREE.Vector3(-4.0, 1.7, 0.25),
      new THREE.Vector3(0.25, 2.8, -0.45),
      new THREE.Vector3(4.15, 1.85, 0.75),
    ];
    const curves = endpoints.map((ep) => {
      const mid = srvPos.clone().lerp(ep, 0.5);
      mid.y += 0.75;
      const curve = new THREE.QuadraticBezierCurve3(srvPos, mid, ep);
      scene.add(
        new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(curve.getPoints(32)),
          new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.55 })
        )
      );
      return curve;
    });

    const orbs: { mesh: THREE.Mesh; curve: THREE.QuadraticBezierCurve3; t: number; speed: number }[] = [];
    const spawnBurst = () => {
      curves.forEach((curve, idx) => {
        const mesh = new THREE.Mesh(
          new THREE.SphereGeometry(0.12, 12, 12),
          new THREE.MeshBasicMaterial({ color: idx === 0 ? 0x38bdf8 : idx === 1 ? 0xa78bfa : 0x34d399 })
        );
        scene.add(mesh);
        orbs.push({ mesh, curve, t: 0, speed: 0.9 + idx * 0.15 });
      });
    };

    drawersRef.current = { mac: macScreen.draw, win: winScreen.draw, android: phScreen.draw, spawn: spawnBurst };
    macScreen.draw(macInfo);
    winScreen.draw(winInfo);
    phScreen.draw(androidInfo);
    spawnBurst();

    const raycaster = new THREE.Raycaster();
    const mouse = new THREE.Vector2();
    let rotY = 0,
      targetRotY = 0,
      rotX = 0.2,
      targetRotX = 0.2,
      dragging = false,
      lastX = 0,
      lastY = 0,
      hovered: WorkspaceMode | null = null;

    const onDown = (e: PointerEvent) => {
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
    };
    const onUp = () => {
      dragging = false;
    };
    const onMove = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      mouse.x = ((e.clientX - r.left) / r.width) * 2 - 1;
      mouse.y = -((e.clientY - r.top) / r.height) * 2 + 1;
      if (dragging) {
        targetRotY += (e.clientX - lastX) * 0.006;
        targetRotX = Math.max(0.06, Math.min(0.52, targetRotX + (e.clientY - lastY) * 0.004));
        lastX = e.clientX;
        lastY = e.clientY;
        return;
      }
      raycaster.setFromCamera(mouse, camera);
      const hits = raycaster.intersectObjects(scene.children, true).filter((h) => h.object.userData.device);
      hovered = hits.length ? (hits[0].object.userData.device as WorkspaceMode) : null;
      canvas.style.cursor = hovered ? 'pointer' : 'grab';
      const labels: Record<string, string> = {
        mac: 'Click → Open MacBook Pro (macOS Sequoia + Owner Console)',
        win: 'Click → Open Windows 11 PC (Chrome MV3 + Discord + VS Code)',
        android: 'Click → Pick Up Pixel 8 Pro (Android 15 + YouTube + VPN)',
      };
      setHoverText(hovered ? labels[hovered] : 'Drag to orbit 3D workstation · Click any device to use its real OS');
    };
    const onClick = () => {
      if (hovered) onSelectMode(hovered);
    };

    canvas.addEventListener('pointerdown', onDown);
    window.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('click', onClick);

    const resize = () => {
      const p = canvas.parentElement;
      if (!p) return;
      const w = p.clientWidth || 1200;
      const h = p.clientHeight || 680;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    window.addEventListener('resize', resize);
    resize();

    // Gentle periodic ambient packet pulse
    const pulseTimer = setInterval(spawnBurst, 2800);

    const clock = new THREE.Clock();
    let rafId = 0;
    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const dt = Math.min(clock.getDelta(), 0.05);
      rotY += (targetRotY - rotY) * 0.08;
      rotX += (targetRotX - rotX) * 0.08;
      camera.position.x = Math.sin(rotY) * 10.6;
      camera.position.z = Math.cos(rotY) * 10.6;
      camera.position.y = 2.55 + rotX * 6.8;
      camera.lookAt(0, 1.45, 0);
      srvOuter.rotation.y += dt * 0.7;
      srvRing.rotation.z += dt * 1.1;
      for (let i = orbs.length - 1; i >= 0; i--) {
        const o = orbs[i];
        o.t += dt * o.speed;
        if (o.t >= 1) {
          scene.remove(o.mesh);
          o.mesh.geometry.dispose();
          (o.mesh.material as THREE.Material).dispose();
          orbs.splice(i, 1);
          continue;
        }
        o.mesh.position.copy(o.curve.getPoint(o.t));
      }
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      clearInterval(pulseTimer);
      cancelAnimationFrame(rafId);
      canvas.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('click', onClick);
      window.removeEventListener('resize', resize);
      renderer.dispose();
    };
  }, []);

  useEffect(() => {
    drawersRef.current.mac?.(macInfo);
    drawersRef.current.win?.(winInfo);
    drawersRef.current.android?.(androidInfo);
  }, [macInfo, winInfo, androidInfo]);

  useEffect(() => {
    if (packetPulse > 0) drawersRef.current.spawn?.();
  }, [packetPulse]);

  return (
    <div className="relative mx-3 my-2 h-[calc(100vh-140px)] min-h-[580px] overflow-hidden rounded-2xl border border-slate-700/80 bg-[#0b1120] shadow-2xl">
      <canvas ref={canvasRef} className="block h-full w-full" />
      <div className="pointer-events-none absolute top-3.5 right-4 left-4 flex flex-wrap justify-between gap-2">
        <span className="flex items-center gap-1.5 rounded-full border border-sky-400/30 bg-slate-950/75 px-3 py-1 text-[11px] font-semibold text-sky-300 backdrop-blur-md">
          <Sparkles className="h-3.5 w-3.5" /> Interactive 3D WebGL Desk · Live CanvasTexture Sync
        </span>
        <span className="rounded-full border border-emerald-400/30 bg-slate-950/75 px-3 py-1 font-mono text-[11px] font-semibold text-emerald-300 backdrop-blur-md">
          {hoverText}
        </span>
      </div>
      <div className="absolute bottom-4 left-1/2 flex -translate-x-1/2 flex-wrap gap-2 rounded-2xl border border-slate-700/80 bg-slate-950/85 px-3.5 py-2 shadow-2xl backdrop-blur-xl">
        <button onClick={() => onSelectMode('mac')} className="flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 px-3.5 py-1.5 text-xs font-bold text-white shadow hover:brightness-110">
          <Laptop className="h-3.5 w-3.5" /> Use MacBook Pro
        </button>
        <button onClick={() => onSelectMode('win')} className="flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-sky-600 px-3.5 py-1.5 text-xs font-bold text-white shadow hover:brightness-110">
          <Monitor className="h-3.5 w-3.5" /> Use Windows 11 PC
        </button>
        <button onClick={() => onSelectMode('android')} className="flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 px-3.5 py-1.5 text-xs font-bold text-white shadow hover:brightness-110">
          <Smartphone className="h-3.5 w-3.5" /> Use Pixel 8 Pro
        </button>
        <button onClick={onLockAll} className="flex items-center gap-1.5 rounded-xl border border-red-500/40 bg-red-500/15 px-3 py-1.5 text-xs font-bold text-red-300 hover:bg-red-500/25">
          <Lock className="h-3.5 w-3.5" /> Lockdown All
        </button>
        <button onClick={onUnlockAll} className="flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-bold text-emerald-300 hover:bg-emerald-500/25">
          <Unlock className="h-3.5 w-3.5" /> Unlock All
        </button>
      </div>
    </div>
  );
};

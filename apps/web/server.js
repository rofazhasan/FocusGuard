const http = require('http');
const net = require('net');
const os = require('os');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

function isVirtualInterfaceName(name) {
  const lower = String(name || '').toLowerCase();
  return /^(utun|tun|tap|bridge|docker|veth|vmnet|vboxnet|awdl|llw|anpi|gif|stf)/.test(lower);
}

function getLanIPv4Candidates() {
  const nets = os.networkInterfaces();
  const candidates = [];
  for (const name of Object.keys(nets)) {
    if (isVirtualInterfaceName(name)) continue;
    for (const iface of nets[name] || []) {
      const isV4 = iface.family === 'IPv4' || iface.family === 4;
      if (!isV4 || iface.internal) continue;
      const addr = iface.address || '';
      if (!addr || addr.startsWith('127.') || addr.startsWith('169.254.')) continue;
      let score = 0;
      const lower = name.toLowerCase();
      if (lower === 'en0' || lower.startsWith('wlan')) score += 50;
      else if (/^(en|eth|wl)/.test(lower)) score += 35;
      if (addr.startsWith('192.168.')) score += 30;
      else if (addr.startsWith('10.')) score += 20;
      else if (/^172\.(1[6-9]|2\d|3[01])\./.test(addr)) score += 15;
      candidates.push({ address: addr, score });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  return [...new Set(candidates.map(c => c.address))];
}

function getLanIPv4() {
  const list = getLanIPv4Candidates();
  return list.length > 0 ? list[0] : '127.0.0.1';
}

const PORT = parseInt(process.env.PORT || '3001', 10);
const API_HOST = process.env.API_HOST || '127.0.0.1';
const API_PORT = parseInt(process.env.API_PORT || '8080', 10);
const PUBLIC_DIR = path.resolve(__dirname);
const REMOTE_STATE_PATH = path.join(os.homedir(), '.focusguard_remote.json');

let remoteConfig = loadRemoteConfig();
let tunnelProcess = null;
let tunnelLastError = '';

function loadRemoteConfig() {
  const envUrl = normalizeOrigin(process.env.FG_REMOTE_URL || '');
  try {
    if (fs.existsSync(REMOTE_STATE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(REMOTE_STATE_PATH, 'utf8'));
      const saved = normalizeOrigin(parsed.remoteOrigin || '');
      return {
        remoteOrigin: envUrl || saved,
        source: envUrl ? 'ENV' : (saved ? (parsed.source || 'MANUAL') : 'NONE')
      };
    }
  } catch (_) { }
  return { remoteOrigin: envUrl, source: envUrl ? 'ENV' : 'NONE' };
}

function saveRemoteConfig(remoteOrigin, source) {
  remoteConfig = { remoteOrigin: normalizeOrigin(remoteOrigin), source: remoteOrigin ? (source || 'MANUAL') : 'NONE' };
  try {
    fs.writeFileSync(REMOTE_STATE_PATH, JSON.stringify({
      remoteOrigin: remoteConfig.remoteOrigin,
      source: remoteConfig.source,
      updatedAt: new Date().toISOString()
    }, null, 2));
  } catch (_) { }
}

function normalizeOrigin(raw) {
  let clean = String(raw || '').trim().replace(/\/+$/, '');
  if (!clean) return '';
  if (!/^https?:\/\//i.test(clean)) clean = `https://${clean}`;
  clean = clean.replace(/\/api\/v1$/i, '');
  try {
    const u = new URL(clean);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
    return `${u.protocol}//${u.host}`;
  } catch (_) {
    return '';
  }
}

function getNetworkInfoPayload() {
  const ips = getLanIPv4Candidates();
  const ip = ips[0] || '127.0.0.1';
  const lanOrigin = `http://${ip}:${PORT}`;
  const remoteOrigin = remoteConfig.remoteOrigin || '';
  const lanUrls = [];
  for (const candidateIp of ips) {
    lanUrls.push(`http://${candidateIp}:${PORT}/api/v1`);
    if (API_PORT && API_PORT !== PORT) {
      lanUrls.push(`http://${candidateIp}:${API_PORT}/api/v1`);
    }
  }
  return {
    ip,
    ips,
    port: PORT,
    primaryMode: 'SAME_NETWORK_LAN',
    lanOrigin,
    apiUrl: `${lanOrigin}/api/v1`,
    lanUrls,
    remoteOrigin,
    remoteApiUrl: remoteOrigin ? `${remoteOrigin}/api/v1` : '',
    remoteActive: Boolean(remoteOrigin),
    remoteSource: remoteConfig.source || 'NONE',
    tunnelRunning: Boolean(tunnelProcess),
    tunnelError: tunnelLastError
  };
}

function stopRemoteTunnel() {
  if (tunnelProcess) {
    try { tunnelProcess.kill('SIGTERM'); } catch (_) { }
    tunnelProcess = null;
  }
  tunnelLastError = '';
  if (remoteConfig.source === 'TUNNEL') {
    saveRemoteConfig('', 'NONE');
  }
}

function startBuiltInTunnel() {
  return new Promise((resolve) => {
    stopRemoteTunnel();
    tunnelLastError = '';
    const candidates = [
      { bin: 'cloudflared', args: ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${PORT}`] },
      { bin: 'ssh', args: ['-o', 'StrictHostKeyChecking=no', '-o', 'ServerAliveInterval=30', '-o', 'ExitOnForwardFailure=yes', '-R', `80:localhost:${PORT}`, 'nokey@localhost.run'] }
    ];

    let idx = 0;
    let settled = false;
    const finish = (ok, msg) => {
      if (settled) return;
      settled = true;
      resolve({ ok, message: msg, ...getNetworkInfoPayload() });
    };

    const tryNext = () => {
      if (settled) return;
      if (idx >= candidates.length) {
        tunnelLastError = 'No remote tunnel binary connected; paste an HTTPS relay/Tailscale URL manually.';
        return finish(false, tunnelLastError);
      }
      const { bin, args } = candidates[idx++];
      let child;
      try {
        child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
      } catch (e) {
        return tryNext();
      }

      const timer = setTimeout(() => {
        if (!settled) {
          if (bin === 'cloudflared') {
            try { child.kill('SIGTERM'); } catch (_) { }
            tryNext();
          } else {
            tunnelLastError = 'Remote tunnel timed out waiting for HTTPS endpoint.';
            try { child.kill('SIGTERM'); } catch (_) { }
            finish(false, tunnelLastError);
          }
        }
      }, 9000);

      const handleChunk = (buf) => {
        const text = buf.toString('utf8');
        const matches = text.match(/https:\/\/[a-zA-Z0-9.-]+\.(?:trycloudflare\.com|lhr\.life|localhost\.run|ngrok-free\.app|ts\.net)/g);
        if (matches && matches.length > 0) {
          const url = normalizeOrigin(matches[0]);
          if (url) {
            clearTimeout(timer);
            tunnelProcess = child;
            saveRemoteConfig(url, 'TUNNEL');
            finish(true, `Cross-network fallback active via ${url}`);
          }
        }
      };

      child.stdout.on('data', handleChunk);
      child.stderr.on('data', handleChunk);
      child.on('error', () => {
        clearTimeout(timer);
        if (!settled) tryNext();
      });
      child.on('exit', () => {
        if (tunnelProcess === child) {
          tunnelProcess = null;
          if (remoteConfig.source === 'TUNNEL') {
            saveRemoteConfig('', 'NONE');
          }
        }
        if (!settled) {
          clearTimeout(timer);
          tryNext();
        }
      });
    };

    tryNext();
  });
}

function readJsonBody(req) {
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (c) => { if (raw.length < 16384) raw += c; });
    req.on('end', () => {
      try { resolve(raw ? JSON.parse(raw) : {}); } catch (_) { resolve({}); }
    });
    req.on('error', () => resolve({}));
  });
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

function applySecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
}

function proxyHttpRequest(req, res) {
  const options = {
    hostname: API_HOST,
    port: API_PORT,
    path: req.url,
    method: req.method,
    headers: {
      ...req.headers,
      host: `${API_HOST}:${API_PORT}`
    }
  };

  const proxyReq = http.request(options, (proxyRes) => {
    applySecurityHeaders(res);
    res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
    proxyRes.pipe(res, { end: true });
  });

  proxyReq.on('error', (err) => {
    applySecurityHeaders(res);
    res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({
      error: 'FocusGuard Backend Unreachable',
      details: err.message
    }));
  });

  req.pipe(proxyReq, { end: true });
}

const server = http.createServer(async (req, res) => {
  const rawUrl = req.url || '/';

  if (rawUrl === '/api/lan-info' || rawUrl === '/api/network/remote') {
    applySecurityHeaders(res);
    if (rawUrl === '/api/network/remote' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const action = String(body.action || 'set').toLowerCase();
      if (action === 'start_tunnel') {
        const result = await startBuiltInTunnel();
        res.writeHead(result.ok ? 200 : 502, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache' });
        res.end(JSON.stringify(result));
        return;
      }
      if (action === 'stop_tunnel') {
        stopRemoteTunnel();
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache' });
        res.end(JSON.stringify({ ok: true, message: 'Cross-network tunnel stopped; Same-WiFi Primary active.', ...getNetworkInfoPayload() }));
        return;
      }
      const nextOrigin = normalizeOrigin(body.remoteOrigin || '');
      stopRemoteTunnel();
      saveRemoteConfig(nextOrigin, nextOrigin ? 'MANUAL' : 'NONE');
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache' });
      res.end(JSON.stringify({ ok: true, ...getNetworkInfoPayload() }));
      return;
    }

    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end(JSON.stringify(getNetworkInfoPayload()));
    return;
  }

  // Direct 1-tap Android APK download over same Wi-Fi LAN (http://<LAN-IP>:3001/download/android)
  if (rawUrl === '/download/android' || rawUrl === '/download/android.apk') {
    const apkPath = path.resolve(PUBLIC_DIR, '..', '..', 'dist', 'FocusGuard-Android-v1.1.apk');
    fs.stat(apkPath, (err, stat) => {
      applySecurityHeaders(res);
      if (err || !stat.isFile()) {
        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Android APK not built yet. Run make setup or build apps/android-app.' }));
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'application/vnd.android.package-archive',
        'Content-Length': stat.size,
        'Content-Disposition': 'attachment; filename="FocusGuard-Android.apk"',
        'Cache-Control': 'no-cache'
      });
      fs.createReadStream(apkPath).pipe(res);
    });
    return;
  }

  // Reverse-proxy REST API & Health checks so single-origin and LAN devices work seamlessly
  if (rawUrl.startsWith('/api/') || rawUrl === '/health' || rawUrl === '/ready') {
    return proxyHttpRequest(req, res);
  }

  let pathname = rawUrl.split('?')[0].split('#')[0];
  try {
    pathname = decodeURIComponent(pathname);
  } catch (_) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('400 Bad Request');
    return;
  }

  if (pathname === '/' || pathname === '') {
    pathname = '/index.html';
  } else if (pathname === '/favicon.ico') {
    pathname = '/favicon.png';
  } else if (pathname === '/companion') {
    pathname = '/companion.html';
  }

  // Strict path traversal protection
  const resolvedPath = path.resolve(PUBLIC_DIR, '.' + pathname);
  if (!resolvedPath.startsWith(PUBLIC_DIR + path.sep) && resolvedPath !== PUBLIC_DIR) {
    applySecurityHeaders(res);
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('403 Forbidden');
    return;
  }

  const ext = path.extname(resolvedPath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';

  fs.readFile(resolvedPath, (err, content) => {
    applySecurityHeaders(res);
    if (err) {
      if (err.code === 'ENOENT') {
        res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<h1>404 Not Found</h1>');
      } else {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('500 Internal Server Error');
      }
      return;
    }
    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': ext === '.png' || ext === '.svg' ? 'public, max-age=3600' : 'no-cache'
    });
    res.end(content);
  });
});

// Transparent WebSocket Upgrade Tunnel (/ws -> backend :8080/ws)
server.on('upgrade', (req, clientSocket, head) => {
  if (!req.url || !req.url.startsWith('/ws')) {
    clientSocket.destroy();
    return;
  }

  const backendSocket = net.connect(API_PORT, API_HOST, () => {
    let rawHeaders = `${req.method} ${req.url} HTTP/${req.httpVersion}\r\n`;
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      const k = req.rawHeaders[i];
      const v = req.rawHeaders[i + 1];
      if (k.toLowerCase() === 'host') {
        rawHeaders += `Host: ${API_HOST}:${API_PORT}\r\n`;
      } else {
        rawHeaders += `${k}: ${v}\r\n`;
      }
    }
    rawHeaders += '\r\n';
    backendSocket.write(rawHeaders);
    if (head && head.length > 0) {
      backendSocket.write(head);
    }
    clientSocket.pipe(backendSocket);
    backendSocket.pipe(clientSocket);
  });

  backendSocket.on('error', () => {
    try { clientSocket.destroy(); } catch (_) { }
  });
  clientSocket.on('error', () => {
    try { backendSocket.destroy(); } catch (_) { }
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`FocusGuard Command Center & Proxy running at http://localhost:${PORT} (API -> ${API_HOST}:${API_PORT})`);
});

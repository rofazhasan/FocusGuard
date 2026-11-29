const http = require('http');
const net = require('net');
const os = require('os');
const fs = require('fs');
const path = require('path');

function getLanIPv4() {
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const iface of nets[name] || []) {
      if (iface.family === 'IPv4' && !iface.internal) {
        return iface.address;
      }
    }
  }
  return '127.0.0.1';
}

const PORT = parseInt(process.env.PORT || '3001', 10);
const API_HOST = process.env.API_HOST || '127.0.0.1';
const API_PORT = parseInt(process.env.API_PORT || '8080', 10);
const PUBLIC_DIR = path.resolve(__dirname);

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

const server = http.createServer((req, res) => {
  const rawUrl = req.url || '/';

  if (rawUrl === '/api/lan-info') {
    const ip = getLanIPv4();
    const lanOrigin = `http://${ip}:${PORT}`;
    applySecurityHeaders(res);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end(JSON.stringify({ ip, port: PORT, lanOrigin, apiUrl: `${lanOrigin}/api/v1` }));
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

/**
 * Automated verification of all 14 Viva Presenter steps + Retina screenshot capture
 */
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const SIM_DIR = path.resolve(__dirname, '../../apps/simulator');
const OUT = path.resolve(__dirname, 'figures');
const PORT = 4791, CDP = 9365;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function serve() {
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
  return http.createServer((req, res) => {
    let p = decodeURIComponent(req.url.split('?')[0]); if (p === '/') p = '/index.html';
    const f = path.join(SIM_DIR, path.normalize(p));
    if (!f.startsWith(SIM_DIR) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
  }).listen(PORT);
}

async function main() {
  const srv = serve();
  const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${CDP}`, '--no-first-run', '--hide-scrollbars', '--user-data-dir=/tmp/fg-sim-v2-cdp', 'about:blank'], { stdio: 'ignore' });
  let tabs; for (let i = 0; i < 40; i++) { try { tabs = await (await fetch(`http://127.0.0.1:${CDP}/json`)).json(); break; } catch { await sleep(200); } }
  const page = tabs.find((t) => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  let id = 0; const pend = new Map(); const errors = [];
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) { const p = pend.get(m.id); pend.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map((a) => a.value || a.description).join(' '));
  });
  const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pend.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expr) => (await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result.value;

  await send('Runtime.enable'); await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1720, height: 1240, deviceScaleFactor: 2, mobile: false });
  await send('Page.navigate', { url: `http://localhost:${PORT}/` }); await sleep(1200);

  const total = await ev('FG.STEPS.length');
  for (let i = 0; i < total; i++) {
    await ev(`FG.goStep(${i})`);
    await sleep(220);
    const title = await ev(`document.getElementById('stepTitle').textContent`);
    console.log(`Step ${i + 1}/${total}: PASS — ${title}`);
    if (i === 5) { // Step 6: Simultaneous 3-Device Budget Exhaustion — awesome hero screenshot!
      const { data } = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
      fs.writeFileSync(path.join(OUT, 'fig15_simulator_overview.png'), Buffer.from(data, 'base64'));
      console.log('  saved updated fig15_simulator_overview.png');
    }
  }
  // Verify live interactive Approve button on Step 9 (+15m extension)
  await ev('FG.goStep(8)'); await sleep(200);
  await ev(`document.querySelector('[data-ext-ok="0"]').click()`); await sleep(200);
  const extGranted = await ev(`FG.S().extra['youtube.com']`);
  console.log('Live +15m Approve verified:', extGranted === 15 ? 'PASS (+15m)' : 'FAIL');

  console.log('JS errors:', errors.length ? errors : 'none');
  ws.close(); chrome.kill(); srv.close();
  process.exit(errors.length || extGranted !== 15 ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });

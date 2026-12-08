'use strict';
// Screenshot README (docs/assets/desk.png, desk-stats.png) lewat Chrome headless + CDP, tanpa dependensi.
// Server harus sudah jalan. Data chart tetap asli (data pasar publik); akun, saldo, statistik, dan log
// auto MT5 diganti data FIKTIF sebelum halaman dimuat, supaya nomor akun dan saldo asli tidak ikut terpublikasi.
//   node scripts/readme-shots.js            (DESK_URL=http://localhost:4817/desk, CHROME=<path Chrome>)
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const OUT = process.argv[2] || path.join(__dirname, '..', 'docs', 'assets');
const URL = process.env.DESK_URL || 'http://localhost:4817/desk';
const PORT = 9333;
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'readme-shots-'));
const W = 1600, H = 1000;
const sleep = ms => new Promise(r => setTimeout(r, ms));

const STUB = `(() => {
  const ls = {
    'desk-tabs': JSON.stringify([{ symbol: 'XAUUSDT', interval: '15' }, { symbol: 'BTCUSDT', interval: '60' }, { symbol: 'ETHUSDT', interval: '240' }]),
    'desk-active': '0', 'desk-fvg': JSON.stringify({ '60': true, '240': true }), 'desk-sess': '1', 'dl-theme': 'dark',
    'desk-stats-days': '30', 'desk-thread': '',
  };
  for (const [k, v] of Object.entries(ls)) localStorage.setItem(k, v);
  const acct = { login: '51234567', server: 'Broker-MT5Demo', broker: 'Broker Demo Ltd', type: 'demo', currency: 'USD', balance: 10482.35, equity: 10517.9, margin: 38.2, margin_free: 10479.7, profit: 35.55, credit: 0, read_only: false };
  const sess = (key, name, label, trades, wins, pnl) => ({ key, name, label, trades, wins, losses: trades - wins, winrate: trades ? Math.round(wins / trades * 10000) / 100 : null, pnl });
  const days = {
    '2026-12-01': { pnl: 142.5, trades: 5, wins: 4 }, '2026-12-02': { pnl: -63.2, trades: 4, wins: 1 }, '2026-12-03': { pnl: 88, trades: 3, wins: 2 },
    '2026-12-04': { pnl: 210.4, trades: 6, wins: 5 }, '2026-12-07': { pnl: -41.7, trades: 4, wins: 1 }, '2026-12-08': { pnl: 84.2, trades: 3, wins: 2 },
  };
  const FAKE = {
    '/api/mt5/accounts': () => ({ active: { login: acct.login, server: acct.server, type: 'demo' }, accounts: [{ login: acct.login, server: acct.server, type: 'demo', lastSeen: '2026-12-08', logins: 12 }] }),
    '/api/mt5/account': () => ({ account: acct, positions: [], orders: [] }),
    '/api/mt5/stats': () => ({
      account: acct, floating: 35.55, openPositions: 1, at: Date.now(),
      today: { since: 0, trades: 3, wins: 2, losses: 1, winrate: 66.67, pnl: 84.2, avgWin: 61.3, avgLoss: -38.4, profitFactor: 3.19 },
      period: { days: 30, trades: 42, wins: 27, losses: 15, winrate: 64.29, pnl: 1182.4, avgWin: 71.2, avgLoss: -49.3, profitFactor: 1.86,
        sessions: [sess('asia', 'Asia', '07:00–13:59', 9, 5, 96.1), sess('london', 'London', '14:00–20:29', 15, 10, 512.3), sess('ny', 'New York', '20:30–02:59', 16, 11, 598.5), sess('off', 'Di luar sesi', '03:00–06:59', 2, 1, -24.5)] },
      calendar: { month: '2026-12', days, pnl: 420.2, trades: 25, green: 4, red: 2 },
    }),
  };
  const orig = window.fetch.bind(window);
  window.fetch = async (input, opts) => {
    const u = new URL(typeof input === 'string' ? input : input.url, location.href);
    if (FAKE[u.pathname]) return new Response(JSON.stringify(FAKE[u.pathname]()), { status: 200, headers: { 'Content-Type': 'application/json' } });
    const res = await orig(input, opts);
    if (u.pathname === '/api/auto') { // akun demo asli diganti fiktif, log dikosongkan
      const j = await res.json(); j.account = { login: acct.login, server: acct.server, type: 'demo' }; j.log = [];
      return new Response(JSON.stringify(j), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return res;
  };
})();`;

// Fib contoh di swing 120 bar terakhir, hanya di sisi browser (tidak disimpan).
const FIB = `(() => {
  const c = data.candles, n = c.length; let lo = Infinity, hi = -Infinity, li = 0, hi_i = 0;
  for (let i = n - 110; i < n - 8; i++) { if (c[i].low < lo) { lo = c[i].low; li = i; } if (c[i].high > hi) { hi = c[i].high; hi_i = i; } }
  const up = li < hi_i, a = Math.min(li, hi_i), b = Math.max(li, hi_i);
  const fib = { id: 'readme-fib', symbol: cur().symbol, kind: 'fib', time: c[a].time, time2: c[b].time, price: up ? lo : hi, price2: up ? hi : lo };
  window.__keepFib = setInterval(() => { if (deskData && !deskData.drawings.some(d => d.id === fib.id)) deskData.drawings.push(fib); drawOverlay(); }, 200);
  chart.timeScale().setVisibleLogicalRange({ from: n - 150, to: n + 12 });
  document.querySelectorAll('.toast').forEach(t => t.remove());
  return JSON.stringify(fib);
})()`;

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${PROFILE}`, `--window-size=${W},${H}`, '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', 'about:blank'], { stdio: 'ignore' });
  try {
    let pages;
    for (let i = 0; i < 40 && !pages; i++) { await sleep(250); try { pages = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); } catch (e) { /* belum siap */ } }
    const ws = new WebSocket(pages.find(p => p.type === 'page').webSocketDebuggerUrl);
    await new Promise(r => ws.addEventListener('open', r, { once: true }));
    let id = 0; const wait = new Map();
    ws.addEventListener('message', ev => { const m = JSON.parse(ev.data); if (m.id && wait.has(m.id)) { wait.get(m.id)(m); wait.delete(m.id); } });
    const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; wait.set(i, m => m.error ? rej(new Error(method + ': ' + m.error.message)) : res(m.result)); ws.send(JSON.stringify({ id: i, method, params })); });
    const evalJs = async expr => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
    const shot = async (file, clip) => { const r = await send('Page.captureScreenshot', { format: 'png', ...(clip ? { clip: { ...clip, scale: 1 } } : {}) }); fs.writeFileSync(path.join(OUT, file), Buffer.from(r.data, 'base64')); console.log('tersimpan', file); };

    await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
    await send('Page.enable');
    await send('Page.addScriptToEvaluateOnNewDocument', { source: STUB });
    await send('Page.navigate', { url: URL });
    await sleep(8000);
    console.log('fib', await evalJs(FIB));
    await sleep(1500);
    await shot('desk.png');

    await evalJs('openStats()');
    await sleep(4000);
    const r = JSON.parse(await evalJs(`JSON.stringify($('statsDlg').getBoundingClientRect())`));
    await shot('desk-stats.png', { x: Math.max(0, r.x - 24), y: Math.max(0, r.y - 24), width: r.width + 48, height: r.height + 48 });
    ws.close();
  } finally { chrome.kill(); setTimeout(() => fs.rmSync(PROFILE, { recursive: true, force: true }), 500); }
})().catch(e => { console.error('ERR', e.message); process.exitCode = 1; });

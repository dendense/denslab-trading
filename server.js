'use strict';
// Server lokal: menyajikan dashboard + proxy data pasar publik Bybit.
// Hanya listen di 127.0.0.1. Tidak memakai API key (data pasar publik).
const http = require('http');
const fs = require('fs');
const path = require('path');
const { parseKlines, analyze } = require('./lib/analysis');
const { buildBBMA, HTF } = require('./lib/bbma');
const { buildPlan } = require('./lib/plan');
const paper = require('./lib/paper');

const PORT = Number(process.env.PORT) || 4817;
const BYBIT = process.env.BYBIT_BASE_URL || 'https://api.bybit.com';
const PUBLIC_DIR = path.join(__dirname, 'public');
const INTERVALS = new Set(['1', '3', '5', '15', '30', '60', '120', '240', 'D', 'W']);
const CATEGORIES = new Set(['linear', 'spot', 'inverse']);
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' };

const cache = new Map(); // key -> {t, data}
async function getKlines(category, symbol, interval, limit = 500) {
  const key = `${category}|${symbol}|${interval}|${limit}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < 2500) return hit.data;
  const url = `${BYBIT}/v5/market/kline?category=${category}&symbol=${symbol}&interval=${interval}&limit=${limit}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`Bybit HTTP ${res.status}`);
  const json = await res.json();
  if (json.retCode !== 0) throw new Error(`Bybit: ${json.retMsg}`);
  const data = parseKlines(json.result.list);
  cache.set(key, { t: Date.now(), data });
  return data;
}

function send(res, code, body, type = 'application/json') {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let body = '', size = 0;
    req.on('data', c => {
      size += c.length;
      if (size > 10000) { reject(new Error('body terlalu besar')); req.destroy(); return; }
      body += c;
    });
    req.on('end', () => { try { resolve(JSON.parse(body || '{}')); } catch (e) { reject(new Error('JSON tidak valid')); } });
  });
}
const HOST_OK = /^(localhost|127\.0\.0\.1)(:\d+)?$/;

// Pemantau paper trading: cek harga 1m untuk order pending/open, isi order & catat SL/TP ke log.
let ticking = false;
async function paperTick() {
  if (ticking) return;
  ticking = true;
  try {
    const active = paper.load().orders.filter(o => o.status === 'pending' || o.status === 'open');
    if (!active.length) return;
    const from = new Map();
    for (const o of active) from.set(o.symbol, Math.min(from.get(o.symbol) ?? Infinity, o.evalFrom));
    const fetched = new Map();
    for (const [sym, start] of from) {
      const limit = Math.min(1000, Math.ceil((Date.now() - start) / paper.MINUTE) + 3);
      try { fetched.set(sym, await getKlines('linear', sym, '1', limit)); } catch (e) { /* coba lagi di tick berikutnya */ }
    }
    const db = paper.load(); // baca ulang: order bisa berubah selama fetch
    let changed = false;
    for (const o of db.orders) {
      if (o.status !== 'pending' && o.status !== 'open') continue;
      const before = JSON.stringify(o);
      paper.evaluate(o, fetched.get(o.symbol) || [], Date.now());
      if (JSON.stringify(o) !== before) changed = true;
    }
    if (changed) paper.save(db);
  } catch (e) {
    console.error('paperTick:', e.message);
  } finally { ticking = false; }
}
setInterval(paperTick, 5000);

async function handlePaper(req, res, u) {
  if (req.method === 'GET' && u.pathname === '/api/paper') {
    const s = paper.summarize(paper.load());
    // Harga terakhir tiap simbol yang punya order aktif (untuk jarak ke TP/SL dan PnL mengambang).
    const syms = [...new Set(s.orders.filter(o => o.status === 'pending' || o.status === 'open').map(o => o.symbol))];
    const prices = {};
    await Promise.all(syms.map(async sym => {
      try { const k = await getKlines('linear', sym, '1', 2); prices[sym] = k[k.length - 1].close; } catch (e) { /* abaikan */ }
    }));
    return send(res, 200, { ...s, prices });
  }
  if (req.method !== 'POST') return send(res, 405, { error: 'method tidak didukung' });
  const body = await readJson(req);
  // Semua await selesai SEBELUM db dibaca, supaya tidak menimpa perubahan dari paperTick.
  let lastPrice;
  if (u.pathname === '/api/paper/order') {
    if (!/^[A-Z0-9]{3,20}$/.test(String(body.symbol))) return send(res, 400, { error: 'simbol tidak valid' });
    try {
      const k = await getKlines('linear', body.symbol, '1', 2);
      lastPrice = k[k.length - 1].close;
    } catch (e) { return send(res, 502, { error: 'tidak bisa mengambil harga terakhir: ' + e.message }); }
  }
  const db = paper.load();
  let r;
  if (u.pathname === '/api/paper/order') r = paper.createOrder(db, { ...body, lastPrice });
  else if (u.pathname === '/api/paper/cancel') r = paper.cancelOrder(db, Number(body.id));
  else if (u.pathname === '/api/paper/account') r = paper.setAccount(db, body);
  else if (u.pathname === '/api/paper/reset') {
    if (body.confirm !== true) return send(res, 400, { error: 'butuh confirm: true' });
    db.orders = []; db.seq = 0; r = {};
  } else return send(res, 404, { error: 'endpoint tidak ada' });
  if (r.error) return send(res, 400, { error: r.error });
  paper.save(db);
  return send(res, 200, { ...r, ...paper.summarize(db) });
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://localhost');
  try {
    if (u.pathname.startsWith('/api/')) {
      // Cegah DNS-rebinding dan POST lintas-situs ke server lokal ini.
      if (!HOST_OK.test(req.headers.host || '')) return send(res, 403, { error: 'host tidak diizinkan' });
      if (req.method === 'POST') {
        if (!String(req.headers['content-type'] || '').startsWith('application/json')) return send(res, 415, { error: 'butuh application/json' });
        if (req.headers.origin && req.headers.origin !== `http://${req.headers.host}`) return send(res, 403, { error: 'origin tidak diizinkan' });
      }
    }
    if (u.pathname.startsWith('/api/paper')) return await handlePaper(req, res, u);
    if (u.pathname === '/api/analysis') {
      const symbol = (u.searchParams.get('symbol') || 'BTCUSDT').toUpperCase();
      const interval = u.searchParams.get('interval') || '5';
      const category = u.searchParams.get('category') || 'linear';
      if (!/^[A-Z0-9]{3,20}$/.test(symbol)) return send(res, 400, { error: 'symbol tidak valid' });
      if (!INTERVALS.has(interval)) return send(res, 400, { error: 'interval tidak valid' });
      if (!CATEGORIES.has(category)) return send(res, 400, { error: 'category tidak valid' });
      const htfInterval = HTF[interval];
      const [candles, htfCandles] = await Promise.all([
        getKlines(category, symbol, interval),
        htfInterval ? getKlines(category, symbol, htfInterval).catch(() => null) : null,
      ]);
      if (candles.length < 60) return send(res, 422, { error: 'data candle terlalu sedikit' });
      const analysis = analyze(candles);
      const bbma = buildBBMA(candles, htfCandles, htfInterval);
      return send(res, 200, {
        symbol, interval, category, candles, analysis, bbma,
        plan: buildPlan(bbma, analysis.values.atr, analysis.values.price),
        serverTime: Date.now(),
      });
    }
    // File statis
    const rel = u.pathname === '/' ? '/index.html' : u.pathname;
    const file = path.normalize(path.join(PUBLIC_DIR, rel));
    if (!file.startsWith(PUBLIC_DIR + path.sep)) return send(res, 403, 'Forbidden', 'text/plain');
    fs.readFile(file, (err, buf) => {
      if (err) return send(res, 404, 'Not found', 'text/plain');
      send(res, 200, buf, MIME[path.extname(file)] || 'application/octet-stream');
    });
  } catch (e) {
    send(res, 502, { error: String(e.message || e) });
  }
});

server.listen(PORT, '127.0.0.1', () => console.log(`Denslab Trading: http://localhost:${PORT}`));

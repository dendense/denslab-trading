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
const { regimeAt } = require('./lib/regime');
const { pfRiskPct } = require('./lib/portfolio');
const desk = require('./lib/desk');
const deskTools = require('./lib/desk-tools');
const agent = require('./lib/agent');
const mt5 = require('./lib/mt5');
const mt5Accounts = require('./lib/mt5-accounts');
const autotrade = require('./lib/autotrade');
const stats = require('./lib/stats');
const { findFvgs } = require('./lib/fvg');

const PORT = Number(process.env.PORT) || 4817;
const BYBIT = process.env.BYBIT_BASE_URL || 'https://api.bybit.com';
const PUBLIC_DIR = path.join(__dirname, 'public');
const INTERVALS = new Set(['1', '3', '5', '15', '30', '60', '120', '240', 'D', 'W']);
const CATEGORIES = new Set(['linear', 'spot', 'inverse']);
const FVG_TFS = new Set(['15', '30', '60', '240']);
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

// Candle lama sebelum `before` (unix detik) untuk history chart. Bybit mengembalikan bar dengan start ≤ end.
const histCache = new Map();
async function getKlinesBefore(category, symbol, interval, before, limit = 1000) {
  const key = `${category}|${symbol}|${interval}|${before}|${limit}`;
  const hit = histCache.get(key);
  if (hit && Date.now() - hit.t < 600000) return hit.data;
  const url = `${BYBIT}/v5/market/kline?category=${category}&symbol=${symbol}&interval=${interval}&limit=${limit}&end=${before * 1000 - 1}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`Bybit HTTP ${res.status}`);
  const json = await res.json();
  if (json.retCode !== 0) throw new Error(`Bybit: ${json.retMsg}`);
  const data = parseKlines(json.result.list).filter(c => c.time < before);
  if (histCache.size > 200) histCache.clear();
  histCache.set(key, { t: Date.now(), data });
  return data;
}

// Ticker 24 jam (harga, tinggi/rendah, volume, funding, open interest). Tanpa simbol = semua linear (cache sama).
const tickCache = new Map();
async function getTickers(symbol) {
  const key = symbol || '*';
  const hit = tickCache.get(key);
  if (hit && Date.now() - hit.t < 3000) return hit.data;
  const url = `${BYBIT}/v5/market/tickers?category=linear${symbol ? '&symbol=' + symbol : ''}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`Bybit HTTP ${res.status}`);
  const json = await res.json();
  if (json.retCode !== 0) throw new Error(`Bybit: ${json.retMsg}`);
  const data = json.result.list.map(t => ({
    symbol: t.symbol, last: +t.lastPrice, mark: +t.markPrice, index: +t.indexPrice,
    high24: +t.highPrice24h, low24: +t.lowPrice24h, chg24Pct: +t.price24hPcnt * 100,
    turnover24: +t.turnover24h, funding: t.fundingRate === '' ? null : +t.fundingRate,
    nextFunding: +t.nextFundingTime || null, oiValue: +t.openInterestValue || null,
  }));
  tickCache.set(key, { t: Date.now(), data });
  return data;
}

// Status bot auto-trader mode portofolio paper (hanya baca file lokal di data/bot).
const BOT_DIR = path.join(__dirname, 'data', 'bot');
async function botStatus() {
  const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'bot', 'config.json'), 'utf8'));
  const stFile = path.join(BOT_DIR, 'state-paper-portfolio.json');
  if (!fs.existsSync(stFile)) return { available: false };
  const st = JSON.parse(fs.readFileSync(stFile, 'utf8'));
  const P = cfg.portfolio, tiers = cfg.tiers;
  const tier = tiers[Math.min(st.tier || 0, tiers.length - 1)];
  const equity = cfg.initialCapital + (st.realized || 0);
  const ageMs = Date.now() - fs.statSync(stFile).mtimeMs;
  let trades = [];
  try {
    trades = fs.readFileSync(path.join(BOT_DIR, 'trades-paper-portfolio.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
  } catch (e) { /* belum ada trade */ }
  const posEntries = Object.entries((st.pf && st.pf.positions) || {});
  const prices = {};
  if (posEntries.length) {
    try { for (const t of await getTickers()) prices[t.symbol] = t.last; } catch (e) { /* harga opsional */ }
  }
  const positions = posEntries.map(([sym, p]) => {
    const price = prices[sym] ?? null;
    const upnl = price == null ? null : p.dir * (price - p.entry) * p.qty;
    return { symbol: sym, dir: p.dir, entry: p.entry, stop: p.stop, qty: p.qty, lev: p.lev, riskUsd: p.riskUsd, openedAt: p.openedAt, price, upnl, r: upnl == null ? null : upnl / p.riskUsd };
  });
  let regime = null;
  if (P.regime) {
    try {
      const c = await getKlines('linear', P.regime.symbol, P.regime.interval, 300);
      regime = { ...P.regime, ...regimeAt(c, Math.floor(Date.now() / 1000), P.regime) };
    } catch (e) { regime = { ...P.regime, error: e.message }; }
  }
  const wins = trades.filter(t => t.pnl > 0).length;
  return {
    available: true,
    running: ageMs < Math.max(90, (cfg.pollSeconds || 20) * 4) * 1000,
    lastUpdate: Date.now() - ageMs,
    initialCapital: cfg.initialCapital, equity, peak: st.peakEquity || equity, realized: st.realized || 0,
    tier: st.tier || 0, riskPct: pfRiskPct(cfg, tier), maxLeverage: tier.maxLeverage,
    nextTierAt: tiers[(st.tier || 0) + 1] ? tiers[(st.tier || 0) + 1].minMultiple * cfg.initialCapital : null,
    maxPositions: P.maxPositions, symbols: P.symbols.length, strategy: `${P.strategy} ${P.interval === '240' ? '4H' : P.interval}`,
    halted: st.halted || null, pauseUntil: st.pauseUntil > Date.now() ? st.pauseUntil : null,
    lastBar: st.pf && st.pf.lastBar, regime, positions,
    trades: trades.slice(-12).reverse(), tradeCount: trades.length, wins,
  };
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

// ===== Meja analisa (harness agent) =====
const isBybitSymbol = s => /^[A-Z0-9]{2,20}(USDT|USDC|PERP)$/.test(s);
function marketCtx(context = {}, by = 'agent') {
  return {
    by,
    defaultSource: sym => (context.symbol === sym && context.source) || (isBybitSymbol(sym) ? 'bybit' : 'mt5'),
    async candles(source, symbol, tf, limit) {
      if (source === 'mt5') return mt5.candles(symbol, tf, Math.min(1000, limit || 300));
      if (!INTERVALS.has(tf)) throw new Error('interval tidak didukung Bybit');
      return getKlines('linear', symbol.toUpperCase(), tf, Math.min(1000, limit || 300));
    },
    async ticker(source, symbol) {
      if (source === 'mt5') return mt5.ticker(symbol);
      const [t] = await getTickers(symbol.toUpperCase());
      if (!t) throw new Error('ticker tidak ditemukan');
      return { last: t.last, mark: t.mark, high24: t.high24, low24: t.low24, chg24Pct: +t.chg24Pct.toFixed(2), funding: t.funding, oiValue: t.oiValue };
    },
    async symbols(source, q) {
      if (source === 'mt5') return mt5.symbols(q);
      return (await getTickers()).map(t => t.symbol).filter(s => s.includes(q));
    },
    async mt5Read(kind, args = {}) {
      if (kind === 'account') {
        const { login, ...a } = await mt5.account(); // login tidak diteruskan ke agent
        return Object.entries(a).map(([k, v]) => `${k}: ${v}`).join('\n');
      }
      if (kind === 'positions') {
        const { positions, orders } = await mt5.positions(args.symbol);
        const line = x => Object.entries(x).filter(([k, v]) => v !== '' && v != null && !/^(magic|external_id|identifier|reason|time_msc|time_update.*)$/.test(k)).map(([k, v]) => `${k}=${v}`).join(' ');
        return [`Posisi terbuka (${positions.length}):`, ...positions.map(line), `Order pending (${orders.length}):`, ...orders.map(line)].join('\n');
      }
      throw mt5.notMapped(kind);
    },
  };
}

// Tampilan state meja untuk UI. Token proposal hanya dikirim ke UI (header X-Desk-UI), tidak ke agent.
function deskState(db, withTokens) {
  desk.expireProposals(db);
  return {
    rev: db.rev,
    plans: db.plans.slice(-100), drawings: db.drawings, alerts: db.alerts.slice(-100),
    journal: db.journal.slice(-60).reverse(), runs: db.runs.slice(-40).reverse(),
    proposals: db.proposals.slice(-40).reverse().map(p => (withTokens && p.status === 'pending' ? p : desk.stripToken(p))),
    threads: db.threads.map(t => ({ id: t.id, title: t.title, updatedAt: t.updatedAt, n: t.messages.length })).reverse(),
  };
}

// Pemantau alert harga tiap 10 detik.
let alertBusy = false;
async function alertTick() {
  if (alertBusy) return;
  alertBusy = true;
  try {
    const active = desk.load().alerts.filter(a => a.status === 'active');
    if (!active.length) return;
    const prices = {};
    if (active.some(a => a.source === 'bybit')) {
      for (const t of await getTickers()) prices['bybit:' + t.symbol] = t.last;
    }
    for (const sym of new Set(active.filter(a => a.source === 'mt5').map(a => a.symbol))) {
      try { prices['mt5:' + sym] = (await mt5.ticker(sym)).bid; } catch (e) { /* MT5 mati: lewati */ }
    }
    const db = desk.load(); // baca ulang setelah await
    if (desk.evaluateAlerts(db, prices).length) desk.save(db);
  } catch (e) { /* coba lagi di tick berikutnya */ } finally { alertBusy = false; }
}
setInterval(alertTick, 10000);

// Auto trader demo: eksekusi plan MT5 (lib/autotrade.js). Tidak melakukan apa pun bila dimatikan.
setInterval(() => { autotrade.tick({ mt5 }).catch(e => console.error('autotrade:', e.message)); }, 10000);

// Eksekusi proposal yang sudah dikonfirmasi user: cek order dulu (trade_check_*), lalu kirim ke MT5.
async function executeProposal(id) {
  let result;
  try {
    const p = desk.load().proposals.find(x => x.id === id);
    if (!p || p.status !== 'confirmed') throw new Error('proposal tidak dalam status confirmed');
    result = { status: 'sent', execResult: (await mt5.sendOrder(p)).slice(0, 500) };
  } catch (e) { result = { status: 'failed', execError: String(e.message).slice(0, 500) }; }
  const db = desk.load(), p = db.proposals.find(x => x.id === id);
  if (p) { Object.assign(p, result, { executedAt: Date.now() }); desk.save(db); }
  return result;
}

async function handleDesk(req, res, u) {
  if (req.method === 'GET' && u.pathname === '/api/desk/state') {
    const db = desk.load();
    if (u.searchParams.get('rev') === String(db.rev)) return send(res, 200, { rev: db.rev, same: true });
    return send(res, 200, deskState(db, req.headers['x-desk-ui'] === '1'));
  }
  if (req.method !== 'POST') return send(res, 405, { error: 'method tidak didukung' });
  const body = await readJson(req);
  if (u.pathname === '/api/desk/tool') {
    const fromUi = !!req.headers.origin;
    // Dari UI hanya aksi meja ringan; data pasar & proposal order lewat agent.
    const UI_OK = new Set(['cancel_alert', 'create_alert', 'update_plan', 'clear_drawings', 'add_journal', 'draw']);
    if (fromUi && !UI_OK.has(body.name)) return send(res, 403, { error: 'aksi ini hanya untuk agent' });
    try {
      const r = await deskTools.call(String(body.name || ''), body.args || {}, marketCtx(body.context || {}, fromUi ? 'user' : 'agent'));
      return send(res, 200, r);
    } catch (e) { return send(res, 200, { error: e.message }); }
  }
  if (u.pathname === '/api/desk/plan/auto') {
    if (!req.headers.origin) return send(res, 403, { error: 'hanya dari panel' });
    const db = desk.load();
    const r = desk.setPlanAuto(db, body.id, body.auto);
    if (r.error) return send(res, 400, r);
    desk.save(db);
    return send(res, 200, { ok: true });
  }
  if (u.pathname === '/api/desk/proposal') {
    if (!req.headers.origin) return send(res, 403, { error: 'konfirmasi hanya dari panel' });
    const db = desk.load();
    const r = desk.decideProposal(db, body.id, body.token, body.decision);
    if (r.error) return send(res, 400, r);
    desk.save(db);
    if (r.proposal.status === 'confirmed') return send(res, 200, await executeProposal(r.proposal.id));
    return send(res, 200, { status: r.proposal.status });
  }
  return send(res, 404, { error: 'endpoint tidak ada' });
}

async function handleAgent(req, res, u) {
  if (req.method === 'GET' && u.pathname === '/api/agent/thread') {
    const t = desk.getThread(desk.load(), u.searchParams.get('id'));
    return t ? send(res, 200, { id: t.id, title: t.title, messages: t.messages, busy: agent.busy() }) : send(res, 404, { error: 'thread tidak ada' });
  }
  if (req.method === 'GET' && u.pathname === '/api/agent/models') {
    const c = agent.agentConfig();
    return send(res, 200, { providers: c.providers.map(p => ({ id: p, ...agent.PROVIDERS[p] })), models: c.models, default: c.default });
  }
  if (req.method !== 'POST') return send(res, 405, { error: 'method tidak didukung' });
  const body = await readJson(req);
  if (u.pathname === '/api/agent/stop') return send(res, 200, { stopped: agent.stop() });
  if (u.pathname === '/api/agent/thread/delete') {
    const db = desk.load(); db.threads = db.threads.filter(t => t.id !== Number(body.id)); desk.save(db);
    return send(res, 200, { ok: true });
  }
  if (u.pathname !== '/api/agent/chat') return send(res, 404, { error: 'endpoint tidak ada' });
  const message = String(body.message || '').trim().slice(0, 4000);
  if (!message) return send(res, 400, { error: 'pesan kosong' });
  if (agent.busy()) return send(res, 409, { error: 'agent sedang berjalan' });
  const ctx = body.context && desk.SYMBOL_RE.test(String(body.context.symbol || '')) ? {
    symbol: body.context.symbol, interval: String(body.context.interval || '').slice(0, 4), source: body.context.source === 'mt5' ? 'mt5' : 'bybit',
  } : {};
  const cfg = agent.agentConfig(); // hanya model dari provider yang dipilih di setup
  const model = cfg.models.some(m => m.key === body.model) ? body.model : cfg.default;
  const provider = agent.MODELS[model].provider;

  let db = desk.load();
  let thread = body.threadId ? desk.getThread(db, body.threadId) : null;
  if (!thread) thread = desk.createThread(db, message.split('\n')[0]);
  // Sesi CLI per provider: sesi Claude tidak bisa dilanjutkan oleh Codex dan sebaliknya.
  const sessions = { ...(thread.sessionId ? { claude: thread.sessionId } : {}), ...(thread.sessions || {}) };
  const sessionId = sessions[provider] || null;
  const history = sessionId ? null : thread.messages.slice(-6).filter(m => m.text && !m.error).map(m => ({ role: m.role, text: m.text }));
  desk.pushMessage(thread, { role: 'user', text: message, context: ctx });
  const threadId = thread.id;
  desk.save(db);

  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
  const emit = ev => { if (!res.writableEnded) res.write(`data: ${JSON.stringify(ev)}\n\n`); };
  emit({ type: 'thread', threadId });
  const started = agent.run({
    message, model, sessionId, history, context: ctx, deskUrl: `http://127.0.0.1:${PORT}`,
    onEvent(ev) {
      if (ev.type !== 'done') return emit(ev);
      db = desk.load();
      const t = desk.getThread(db, threadId);
      if (t) {
        if (ev.sessionId && !ev.error) t.sessions = { ...sessions, ...(t.sessions || {}), [provider]: ev.sessionId };
        desk.pushMessage(t, { role: 'assistant', text: ev.text, tools: ev.tools, toolErrors: ev.toolErrors, error: ev.error, costUsd: ev.costUsd, model });
      }
      desk.addRun(db, {
        at: Date.now(), threadId, model, prompt: message.slice(0, 160), symbol: ctx.symbol || null,
        tools: ev.tools.length, toolErrors: ev.toolErrors, turns: ev.turns, costUsd: ev.costUsd, durationMs: ev.durationMs, usage: ev.usage, error: ev.error,
      });
      desk.save(db);
      emit(ev);
      res.end();
    },
  });
  if (started.error) { emit({ type: 'done', error: started.error, text: '', tools: [], toolErrors: 0 }); res.end(); return; }
  res.on('close', () => { if (!res.writableEnded) agent.stop(); });
}

async function handleMt5(req, res, u) {
  if (u.pathname === '/api/mt5/status') return send(res, 200, { url: mt5.URL, ...(await mt5.status()), readTools: mt5.READ_TOOLS.size });
  if (u.pathname === '/api/mt5/accounts' && req.method === 'GET') {
    const list = mt5Accounts.listAccounts();
    let active = null;
    const st = await mt5.status();
    if (st.connected) { try { const a = await mt5.account(); active = { login: String(a.login), server: a.server, type: a.type }; } catch (e) { /* abaikan */ } }
    return send(res, 200, { ...list, active, switching: mt5Accounts.isSwitching() });
  }
  if (u.pathname === '/api/mt5/switch') {
    if (req.method !== 'POST') return send(res, 405, { error: 'method tidak didukung' });
    if (!req.headers.origin) return send(res, 403, { error: 'ganti akun hanya dari panel' });
    const body = await readJson(req);
    try { return send(res, 200, await mt5Accounts.switchAccount({ login: String(body.login), server: String(body.server) })); } catch (e) { return send(res, 400, { error: e.message }); }
  }
  if (u.pathname === '/api/auto') {
    if (req.method === 'GET') {
      const st = autotrade.getState(desk.load());
      return send(res, 200, { config: st.config, status: st.status || null, account: st.account || null, dayStartEquity: st.dayStartEquity ?? null, log: st.log.slice(-60).reverse() });
    }
    if (!req.headers.origin) return send(res, 403, { error: 'hanya dari panel' });
    const body = await readJson(req);
    const db = desk.load();
    const r = autotrade.setConfig(db, body);
    if (r.error) return send(res, 400, r);
    desk.save(db);
    return send(res, 200, r);
  }
  if (u.pathname === '/api/mt5/account') {
    const st = await mt5.status();
    if (!st.connected) return send(res, 503, { error: st.error });
    const [account, pos] = await Promise.all([mt5.account(), mt5.positions()]);
    return send(res, 200, { account, ...pos });
  }
  if (u.pathname === '/api/mt5/close') {
    // Close posisi dari tombol di tab Trade. Hanya POST dari halaman panel ini sendiri (Origin sama
    // dengan Host), bukan dari agent atau situs lain. Hasilnya dicatat ke journal.
    if (req.method !== 'POST') return send(res, 405, { error: 'method tidak didukung' });
    let sameOrigin = false;
    try { sameOrigin = new URL(req.headers.origin).host === req.headers.host; } catch (e) { sameOrigin = false; }
    if (!sameOrigin) return send(res, 403, { error: 'close posisi hanya dari panel' });
    const body = await readJson(req);
    const st = await mt5.status();
    if (!st.connected) return send(res, 503, { error: st.error || 'MT5 tidak terhubung' });
    try {
      const r = await mt5.closePosition(body.ticket, body.symbol);
      const p = r.position, db = desk.load();
      desk.addJournal(db, { symbol: p.symbol, by: 'user', text: `Close posisi #${body.ticket} ${String(p.action || p.type || '').toUpperCase()} ${p.volume} lot ${p.symbol} dari panel (profit saat klik ${p.profit}). Respons MT5: ${r.result.slice(0, 300)}` });
      desk.save(db);
      return send(res, 200, { ok: true, ticket: String(body.ticket), symbol: p.symbol, result: r.result });
    } catch (e) { return send(res, 400, { error: e.message }); }
  }
  if (u.pathname === '/api/mt5/stats') {
    // Modal Statistik: balance, PnL hari ini (WIB), dan winrate N hari dari riwayat posisi MT5.
    const st = await mt5.status();
    if (!st.connected) return send(res, 503, { error: st.error || 'MT5 tidak terhubung' });
    const days = Math.min(365, Math.max(1, parseInt(u.searchParams.get('days'), 10) || 30));
    // Kalender PnL: bulan WIB 'YYYY-MM' (default bulan berjalan, maksimal 24 bulan ke belakang).
    const now = Date.now(), off = await mt5.serverOffset();
    const nowMonth = new Date(now + 7 * 3600e3).toISOString().slice(0, 7);
    let month = u.searchParams.get('month') || nowMonth;
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || month > nowMonth || stats.monthStart(month) < now - 731 * 86400e3) month = nowMonth;
    const from = Math.min(now - (days + 2) * 86400e3, stats.monthStart(month) - 86400e3);
    const [account, pos, hist] = await Promise.all([
      mt5.account(), mt5.positions(),
      mt5.historyPositions(from + off * 1000, now + 86400e3 + off * 1000),
    ]);
    const floating = pos.positions.reduce((a, p) => a + (Number(p.profit) || 0), 0);
    return send(res, 200, { account, floating: Math.round(floating * 100) / 100, openPositions: pos.positions.length, ...stats.summarize(hist, { now, offsetSec: off, days, month }), at: now });
  }
  if (u.pathname === '/api/mt5/tools') {
    const st = await mt5.status();
    if (!st.connected) return send(res, 503, { error: st.error });
    const tools = await mt5.listTools();
    return send(res, 200, { tools: tools.map(t => ({ name: t.name, description: t.description, inputSchema: t.inputSchema, annotations: t.annotations })) });
  }
  return send(res, 404, { error: 'endpoint tidak ada' });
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
    if (u.pathname.startsWith('/api/desk/')) return await handleDesk(req, res, u);
    if (u.pathname.startsWith('/api/agent/')) return await handleAgent(req, res, u);
    if (u.pathname.startsWith('/api/mt5/') || u.pathname === '/api/auto') return await handleMt5(req, res, u);
    if (u.pathname === '/api/ticker') {
      const symbol = (u.searchParams.get('symbol') || 'BTCUSDT').toUpperCase();
      if (!/^[A-Z0-9]{3,20}$/.test(symbol)) return send(res, 400, { error: 'symbol tidak valid' });
      const list = await getTickers(symbol);
      if (!list.length) return send(res, 404, { error: 'ticker tidak ditemukan' });
      return send(res, 200, list[0]);
    }
    if (u.pathname === '/api/bot') return send(res, 200, await botStatus());
    if (u.pathname === '/api/analysis') {
      const isMt5 = u.searchParams.get('source') === 'mt5';
      const rawSym = u.searchParams.get('symbol') || 'BTCUSDT';
      const symbol = isMt5 ? rawSym : rawSym.toUpperCase();
      const interval = u.searchParams.get('interval') || '5';
      const category = u.searchParams.get('category') || 'linear';
      if (isMt5 ? !desk.SYMBOL_RE.test(symbol) : !/^[A-Z0-9]{3,20}$/.test(symbol)) return send(res, 400, { error: 'symbol tidak valid' });
      if (!INTERVALS.has(interval) || (isMt5 && !mt5.TF[interval])) return send(res, 400, { error: 'interval tidak valid' });
      if (!CATEGORIES.has(category)) return send(res, 400, { error: 'category tidak valid' });
      const htfInterval = HTF[interval];
      const fetchC = tf => (isMt5 ? mt5.candles(symbol, tf, 500) : getKlines(category, symbol, tf));
      const [candles, htfCandles] = await Promise.all([
        fetchC(interval),
        htfInterval ? fetchC(htfInterval).catch(() => null) : null,
      ]);
      if (candles.length < 60) return send(res, 422, { error: 'data candle terlalu sedikit' });
      const analysis = analyze(candles);
      const bbma = buildBBMA(candles, htfCandles, htfInterval);
      return send(res, 200, {
        symbol, interval, category, source: isMt5 ? 'mt5' : 'bybit', candles, analysis, bbma,
        plan: buildPlan(bbma, analysis.values.atr, analysis.values.price),
        serverTime: Date.now(),
      });
    }
    // History chart: candle sebelum `before`, maksimal 1000 per permintaan.
    if (u.pathname === '/api/candles') {
      const isMt5 = u.searchParams.get('source') === 'mt5';
      const rawSym = u.searchParams.get('symbol') || 'BTCUSDT';
      const symbol = isMt5 ? rawSym : rawSym.toUpperCase();
      const interval = u.searchParams.get('interval') || '15';
      const before = Number(u.searchParams.get('before'));
      const limit = Math.min(1000, Math.max(1, Number(u.searchParams.get('limit')) || 1000));
      if (isMt5 ? !desk.SYMBOL_RE.test(symbol) : !/^[A-Z0-9]{3,20}$/.test(symbol)) return send(res, 400, { error: 'symbol tidak valid' });
      if (!INTERVALS.has(interval) || (isMt5 && !mt5.TF[interval])) return send(res, 400, { error: 'interval tidak valid' });
      if (!Number.isInteger(before) || before <= 0) return send(res, 400, { error: 'before tidak valid' });
      const candles = isMt5 ? await mt5.candlesBefore(symbol, interval, before, limit) : await getKlinesBefore('linear', symbol, interval, before, limit);
      return send(res, 200, { symbol, interval, candles });
    }
    // FVG yang belum terisi untuk beberapa timeframe sekaligus (box FVG di Desk).
    if (u.pathname === '/api/fvg') {
      const isMt5 = u.searchParams.get('source') === 'mt5';
      const rawSym = u.searchParams.get('symbol') || 'BTCUSDT';
      const symbol = isMt5 ? rawSym : rawSym.toUpperCase();
      if (isMt5 ? !desk.SYMBOL_RE.test(symbol) : !/^[A-Z0-9]{3,20}$/.test(symbol)) return send(res, 400, { error: 'symbol tidak valid' });
      const tfs = (u.searchParams.get('tfs') || '').split(',').filter(tf => FVG_TFS.has(tf));
      if (!tfs.length) return send(res, 400, { error: 'tfs tidak valid (15,30,60,240)' });
      const fvg = {}, errors = {};
      await Promise.all(tfs.map(async tf => {
        try { fvg[tf] = findFvgs(await (isMt5 ? mt5.candles(symbol, tf, 300) : getKlines('linear', symbol, tf, 300))); }
        catch (e) { fvg[tf] = []; errors[tf] = e.message; }
      }));
      return send(res, 200, { symbol, fvg, errors });
    }
    // File statis
    const rel =u.pathname === '/' ? '/index.html' : u.pathname === '/desk' ? '/desk.html' : u.pathname;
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

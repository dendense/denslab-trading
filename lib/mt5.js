'use strict';
// Client MCP (Streamable HTTP) untuk MCP bawaan terminal MetaTrader 5 (build 6275+).
// Endpoint dari config/assistant.ini MT5: [MCP.MetaTrader] Endpoint=http://127.0.0.1:22346/mcp.
// MT5 berjalan lewat Wine di macOS; socket-nya langsung terbuka di localhost host.
//
// Pengaman: hanya tool di READ_TOOLS yang boleh dipanggil lewat callRead(). Eksekusi order lewat
// callTrade() dan hanya dipanggil server setelah user mengklik Konfirmasi pada proposal.
// Nama tool MT5 baru diketahui setelah terminal berjalan (lihat GET /api/mt5/tools); isi MAP di bawah.
const fs = require('fs');
const path = require('path');

const URL_ = process.env.MT5_MCP_URL || 'http://127.0.0.1:22346/mcp';
const ENV_FILE = path.join(__dirname, '..', '.env');

// MCP MT5 memakai Bearer token (WWW-Authenticate: Bearer realm="MetaTrader5-MCP"). User menyalin token
// MCP dari terminal MT5 ke .env sebagai MT5_MCP_TOKEN. Hanya kunci itu yang dibaca dari .env (isi .env lain
// tidak dimuat ke process.env, supaya tidak ikut ke proses agent). Dibaca ulang tiap request.
// Token hanya dikirim ke endpoint MT5 lokal; tidak dicatat, disimpan, atau diteruskan ke agent.
// Toleran terhadap salinan dari config MT5: kutip, koma/kurung sisa JSON, dan awalan "Bearer ".
const cleanToken = v => {
  const t = String(v || '').trim().replace(/^["'`]+|["'`,}\]]+$/g, '').trim().replace(/^Bearer\s+/i, '').replace(/["'`]+$/g, '').trim();
  return t || null;
};
function readToken() {
  if (process.env.MT5_MCP_TOKEN) return cleanToken(process.env.MT5_MCP_TOKEN);
  try {
    const m = fs.readFileSync(ENV_FILE, 'utf8').match(/^\s*(?:export\s+)?MT5_MCP_TOKEN\s*=(.*)$/m);
    return m ? cleanToken(m[1]) : null;
  } catch (e) { return null; }
}

// Whitelist tool MT5 (build 6275, 104 tool) yang hanya membaca. Sengaja TIDAK masuk: tool file
// (read/write/delete), send_web_request, chart_*/service_*/profile_*/tester_* (mengubah terminal),
// alerts_create/update/delete, add/remove_marketwatch_symbol, dan semua trade_send/modify/close/delete.
const READ_TOOLS = new Set([
  'get_time_information', 'terminal_get_info', 'get_trading_account_info', 'get_trading_open_positions',
  'get_trading_history_positions', 'get_trading_history_orders', 'get_marketwatch_symbols',
  'get_chart_history', 'get_chart_ticks_history', 'get_news_list', 'get_news_by_id',
  'economic_calendar_list_countries', 'economic_calendar_list_events_by_country', 'economic_calendar_list_events_by_currency',
  'economic_calendar_list_values', 'economic_calendar_list_values_last', 'economic_calendar_get_value_by_id', 'economic_calendar_get_event_by_id',
  'trade_check_market_order', 'trade_check_pending_order', 'trade_order_calc_margin', 'trade_order_calc_profit',
]);
// Tool eksekusi yang dipakai: sendOrder() setelah user konfirmasi proposal, dan closePosition() dari
// tombol Close di tab Trade (klik user). Agent tidak punya jalur ke keduanya.
const ORDER_TOOLS = new Set(['trade_send_market_order', 'trade_send_pending_order', 'trade_close_single_position']);
const MAPPED = new Set(['candles', 'ticker', 'symbols', 'account', 'positions', 'order']);

let session = null, nextId = 1, lastStatus = { connected: false, error: 'belum dicek', at: 0 }, toolCache = null;

async function post(body, sid) {
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
  if (sid) headers['Mcp-Session-Id'] = sid;
  const token = readToken();
  if (token) headers.Authorization = 'Bearer ' + token;
  const res = await fetch(URL_, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  const newSid = res.headers.get('mcp-session-id');
  if (res.status === 401) throw new Error(token ? 'MT5 MCP menolak token (401). Cek MT5_MCP_TOKEN di .env sama dengan token MCP di terminal MT5' : 'MT5 MCP butuh token: isi MT5_MCP_TOKEN di .env (salin dari pengaturan MCP terminal MT5)');
  if (res.status === 202 || body.id === undefined) return { sid: newSid };
  if (!res.ok) throw new Error(`MT5 MCP HTTP ${res.status}`);
  const type = res.headers.get('content-type') || '';
  const raw = await res.text();
  let msg = null;
  if (type.includes('text/event-stream')) {
    // Ambil pesan JSON-RPC dengan id yang sama dari baris "data:".
    for (const block of raw.split(/\n\n/)) {
      const data = block.split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5).trim()).join('');
      if (!data) continue;
      try { const j = JSON.parse(data); if (j.id === body.id) { msg = j; break; } } catch (e) { /* lewati */ }
    }
  } else msg = JSON.parse(raw);
  if (!msg) throw new Error('MT5 MCP: respons kosong');
  if (msg.error) throw new Error(`MT5 MCP: ${msg.error.message}`);
  return { sid: newSid, result: msg.result };
}

async function connect() {
  const r = await post({ jsonrpc: '2.0', id: nextId++, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'denslab-trading', version: '0.1.0' } } });
  session = { sid: r.sid || null, info: r.result };
  await post({ jsonrpc: '2.0', method: 'notifications/initialized' }, session.sid).catch(() => {});
  return session;
}
async function rpc(method, params) {
  if (!session) await connect();
  try { return (await post({ jsonrpc: '2.0', id: nextId++, method, params }, session.sid)).result; } catch (e) {
    session = null; // sesi kedaluwarsa / terminal restart: coba sekali lagi
    await connect();
    return (await post({ jsonrpc: '2.0', id: nextId++, method, params }, session.sid)).result;
  }
}

async function status() {
  if (Date.now() - lastStatus.at < 5000) return lastStatus;
  try {
    if (!session) await connect();
    lastStatus = { connected: true, server: session.info && session.info.serverInfo, at: Date.now() };
  } catch (e) {
    session = null;
    lastStatus = { connected: false, error: e.cause && e.cause.code === 'ECONNREFUSED' ? 'MT5 tidak berjalan' : e.message, at: Date.now() };
  }
  return lastStatus;
}

async function listTools() {
  const r = await rpc('tools/list', {});
  toolCache = r.tools || [];
  return toolCache;
}

const textOf = r => (r && Array.isArray(r.content) ? r.content.filter(c => c.type === 'text').map(c => c.text).join('\n') : JSON.stringify(r));

async function callRead(name, args) {
  if (!READ_TOOLS.has(name)) throw new Error(`tool MT5 ${name} tidak ada di whitelist read-only`);
  const r = await rpc('tools/call', { name, arguments: args || {} });
  if (r && r.isError) throw new Error(textOf(r));
  return r;
}
async function callTrade(name, args) {
  if (!ORDER_TOOLS.has(name)) throw new Error(`tool MT5 ${name} bukan tool eksekusi yang diizinkan`);
  const r = await rpc('tools/call', { name, arguments: args });
  if (r && r.isError) throw new Error(textOf(r));
  return r;
}

const mapped = kind => MAPPED.has(kind);
function notMapped(kind) { return new Error(`fungsi MT5 "${kind}" tidak tersedia`); }

// ===== Data =====
const TF = { 1: 'M1', 3: 'M3', 5: 'M5', 15: 'M15', 30: 'M30', 60: 'H1', 240: 'H4', D: 'D1', W: 'W1' };
const TF_SEC = { 1: 60, 3: 180, 5: 300, 15: 900, 30: 1800, 60: 3600, 240: 14400, D: 86400, W: 604800 };
const json = r => { const t = textOf(r); try { return JSON.parse(t); } catch (e) { throw new Error('respons MT5 bukan JSON: ' + t.slice(0, 120)); } };
const iso = ms => new Date(ms).toISOString().slice(0, 19);

// Waktu candle MT5 dalam zona waktu server trade. Selisihnya ke UTC dibaca dari terminal (cache 10 menit).
let offset = { sec: 0, at: 0 };
async function serverOffset() {
  if (Date.now() - offset.at < 600000) return offset.sec;
  const j = json(await callRead('get_time_information', {}));
  const srv = Date.parse(j.trade_server_last_known_time + 'Z'), utc = Date.parse(j.utc_time);
  offset = { sec: Number.isFinite(srv - utc) ? Math.round((srv - utc) / 900000) * 900 : 0, at: Date.now() };
  return offset.sec;
}

const cache = new Map();
async function cached(key, ms, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < ms) return hit.v;
  const v = await fn();
  cache.set(key, { t: Date.now(), v });
  return v;
}

// Candle → format yang sama dengan Bybit: { time (unix UTC), open, high, low, close, volume (tick) }.
function candles(symbol, tf, limit = 300) {
  const period = TF[tf];
  if (!period) return Promise.reject(new Error('timeframe tidak didukung MT5'));
  return cached(`c|${symbol}|${tf}|${limit}`, 2500, async () => {
    const off = await serverOffset();
    const now = Date.now() + off * 1000;
    const span = TF_SEC[tf] * 1000 * limit * 2 + 4 * 86400e3; // lebar untuk libur akhir pekan
    const j = json(await callRead('get_chart_history', { symbol, period, datetime_from: iso(now - span), datetime_to: iso(now + 86400e3) }));
    const rows = (j.history || []).map(c => ({
      time: Date.parse(c.time + 'Z') / 1000 - off, open: +c.open, high: +c.high, low: +c.low, close: +c.close, volume: +(c.tick_volume ?? c.real_volume ?? 0),
    })).filter(c => Number.isFinite(c.time) && Number.isFinite(c.close)).sort((a, b) => a.time - b.time);
    return rows.slice(-limit);
  });
}

// Candle lama: `limit` bar terakhir yang dibuka SEBELUM `before` (unix UTC). Dipakai chart Desk saat digeser
// ke kiri. Data lampau tidak berubah, jadi di-cache 10 menit.
function candlesBefore(symbol, tf, before, limit = 1000) {
  const period = TF[tf];
  if (!period) return Promise.reject(new Error('timeframe tidak didukung MT5'));
  return cached(`cb|${symbol}|${tf}|${before}|${limit}`, 600000, async () => {
    const off = await serverOffset();
    const to = (before + off) * 1000 - 1000;
    const span = TF_SEC[tf] * 1000 * limit * 2 + 4 * 86400e3;
    const j = json(await callRead('get_chart_history', { symbol, period, datetime_from: iso(to - span), datetime_to: iso(to) }));
    const rows = (j.history || []).map(c => ({
      time: Date.parse(c.time + 'Z') / 1000 - off, open: +c.open, high: +c.high, low: +c.low, close: +c.close, volume: +(c.tick_volume ?? c.real_volume ?? 0),
    })).filter(c => Number.isFinite(c.time) && Number.isFinite(c.close) && c.time < before).sort((a, b) => a.time - b.time);
    return rows.slice(-limit);
  });
}

async function quote(symbol) {
  const j = json(await callRead('get_marketwatch_symbols', { symbol }));
  const s = (j.symbols || [])[0];
  if (!s) throw new Error(`simbol ${symbol} tidak ada di Market Watch MT5`);
  return s;
}
async function ticker(symbol) {
  const s = await quote(symbol);
  return {
    last: s.bid, bid: s.bid, ask: s.ask, spread: s.ask != null && s.bid != null ? +(s.ask - s.bid).toFixed(s.digits || 5) : null,
    high24: s.bid_high, low24: s.bid_low, chg24Pct: s.price_open ? +((s.bid - s.price_open) / s.price_open * 100).toFixed(2) : null,
  };
}

function symbols(q) {
  return cached('symbols', 300000, async () => {
    const j = json(await callRead('get_marketwatch_symbols', { include_hidden: true, limit: 5000 }));
    return (j.symbols || []).map(s => s.symbol);
  }).then(list => list.filter(s => s.toUpperCase().includes(String(q || '').toUpperCase())));
}

async function account() {
  const j = json(await callRead('get_trading_account_info', {}));
  const a = j.account || j;
  // Nama pemilik tidak ikut. Login dipakai UI untuk menandai akun aktif (server menghapusnya sebelum ke agent).
  const keep = ['login', 'server', 'broker', 'type', 'currency', 'balance', 'equity', 'margin', 'margin_free', 'margin_level', 'profit', 'credit', 'leverage', 'read_only'];
  return Object.fromEntries(keep.filter(k => a[k] !== undefined).map(k => [k, a[k]]));
}

// Tutup satu posisi terbuka (klik user di panel). Ticket dan simbol dicek ulang terhadap posisi yang
// benar-benar terbuka saat ini, supaya ticket basi atau salah ketik tidak menutup posisi lain.
async function closePosition(ticket, symbol) {
  const id = String(ticket || '');
  if (!/^[1-9]\d{0,19}$/.test(id)) throw new Error('ticket posisi tidak valid');
  const { positions: open } = await positions();
  const p = open.find(x => String(x.position_id ?? x.ticket) === id);
  if (!p) throw new Error(`posisi #${id} tidak ditemukan (mungkin sudah tertutup)`);
  if (symbol && String(p.symbol).toUpperCase() !== String(symbol).toUpperCase()) throw new Error(`simbol tidak cocok: posisi #${id} adalah ${p.symbol}`);
  const r = await callTrade('trade_close_single_position', { symbol: p.symbol, position_ticket: id });
  return { position: p, result: textOf(r) };
}

// Posisi yang sudah ditutup dalam rentang waktu server trade (ms). Read-only.
async function historyPositions(fromMs, toMs) {
  const j = json(await callRead('get_trading_history_positions', { datetime_from: iso(fromMs), datetime_to: iso(toMs) }));
  return j.positions || [];
}

async function positions(symbol) {
  const j = json(await callRead('get_trading_open_positions', symbol ? { symbol } : {}));
  return { positions: j.positions || [], orders: j.orders || [] };
}

// Kerugian (mata uang akun) untuk 1 lot dari harga masuk ke SL, lewat kalkulator MT5 (read-only).
async function lossPerLot(symbol, side, entry, sl) {
  const j = json(await callRead('trade_order_calc_profit', { symbol, type: side, volume: 1, price_open: entry, price_close: sl }));
  if (j.ok !== true || !Number.isFinite(+j.profit)) throw new Error('kalkulasi profit MT5 gagal');
  return Math.abs(+j.profit);
}
async function volumeSpec(symbol) {
  const s = await quote(symbol);
  return { min: +s.volume_min || 0.01, step: +s.volume_step || 0.01, max: +s.volume_max || 100, digits: s.digits };
}

// ===== Eksekusi =====
// Dipakai hanya untuk (1) proposal yang sudah dikonfirmasi user dan (2) auto trader yang sudah memastikan
// akun demo. Selalu dicek dulu dengan trade_check_* (tidak mengubah akun). Fail-closed: order hanya dikirim
// bila cek menjawab "ok": true.
async function sendOrder(p, comment) {
  const base = { symbol: p.symbol, volume: p.volume, sl: p.sl };
  if (p.tp) base.tp = p.tp;
  let checkTool, sendTool, args;
  if (p.type === 'market') { checkTool = 'trade_check_market_order'; sendTool = 'trade_send_market_order'; args = { ...base, type: p.side }; }
  else { checkTool = 'trade_check_pending_order'; sendTool = 'trade_send_pending_order'; args = { ...base, type: `${p.side}_${p.type}`, price: p.price }; }
  const checkText = textOf(await callRead(checkTool, args));
  let ok = false;
  try { ok = JSON.parse(checkText).ok === true; } catch (e) { ok = false; }
  if (!ok) throw new Error('cek order MT5 tidak lolos: ' + checkText.slice(0, 300));
  const r = await callTrade(sendTool, { ...args, comment: String(comment || `denslab #${p.id}`).slice(0, 31) });
  return textOf(r);
}

module.exports = {
  URL: URL_, READ_TOOLS, ORDER_TOOLS, cleanToken, status, listTools, callRead, textOf, mapped, notMapped,
  candles, candlesBefore, ticker, symbols, account, positions, historyPositions, sendOrder, closePosition, serverOffset, TF, lossPerLot, volumeSpec,
};

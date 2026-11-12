'use strict';
// Mesin paper trading (simulasi). Tidak terhubung ke akun Bybit mana pun.
// Aturan simulasi (konservatif):
//  - Limit order terisi saat range candle 1m menyentuh harga entry (mulai candle SETELAH order dibuat).
//  - Di candle yang sama dengan pengisian, hanya SL/likuidasi yang dicek (TP baru dicek candle berikutnya).
//  - Jika SL dan TP tersentuh dalam satu candle, SL dianggap kena lebih dulu.
//  - Gap melewati SL: keluar di harga open candle (lebih buruk dari SL).
//  - Fee Bybit standar: maker 0.02% (entry limit, TP), taker 0.055% (SL). Funding & slippage tidak dihitung.
//  - Likuidasi isolated diperkirakan: entry * (1 -/+ (1/leverage - 0.5%)).
const fs = require('fs');
const path = require('path');

const FILE = process.env.DATA_FILE || path.join(__dirname, '..', 'data', 'paper.json');
const MAKER = 0.0002, TAKER = 0.00055, MMR = 0.005;
const EXPIRY_MS = 48 * 3600 * 1000;
const MINUTE = 60000;

const DEFAULT_DB = () => ({ account: { startBalance: 100, leverage: 10, riskPct: 1 }, orders: [], seq: 0 });

function load() {
  try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (e) { return DEFAULT_DB(); }
}
function save(db) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 1));
  fs.renameSync(tmp, FILE);
}

const closed = db => db.orders.filter(o => o.status === 'closed');
const equity = db => db.account.startBalance + closed(db).reduce((s, o) => s + o.pnl, 0);
const usedMargin = db => db.orders.filter(o => o.status === 'pending' || o.status === 'open').reduce((s, o) => s + o.margin, 0);
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : NaN);

function createOrder(db, p, now = Date.now()) {
  const dir = p.dir, entry = num(p.entry), sl = num(p.sl), tp = num(p.tp);
  if (dir !== 'BUY' && dir !== 'SELL') return { error: 'arah tidak valid' };
  if (!/^[A-Z0-9]{3,20}$/.test(String(p.symbol))) return { error: 'simbol tidak valid' };
  if (![entry, sl, tp].every(x => x > 0)) return { error: 'entry/SL/TP harus angka positif' };
  const okSide = dir === 'BUY' ? sl < entry && entry < tp : tp < entry && entry < sl;
  if (!okSide) return { error: dir === 'BUY' ? 'BUY: harus SL < entry < TP' : 'SELL: harus TP < entry < SL' };
  const dist = Math.abs(entry - sl);
  if (dist / entry < 0.0005) return { error: 'SL terlalu dekat dengan entry (< 0.05%)' };
  // Limit di sisi yang salah dari harga terakhir akan langsung terisi di bursa asli (bukan limit sungguhan).
  const last = num(p.lastPrice);
  if (last > 0) {
    if (dir === 'BUY' && entry > last * 1.0003) return { error: `Limit BUY (${entry}) berada di atas harga sekarang (${last}): harga sudah melewati zona entry. Tunggu harga kembali ke zona.` };
    if (dir === 'SELL' && entry < last * 0.9997) return { error: `Limit SELL (${entry}) berada di bawah harga sekarang (${last}): harga sudah melewati zona entry. Tunggu harga kembali ke zona.` };
  }

  const { leverage, riskPct } = db.account;
  const eq = equity(db), avail = eq - usedMargin(db);
  if (eq <= 0 || avail <= 0) return { error: 'modal/margin tersedia habis' };
  const riskUsd = eq * riskPct / 100;
  const qtyByRisk = riskUsd / dist;
  const qtyByMargin = (avail * leverage) / entry;
  const qty = Math.min(qtyByRisk, qtyByMargin);
  if (!(qty > 0)) return { error: 'ukuran posisi 0' };
  const notional = qty * entry, margin = notional / leverage;
  const liq = dir === 'BUY' ? entry * (1 - (1 / leverage - MMR)) : entry * (1 + (1 / leverage - MMR));
  const warnings = [];
  if (qty < qtyByRisk) warnings.push('Ukuran posisi dibatasi margin/leverage, risiko efektif lebih kecil dari target.');
  if (dir === 'BUY' ? liq > sl : liq < sl) warnings.push('Perkiraan harga likuidasi lebih dekat dari SL: leverage terlalu tinggi untuk jarak SL ini.');

  const order = {
    id: ++db.seq, createdAt: now, symbol: p.symbol, interval: String(p.interval || ''), dir,
    entry, sl, tp, tpName: p.tpName === 'TP2' ? 'TP2' : 'TP1',
    qty, notional, margin, leverage, riskUsd: qty * dist, liq, capped: qty < qtyByRisk, warnings,
    status: 'pending', fill: null, close: null, pnl: null, r: null, fees: null,
    evalFrom: Math.floor(now / MINUTE) * MINUTE, expiresAt: now + EXPIRY_MS,
  };
  db.orders.push(order);
  return { order };
}

function cancelOrder(db, id, now = Date.now()) {
  const o = db.orders.find(x => x.id === id);
  if (!o) return { error: 'order tidak ditemukan' };
  if (o.status !== 'pending') return { error: 'hanya order pending yang bisa dibatalkan' };
  o.status = 'cancelled'; o.close = { time: now, price: null, reason: 'CANCEL' };
  return { order: o };
}

function closeOrder(o, price, reason, time) {
  const sign = o.dir === 'BUY' ? 1 : -1;
  if (reason === 'LIQ') {
    o.pnl = -o.margin; o.fees = null; o.r = -o.margin / o.riskUsd;
  } else {
    const gross = sign * o.qty * (price - o.entry);
    const fees = o.qty * o.entry * MAKER + o.qty * price * (reason === 'TP' ? MAKER : TAKER);
    o.pnl = gross - fees; o.fees = fees; o.r = gross / o.riskUsd;
  }
  o.status = 'closed'; o.close = { time, price, reason };
}

function checkExit(o, c, start, sameCandle) {
  const buy = o.dir === 'BUY';
  const slHit = buy ? c.low <= o.sl : c.high >= o.sl;
  const liqHit = buy ? c.low <= o.liq : c.high >= o.liq;
  const tpHit = !sameCandle && (buy ? c.high >= o.tp : c.low <= o.tp);
  const liqFirst = liqHit && (buy ? o.liq > o.sl : o.liq < o.sl);
  if (liqFirst) return closeOrder(o, o.liq, 'LIQ', start), true;
  if (slHit) {
    const gap = !sameCandle && (buy ? c.open < o.sl : c.open > o.sl);
    const price = gap ? c.open : o.sl;
    return closeOrder(o, price, 'SL', start), true;
  }
  if (tpHit) return closeOrder(o, o.tp, 'TP', start), true;
  return false;
}

// Evaluasi satu order terhadap candle 1m (urut lama -> baru). Mengubah `o` di tempat.
function evaluate(o, candles, now = Date.now()) {
  if (o.status === 'pending' && now >= o.expiresAt) {
    o.status = 'cancelled'; o.close = { time: now, price: null, reason: 'EXPIRED' };
    return;
  }
  for (const c of candles) {
    if (o.status !== 'pending' && o.status !== 'open') break;
    const start = c.time * 1000;
    if (start <= o.evalFrom) continue;
    let sameCandle = false;
    if (o.status === 'pending' && c.low <= o.entry && o.entry <= c.high) {
      o.status = 'open'; o.fill = { time: start, price: o.entry, candleStart: start };
      sameCandle = true;
    } else if (o.status === 'open') {
      sameCandle = start === o.fill.candleStart;
    }
    if (o.status === 'open') checkExit(o, c, start, sameCandle);
    if (start + MINUTE <= now && (o.status === 'pending' || o.status === 'open')) o.evalFrom = start;
  }
}

function setAccount(db, a) {
  const startBalance = num(a.startBalance), leverage = num(a.leverage), riskPct = num(a.riskPct);
  if (!(startBalance > 0)) return { error: 'modal harus > 0' };
  if (!(leverage >= 1 && leverage <= 100)) return { error: 'leverage harus 1 - 100' };
  if (!(riskPct > 0 && riskPct <= 100)) return { error: 'risiko % harus > 0 dan <= 100' };
  db.account = { startBalance, leverage, riskPct };
  return { account: db.account };
}

function summarize(db, now = Date.now()) {
  const cl = closed(db);
  const day0 = new Date(now); day0.setHours(0, 0, 0, 0);
  const wins = cl.filter(o => o.pnl > 0).length;
  const today = cl.filter(o => o.close.time >= day0.getTime()).reduce((s, o) => s + o.pnl, 0);
  const eq = equity(db);
  return {
    account: db.account, equity: eq, usedMargin: usedMargin(db), available: eq - usedMargin(db),
    stats: {
      trades: cl.length, wins, winRate: cl.length ? wins / cl.length : null,
      totalPnl: cl.reduce((s, o) => s + o.pnl, 0), todayPnl: today,
      avgR: cl.length ? cl.reduce((s, o) => s + o.r, 0) / cl.length : null,
    },
    orders: db.orders.slice().reverse(),
  };
}

module.exports = { load, save, createOrder, cancelOrder, evaluate, setAccount, summarize, equity, DEFAULT_DB, MINUTE };

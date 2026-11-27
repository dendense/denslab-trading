'use strict';
// Penyimpanan "meja analisa" untuk harness agent: plan, gambar di chart, alert, journal,
// proposal order (menunggu klik Konfirmasi user), riwayat run agent, dan thread chat.
// Satu file JSON di data/, ditulis atomik. Semua validasi ada di sini supaya tools agent dan UI
// memakai aturan yang sama.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const FILE = process.env.DESK_FILE || path.join(__dirname, '..', 'data', 'desk.json');
const PROPOSAL_TTL = 15 * 60 * 1000; // proposal order kedaluwarsa 15 menit
const LIMITS = { journal: 300, runs: 100, threads: 50, messages: 80, drawings: 200 };

const DEFAULT_DB = () => ({ seq: 0, rev: 0, plans: [], drawings: [], alerts: [], journal: [], proposals: [], runs: [], threads: [] });

function load() {
  try { return { ...DEFAULT_DB(), ...JSON.parse(fs.readFileSync(FILE, 'utf8')) }; } catch (e) { return DEFAULT_DB(); }
}
function save(db) {
  db.rev = (db.rev || 0) + 1;
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db));
  fs.renameSync(tmp, FILE);
  return db;
}
const nextId = db => ++db.seq;

// ===== Validasi =====
const SYMBOL_RE = /^[A-Za-z0-9._#-]{2,24}$/;
const SOURCES = new Set(['bybit', 'mt5']);
const num = v => (v === null || v === undefined || v === '' ? null : Number(v));
const isPos = v => Number.isFinite(v) && v > 0;
const text = (v, max = 300) => (v == null ? '' : String(v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max));
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function checkSymbol(o) {
  if (!SYMBOL_RE.test(String(o.symbol || ''))) return 'symbol tidak valid';
  if (o.source && !SOURCES.has(o.source)) return 'source harus bybit atau mt5';
  return null;
}

// ===== Plan =====
// Plan = skenario: zona entry, SL, TP, dan syarat invalidasi. Sell: SL di atas zona, TP di bawah. Buy sebaliknya.
function createPlan(db, a) {
  const err = checkSymbol(a); if (err) return { error: err };
  const side = a.side === 'buy' || a.side === 'sell' ? a.side : null;
  if (!side) return { error: 'side harus buy atau sell' };
  let lo = num(a.entryFrom), hi = num(a.entryTo ?? a.entryFrom);
  const sl = num(a.sl), tp1 = num(a.tp1), tp2 = num(a.tp2), inval = num(a.invalidation);
  if (![lo, hi, sl, tp1].every(isPos)) return { error: 'entryFrom, sl, dan tp1 wajib angka > 0' };
  if (tp2 != null && !isPos(tp2)) return { error: 'tp2 tidak valid' };
  if (inval != null && !isPos(inval)) return { error: 'invalidation tidak valid' };
  if (lo > hi) [lo, hi] = [hi, lo];
  if (side === 'sell' && !(sl > hi && tp1 < lo)) return { error: 'plan sell: SL harus di atas zona entry dan TP di bawahnya' };
  if (side === 'buy' && !(sl < lo && tp1 > hi)) return { error: 'plan buy: SL harus di bawah zona entry dan TP di atasnya' };
  if (tp2 != null && (side === 'sell' ? tp2 >= tp1 : tp2 <= tp1)) return { error: 'tp2 harus lebih jauh dari tp1' };
  const mid = (lo + hi) / 2;
  const plan = {
    id: nextId(db), symbol: a.symbol, source: a.source || 'bybit', interval: text(a.interval, 8) || null, side,
    entryFrom: lo, entryTo: hi, sl, tp1, tp2, invalidation: inval,
    trigger: text(a.trigger, 200), invalidationNote: text(a.invalidationNote, 200), note: text(a.note, 600),
    rr: Math.abs(tp1 - mid) / Math.abs(mid - sl), auto: a.auto !== false, status: 'active', createdAt: Date.now(), updatedAt: Date.now(),
  };
  db.plans.push(plan);
  return { plan };
}
const PLAN_STATUS = new Set(['active', 'triggered', 'invalid', 'done', 'cancelled']);
// Ikut/tidak ikut auto trading demo (hanya relevan untuk plan MT5).
function setPlanAuto(db, id, auto) {
  const p = db.plans.find(x => x.id === Number(id));
  if (!p) return { error: `plan #${id} tidak ada` };
  p.auto = auto === true; p.autoRetryAt = 0; p.updatedAt = Date.now();
  return { plan: p };
}
function setPlanStatus(db, id, status, note) {
  const p = db.plans.find(x => x.id === Number(id));
  if (!p) return { error: `plan #${id} tidak ada` };
  if (!PLAN_STATUS.has(status)) return { error: 'status: active|triggered|invalid|done|cancelled' };
  p.status = status; p.updatedAt = Date.now();
  if (note) p.statusNote = text(note, 300);
  return { plan: p };
}

// ===== Gambar di chart =====
// hline: garis harga. zone: area antara price dan price2. trend: garis/panah dari (time,price) ke (time2,price2).
// label: teks di (time,price). Waktu dalam detik UTC (unix).
// hline: garis harga. vline: garis waktu. zone: area harga price..price2 selebar chart.
// trend: garis/panah (time,price) → (time2,price2). rect: kotak antara dua titik.
// fib: retracement dari titik 1 (level 1) ke titik 2 (level 0). label: teks di (time,price).
// Waktu dalam detik UTC (unix). by: 'agent' atau 'user' (gambar manual dari rail tools).
const KINDS = new Set(['hline', 'vline', 'zone', 'trend', 'rect', 'fib', 'label']);
const NEEDS = {
  hline: ['price'], vline: ['time'], zone: ['price', 'price2'], label: ['price', 'time'],
  trend: ['price', 'price2', 'time', 'time2'], rect: ['price', 'price2', 'time', 'time2'], fib: ['price', 'price2', 'time', 'time2'],
};
function addDrawing(db, a) {
  const err = checkSymbol(a); if (err) return { error: err };
  if (!KINDS.has(a.kind)) return { error: `kind: ${[...KINDS].join('|')}` };
  const d = { id: nextId(db), symbol: a.symbol, kind: a.kind, text: text(a.text, 80), by: a.by === 'user' ? 'user' : 'agent', createdAt: Date.now() };
  d.color = COLOR_RE.test(a.color || '') ? a.color : null;
  for (const k of NEEDS[a.kind]) {
    d[k] = num(a[k]);
    if (!isPos(d[k])) return { error: `${a.kind} butuh ${k}${k.startsWith('time') ? ' (unix detik)' : ''} > 0` };
  }
  if (d.time2 != null) {
    if (d.time2 === d.time) return { error: `${a.kind} butuh time2 berbeda dari time` };
    if (d.time2 < d.time) {
      // Digambar dari kanan ke kiri: trend menukar kedua titik; rect/fib cukup menukar waktu
      // (arah harga fib tetap: level 1 di titik awal, level 0 di titik akhir).
      if (a.kind === 'trend') [d.time, d.time2, d.price, d.price2] = [d.time2, d.time, d.price2, d.price];
      else [d.time, d.time2] = [d.time2, d.time];
    }
  }
  if (d.price2 != null && d.price2 === d.price && a.kind !== 'trend') return { error: `${a.kind} butuh price2 berbeda dari price` };
  if (a.kind === 'trend') d.arrow = a.arrow === true;
  if (a.dashed) d.dashed = true;
  db.drawings.push(d);
  if (db.drawings.length > LIMITS.drawings) db.drawings.splice(0, db.drawings.length - LIMITS.drawings);
  return { drawing: d };
}
function clearDrawings(db, symbol, ids) {
  const before = db.drawings.length;
  const set = Array.isArray(ids) && ids.length ? new Set(ids.map(Number)) : null;
  db.drawings = db.drawings.filter(d => !(d.symbol === symbol && (!set || set.has(d.id))));
  return { removed: before - db.drawings.length };
}

// ===== Alert harga =====
function createAlert(db, a) {
  const err = checkSymbol(a); if (err) return { error: err };
  const price = num(a.price);
  if (!isPos(price)) return { error: 'price wajib angka > 0' };
  if (a.cond !== 'above' && a.cond !== 'below') return { error: 'cond: above|below' };
  const al = { id: nextId(db), symbol: a.symbol, source: a.source || 'bybit', price, cond: a.cond, note: text(a.note, 200), status: 'active', createdAt: Date.now() };
  db.alerts.push(al);
  return { alert: al };
}
function cancelAlert(db, id) {
  const al = db.alerts.find(x => x.id === Number(id));
  if (!al) return { error: `alert #${id} tidak ada` };
  al.status = 'cancelled';
  return { alert: al };
}
// Dipanggil server dengan harga terakhir per simbol. Mengembalikan alert yang baru terpicu.
function evaluateAlerts(db, prices, now = Date.now()) {
  const fired = [];
  for (const al of db.alerts) {
    if (al.status !== 'active') continue;
    const p = prices[`${al.source}:${al.symbol}`];
    if (!Number.isFinite(p)) continue;
    if ((al.cond === 'above' && p >= al.price) || (al.cond === 'below' && p <= al.price)) {
      al.status = 'triggered'; al.triggeredAt = now; al.triggeredPrice = p; fired.push(al);
    }
  }
  return fired;
}

// ===== Journal =====
function addJournal(db, a) {
  const t = text(a.text, 2000);
  if (!t) return { error: 'text wajib diisi' };
  const j = { id: nextId(db), symbol: a.symbol && SYMBOL_RE.test(a.symbol) ? a.symbol : null, text: t, by: ['user', 'auto'].includes(a.by) ? a.by : 'agent', at: Date.now() };
  db.journal.push(j);
  if (db.journal.length > LIMITS.journal) db.journal.splice(0, db.journal.length - LIMITS.journal);
  return { entry: j };
}

// ===== Proposal order =====
// Agent hanya bisa MEMBUAT proposal. Order dikirim hanya setelah user klik Konfirmasi di UI,
// yang mengirim token acak milik proposal. Token tidak pernah ikut ke hasil tool agent.
function proposeOrder(db, a, now = Date.now()) {
  const err = checkSymbol(a); if (err) return { error: err };
  if (a.side !== 'buy' && a.side !== 'sell') return { error: 'side harus buy atau sell' };
  const type = a.type || 'market';
  if (!['market', 'limit', 'stop'].includes(type)) return { error: 'type: market|limit|stop' };
  const volume = num(a.volume), price = num(a.price), sl = num(a.sl), tp = num(a.tp), ref = num(a.refPrice);
  if (!isPos(volume) || volume > 100) return { error: 'volume (lot) wajib > 0 dan <= 100' };
  if (!isPos(sl)) return { error: 'SL wajib diisi: proposal tanpa stop loss ditolak' };
  if (tp != null && !isPos(tp)) return { error: 'tp tidak valid' };
  if (type !== 'market' && !isPos(price)) return { error: `${type} butuh price` };
  const at = type === 'market' ? ref : price;
  if (isPos(at)) {
    if (a.side === 'buy' && !(sl < at && (tp == null || tp > at))) return { error: 'buy: SL di bawah harga, TP di atas' };
    if (a.side === 'sell' && !(sl > at && (tp == null || tp < at))) return { error: 'sell: SL di atas harga, TP di bawah' };
  }
  const pr = {
    id: nextId(db), symbol: a.symbol, source: a.source || 'mt5', side: a.side, type, volume,
    price: type === 'market' ? null : price, refPrice: isPos(ref) ? ref : null, sl, tp,
    planId: num(a.planId), reason: text(a.reason, 600), status: 'pending',
    token: crypto.randomBytes(16).toString('hex'), createdAt: now, expiresAt: now + PROPOSAL_TTL,
  };
  db.proposals.push(pr);
  return { proposal: pr };
}
function expireProposals(db, now = Date.now()) {
  let n = 0;
  for (const p of db.proposals) if (p.status === 'pending' && now > p.expiresAt) { p.status = 'expired'; n++; }
  return n;
}
function decideProposal(db, id, token, decision, now = Date.now()) {
  const p = db.proposals.find(x => x.id === Number(id));
  if (!p) return { error: `proposal #${id} tidak ada` };
  expireProposals(db, now);
  if (p.status !== 'pending') return { error: `proposal #${id} sudah ${p.status}` };
  if (typeof token !== 'string' || !p.token || !crypto.timingSafeEqual(Buffer.from(token.padEnd(32).slice(0, 32)), Buffer.from(p.token))) return { error: 'token konfirmasi salah' };
  if (decision !== 'confirm' && decision !== 'reject') return { error: 'decision: confirm|reject' };
  p.status = decision === 'confirm' ? 'confirmed' : 'rejected';
  p.decidedAt = now;
  return { proposal: p };
}
const stripToken = p => { const { token, ...rest } = p; return rest; };

// ===== Run agent & thread chat =====
function addRun(db, r) {
  db.runs.push({ id: nextId(db), ...r });
  if (db.runs.length > LIMITS.runs) db.runs.splice(0, db.runs.length - LIMITS.runs);
}
function getThread(db, id) { return db.threads.find(t => t.id === Number(id)) || null; }
function createThread(db, title) {
  const t = { id: nextId(db), title: text(title, 60) || 'Analisa baru', sessionId: null, messages: [], createdAt: Date.now(), updatedAt: Date.now() };
  db.threads.push(t);
  if (db.threads.length > LIMITS.threads) db.threads.splice(0, db.threads.length - LIMITS.threads);
  return t;
}
function pushMessage(t, m) {
  t.messages.push({ at: Date.now(), ...m });
  if (t.messages.length > LIMITS.messages) t.messages.splice(0, t.messages.length - LIMITS.messages);
  t.updatedAt = Date.now();
}

module.exports = {
  FILE, PROPOSAL_TTL, DEFAULT_DB, load, save, SYMBOL_RE,
  createPlan, setPlanStatus, setPlanAuto, addDrawing, clearDrawings, createAlert, cancelAlert, evaluateAlerts,
  addJournal, proposeOrder, expireProposals, decideProposal, stripToken,
  addRun, getThread, createThread, pushMessage,
};

'use strict';
// Auto trader KHUSUS AKUN DEMO: mengeksekusi plan di meja analisa saat harga masuk zona entry.
// - Hanya berjalan bila MT5 melaporkan akun aktif bertipe demo. Dicek di setiap tick dan lagi
//   tepat sebelum order dikirim. Akun real/lainnya = jeda, tidak pernah mengirim order.
// - Plan yang ikut: status active, sumber mt5, dan plan.auto !== false.
// - Masuk: market order arah plan, SL dari plan, TP = TP1, lot dari risiko % equity (kalkulator MT5).
// - Plan dibatalkan otomatis bila invalidasi, SL, atau TP1 tersentuh sebelum entry (tidak mengejar harga).
// - Pengaman: maks posisi terbuka, satu posisi per simbol, batas rugi harian (equity, hari WIB).
const desk = require('./desk');

const DEFAULT_CONFIG = { enabled: false, riskPct: 1, maxPositions: 2, maxDailyLossPct: 3 };
const LIMITS = { riskPct: [0.1, 5], maxPositions: [1, 10], maxDailyLossPct: [0.5, 20] };
const RETRY_MS = 5 * 60 * 1000;

function getState(db) {
  db.auto = db.auto || {};
  db.auto.config = { ...DEFAULT_CONFIG, ...(db.auto.config || {}) };
  db.auto.log = db.auto.log || [];
  return db.auto;
}

function setConfig(db, input) {
  const st = getState(db), c = { ...st.config };
  if ('enabled' in input) c.enabled = input.enabled === true;
  for (const k of Object.keys(LIMITS)) {
    if (input[k] === undefined) continue;
    const v = Number(input[k]), [lo, hi] = LIMITS[k];
    if (!Number.isFinite(v) || v < lo || v > hi) return { error: `${k} harus ${lo}–${hi}` };
    c[k] = k === 'maxPositions' ? Math.round(v) : v;
  }
  st.config = c;
  if (!c.enabled) setStatus(st, 'off', 'Auto trading mati');
  return { config: c };
}

function setStatus(st, state, text) { st.status = { state, text, at: Date.now() }; }
function log(st, entry) {
  st.log.push({ at: Date.now(), ...entry });
  if (st.log.length > 200) st.log.splice(0, st.log.length - 200);
}
const wibDay = (ms = Date.now()) => new Date(ms + 7 * 3600e3).toISOString().slice(0, 10);

// Keputusan murni untuk satu plan dan quote saat ini.
function decide(p, q) {
  const { bid, ask } = q;
  if (!(bid > 0 && ask > 0)) return { action: 'wait', reason: 'quote tidak valid' };
  const sell = p.side === 'sell';
  if (p.invalidation && (sell ? bid >= p.invalidation : bid <= p.invalidation)) return { action: 'invalid', reason: 'harga invalidasi tersentuh sebelum entry' };
  if (sell ? ask >= p.sl : bid <= p.sl) return { action: 'invalid', reason: 'SL tersentuh sebelum entry' };
  if (sell ? ask <= p.tp1 : bid >= p.tp1) return { action: 'invalid', reason: 'TP1 tersentuh sebelum entry' };
  const px = sell ? bid : ask;
  if (px >= p.entryFrom && px <= p.entryTo) return { action: 'enter', price: px };
  return { action: 'wait' };
}

// Lot dibulatkan ke bawah sesuai step; null bila di bawah lot minimum (risiko tidak muat).
function sizeLots(riskAmount, lossPerLot, spec) {
  if (!(riskAmount > 0 && lossPerLot > 0)) return null;
  const dec = Math.max(0, (String(spec.step).split('.')[1] || '').length);
  const lots = Math.floor(riskAmount / lossPerLot / spec.step + 1e-9) * spec.step;
  const v = +Math.min(lots, spec.max).toFixed(dec);
  return v >= spec.min ? v : null;
}

const isDemo = a => String(a && a.type).toLowerCase() === 'demo';

let busy = false;
// deps: { mt5 } — dipanggil server tiap 10 detik.
async function tick({ mt5 }) {
  if (busy) return;
  busy = true;
  try { await runTick(mt5); } finally { busy = false; }
}

async function runTick(mt5) {
  const cfg = getState(desk.load()).config;
  if (!cfg.enabled) return;
  const commit = fn => { const db = desk.load(); const st = getState(db); fn(st, db); desk.save(db); };

  const status = await mt5.status();
  if (!status.connected) return commit(st => setStatus(st, 'paused', `Jeda: MT5 tidak terhubung (${status.error || '-'})`));
  let acc;
  try { acc = await mt5.account(); } catch (e) { return commit(st => setStatus(st, 'paused', 'Jeda: info akun gagal dibaca')); }
  if (!isDemo(acc)) return commit(st => setStatus(st, 'paused', `Jeda: akun aktif bukan demo (${acc.type || '?'} · ${acc.server || '?'}). Auto trading hanya untuk demo.`));

  // Batas rugi harian: equity dibanding equity awal hari (WIB) untuk akun ini.
  const day = wibDay(), acctKey = `${acc.login}@${acc.server}`;
  let halted = null;
  commit(st => {
    if (st.dayKey !== day || st.dayAcct !== acctKey) { st.dayKey = day; st.dayAcct = acctKey; st.dayStartEquity = +acc.equity; }
    const floor = st.dayStartEquity * (1 - cfg.maxDailyLossPct / 100);
    if (+acc.equity <= floor) halted = `Berhenti hari ini: equity ${acc.equity} ≤ batas rugi harian ${floor.toFixed(2)} (${cfg.maxDailyLossPct}%)`;
    st.account = { login: acc.login, server: acc.server, type: acc.type };
  });
  if (halted) return commit(st => setStatus(st, 'halted', halted));

  const now = Date.now();
  const plans = desk.load().plans.filter(p => p.status === 'active' && p.source === 'mt5' && p.auto !== false && !(p.autoRetryAt > now));
  if (!plans.length) return commit(st => setStatus(st, 'running', `Aktif di demo ${acc.server}: menunggu plan MT5`));

  const { positions } = await mt5.positions();
  let open = positions.length;
  const openSyms = new Set(positions.map(x => x.symbol));
  const notes = [];
  for (const p of plans) {
    let q;
    try { q = await mt5.ticker(p.symbol); } catch (e) { notes.push(`#${p.id}: ${e.message}`); continue; }
    const d = decide(p, q);
    if (d.action === 'invalid') {
      commit((st, db) => { const x = db.plans.find(y => y.id === p.id); if (x && x.status === 'active') { x.status = 'invalid'; x.statusNote = `auto: ${d.reason}`; x.updatedAt = Date.now(); } log(st, { planId: p.id, symbol: p.symbol, event: 'invalid', text: d.reason }); });
      continue;
    }
    if (d.action !== 'enter') continue;
    if (openSyms.has(p.symbol)) { notes.push(`#${p.id}: sudah ada posisi ${p.symbol}`); continue; }
    if (open >= cfg.maxPositions) { notes.push(`#${p.id}: maks ${cfg.maxPositions} posisi tercapai`); continue; }

    // Ukuran lot dari risiko % equity.
    let volume = null, sizeErr = null;
    try {
      const [loss, spec] = await Promise.all([mt5.lossPerLot(p.symbol, p.side, d.price, p.sl), mt5.volumeSpec(p.symbol)]);
      volume = sizeLots(+acc.equity * cfg.riskPct / 100, loss, spec);
      if (!volume) sizeErr = `risiko ${cfg.riskPct}% dari equity ${acc.equity} terlalu kecil untuk lot minimum ${spec.min} (rugi ${loss.toFixed(2)}/lot sampai SL)`;
    } catch (e) { sizeErr = 'hitung lot gagal: ' + e.message; }
    if (sizeErr) {
      commit((st, db) => { const x = db.plans.find(y => y.id === p.id); if (x) x.autoRetryAt = Date.now() + RETRY_MS; log(st, { planId: p.id, symbol: p.symbol, event: 'skip', text: sizeErr }); });
      continue;
    }

    // Cek ulang akun demo tepat sebelum kirim.
    let fresh;
    try { fresh = await mt5.account(); } catch (e) { fresh = null; }
    if (!isDemo(fresh) || `${fresh.login}@${fresh.server}` !== acctKey) { notes.push('akun berubah sebelum kirim; dibatalkan'); break; }

    const order = { id: p.id, symbol: p.symbol, side: p.side, type: 'market', volume, sl: p.sl, tp: p.tp1 };
    try {
      const res = await mt5.sendOrder(order, `dl auto plan#${p.id}`);
      open++; openSyms.add(p.symbol);
      commit((st, db) => {
        const x = db.plans.find(y => y.id === p.id);
        if (x) { x.status = 'triggered'; x.statusNote = `auto demo: ${p.side} ${volume} lot @~${d.price}`; x.exec = { at: Date.now(), volume, price: d.price, result: res.slice(0, 300) }; x.updatedAt = Date.now(); }
        log(st, { planId: p.id, symbol: p.symbol, event: 'order', side: p.side, volume, price: d.price, sl: p.sl, tp: p.tp1, text: res.slice(0, 300) });
        desk.addJournal(db, { symbol: p.symbol, text: `Auto demo: plan #${p.id} ${p.side.toUpperCase()} ${volume} lot di ~${d.price}, SL ${p.sl}, TP ${p.tp1}.`, by: 'auto' });
      });
    } catch (e) {
      commit((st, db) => { const x = db.plans.find(y => y.id === p.id); if (x) x.autoRetryAt = Date.now() + RETRY_MS; log(st, { planId: p.id, symbol: p.symbol, event: 'error', text: String(e.message).slice(0, 300) }); });
    }
  }
  commit(st => setStatus(st, 'running', `Aktif di demo ${acc.server}: ${plans.length} plan dipantau, ${open} posisi${notes.length ? ' · ' + notes.slice(0, 2).join(' · ') : ''}`));
}

module.exports = { DEFAULT_CONFIG, LIMITS, getState, setConfig, decide, sizeLots, isDemo, tick };

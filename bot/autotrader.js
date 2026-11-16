'use strict';
// Auto-trader Bybit futures (USDT perpetual) berbasis BBMA OA + compounding bertier.
//
// Perintah:
//   node bot/autotrader.js run    [--mode paper|demo|live]   jalankan bot (bawaan: paper)
//   node bot/autotrader.js status [--mode ...]               ringkasan equity, tier, posisi, trade terakhir
//   node bot/autotrader.js halt   [--mode ...] "alasan"      hentikan pembukaan trade baru
//   node bot/autotrader.js resume [--mode ...]               lepas halt / jeda
//   Tambahkan --engine portfolio (atau "engine" di config) untuk mode portofolio Donchian 4H multi-posisi.
//   Mode portofolio saat ini HANYA untuk paper.
//
// Mode:
//   paper  simulasi lokal dengan harga asli, tanpa API key, tanpa uang.
//   demo   akun Demo Trading Bybit (uang virtual), butuh BYBIT_DEMO_API_KEY/SECRET di .env.
//   live   UANG ASLI. Butuh BYBIT_API_KEY/SECRET dan BOT_LIVE_CONFIRM=SAYA-PAHAM-RISIKO di .env.
//
// Bot hanya memakai porsi modal yang dialokasikan: initialCapital + total profit/rugi yang sudah
// direalisasikan bot, dibatasi saldo dompet. Saldo lain di akun tidak disentuh untuk ukuran posisi.
const fs = require('fs');
const path = require('path');
const { createClient } = require('../lib/bybit');
const { evaluateSignal } = require('../lib/strategy');
const risk = require('../lib/risk');
const sim = require('../lib/sim');
const { stepPortfolio } = require('../lib/pfstep');

const ROOT = path.join(__dirname, '..');
try { process.loadEnvFile(path.join(ROOT, '.env')); } catch (e) { /* .env opsional untuk mode paper */ }

const argv = process.argv.slice(2);
const cmd = argv[0] || 'status';
const mi = argv.indexOf('--mode');
const MODE = mi >= 0 ? argv[mi + 1] : (process.env.BOT_MODE || 'paper');
if (!['paper', 'demo', 'live'].includes(MODE)) { console.error('mode harus paper, demo, atau live'); process.exit(1); }

const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'));
const ei = argv.indexOf('--engine');
const ENGINE = ei >= 0 ? argv[ei + 1] : (cfg.engine || 'bbma');
if (!['bbma', 'portfolio'].includes(ENGINE)) { console.error('engine harus bbma atau portfolio'); process.exit(1); }
if (ENGINE === 'portfolio' && MODE !== 'paper') { console.error('Engine portfolio baru tersedia untuk mode paper.'); process.exit(1); }
// --interval 5|15 dan --symbols A,B (khusus bbma) menimpa config; state/log terpisah per TF agar bisa jalan paralel.
const optArg = name => { const i = argv.indexOf('--' + name); return i >= 0 ? argv[i + 1] : null; };
const IV = optArg('interval'), SYMS = optArg('symbols');
if (ENGINE === 'bbma' && IV) {
  const { HTF } = require('../lib/bbma');
  if (!HTF[IV] || !/^\d+$/.test(IV)) { console.error('interval tidak valid (contoh: 5 atau 15)'); process.exit(1); }
  cfg.strategy.interval = IV; cfg.strategy.htfInterval = HTF[IV];
}
if (ENGINE === 'bbma' && SYMS) cfg.symbols = SYMS.split(',').map(s => s.trim().toUpperCase()).filter(Boolean);
const TAG = ENGINE === 'portfolio' ? `${MODE}-portfolio` : (IV ? `${MODE}-bbma${IV}` : MODE);
const S = cfg.strategy, Z = cfg.sizing || {};
const FEE = Z.takerFee ?? 0.00055;
const DIR = path.join(ROOT, 'data', 'bot');
const STATE_FILE = path.join(DIR, `state-${TAG}.json`);
const TRADES_FILE = path.join(DIR, `trades-${TAG}.jsonl`);
const LOG_FILE = path.join(DIR, `events-${TAG}.log`);
const PUBLIC_URL = process.env.BYBIT_BASE_URL || 'https://api.bybit.nl';

// ---------- penyimpanan ----------
function loadState() {
  try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch (e) {
    return { mode: MODE, tier: 0, realized: 0, position: null, paper: { position: null }, lastBar: 0, createdAt: Date.now() };
  }
}
function saveState(st) {
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(STATE_FILE + '.tmp', JSON.stringify(st, null, 1));
  fs.renameSync(STATE_FILE + '.tmp', STATE_FILE);
}
function log(msg) {
  const line = `${new Date().toISOString()} [${TAG}] ${msg}`;
  console.log(line);
  fs.mkdirSync(DIR, { recursive: true });
  fs.appendFileSync(LOG_FILE, line + '\n');
}
function recordTrade(t) { fs.mkdirSync(DIR, { recursive: true }); fs.appendFileSync(TRADES_FILE, JSON.stringify(t) + '\n'); }
function readTrades() {
  try { return fs.readFileSync(TRADES_FILE, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse); } catch (e) { return []; }
}

// ---------- adaptor bursa ----------
const market = createClient({ baseUrl: PUBLIC_URL, publicUrl: PUBLIC_URL });

function bybitExchange() {
  const demo = MODE === 'demo';
  const c = createClient({
    baseUrl: demo ? 'https://api-demo.bybit.com' : (process.env.BYBIT_PRIVATE_URL || 'https://api.bybit.com'),
    publicUrl: PUBLIC_URL,
    apiKey: demo ? process.env.BYBIT_DEMO_API_KEY : process.env.BYBIT_API_KEY,
    apiSecret: demo ? process.env.BYBIT_DEMO_API_SECRET : process.env.BYBIT_API_SECRET,
  });
  return {
    wallet: () => c.equityUSDT(),
    positions: () => c.positions(),
    async open(sig, size, inst) {
      await c.setLeverage(sig.symbol, size.leverage);
      const linkId = `dl${Date.now().toString(36)}`;
      await c.marketWithTpSl({ symbol: sig.symbol, dir: sig.dir, qty: size.qty, sl: roundTick(sig.sl, inst.tickSize, sig.dir, 'sl'), tp: roundTick(sig.tp, inst.tickSize, sig.dir, 'tp'), linkId });
      // Verifikasi: posisi harus ada dan SL terpasang. Jika SL tidak terpasang, tutup segera.
      await new Promise(r => setTimeout(r, 1500));
      const p = (await c.positions()).find(x => x.symbol === sig.symbol);
      if (!p) throw new Error('order terkirim tapi posisi tidak ditemukan');
      if (!p.sl) { await c.closeMarket(p); throw new Error('SL tidak terpasang di bursa, posisi ditutup demi keamanan'); }
      return { entry: p.entry, qty: p.qty, linkId };
    },
    close: p => c.closeMarket(p),
    async realizedSince(symbol, since) {
      const rows = await c.closedPnl(symbol, since - 60000);
      const mine = rows.filter(r => r.time >= since);
      return mine.length ? { pnl: mine.reduce((a, r) => a + r.pnl, 0), exit: mine[0].exit } : null;
    },
  };
}

function paperExchange(st) {
  return {
    wallet: async () => cfg.initialCapital + st.realized,
    positions: async () => (st.paper.position ? [st.paper.position] : []),
    async open(sig, size) {
      const last = (await market.klines(sig.symbol, '1', 2)).pop();
      const pos = sim.openPosition(sig, size, { open: last.close, time: last.time }, { fee: FEE });
      pos.checkedTo = last.time; // candle 1m ini dianggap candle entry
      st.paper.position = pos;
      return { entry: pos.entry, qty: pos.qty };
    },
    // Majukan simulasi dengan candle 1m yang sudah close sejak pengecekan terakhir.
    async advance() {
      const p = st.paper.position;
      if (!p) return null;
      const ks = await market.klines(p.symbol, '1', 200);
      const closedKs = ks.slice(0, -1).filter(k => k.time >= p.checkedTo);
      for (const k of closedKs) {
        const r = sim.step(p, k, { fee: FEE, entryBar: k.time === p.checkedTo && p.bars === 0 });
        p.checkedTo = k.time + 60;
        if (r) { st.paper.position = null; return r; }
      }
      return null;
    },
    async close(p) {
      const last = (await market.klines(p.symbol, '1', 2)).pop();
      st.paper.position = null;
      return sim.close(p, last.close, 'waktu habis', last.time, FEE);
    },
  };
}

function roundTick(price, tick, dir, kind) {
  // SL dibulatkan menjauh dari entry (sedikit lebih aman), TP dibulatkan mendekat (lebih mudah tersentuh).
  const away = (dir === 'BUY') === (kind === 'sl') ? Math.floor : Math.ceil;
  const dec = String(tick).includes('.') ? String(tick).split('.')[1].length : 0;
  return Number((away(price / tick) * tick).toFixed(dec));
}

// ---------- loop utama ----------
const instCache = new Map();
async function inst(sym) {
  if (!instCache.has(sym)) instCache.set(sym, await market.instrument(sym));
  return instCache.get(sym);
}
const barMs = Number(S.interval) * 60000;

async function tick(st, ex) {
  const now = Date.now();
  const wallet = await ex.wallet();
  const equity = Math.min(wallet, cfg.initialCapital + st.realized); // hanya porsi yang dialokasikan
  const positions = await ex.positions();

  // 1) posisi milik bot: cek apakah sudah tertutup (SL/TP di bursa) atau kena batas waktu
  if (st.position) {
    let result = null;
    if (MODE === 'paper') {
      result = await ex.advance();
    } else if (!positions.find(p => p.symbol === st.position.symbol)) {
      result = await ex.realizedSince(st.position.symbol, st.position.openedAt);
      if (!result) result = { pnl: 0, exit: null, reason: 'tertutup (PnL belum tersedia)' };
    }
    if (!result && now - st.position.openedAt >= S.maxBarsInTrade * barMs) {
      const live = MODE === 'paper' ? st.paper.position : positions.find(p => p.symbol === st.position.symbol);
      if (live) {
        log(`batas waktu ${S.maxBarsInTrade} bar tercapai, tutup ${st.position.symbol}`);
        const r = await ex.close(live);
        result = MODE === 'paper' ? r : null; // live: PnL dibaca di tick berikutnya
      }
    }
    if (result) {
      st.realized += result.pnl;
      risk.recordClose(cfg, st, result.pnl, now);
      const tr = { ...st.position, exit: result.exit, reason: result.reason || 'SL/TP', pnl: result.pnl, closedAt: now, equityAfter: cfg.initialCapital + st.realized };
      recordTrade(tr);
      if (result.pnl < 0 && S.cooldownBarsAfterLoss) {
        st.cooldown = { ...(st.cooldown || {}), [tr.symbol]: now + S.cooldownBarsAfterLoss * barMs };
      }
      log(`TUTUP ${tr.symbol} ${tr.dir} ${tr.reason} PnL ${result.pnl >= 0 ? '+' : ''}${result.pnl.toFixed(3)} | equity bot $${tr.equityAfter.toFixed(2)}`);
      st.position = null;
    }
  }

  const eq = Math.min(wallet, cfg.initialCapital + st.realized);
  const { tier, events } = risk.refreshState(cfg, st, eq, now);
  events.forEach(e => log(e));

  if (st.position || positions.length >= (cfg.guards.maxOpenPositions ?? 1)) return;
  if (MODE !== 'paper' && positions.length) return; // ada posisi manual: bot menunggu

  // 2) hanya evaluasi sekali per candle baru (beri jeda 5 detik agar candle close terupdate)
  const barStart = Math.floor(now / barMs) * barMs;
  if (st.lastBar === barStart || now - barStart < 5000) return;
  st.lastBar = barStart;

  const block = risk.guard(cfg, st, eq, now);
  if (block) {
    if (block.startsWith('KILL')) { st.halted = block; }
    log(`tidak membuka trade: ${block}`);
    return;
  }

  let best = null;
  for (const sym of cfg.symbols) {
    if (st.cooldown && st.cooldown[sym] > now) continue; // jeda setelah rugi di simbol ini
    try {
      const [c, h] = await Promise.all([market.klines(sym, S.interval, 160), market.klines(sym, S.htfInterval, 160)]);
      if (c[c.length - 1].time * 1000 !== barStart) continue; // data belum memuat candle baru
      const ev = evaluateSignal(c, h, c[c.length - 1].close, S);
      if (ev.signal && (!best || ev.signal.rr > best.sig.rr)) best = { sig: { ...ev.signal, symbol: sym }, why: ev.reason };
    } catch (e) { log(`gagal evaluasi ${sym}: ${e.message}`); }
  }
  if (!best) return;

  const I = await inst(best.sig.symbol);
  const size = risk.sizePosition({
    equity: eq, entry: best.sig.entry, sl: best.sig.sl, riskPct: tier.riskPct, maxLeverage: tier.maxLeverage,
    inst: I, fee: FEE, maxRiskOvershoot: Z.maxRiskOvershoot, maxMarginUse: Z.maxMarginUse, mmr: Z.mmr,
  });
  if (!size.ok) { log(`sinyal ${best.sig.symbol} ${best.sig.dir} dilewati: ${size.reason}`); return; }

  const fill = await ex.open(best.sig, size, I);
  st.position = {
    symbol: best.sig.symbol, dir: best.sig.dir, entry: fill.entry, qty: fill.qty, sl: best.sig.sl, tp: best.sig.tp,
    rr: best.sig.rr, leverage: size.leverage, riskUsd: size.riskUsd, tier: tier.index, openedAt: Date.now(), why: best.why,
  };
  st.day.trades++;
  log(`BUKA ${best.sig.symbol} ${best.sig.dir} qty ${fill.qty} @ ${fill.entry} | SL ${best.sig.sl.toFixed(5)} TP ${best.sig.tp.toFixed(5)} | ${size.leverage}x | risiko $${size.riskUsd.toFixed(3)} (T${tier.index} ${tier.riskPct}%) | ${best.why}`);
}

// ---------- engine portofolio (paper) ----------
// Sekali per candle 4H baru: ambil candle semua simbol, lalu jalankan lib/pfstep.js (aturan identik backtest).
async function tickPortfolio(st) {
  const P = cfg.portfolio;
  const pMs = Number(P.interval) * 60000;
  const now = Date.now();
  const barStart = Math.floor(now / pMs) * pMs;
  st.pf = st.pf || { positions: {}, lastBar: 0 };
  if (st.pf.lastBar === barStart || now - barStart < 10000) return;
  const klines = {}, insts = {}, missing = [];
  for (const sym of P.symbols) {
    try {
      const c = await market.klines(sym, P.interval, 200);
      if (c.length && c[c.length - 1].time * 1000 === barStart) klines[sym] = c; else missing.push(sym);
    } catch (e) { missing.push(sym); }
  }
  // Tunggu sampai semua simbol memuat candle baru (maks 3 menit), supaya urutan prioritas sinyal adil.
  if (missing.length && now - barStart < 180000) return;
  if (missing.length) log(`data tidak lengkap, lanjut tanpa: ${missing.join(',')}`);
  for (const sym of Object.keys(klines)) { try { insts[sym] = await inst(sym); } catch (e) { /* sinyal simbol ini dilewati */ } }
  let regimeCandles = null;
  if (P.regime) {
    try { regimeCandles = await market.klines(P.regime.symbol, P.regime.interval, 1000); }
    catch (e) { if (now - barStart < 180000) return; log(`gagal ambil ${P.regime.symbol} untuk filter regime: ${e.message} (entry baru dilewati)`); }
  }
  st.pf.lastBar = barStart;

  const r = stepPortfolio(cfg, st, klines, insts, now, { noEntries: now - barStart > 5 * 60000, regimeCandles });
  for (const c of r.closed) {
    recordTrade({ ...c, symbol: c.sym, reason: c.why, equityAfter: cfg.initialCapital + st.realized });
    log(`TUTUP ${c.sym} ${c.dir > 0 ? 'LONG' : 'SHORT'} ${c.why} @ ${c.exit.toPrecision(6)} PnL ${c.pnl >= 0 ? '+' : ''}${c.pnl.toFixed(3)} (${c.R.toFixed(2)}R)`);
  }
  r.events.forEach(e => log(e));
  for (const o of r.opened) {
    log(`BUKA ${o.sym} ${o.dir > 0 ? 'LONG' : 'SHORT'} qty ${o.qty} @ ${o.entry.toPrecision(6)} | stop ${o.stop.toPrecision(6)} | ${o.lev}x | risiko $${o.riskUsd.toFixed(3)} (T${o.tier})`);
  }
  for (const k of r.skipped) log(`sinyal ${k.sym} dilewati: ${k.reason}`);
  if (r.block && !r.opened.length && !r.skipped.length) log(`tidak membuka trade: ${r.block}`);
  const eq = cfg.initialCapital + st.realized;
  const rg = r.regime ? ` | regime ${P.regime.symbol} ${r.regime.ok ? 'NAIK' : 'TURUN'}${r.regime.close ? ` (${r.regime.close} vs EMA${P.regime.ema} ${r.regime.ema.toFixed(1)})` : ''}` : '';
  log(`candle ${new Date(barStart).toISOString().slice(0, 16)}${rg} | equity bot $${eq.toFixed(2)} | posisi ${Object.keys(st.pf.positions).length}/${P.maxPositions}`);
}

async function run() {
  if (MODE === 'live') {
    if (process.env.BOT_LIVE_CONFIRM !== 'SAYA-PAHAM-RISIKO') {
      console.error('Mode live butuh BOT_LIVE_CONFIRM=SAYA-PAHAM-RISIKO di .env. Jalankan paper/demo dulu.');
      process.exit(1);
    }
    console.log(`\n*** MODE LIVE: UANG ASLI. Modal teralokasi $${cfg.initialCapital}. Mulai dalam 10 detik, Ctrl+C untuk batal. ***\n`);
    await new Promise(r => setTimeout(r, 10000));
  }
  const st = loadState();
  const ex = ENGINE === 'portfolio' ? null : (MODE === 'paper' ? paperExchange(st) : bybitExchange());
  if (ENGINE === 'portfolio') {
    const P = cfg.portfolio;
    log(`bot portofolio mulai | ${P.strategy} ${JSON.stringify(P.params)} TF ${P.interval}${P.regime ? ` | filter ${P.regime.symbol} > EMA${P.regime.ema} (${P.regime.interval})` : ''} | ${P.symbols.length} simbol | ${P.maxPositions} slot, risiko ${P.riskPct}%/posisi (total maks ${P.maxTotalRiskPct}%) | equity bot $${(cfg.initialCapital + st.realized).toFixed(2)}`);
  } else log(`bot mulai | simbol ${cfg.symbols.join(',')} | TF ${S.interval}m/HTF ${S.htfInterval} | equity bot $${(cfg.initialCapital + st.realized).toFixed(2)}`);
  let stopping = false;
  process.on('SIGINT', () => { stopping = true; log('berhenti (Ctrl+C). SL/TP posisi terbuka tetap aktif di bursa.'); saveState(st); process.exit(0); });
  let errors = 0;
  while (!stopping) {
    try {
      const disk = loadState(); // izinkan halt/resume dari proses lain
      st.halted = disk.halted; st.pauseUntil = disk.pauseUntil; st.pauseReason = disk.pauseReason;
      if (ENGINE === 'portfolio') await tickPortfolio(st); else await tick(st, ex);
      errors = 0;
    } catch (e) {
      errors++;
      log(`error: ${e.message}`);
      if (errors >= 10) { st.halted = `10 error beruntun: ${e.message}`; log('bot di-halt karena error beruntun'); }
    }
    saveState(st);
    await new Promise(r => setTimeout(r, (cfg.pollSeconds || 20) * 1000));
  }
}

function status() {
  const st = loadState();
  const trades = readTrades();
  const eq = cfg.initialCapital + st.realized;
  const tier = (cfg.tiers || risk.DEFAULT_TIERS)[st.tier || 0];
  const wins = trades.filter(t => t.pnl > 0).length;
  console.log(`Mode ${MODE}${ENGINE === 'portfolio' ? ' (portofolio)' : ''} | equity bot $${eq.toFixed(2)} (${((eq / cfg.initialCapital - 1) * 100).toFixed(1)}%) | puncak $${(st.peakEquity || eq).toFixed(2)}`);
  const rp = ENGINE === 'portfolio' ? `${require('../lib/portfolio').pfRiskPct(cfg, tier).toFixed(2)}%/posisi (${cfg.portfolio.maxPositions} slot)` : `${tier.riskPct}%/trade`;
  console.log(`Tier ${st.tier || 0}: risk ${rp}, leverage maks ${tier.maxLeverage}x | tier berikut di equity $${((cfg.tiers[(st.tier || 0) + 1] || {}).minMultiple * cfg.initialCapital || NaN).toFixed(2)}`);
  console.log(`Trade ${trades.length} | menang ${wins} | streak rugi ${st.lossStreak || 0}${st.halted ? ' | HALT: ' + st.halted : ''}${st.pauseUntil > Date.now() ? ' | jeda s/d ' + new Date(st.pauseUntil).toISOString() : ''}`);
  for (const [sym, p] of Object.entries((st.pf && st.pf.positions) || {})) {
    console.log(`Posisi: ${sym} ${p.dir > 0 ? 'LONG' : 'SHORT'} qty ${p.qty} @ ${p.entry} stop ${Number(p.stop).toPrecision(6)} (${p.lev}x, risiko $${p.riskUsd.toFixed(3)}) sejak ${new Date(p.openedAt).toISOString().slice(0, 16)}`);
  }
  if (st.position) console.log(`Posisi: ${st.position.symbol} ${st.position.dir} qty ${st.position.qty} @ ${st.position.entry} SL ${st.position.sl} TP ${st.position.tp} (${st.position.leverage}x)`);
  trades.slice(-5).forEach(t => console.log(`  ${new Date(t.closedAt).toISOString().slice(0, 16)} ${t.symbol} ${t.dir} ${t.reason} ${t.pnl >= 0 ? '+' : ''}${t.pnl.toFixed(3)}`));
}

if (cmd === 'run') run();
else if (cmd === 'status') status();
else if (cmd === 'halt') { const st = loadState(); st.halted = argv.filter(a => !a.startsWith('--') && a !== 'halt' && a !== MODE && a !== ENGINE).join(' ') || 'manual'; saveState(st); console.log('halt:', st.halted); }
else if (cmd === 'resume') { const st = loadState(); st.halted = null; st.pauseUntil = 0; saveState(st); console.log('resume'); }
else { console.error('perintah: run | status | halt | resume'); process.exit(1); }

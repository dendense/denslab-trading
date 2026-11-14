'use strict';
// Satu langkah bot portofolio per candle baru (dipakai mode paper). Aturannya sama dengan lib/portfolio.js
// (backtest), hanya dijalankan bar demi bar dengan data terbaru:
//   1) proses candle yang baru close untuk tiap posisi: stop kena? (gap = keluar di open) lalu geser trailing stop
//   2) perbarui tier & cek pengaman
//   3) sinyal dari candle terakhir yang close -> entry di open candle yang sedang berjalan
// Semua fungsi murni: data candle & filter instrumen diberikan pemanggil, state diubah di tempat.
const { STRATEGIES } = require('./research');
const { sizeEntry } = require('./portfolio');
const risk = require('./risk');
const { regimeAt } = require('./regime');

/**
 * @param cfg     bot/config.json
 * @param st      state bot (st.realized, st.tier, st.pf.positions, ...)
 * @param klines  { SYM: candles } — urut lama->baru, elemen terakhir = candle yang sedang berjalan
 * @param insts   { SYM: filter instrumen Bybit }
 * @param now     ms
 * @param opts.regimeCandles  candle acuan filter regime (wajib bila cfg.portfolio.regime diisi)
 * @param opts.noEntries      true = jangan buka posisi baru di langkah ini
 * @returns { opened: [], closed: [], skipped: [], events: [], block, regime }
 */
function stepPortfolio(cfg, st, klines, insts, now, opts = {}) {
  const P = cfg.portfolio;
  const strat = STRATEGIES[P.strategy];
  const fee = (P.paperCost ?? 0.0017) / 2, stopSlip = P.paperStopSlip ?? 0.0005;
  st.pf = st.pf || { positions: {} };
  const out = { opened: [], closed: [], skipped: [], events: [], block: null, regime: null };
  const ctxs = {};
  const ctx = s => (ctxs[s] = ctxs[s] || strat.prepare(klines[s], P.params));

  const close = (s, pos, price, why, t) => {
    const pnl = pos.dir * (price - pos.entry) * pos.qty - fee * (pos.entry + price) * pos.qty;
    st.realized += pnl;
    risk.recordClose(cfg, st, pnl, now);
    delete st.pf.positions[s];
    out.closed.push({ sym: s, dir: pos.dir, entry: pos.entry, exit: price, qty: pos.qty, pnl, R: pnl / pos.riskUsd, why, openedAt: pos.openedAt, closedAt: now, barTime: t, tier: pos.tier, lev: pos.lev });
  };

  // 1) kelola posisi dengan candle yang sudah close dan belum diproses
  for (const [s, pos] of Object.entries(st.pf.positions)) {
    const c = klines[s];
    if (!c) continue; // data simbol ini gagal diambil; diproses di candle berikutnya
    for (let i = 0; i < c.length - 1 && st.pf.positions[s]; i++) {
      const b = c[i];
      if (b.time <= pos.lastBar) continue;
      const entryBar = b.time === pos.entryBar;
      if (!entryBar && pos.exitNext) { close(s, pos, b.open, 'sinyal', b.time); break; }
      const hit = pos.dir > 0 ? b.low <= pos.stop : b.high >= pos.stop;
      if (hit) {
        const gap = pos.dir > 0 ? b.open < pos.stop : b.open > pos.stop;
        close(s, pos, (gap ? b.open : pos.stop) - pos.dir * stopSlip * pos.entry, gap ? 'stop (gap)' : 'stop', b.time);
        break;
      }
      if (strat.trail) pos.stop = strat.trail(ctx(s), i, pos);
      if (strat.exit && strat.exit(ctx(s), i, pos)) pos.exitNext = true;
      pos.lastBar = b.time;
    }
    const p2 = st.pf.positions[s];
    if (p2 && p2.exitNext) close(s, p2, c[c.length - 1].open, 'sinyal', c[c.length - 1].time);
  }

  // 2) tier & pengaman
  const equity = cfg.initialCapital + st.realized;
  const { tier, events } = risk.refreshState(cfg, st, equity, now);
  out.events.push(...events);
  const block = risk.guard(cfg, st, equity, now);
  out.block = block;
  if (block && block.startsWith('KILL')) { st.halted = block; return out; }

  // 3) sinyal baru
  const sigs = [];
  for (const [s, c] of Object.entries(klines)) {
    if (st.pf.positions[s] || c.length < 3) continue;
    const i = c.length - 2;
    const sig = strat.entry(ctx(s), i);
    if (!sig || (P.longOnly && sig.dir < 0)) continue;
    sigs.push({ s, dir: sig.dir, stop: sig.stop, strength: Math.abs(c[i].close / sig.stop - 1) });
  }
  if ((P.priority || 'tightStop') === 'tightStop') sigs.sort((a, b) => a.strength - b.strength);
  else if (P.priority === 'wideStop') sigs.sort((a, b) => b.strength - a.strength);

  // filter regime dievaluasi di waktu entry (open candle berjalan), sama seperti backtest
  if (P.regime) {
    const anyKl = Object.values(klines)[0];
    const tEntry = anyKl ? anyKl[anyKl.length - 1].time : Math.floor(now / 1000);
    out.regime = opts.regimeCandles ? regimeAt(opts.regimeCandles, tEntry, P.regime) : { ok: false, missing: true };
  }
  for (const sig of sigs) {
    if (out.regime && !out.regime.ok) {
      out.skipped.push({ sym: sig.s, reason: out.regime.missing ? `data ${P.regime.symbol} untuk filter regime tidak tersedia` : `regime: ${P.regime.symbol} di bawah EMA${P.regime.ema}` });
      continue;
    }
    // opts.noEntries: candle berjalan sudah lama (bot baru dinyalakan) -> harga open sudah basi, tunggu candle berikutnya
    if (opts.noEntries) { out.skipped.push({ sym: sig.s, reason: 'bot mulai di tengah candle, entry ditunda ke candle berikutnya' }); continue; }
    if (block) { out.skipped.push({ sym: sig.s, reason: block }); continue; }
    if (Object.keys(st.pf.positions).length >= P.maxPositions) { out.skipped.push({ sym: sig.s, reason: `slot penuh (${P.maxPositions})` }); continue; }
    if (!insts[sig.s]) { out.skipped.push({ sym: sig.s, reason: 'filter instrumen tidak tersedia' }); continue; }
    const c = klines[sig.s];
    const run = c[c.length - 1];
    const entry = run.open;
    if (sig.dir * (entry - sig.stop) <= 0) { out.skipped.push({ sym: sig.s, reason: 'harga sudah melewati stop' }); continue; }
    const se = sizeEntry(cfg, tier, equity, Object.values(st.pf.positions), entry, sig.stop, insts[sig.s], fee);
    if (!se.ok) { out.skipped.push({ sym: sig.s, reason: se.reason }); continue; }
    const pos = {
      dir: sig.dir, entry, stop: sig.stop, qty: se.size.qty, riskUsd: se.size.riskUsd, margin: se.size.margin, lev: se.size.leverage,
      entryBar: run.time, lastBar: c[c.length - 2].time, openedAt: now, tier: tier.index, exitNext: false,
    };
    st.pf.positions[sig.s] = pos;
    if (st.day) st.day.trades++;
    out.opened.push({ sym: sig.s, ...pos });
  }
  return out;
}

module.exports = { stepPortfolio };

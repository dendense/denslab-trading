'use strict';
// Backtest portofolio multi-simbol untuk strategi di lib/research.js, dalam USDT nyata:
// compounding + tier (lib/risk), ukuran posisi dengan batas qty/notional Bybit, beberapa posisi sekaligus,
// batas total risiko terbuka, dan pengaman harian/kill switch yang sama dengan bot.
const { STRATEGIES } = require('./research');
const risk = require('./risk');
const { regimeAt } = require('./regime');

// Risiko per posisi mode portofolio: portfolio.riskPct (kecil, karena posisi saling berkorelasi) diskalakan
// mengikuti tier. Contoh 0.75% di tier 0 (2%) -> 0.94% di tier 1 (2.5%). Tanpa portfolio.riskPct pakai risk tier apa adanya.
function pfRiskPct(cfg, tier) {
  const P = cfg.portfolio, tiers = cfg.tiers || risk.DEFAULT_TIERS;
  return P.riskPct ? P.riskPct * tier.riskPct / tiers[0].riskPct : tier.riskPct;
}

// Ukuran satu entry baru dengan memperhitungkan posisi yang sudah terbuka (dipakai backtest & bot paper).
// open: array posisi {riskUsd, margin}. Kembalikan {ok, size} atau {ok:false, reason}.
function sizeEntry(cfg, tier, equity, open, entry, stop, inst, fee) {
  const P = cfg.portfolio, z = cfg.sizing || {};
  const openRisk = open.reduce((a, p) => a + p.riskUsd, 0);
  const riskPct = Math.min(pfRiskPct(cfg, tier), Math.max(0, (P.maxTotalRiskPct * equity / 100 - openRisk) / equity * 100));
  if (riskPct <= 0.05) return { ok: false, reason: 'batas total risiko terbuka tercapai' };
  const usedMargin = open.reduce((a, p) => a + p.margin, 0);
  const slotMargin = Math.min(equity / P.maxPositions, equity - usedMargin);
  if (slotMargin <= 0) return { ok: false, reason: 'margin habis' };
  const size = risk.sizePosition({
    equity, marginEquity: slotMargin, entry, sl: stop, riskPct,
    maxLeverage: tier.maxLeverage, inst, fee, maxRiskOvershoot: z.maxRiskOvershoot, maxMarginUse: z.maxMarginUse, mmr: z.mmr,
  });
  return size.ok ? { ok: true, size } : { ok: false, reason: size.reason };
}

/**
 * @param cfg   bot/config.json (initialCapital, tiers, guards, sizing, portfolio)
 * @param data  { SYM: { candles, inst } }
 * @param opts.regimeCandles  candle acuan filter regime (wajib bila cfg.portfolio.regime diisi)
 */
function runPortfolio(cfg, data, opts = {}) {
  const P = cfg.portfolio;
  const st = STRATEGIES[P.strategy];
  const params = P.params;
  const cost = opts.cost ?? 0.0017, stopSlip = opts.stopSlip ?? 0.0005;
  const fee = cost / 2; // per sisi (fee + slippage)
  const syms = Object.keys(data);
  if (P.regime && !opts.regimeCandles) throw new Error(`filter regime aktif: butuh candle ${P.regime.symbol} ${P.regime.interval}`);
  const ctx = {}, idx = {};
  const times = new Set();
  for (const s of syms) {
    ctx[s] = st.prepare(data[s].candles, params);
    idx[s] = new Map(data[s].candles.map((c, i) => [c.time, i]));
    data[s].candles.forEach(c => times.add(c.time));
  }
  const timeline = [...times].sort((a, b) => a - b);
  let seed = opts.seed || 1;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const state = { tier: 0 };
  let equity = cfg.initialCapital, peak = equity, maxDd = 0;
  const open = new Map(); // sym -> pos
  const pending = [];     // sinyal dari close bar sebelumnya, dieksekusi di open bar ini
  const trades = [], skips = {}, events = [];
  const curve = [];

  const closePos = (s, pos, price, why, t) => {
    const gross = pos.dir * (price - pos.entry) * pos.qty;
    const pnl = gross - fee * (pos.entry + price) * pos.qty;
    equity += pnl;
    trades.push({ sym: s, dir: pos.dir, t0: pos.t0, t1: t, entry: pos.entry, exit: price, qty: pos.qty, pnl, R: pnl / pos.riskUsd, riskUsd: pos.riskUsd, why, tier: pos.tier, lev: pos.lev });
    risk.recordClose(cfg, state, pnl, t * 1000);
    open.delete(s);
  };

  for (const t of timeline) {
    const now = t * 1000;
    // 1) eksekusi entry tertunda di open bar ini
    const tier = risk.refreshState(cfg, state, equity, now);
    tier.events.forEach(e => events.push({ t, e }));
    const block = risk.guard(cfg, state, equity, now);
    if (block && block.startsWith('KILL')) { events.push({ t, e: block }); break; }
    for (const sig of pending.splice(0)) {
      if (block || open.has(sig.s) || open.size >= P.maxPositions) continue;
      if (P.regime && !regimeAt(opts.regimeCandles, t, P.regime).ok) { skips['regime: acuan di bawah EMA'] = (skips['regime: acuan di bawah EMA'] || 0) + 1; continue; }
      const i = idx[sig.s].get(t);
      if (i == null) continue;
      const entry = data[sig.s].candles[i].open;
      if (sig.dir * (entry - sig.stop) <= 0) continue;
      const se = sizeEntry(cfg, tier.tier, equity, [...open.values()], entry, sig.stop, data[sig.s].inst, fee);
      if (!se.ok) { const k = sig.s + ': ' + se.reason.split(':')[0]; skips[k] = (skips[k] || 0) + 1; continue; }
      const size = se.size;
      open.set(sig.s, { dir: sig.dir, entry, stop: sig.stop, qty: size.qty, riskUsd: size.riskUsd, margin: size.margin, lev: size.leverage, t0: t, i0: i, tier: tier.tier.index, exitNext: false });
      if (state.day) state.day.trades++;
    }
    // 2) kelola posisi pada bar ini
    for (const [s, pos] of [...open]) {
      const i = idx[s].get(t);
      if (i == null) continue;
      const b = data[s].candles[i];
      const entryBar = pos.i0 === i;
      if (!entryBar && pos.exitNext) { closePos(s, pos, b.open, 'sinyal', t); continue; }
      const hit = pos.dir > 0 ? b.low <= pos.stop : b.high >= pos.stop;
      if (hit) {
        const gap = pos.dir > 0 ? b.open < pos.stop : b.open > pos.stop;
        closePos(s, pos, (gap ? b.open : pos.stop) - pos.dir * stopSlip * pos.entry, gap ? 'stop (gap)' : 'stop', t);
        continue;
      }
      if (st.trail) pos.stop = st.trail(ctx[s], i, pos);
      if (st.exit && st.exit(ctx[s], i, pos)) pos.exitNext = true;
    }
    // 3) sinyal baru dari close bar ini
    for (const s of syms) {
      if (open.has(s)) continue;
      const i = idx[s].get(t);
      if (i == null || i + 1 >= data[s].candles.length) continue;
      const sig = st.entry(ctx[s], i);
      if (sig && !(P.longOnly && sig.dir < 0)) pending.push({ s, dir: sig.dir, stop: sig.stop, strength: Math.abs(data[s].candles[i].close / sig.stop - 1) });
    }
    // jika sinyal lebih banyak dari slot, utamakan stop paling sempit (risiko % kecil -> qty minimum lebih mudah terpenuhi)
    const pr = P.priority || 'tightStop';
    if (pr === 'tightStop') pending.sort((a, b) => a.strength - b.strength);
    else if (pr === 'wideStop') pending.sort((a, b) => b.strength - a.strength);
    else if (pr === 'random') { for (let k = pending.length - 1; k > 0; k--) { const j = Math.floor(rnd() * (k + 1)); [pending[k], pending[j]] = [pending[j], pending[k]]; } }
    // mark-to-market sederhana untuk kurva & drawdown
    let mtm = equity;
    for (const [s, pos] of open) { const i = idx[s].get(t); if (i != null) mtm += pos.dir * (data[s].candles[i].close - pos.entry) * pos.qty; }
    peak = Math.max(peak, mtm); maxDd = Math.max(maxDd, (1 - mtm / peak) * 100);
    curve.push({ t, equity: mtm });
  }
  const R = trades.map(x => x.R), n = R.length;
  const avg = n ? R.reduce((a, b) => a + b, 0) / n : 0;
  return {
    trades, skips, events, curve, finalEquity: equity, maxDdPct: maxDd,
    stats: { trades: n, avgR: avg, win: n ? R.filter(r => r > 0).length / n : 0, returnPct: (equity / cfg.initialCapital - 1) * 100, maxTier: trades.reduce((m, x) => Math.max(m, x.tier), 0) },
  };
}

module.exports = { runPortfolio, sizeEntry, pfRiskPct };

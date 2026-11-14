'use strict';
// Mesin backtest: memutar ulang strategy + risk + sim persis seperti bot live, dengan compounding & tier.
const { evaluateSignal } = require('./strategy');
const risk = require('./risk');
const sim = require('./sim');

const WINDOW = 160; // jumlah candle yang dilihat strategi per evaluasi (cukup untuk BB20, WMA10, ATR14, umur setup 60)

/**
 * @param cfg  isi bot/config.json
 * @param data { [symbol]: { candles, htf, inst } }  candle urut lama->baru
 * @param opts { slip }
 */
function runBacktest(cfg, data, opts = {}) {
  const s = cfg.strategy, z = cfg.sizing || {};
  const fee = z.takerFee ?? 0.00055, slip = opts.slip ?? 0.0002;
  const symbols = Object.keys(data);
  const idx = {}, htfPtr = {};
  const times = new Set();
  for (const sym of symbols) {
    idx[sym] = new Map(data[sym].candles.map((c, i) => [c.time, i]));
    htfPtr[sym] = 0;
    data[sym].candles.forEach(c => times.add(c.time));
  }
  const timeline = [...times].sort((a, b) => a - b);

  const state = { tier: 0 };
  let equity = cfg.initialCapital;
  let pos = null;
  const trades = [], events = [], skips = {};
  const cooldown = {}; // simbol -> waktu (detik) sampai boleh entry lagi setelah rugi
  const cdSec = (s.cooldownBarsAfterLoss || 0) * (Number(s.interval) || 15) * 60;
  const finish = (r, t) => {
    equity += r.pnl;
    trades.push({ ...pos, ...r, equityAfter: equity });
    risk.recordClose(cfg, state, r.pnl, t * 1000);
    if (r.pnl < 0 && cdSec) cooldown[pos.symbol] = r.closeTime + cdSec;
    pos = null;
  };
  const curve = [];
  let maxDd = 0, peak = equity;

  for (const t of timeline) {
    const now = t * 1000;
    // 1) kelola posisi terbuka
    if (pos) {
      const i = idx[pos.symbol].get(t);
      if (i != null) {
        const r = sim.step(pos, data[pos.symbol].candles[i], { fee, slip, maxBars: s.maxBarsInTrade });
        if (r) finish(r, t);
      }
    }
    const tr = risk.refreshState(cfg, state, equity, now);
    tr.events.forEach(e => events.push({ time: t, msg: e }));
    peak = Math.max(peak, equity);
    maxDd = Math.max(maxDd, (1 - equity / peak) * 100);
    curve.push({ time: t, equity });
    if (pos) continue;
    const block = risk.guard(cfg, state, equity, now);
    if (block) { if (block.startsWith('KILL')) { events.push({ time: t, msg: block }); break; } continue; }

    // 2) cari sinyal: candle di waktu t = candle "berjalan", sinyal dari candle sebelumnya yang sudah close
    let best = null;
    for (const sym of symbols) {
      const i = idx[sym].get(t);
      if (i == null || i < 60 || (cooldown[sym] && t < cooldown[sym])) continue;
      const d = data[sym];
      const win = d.candles.slice(Math.max(0, i - WINDOW + 1), i + 1);
      while (htfPtr[sym] + 1 < d.htf.length && d.htf[htfPtr[sym] + 1].time <= t) htfPtr[sym]++;
      const hw = d.htf.slice(Math.max(0, htfPtr[sym] - WINDOW + 1), htfPtr[sym] + 1);
      const ev = evaluateSignal(win, hw, d.candles[i].open, s);
      if (!ev.signal) continue;
      if (!best || ev.signal.rr > best.sig.rr) best = { sym, i, sig: { ...ev.signal, symbol: sym } };
    }
    if (!best) continue;
    const tier = tr.tier;
    const size = risk.sizePosition({
      equity, entry: best.sig.entry, sl: best.sig.sl, riskPct: tier.riskPct, maxLeverage: tier.maxLeverage,
      inst: data[best.sym].inst, fee, maxRiskOvershoot: z.maxRiskOvershoot, maxMarginUse: z.maxMarginUse, mmr: z.mmr,
    });
    if (!size.ok) { const k = best.sym + ': ' + size.reason.replace(/\$[\d.]+/g, '$x').replace(/[\d.]+%/g, 'x%'); skips[k] = (skips[k] || 0) + 1; continue; }
    const c = data[best.sym].candles[best.i];
    pos = sim.openPosition(best.sig, size, c, { fee, slip });
    pos.tier = tier.index; pos.riskUsd = size.riskUsd; pos.rr = best.sig.rr;
    if (state.day) state.day.trades++;
    const r = sim.step(pos, c, { fee, slip, entryBar: true, maxBars: s.maxBarsInTrade });
    if (r) finish(r, t);
  }
  return { trades, events, skips, curve, finalEquity: equity, maxDdPct: maxDd, stats: stats(trades, cfg.initialCapital, equity) };
}

function stats(trades, start, end) {
  const wins = trades.filter(t => t.pnl > 0), losses = trades.filter(t => t.pnl <= 0);
  const gw = wins.reduce((a, t) => a + t.pnl, 0), gl = -losses.reduce((a, t) => a + t.pnl, 0);
  const R = trades.map(t => t.pnl / t.riskUsd);
  return {
    trades: trades.length,
    winRate: trades.length ? wins.length / trades.length * 100 : 0,
    profitFactor: gl > 0 ? gw / gl : (gw > 0 ? Infinity : 0),
    avgR: R.length ? R.reduce((a, b) => a + b, 0) / R.length : 0,
    fees: trades.reduce((a, t) => a + t.fees, 0),
    returnPct: (end / start - 1) * 100,
    maxTier: trades.reduce((m, t) => Math.max(m, t.tier), 0),
  };
}

module.exports = { runBacktest, WINDOW };

'use strict';
// Riset strategi: beberapa keluarga strategi umum + simulator per simbol dalam satuan R + walk-forward.
// Tujuan: cari aturan dengan edge positif di data yang TIDAK dipakai untuk memilih parameter.
// Semua sinyal dari candle yang sudah close; entry di open candle berikutnya; stop dicek intrabar
// (gap melewati stop = keluar di open); di candle entry hanya stop yang dicek; TP & stop di candle sama = stop.
const I = require('./indicators');

const highest = (a, n, i) => { let m = -Infinity; for (let j = i - n + 1; j <= i; j++) m = Math.max(m, a[j]); return m; };
const lowest = (a, n, i) => { let m = Infinity; for (let j = i - n + 1; j <= i; j++) m = Math.min(m, a[j]); return m; };

// ---------------- keluarga strategi ----------------
// Tiap strategi: prepare(c, p) -> ctx; entry(ctx, i) -> {dir, stop, tp?} | null;
// trail(ctx, i, pos) -> stop baru (opsional); exit(ctx, i, pos) -> true untuk keluar di open berikutnya (opsional).
const STRATEGIES = {
  // Trend following klasik: breakout Donchian, stop ATR, trailing di low/high N_exit bar.
  donchian: {
    grid: [
      { n: 20, nx: 10, k: 2 }, { n: 20, nx: 10, k: 3 }, { n: 55, nx: 20, k: 2 },
      { n: 55, nx: 20, k: 3 }, { n: 30, nx: 15, k: 2.5 },
    ],
    prepare(c, p) {
      return { c, p, H: c.map(x => x.high), L: c.map(x => x.low), atr: I.atr(c, 20), warm: Math.max(p.n, 21) + 1 };
    },
    entry(x, i) {
      const { c, p, H, L, atr } = x;
      if (i < x.warm || atr[i] == null) return null;
      if (c[i].close > highest(H, p.n, i - 1)) return { dir: 1, stop: c[i].close - p.k * atr[i] };
      if (c[i].close < lowest(L, p.n, i - 1)) return { dir: -1, stop: c[i].close + p.k * atr[i] };
      return null;
    },
    trail(x, i, pos) {
      return pos.dir > 0 ? Math.max(pos.stop, lowest(x.L, x.p.nx, i)) : Math.min(pos.stop, highest(x.H, x.p.nx, i));
    },
  },

  // Pullback searah tren: EMA50 > EMA200, harga menyentuh EMA20 lalu close kembali di atasnya.
  emaPullback: {
    grid: [
      { tpR: 2, k: 1.5, trailK: 0 }, { tpR: 3, k: 1.5, trailK: 0 }, { tpR: 0, k: 1.5, trailK: 3 },
      { tpR: 2, k: 2, trailK: 0 }, { tpR: 0, k: 2, trailK: 4 },
    ],
    prepare(c, p) {
      const cl = c.map(x => x.close);
      return { c, p, e20: I.ema(cl, 20), e50: I.ema(cl, 50), e200: I.ema(cl, 200), atr: I.atr(c, 14), warm: 201,
        H: c.map(x => x.high), L: c.map(x => x.low) };
    },
    entry(x, i) {
      const { c, p, e20, e50, e200, atr } = x;
      if (i < x.warm || atr[i] == null) return null;
      const b = c[i];
      if (e50[i] > e200[i] && b.close > e200[i] && b.low <= e20[i] && b.close > e20[i] && b.close > b.open) {
        const stop = b.close - p.k * atr[i];
        return { dir: 1, stop, tp: p.tpR ? b.close + p.tpR * (b.close - stop) : null };
      }
      if (e50[i] < e200[i] && b.close < e200[i] && b.high >= e20[i] && b.close < e20[i] && b.close < b.open) {
        const stop = b.close + p.k * atr[i];
        return { dir: -1, stop, tp: p.tpR ? b.close - p.tpR * (stop - b.close) : null };
      }
      return null;
    },
    trail(x, i, pos) {
      if (!x.p.trailK) return pos.stop;
      const a = x.atr[i] * x.p.trailK;
      return pos.dir > 0 ? Math.max(pos.stop, x.c[i].close - a) : Math.min(pos.stop, x.c[i].close + a);
    },
  },

  // Mean reversion jangka pendek searah tren (gaya RSI(2)): beli koreksi tajam di atas EMA200.
  rsi2: {
    grid: [
      { lo: 10, k: 2.5, ex: 5 }, { lo: 5, k: 2.5, ex: 5 }, { lo: 10, k: 3.5, ex: 10 }, { lo: 15, k: 2.5, ex: 5 },
    ],
    prepare(c, p) {
      const cl = c.map(x => x.close);
      return { c, p, r: I.rsi(cl, 2), e200: I.ema(cl, 200), ex: I.sma(cl, p.ex), atr: I.atr(c, 14), warm: 201 };
    },
    entry(x, i) {
      const { c, p, r, e200, atr } = x;
      if (i < x.warm || atr[i] == null || r[i] == null) return null;
      const cl = c[i].close;
      if (cl > e200[i] && r[i] < p.lo) return { dir: 1, stop: cl - p.k * atr[i] };
      if (cl < e200[i] && r[i] > 100 - p.lo) return { dir: -1, stop: cl + p.k * atr[i] };
      return null;
    },
    exit(x, i, pos) { return pos.dir > 0 ? x.c[i].close > x.ex[i] : x.c[i].close < x.ex[i]; },
  },

  // MACD + RSI + filter mean reversion (gaya postingan QuantifiedStrategies "81% win rate", aturan aslinya tidak dirinci):
  //   beli saat RSI rendah, MACD searah syarat (m: 'turn' = histogram negatif tapi naik, 'below' = histogram negatif),
  //   dan close di bawah SMA(ma) (harga "teregang" ke bawah). Opsional: hanya di atas SMA200 (trend).
  //   Keluar saat filter berbalik: close kembali di atas SMA(ma). Stop k x ATR sebagai pengaman (aslinya tanpa stop).
  macdRsi: {
    grid: [
      { rn: 2, lo: 10, m: 'turn', ma: 5, trend: true, k: 3 },
      { rn: 2, lo: 10, m: 'below', ma: 5, trend: true, k: 3 },
      { rn: 3, lo: 15, m: 'turn', ma: 5, trend: true, k: 3 },
      { rn: 2, lo: 20, m: 'turn', ma: 10, trend: true, k: 4 },
      { rn: 14, lo: 35, m: 'turn', ma: 10, trend: true, k: 3 },
      { rn: 2, lo: 10, m: 'turn', ma: 5, trend: false, k: 3 },
      { rn: 14, lo: 30, m: 'below', ma: 10, trend: false, k: 3 },
    ],
    prepare(c, p) {
      const cl = c.map(x => x.close);
      return { c, p, r: I.rsi(cl, p.rn), h: I.macd(cl).hist, s200: I.sma(cl, 200), ma: I.sma(cl, p.ma), atr: I.atr(c, 14), warm: 202 };
    },
    entry(x, i) {
      const { c, p, r, h, s200, ma, atr } = x;
      if (i < x.warm || atr[i] == null || r[i] == null || h[i] == null || h[i - 1] == null) return null;
      const cl = c[i].close;
      const longMacd = p.m === 'turn' ? h[i] < 0 && h[i] > h[i - 1] : h[i] < 0;
      const shortMacd = p.m === 'turn' ? h[i] > 0 && h[i] < h[i - 1] : h[i] > 0;
      if (r[i] < p.lo && longMacd && cl < ma[i] && (!p.trend || cl > s200[i])) return { dir: 1, stop: cl - p.k * atr[i] };
      if (r[i] > 100 - p.lo && shortMacd && cl > ma[i] && (!p.trend || cl < s200[i])) return { dir: -1, stop: cl + p.k * atr[i] };
      return null;
    },
    exit(x, i, pos) { return pos.dir > 0 ? x.c[i].close > x.ma[i] : x.c[i].close < x.ma[i]; },
  },

  // Breakout setelah volatilitas menyempit (BB width di persentil rendah), trailing chandelier.
  squeeze: {
    grid: [{ look: 120, pct: 0.2, k: 2, trailK: 3 }, { look: 120, pct: 0.1, k: 2, trailK: 3 }, { look: 60, pct: 0.2, k: 1.5, trailK: 2.5 }],
    prepare(c, p) {
      const cl = c.map(x => x.close);
      const bb = I.bollinger(cl, 20, 2);
      const w = cl.map((v, i) => (bb.upper[i] == null ? null : (bb.upper[i] - bb.lower[i]) / bb.mid[i]));
      return { c, p, bb, w, atr: I.atr(c, 14), warm: p.look + 21 };
    },
    entry(x, i) {
      const { c, p, bb, w, atr } = x;
      if (i < x.warm || atr[i] == null) return null;
      // squeeze terjadi dalam 5 bar terakhir
      let sq = false;
      for (let j = i - 5; j < i && !sq; j++) {
        const win = w.slice(j - p.look + 1, j + 1).filter(v => v != null).sort((a, b) => a - b);
        sq = w[j] <= win[Math.floor(win.length * p.pct)];
      }
      if (!sq) return null;
      const cl = c[i].close;
      if (cl > bb.upper[i]) return { dir: 1, stop: cl - p.k * atr[i] };
      if (cl < bb.lower[i]) return { dir: -1, stop: cl + p.k * atr[i] };
      return null;
    },
    trail(x, i, pos) {
      const a = x.atr[i] * x.p.trailK;
      return pos.dir > 0 ? Math.max(pos.stop, x.c[i].close - a) : Math.min(pos.stop, x.c[i].close + a);
    },
  },

  // Momentum time-series: arah return N bar; keluar saat arah berbalik atau kena stop ATR.
  tsmom: {
    grid: [{ n: 20, k: 3 }, { n: 50, k: 3 }, { n: 30, k: 4 }],
    prepare(c, p) { return { c, p, atr: I.atr(c, 14), e: I.ema(c.map(x => x.close), 100), warm: Math.max(p.n, 101) + 1 }; },
    entry(x, i) {
      const { c, p, atr, e } = x;
      if (i < x.warm || atr[i] == null) return null;
      const m = c[i].close / c[i - p.n].close - 1, m1 = c[i - 1].close / c[i - 1 - p.n].close - 1;
      if (m > 0 && m1 <= 0 && c[i].close > e[i]) return { dir: 1, stop: c[i].close - p.k * atr[i] };
      if (m < 0 && m1 >= 0 && c[i].close < e[i]) return { dir: -1, stop: c[i].close + p.k * atr[i] };
      return null;
    },
    exit(x, i, pos) { const m = x.c[i].close / x.c[i - x.p.n].close - 1; return pos.dir > 0 ? m < 0 : m > 0; },
  },
};

// ---------------- simulator per simbol (satuan R) ----------------
// cost = biaya bolak-balik sebagai fraksi notional (fee taker x2 + slippage x2).
// stopSlip = slippage tambahan saat keluar di stop (stop = market order, sering terisi lebih buruk dari harga stop).
function simulate(c, strat, p, { cost = 0.0017, stopSlip = 0.0005, longOnly = false, from = 0, to = Infinity } = {}) {
  const x = strat.prepare(c, p);
  const trades = [];
  let pos = null;
  const exitAt = (i, price, why) => {
    const gross = pos.dir * (price - pos.entry);
    const R = (gross - cost * pos.entry) / pos.risk;
    trades.push({ t0: c[pos.i0].time, t1: c[i].time, dir: pos.dir, R, why, bars: i - pos.i0, riskPct: pos.risk / pos.entry });
    pos = null;
  };
  for (let i = 1; i < c.length; i++) {
    const b = c[i];
    if (pos) {
      const entryBar = pos.i0 === i;
      // 1) keluar karena sinyal di close bar sebelumnya -> open bar ini
      if (!entryBar && pos.exitNext) { exitAt(i, b.open, 'sinyal'); }
      else {
        const hitStop = pos.dir > 0 ? b.low <= pos.stop : b.high >= pos.stop;
        const hitTp = !entryBar && pos.tp != null && (pos.dir > 0 ? b.high >= pos.tp : b.low <= pos.tp);
        if (hitStop) {
          const gap = pos.dir > 0 ? b.open < pos.stop : b.open > pos.stop;
          exitAt(i, (gap ? b.open : pos.stop) - pos.dir * stopSlip * pos.entry, 'stop');
        } else if (hitTp) exitAt(i, pos.tp, 'tp');
      }
      if (pos) {
        if (strat.trail) pos.stop = strat.trail(x, i, pos);
        if (strat.exit && strat.exit(x, i, pos)) pos.exitNext = true;
      }
    }
    // 2) entry baru dari close bar ini -> open bar berikutnya
    if (!pos && i + 1 < c.length && c[i + 1].time >= from && c[i + 1].time < to) {
      const s = strat.entry(x, i);
      if (s && !(longOnly && s.dir < 0)) {
        const entry = c[i + 1].open;
        const risk = s.dir * (entry - s.stop);
        if (risk > 0 && risk / entry > 0.002) {
          const tp = s.tp != null ? entry + s.dir * Math.abs(s.tp - c[i].close) : null; // jaga jarak TP relatif
          pos = { dir: s.dir, entry, stop: s.stop, tp, risk, i0: i + 1, exitNext: false };
        }
      }
    }
  }
  if (pos) exitAt(c.length - 1, c[c.length - 1].close, 'akhir data');
  return trades;
}

function summarize(trades) {
  const n = trades.length;
  if (!n) return { n: 0, avgR: 0, pf: 0, win: 0, t: 0, totalR: 0 };
  const R = trades.map(t => t.R);
  const sum = R.reduce((a, b) => a + b, 0), avg = sum / n;
  const sd = Math.sqrt(R.reduce((a, b) => a + (b - avg) ** 2, 0) / Math.max(1, n - 1));
  const gw = R.filter(r => r > 0).reduce((a, b) => a + b, 0), gl = -R.filter(r => r < 0).reduce((a, b) => a + b, 0);
  return { n, avgR: avg, totalR: sum, pf: gl ? gw / gl : Infinity, win: R.filter(r => r > 0).length / n, t: sd ? avg / sd * Math.sqrt(n) : 0 };
}

/**
 * Walk-forward: bagi rentang waktu ke `folds` bagian. Untuk fold k>=1, pilih parameter terbaik (totalR, semua
 * simbol digabung) di fold k-1 lalu catat hasilnya di fold k. Hasil fold uji digabung = performa out-of-sample.
 */
function walkForward(dataBySym, strat, { folds = 4, cost, stopSlip, longOnly } = {}) {
  const series = Object.values(dataBySym);
  const tMin = Math.min(...series.map(c => c[0].time)), tMax = Math.max(...series.map(c => c[c.length - 1].time));
  const edges = Array.from({ length: folds + 1 }, (_, k) => tMin + (tMax - tMin) * k / folds);
  const cache = new Map();
  const runP = (pi, from, to) => {
    const key = pi + '|' + from;
    if (!cache.has(key)) {
      const tr = [];
      for (const [sym, c] of Object.entries(dataBySym)) simulate(c, strat, strat.grid[pi], { cost, stopSlip, longOnly, from, to }).forEach(t => tr.push({ ...t, sym }));
      cache.set(key, tr);
    }
    return cache.get(key);
  };
  const oos = [], picks = [];
  for (let k = 1; k < folds; k++) {
    let best = 0, bestR = -Infinity;
    strat.grid.forEach((_, pi) => { const r = summarize(runP(pi, edges[k - 1], edges[k])).totalR; if (r > bestR) { bestR = r; best = pi; } });
    picks.push(best);
    runP(best, edges[k], edges[k + 1]).forEach(t => oos.push(t));
  }
  return { oos, picks, summary: summarize(oos) };
}

module.exports = { STRATEGIES, simulate, summarize, walkForward };

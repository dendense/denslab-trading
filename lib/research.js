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

  // ---- Struktur pasar (Smart-Money style), semua memakai swing yang sudah TERKONFIRMASI (lihat structure()) ----
  // Break of Structure searah tren: struktur HH+HL lalu close menembus swing high terakhir -> long (mirror short).
  // p.trend=false: tembus swing apa pun tanpa syarat struktur. stop: 'swing' (di balik swing lawan) | angka = k*ATR.
  bos: {
    grid: [
      { w: 3, trend: true, stop: 'swing', tpR: 2 }, { w: 5, trend: true, stop: 'swing', tpR: 2 },
      { w: 5, trend: true, stop: 'swing', tpR: 0 }, { w: 5, trend: true, stop: 2, tpR: 2 },
      { w: 5, trend: false, stop: 'swing', tpR: 2 }, { w: 8, trend: true, stop: 'swing', tpR: 3 },
    ],
    prepare: prepStructure,
    entry(x, i) {
      const { c, p, s, atr } = x;
      if (i < x.warm || atr[i] == null || s.sh1[i] == null || s.sl1[i] == null || s.sh2[i] == null || s.sl2[i] == null) return null;
      const cl = c[i].close, pc = c[i - 1].close;
      const up = s.sh1[i] > s.sh2[i] && s.sl1[i] > s.sl2[i], dn = s.sh1[i] < s.sh2[i] && s.sl1[i] < s.sl2[i];
      if (cl > s.sh1[i] && pc <= s.sh1[i] && (!p.trend || up)) return withTp(x, i, 1, structStop(x, i, 1));
      if (cl < s.sl1[i] && pc >= s.sl1[i] && (!p.trend || dn)) return withTp(x, i, -1, structStop(x, i, -1));
      return null;
    },
    trail: structTrail,
  },
  // Reversal CHoCH (change of character): struktur turun (LH+LL) lalu close menembus lower high terakhir -> long.
  choch: {
    grid: [
      { w: 3, stop: 'swing', tpR: 2 }, { w: 5, stop: 'swing', tpR: 2 }, { w: 5, stop: 'swing', tpR: 0 },
      { w: 5, stop: 2, tpR: 2 }, { w: 8, stop: 'swing', tpR: 3 },
    ],
    prepare: prepStructure,
    entry(x, i) {
      const { c, s, atr } = x;
      if (i < x.warm || atr[i] == null || s.sh2[i] == null || s.sl2[i] == null) return null;
      const cl = c[i].close, pc = c[i - 1].close;
      const up = s.sh1[i] > s.sh2[i] && s.sl1[i] > s.sl2[i], dn = s.sh1[i] < s.sh2[i] && s.sl1[i] < s.sl2[i];
      if (dn && cl > s.sh1[i] && pc <= s.sh1[i]) return withTp(x, i, 1, structStop(x, i, 1));
      if (up && cl < s.sl1[i] && pc >= s.sl1[i]) return withTp(x, i, -1, structStop(x, i, -1));
      return null;
    },
    trail: structTrail,
  },
  // Pullback ke level BOS: setelah BOS searah tren, tunggu harga kembali menyentuh level yang ditembus (retest)
  // dalam `wait` bar lalu close kembali di atasnya dengan candle searah -> entry. Stop di balik swing lawan.
  bosRetest: {
    grid: [
      { w: 3, wait: 20, tpR: 2 }, { w: 5, wait: 20, tpR: 2 }, { w: 5, wait: 40, tpR: 2 },
      { w: 5, wait: 20, tpR: 0 }, { w: 8, wait: 30, tpR: 3 },
    ],
    prepare(c, p) {
      const x = prepStructure(c, { ...p, stop: 'swing' });
      const { s, atr } = x;
      const sig = new Array(c.length).fill(null);
      let arm = null;
      for (let i = x.warm; i < c.length; i++) {
        if (atr[i] == null || s.sh2[i] == null || s.sl2[i] == null) continue;
        const b = c[i];
        if (arm) {
          const d = arm.dir;
          if (i > arm.until || (d > 0 ? b.close < arm.stopRef : b.close > arm.stopRef)) arm = null;
          else if (i > arm.at && (d > 0 ? b.low <= arm.lv && b.close > arm.lv && b.close > b.open
            : b.high >= arm.lv && b.close < arm.lv && b.close < b.open)) {
            sig[i] = { dir: d, stop: arm.stopRef - d * 0.1 * atr[i] };
            arm = null;
          }
        }
        const cl = b.close, pc = c[i - 1].close;
        const up = s.sh1[i] > s.sh2[i] && s.sl1[i] > s.sl2[i], dn = s.sh1[i] < s.sh2[i] && s.sl1[i] < s.sl2[i];
        if (up && cl > s.sh1[i] && pc <= s.sh1[i]) arm = { dir: 1, lv: s.sh1[i], stopRef: s.sl1[i], at: i, until: i + p.wait };
        else if (dn && cl < s.sl1[i] && pc >= s.sl1[i]) arm = { dir: -1, lv: s.sl1[i], stopRef: s.sh1[i], at: i, until: i + p.wait };
      }
      x.sig = sig;
      return x;
    },
    entry(x, i) {
      const g = x.sig[i];
      if (!g || x.p.tpR === 0) return g;
      return { ...g, tp: x.c[i].close + g.dir * x.p.tpR * Math.abs(x.c[i].close - g.stop) };
    },
    trail: structTrail,
  },
  // Reversal liquidity sweep: candle menembus swing low terakhir tapi close kembali di atasnya (stop hunt) -> long.
  // p.with: 'any' | 'trend' (hanya searah EMA200) | 'counter' (hanya melawan EMA200). Stop di balik ujung candle.
  sweep: {
    grid: [
      { w: 3, tpR: 2, with: 'any' }, { w: 5, tpR: 2, with: 'any' }, { w: 5, tpR: 1.5, with: 'trend' },
      { w: 5, tpR: 2, with: 'trend' }, { w: 5, tpR: 2, with: 'counter' }, { w: 8, tpR: 3, with: 'any' },
    ],
    prepare(c, p) { const x = prepStructure(c, p); x.e200 = I.ema(c.map(b => b.close), 200); x.warm = Math.max(x.warm, 201); return x; },
    entry(x, i) {
      const { c, p, s, atr, e200 } = x;
      if (i < x.warm || atr[i] == null || s.sl1[i] == null || s.sh1[i] == null) return null;
      const b = c[i], okDir = d => p.with === 'any' || (p.with === 'trend' ? d * (b.close - e200[i]) > 0 : d * (b.close - e200[i]) < 0);
      let g = null;
      if (b.low < s.sl1[i] && b.close > s.sl1[i] && okDir(1)) g = { dir: 1, stop: b.low - 0.1 * atr[i] };
      else if (b.high > s.sh1[i] && b.close < s.sh1[i] && okDir(-1)) g = { dir: -1, stop: b.high + 0.1 * atr[i] };
      if (!g) return null;
      return { ...g, tp: b.close + g.dir * p.tpR * Math.abs(b.close - g.stop) };
    },
  },
};

// Struktur swing tanpa lookahead: pivot fraktal di bar j (w bar kiri & kanan) baru DIKETAHUI di bar j + w.
// sh1/sh2 = swing high terakhir & sebelumnya yang sudah diketahui di bar i (sama untuk low).
function structure(c, w) {
  const n = c.length, sh1 = new Array(n).fill(null), sh2 = new Array(n).fill(null), sl1 = new Array(n).fill(null), sl2 = new Array(n).fill(null);
  let h1 = null, h2 = null, l1 = null, l2 = null;
  for (let i = 0; i < n; i++) {
    const j = i - w;
    if (j >= w) {
      let isH = true, isL = true;
      for (let k = j - w; k <= j + w; k++) {
        if (k === j) continue;
        if (k < j ? c[k].high >= c[j].high : c[k].high > c[j].high) isH = false;
        if (k < j ? c[k].low <= c[j].low : c[k].low < c[j].low) isL = false;
      }
      if (isH) { h2 = h1; h1 = c[j].high; }
      if (isL) { l2 = l1; l1 = c[j].low; }
    }
    sh1[i] = h1; sh2[i] = h2; sl1[i] = l1; sl2[i] = l2;
  }
  return { sh1, sh2, sl1, sl2 };
}
function prepStructure(c, p) { return { c, p, s: structure(c, p.w), atr: I.atr(c, 14), warm: Math.max(2 * p.w + 2, 21) }; }
function structStop(x, i, dir) {
  const { c, p, s, atr } = x;
  if (p.stop === 'swing') return dir > 0 ? s.sl1[i] - 0.1 * atr[i] : s.sh1[i] + 0.1 * atr[i];
  return c[i].close - dir * p.stop * atr[i];
}
function withTp(x, i, dir, stop) {
  const cl = x.c[i].close;
  if (dir * (cl - stop) <= 0) return null;
  return { dir, stop, tp: x.p.tpR ? cl + dir * x.p.tpR * Math.abs(cl - stop) : null };
}
// tpR = 0: trailing di swing lawan yang terkonfirmasi (keluar saat struktur patah).
function structTrail(x, i, pos) {
  if (x.p.tpR) return pos.stop;
  const { s, atr } = x;
  if (pos.dir > 0 && s.sl1[i] != null) return Math.max(pos.stop, s.sl1[i] - 0.1 * atr[i]);
  if (pos.dir < 0 && s.sh1[i] != null) return Math.min(pos.stop, s.sh1[i] + 0.1 * atr[i]);
  return pos.stop;
}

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

module.exports = { STRATEGIES, simulate, summarize, walkForward, structure };

'use strict';
// Riset faktor cross-sectional (peringkat antar koin), diadaptasi dari "academic alpha zoo" di
// HKUDS/Vibe-Trading (Carhart momentum, George-Hwang 52w-high, Jegadeesh reversal, Frazzini-Pedersen BAB,
// Harvey-Siddique skew, Amihud illiquidity) dengan jendela yang disesuaikan untuk crypto harian.
//
// Konvensi anti-lookahead: skor dihitung dari candle yang SUDAH close di hari t; posisi dibuka di open
// hari t+1 dan dipegang sampai open hari t+1+h. Rebalance tiap h hari (periode tidak tumpang tindih).

// ---------- faktor: f(closeArr, i, ctx) -> skor (lebih tinggi = lebih ingin dibeli) atau null ----------
const ret = (c, i, n) => (i - n >= 0 ? c[i] / c[i - n] - 1 : null);
const logret = (c, i) => Math.log(c[i] / c[i - 1]);
function stats(a) {
  const n = a.length, m = a.reduce((x, y) => x + y, 0) / n;
  const v = a.reduce((x, y) => x + (y - m) ** 2, 0) / (n - 1);
  return { m, sd: Math.sqrt(v), n };
}

const FACTORS = {
  // momentum: return N hari, opsional melewati `skip` hari terakhir (Carhart: lewati bulan terakhir)
  mom: {
    grid: [{ n: 7 }, { n: 14 }, { n: 30 }, { n: 60 }, { n: 90 }, { n: 30, skip: 7 }, { n: 90, skip: 7 }],
    f: (d, i, p) => { const s = p.skip || 0; const r = ret(d.close, i - s, p.n - s); return r; },
  },
  // short-term reversal: kebalikan return N hari (Jegadeesh)
  strev: {
    grid: [{ n: 1 }, { n: 3 }, { n: 7 }, { n: 14 }],
    f: (d, i, p) => { const r = ret(d.close, i, p.n); return r == null ? null : -r; },
  },
  // kedekatan ke harga tertinggi W hari (George-Hwang)
  high: {
    grid: [{ w: 30 }, { w: 90 }, { w: 180 }, { w: 365 }],
    f: (d, i, p) => { if (i < p.w) return null; let m = -Infinity; for (let j = i - p.w + 1; j <= i; j++) m = Math.max(m, d.close[j]); return d.close[i] / m; },
  },
  // betting against beta: beta negatif terhadap pasar equal-weight
  bab: {
    grid: [{ w: 30 }, { w: 60 }, { w: 120 }],
    f: (d, i, p, ctx) => {
      if (i < p.w + 1) return null;
      let sx = 0, sy = 0, sxy = 0, sxx = 0, n = 0;
      for (let j = i - p.w + 1; j <= i; j++) {
        const m = ctx.mkt[d.t[j]], r = logret(d.close, j);
        if (m == null || !isFinite(r)) continue;
        sx += m; sy += r; sxy += m * r; sxx += m * m; n++;
      }
      if (n < p.w * 0.8) return null;
      const cov = sxy / n - (sx / n) * (sy / n), vm = sxx / n - (sx / n) ** 2;
      return vm > 0 ? -cov / vm : null;
    },
  },
  // volatilitas rendah
  lowvol: {
    grid: [{ w: 14 }, { w: 30 }, { w: 60 }],
    f: (d, i, p) => { if (i < p.w + 1) return null; const a = []; for (let j = i - p.w + 1; j <= i; j++) a.push(logret(d.close, j)); return -stats(a).sd; },
  },
  // skewness negatif (Harvey-Siddique: koin "lotre" berskew positif cenderung tertinggal)
  skew: {
    grid: [{ w: 30 }, { w: 60 }],
    f: (d, i, p) => {
      if (i < p.w + 1) return null;
      const a = []; for (let j = i - p.w + 1; j <= i; j++) a.push(logret(d.close, j));
      const { m, sd, n } = stats(a);
      if (!sd) return null;
      return -(a.reduce((x, y) => x + ((y - m) / sd) ** 3, 0) / n);
    },
  },
  // Amihud illiquidity: |return| per nilai transaksi
  illiq: {
    grid: [{ w: 21 }],
    f: (d, i, p) => {
      if (i < p.w + 1) return null;
      let s = 0; for (let j = i - p.w + 1; j <= i; j++) s += Math.abs(d.close[j] / d.close[j - 1] - 1) / Math.max(1e-9, d.close[j] * d.vol[j]);
      return s / p.w;
    },
  },
};

// Susun data: { SYM: candles harian } -> struktur kolom yang sejajar per tanggal.
function buildPanel(bySym) {
  const syms = Object.keys(bySym);
  const days = [...new Set(syms.flatMap(s => bySym[s].map(c => c.time)))].sort((a, b) => a - b);
  const panel = {};
  for (const s of syms) {
    const m = new Map(bySym[s].map(c => [c.time, c]));
    const d = { t: [], open: [], close: [], vol: [], idx: new Map() };
    for (const t of days) {
      const c = m.get(t);
      if (!c) continue;
      d.idx.set(t, d.t.length);
      d.t.push(t); d.open.push(c.open); d.close.push(c.close); d.vol.push(c.volume);
    }
    panel[s] = d;
  }
  // pasar equal-weight (log return rata-rata) per tanggal
  const mkt = {};
  for (const t of days) {
    const rs = [];
    for (const s of syms) { const i = panel[s].idx.get(t); if (i > 0) rs.push(logret(panel[s].close, i)); }
    if (rs.length >= 3) mkt[t] = rs.reduce((a, b) => a + b, 0) / rs.length;
  }
  return { syms, days, panel, ctx: { mkt } };
}

function spearman(a, b) {
  const rank = x => { const o = x.map((v, i) => [v, i]).sort((p, q) => p[0] - q[0]); const r = new Array(x.length); o.forEach(([, i], k) => { r[i] = k; }); return r; };
  const ra = rank(a), rb = rank(b), n = a.length;
  const ma = (n - 1) / 2;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < n; i++) { num += (ra[i] - ma) * (rb[i] - ma); da += (ra[i] - ma) ** 2; db += (rb[i] - ma) ** 2; }
  return num / Math.sqrt(da * db);
}

/**
 * Evaluasi satu faktor. Rebalance tiap h hari.
 * Hasil: IC rata-rata, t-stat IC, return portofolio long top-k (vs equal-weight semua koin) dan long-short, setelah biaya.
 * costSide = biaya per sisi (fee + slippage) terhadap nilai yang diputar.
 */
function evalFactor(P, factor, params, { h = 7, k = 3, costSide = 0.00085, from = 0, to = Infinity, minN = 8 } = {}) {
  const rows = [];
  let prevLong = new Map(), prevLS = new Map();
  for (let di = 0; di + 1 + h < P.days.length; di += h) {
    const t = P.days[di];
    if (t < from || t >= to) continue;
    const t1 = P.days[di + 1], t2 = P.days[di + 1 + h];
    const xs = [];
    for (const s of P.syms) {
      const d = P.panel[s];
      const i = d.idx.get(t), a = d.idx.get(t1), b = d.idx.get(t2);
      if (i == null || a == null || b == null) continue;
      const sc = factor.f(d, i, params, P.ctx);
      if (sc == null || !isFinite(sc)) continue;
      xs.push({ s, sc, fwd: d.open[b] / d.open[a] - 1 });
    }
    if (xs.length < minN) continue;
    const ic = spearman(xs.map(x => x.sc), xs.map(x => x.fwd));
    xs.sort((p, q) => q.sc - p.sc);
    const top = xs.slice(0, k), bot = xs.slice(-k);
    const ew = xs.reduce((a, x) => a + x.fwd, 0) / xs.length;
    const longW = new Map(top.map(x => [x.s, 1 / k]));
    const lsW = new Map([...top.map(x => [x.s, 0.5 / k]), ...bot.map(x => [x.s, -0.5 / k])]);
    const turn = (w, prev) => { let s = 0; const keys = new Set([...w.keys(), ...prev.keys()]); for (const key of keys) s += Math.abs((w.get(key) || 0) - (prev.get(key) || 0)); return s; };
    const longRet = top.reduce((a, x) => a + x.fwd, 0) / k - costSide * turn(longW, prevLong);
    const lsRet = top.reduce((a, x) => a + x.fwd, 0) / k * 0.5 - bot.reduce((a, x) => a + x.fwd, 0) / k * 0.5 - costSide * turn(lsW, prevLS);
    prevLong = longW; prevLS = lsW;
    rows.push({ t, ic, longRet, lsRet, ew, excess: longRet - ew });
  }
  const agg = key => {
    const a = rows.map(r => r[key]);
    if (a.length < 2) return { m: 0, t: 0 };
    const s = stats(a);
    return { m: s.m, t: s.sd ? s.m / s.sd * Math.sqrt(a.length) : 0 };
  };
  const compound = key => rows.reduce((a, r) => a * (1 + r[key]), 1) - 1;
  return {
    n: rows.length, ic: agg('ic'), excess: agg('excess'), ls: agg('lsRet'),
    longTotal: compound('longRet'), ewTotal: compound('ew'), lsTotal: compound('lsRet'), rows,
  };
}

module.exports = { FACTORS, buildPanel, evalFactor, spearman };

'use strict';
// Detektor harmonic pattern (Gartley, Bat, Butterfly, Crab) yang TIDAK repaint, plus simulator trade dalam satuan R.
//
// Anti-repaint:
//  - Titik ayunan (pivot) = fraktal dengan `w` bar di kiri dan kanan. Pivot di bar i baru DIKETAHUI di bar i + w,
//    dan hanya boleh dipakai sejak saat itu.
//  - Pola X-A-B-C dievaluasi saat C terkonfirmasi. D belum terjadi: kita pasang order LIMIT di level D (PRZ).
//  - Kalau harga sudah melewati D sebelum C terkonfirmasi, pola dilewati (sinyal itu baru terlihat sesudah kejadian).
//  - Order dibatalkan bila harga melewati C sebelum terisi (C ternyata bukan ayunan terakhir) atau kedaluwarsa.
// Biaya: sama dengan riset lain (0.17% bolak-balik + slippage 0.05% saat keluar di stop).
const I = require('./indicators');

// Rasio kanonik (Scott Carney). d = posisi D sebagai rasio XA dari A; ext = D di luar X.
const PATTERNS = {
  gartley: { ab: [0.618, 0.618], bc: [0.382, 0.886], cd: [1.13, 1.618], d: 0.786, ext: false },
  bat: { ab: [0.382, 0.5], bc: [0.382, 0.886], cd: [1.618, 2.618], d: 0.886, ext: false },
  butterfly: { ab: [0.786, 0.786], bc: [0.382, 0.886], cd: [1.618, 2.24], d: 1.27, ext: true },
  crab: { ab: [0.382, 0.618], bc: [0.382, 0.886], cd: [2.24, 3.618], d: 1.618, ext: true },
};

const within = (v, [lo, hi], tol) => v >= lo * (1 - tol) && v <= hi * (1 + tol);

// Fraktal: pivot high di i bila high[i] >= semua high di [i-w, i+w] dan > yang di kiri (hindari duplikat datar).
function pivotsAt(c, i, w) {
  if (i - w < 0 || i + w >= c.length) return [];
  let isH = true, isL = true;
  for (let j = i - w; j <= i + w; j++) {
    if (j === i) continue;
    if (j < i ? c[j].high >= c[i].high : c[j].high > c[i].high) isH = false;
    if (j < i ? c[j].low <= c[i].low : c[j].low < c[i].low) isL = false;
  }
  const out = [];
  if (isH) out.push({ i, type: 'H', price: c[i].high });
  if (isL) out.push({ i, type: 'L', price: c[i].low });
  return out;
}

/**
 * Cari setup harmonic dan simulasikan trade-nya.
 * @param c candle urut lama->baru
 * @param o { w, tol, target: 0.382|0.618, maxHold, longOnly, arm, rnd, patterns, cost, stopSlip }
 *   arm: 'harmonic' (aturan penuh) | 'noCD' (tanpa cek rasio CD) | 'randomD' (level D acak, tanpa cek CD)
 *        | 'noRatio' (struktur X-A-B-C saja, tanpa cek AB/BC/CD; D tetap di rasio pola)
 */
function runHarmonic(c, o = {}) {
  const w = o.w ?? 5, tol = o.tol ?? 0.05, target = o.target ?? 0.382, maxHold = o.maxHold ?? 60;
  const arm = o.arm || 'harmonic', cost = o.cost ?? 0.0017, stopSlip = o.stopSlip ?? 0.0005;
  const rnd = o.rnd || Math.random;
  const names = o.patterns || Object.keys(PATTERNS);
  const atr = I.atr(c, 14);
  const piv = [];            // pivot terkonfirmasi, tipe bergantian
  const orders = [];         // limit order menunggu terisi
  const trades = [];
  let pos = null;

  const pushPivot = p => {
    const last = piv[piv.length - 1];
    if (last && last.type === p.type) {
      // dua ayunan sejenis berturut: simpan yang lebih ekstrem
      // (C baru yang lebih ekstrem tetap dievaluasi; order lama dari C sebelumnya otomatis batal karena harga melewatinya)
      if ((p.type === 'H' && p.price > last.price) || (p.type === 'L' && p.price < last.price)) { piv[piv.length - 1] = p; return true; }
      return false;
    }
    piv.push(p);
    return true;
  };

  const closeTrade = (t, price, why) => {
    const gross = pos.dir * (price - pos.entry);
    trades.push({ ...pos.meta, t0: c[pos.i0].time, t1: c[t].time, dir: pos.dir, entry: pos.entry, exit: price, why,
      R: (gross - cost * pos.entry) / pos.risk, bars: t - pos.i0, riskPct: pos.risk / pos.entry, tpR: pos.tpR });
    pos = null;
  };

  for (let t = 0; t < c.length; t++) {
    const b = c[t];
    // 1) kelola posisi terbuka
    if (pos) {
      const entryBar = pos.i0 === t;
      const hitStop = pos.dir > 0 ? b.low <= pos.stop : b.high >= pos.stop;
      const hitTp = !entryBar && (pos.dir > 0 ? b.high >= pos.tp : b.low <= pos.tp);
      if (hitStop) {
        const gap = pos.dir > 0 ? b.open < pos.stop : b.open > pos.stop;
        closeTrade(t, (gap ? b.open : pos.stop) - pos.dir * stopSlip * pos.entry, gap ? 'stop (gap)' : 'stop');
      } else if (hitTp) closeTrade(t, pos.tp, 'tp');
      else if (t - pos.i0 >= maxHold) closeTrade(t, b.close, 'waktu');
    }
    // 2) order limit: terisi, batal, atau kedaluwarsa (hanya bila tidak sedang memegang posisi)
    for (let k = orders.length - 1; k >= 0; k--) {
      const od = orders[k];
      const invalid = od.dir > 0 ? b.high > od.cPrice : b.low < od.cPrice;
      if (t > od.expire || invalid) { orders.splice(k, 1); continue; }
      if (pos) continue;
      let fill;
      if (o.confirm) {
        // Mode konfirmasi: sentuh PRZ dulu, lalu tunggu candle yang close kembali di sisi pembalikan (maks 3 candle),
        // entry market di open candle berikutnya.
        if (od.enterNext) fill = b.open;
        else {
          const touched = od.dir > 0 ? b.low <= od.d : b.high >= od.d;
          if (od.touchedAt == null && touched) od.touchedAt = t;
          if (od.touchedAt != null) {
            const stopped = od.dir > 0 ? b.low <= od.stop : b.high >= od.stop;
            if (stopped || t - od.touchedAt > 3) { orders.splice(k, 1); continue; }
            if (od.dir > 0 ? b.close > od.d : b.close < od.d) od.enterNext = true;
          }
          continue;
        }
      } else {
        const touched = od.dir > 0 ? b.low <= od.d : b.high >= od.d;
        if (!touched) continue;
        // terisi di D, atau di open bila harga membuka melewati D (lebih baik untuk kita, tapi tetap di depan stop)
        fill = od.dir > 0 ? Math.min(od.d, b.open) : Math.max(od.d, b.open);
      }
      orders.splice(k, 1);
      if (od.dir * (fill - od.stop) <= fill * 0.002) continue;
      const risk = od.dir * (fill - od.stop);
      pos = { dir: od.dir, entry: fill, stop: od.stop, tp: od.tp, risk, i0: t, tpR: od.dir * (od.tp - fill) / risk, meta: od.meta };
      // di candle pengisian hanya stop yang dicek
      const hitStop = od.dir > 0 ? b.low <= pos.stop : b.high >= pos.stop;
      if (hitStop) closeTrade(t, pos.stop - pos.dir * stopSlip * pos.entry, 'stop');
      orders.length = 0; // satu posisi per simbol; order lain dibuang
      break;
    }
    // 3) pivot yang baru terkonfirmasi di bar ini (pivot di bar t - w)
    const pi = t - w;
    if (pi < 0) continue;
    for (const p of pivotsAt(c, pi, w)) {
      if (!pushPivot(p) || piv.length < 4) continue;
      const [X, A, B, C] = piv.slice(-4);
      const dir = X.type === 'L' ? 1 : -1; // X rendah -> pola bullish (D di bawah, beli)
      const xa = Math.abs(A.price - X.price), ab = Math.abs(A.price - B.price), bc = Math.abs(C.price - B.price);
      if (!xa || !ab || !bc) continue;
      // struktur dasar: B di antara X dan A, C di antara B dan A
      const between = (v, p, q) => v > Math.min(p, q) && v < Math.max(p, q);
      if (!between(B.price, X.price, A.price) || !between(C.price, B.price, A.price)) continue;
      const a = atr[t];
      if (a == null) continue;
      for (const name of names) {
        const P = PATTERNS[name];
        if (arm !== 'noRatio' && (!within(ab / xa, P.ab, tol) || !within(bc / ab, P.bc, tol))) continue;
        let dr = P.d;
        if (arm === 'randomD') dr = P.ext ? 1.1 + rnd() * 0.7 : 0.5 + rnd() * 0.5;
        const d = A.price - dir * dr * xa;
        if (arm === 'harmonic' && !within(Math.abs(C.price - d) / bc, P.cd, tol)) continue;
        if (dir * (C.price - d) <= 0) continue;
        // harga sudah menembus D sebelum pola diketahui -> lewati
        let lo = Infinity, hi = -Infinity;
        for (let j = C.i + 1; j <= t; j++) { lo = Math.min(lo, c[j].low); hi = Math.max(hi, c[j].high); }
        if (dir > 0 ? lo <= d : hi >= d) continue;
        if (dir > 0 ? hi > C.price : lo < C.price) continue;
        // aturan stop sama untuk semua arm: pola retracement di balik X, pola ekstensi berjarak dari D
        const stop = !P.ext
          ? X.price - dir * 0.25 * a
          : d - dir * Math.max(a, 0.13 * xa);
        if (dir * (d - stop) <= 0) continue;
        const tp = d + dir * target * Math.abs(A.price - d);
        orders.push({
          dir, d, stop, tp, cPrice: C.price,
          expire: t + Math.min(60, Math.max(10, 3 * (C.i - B.i))),
          meta: { pattern: name, xaPct: xa / A.price },
        });
      }
      if (o.longOnly) for (let k = orders.length - 1; k >= 0; k--) if (orders[k].dir < 0) orders.splice(k, 1);
    }
  }
  if (pos) closeTrade(c.length - 1, c[c.length - 1].close, 'akhir data');
  return trades;
}

module.exports = { PATTERNS, runHarmonic, pivotsAt };

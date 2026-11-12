'use strict';
// Deteksi setup BBMA OA berdasarkan tafsiran umum dari materi komunitas:
//  - Extreme : MA5 High di atas Top BB (SELL) / MA5 Low di bawah Low BB (BUY)
//  - MHV     : setelah Extreme harga kembali ke tengah, lalu menyentuh band lagi tapi gagal tutup di luar
//  - Re-entry: setelah Extreme/MHV, harga kembali menyentuh zona MA5/10 (High utk SELL, Low utk BUY)
// Definisi CSA/CSAK/CSM berbeda antar penulis, jadi sengaja belum diimplementasikan.
// Sinyal dihitung dari candle yang SUDAH CLOSE (candle terakhir dari Bybit masih berjalan, dilewati).
const I = require('./indicators');

const HTF = { '1': '5', '3': '15', '5': '15', '15': '60', '30': '240', '60': '240', '120': 'D', '240': 'D', 'D': 'W' };
const MAX_AGE = 60; // setup dianggap kadaluarsa setelah 60 bar

const pair = (candles, arr) => candles.reduce((o, c, i) => (arr[i] != null ? (o.push({ time: c.time, value: arr[i] }), o) : o), []);

function computeBBMA(candles) {
  const closes = candles.map(c => c.close), highs = candles.map(c => c.high), lows = candles.map(c => c.low);
  const bb = I.bollinger(closes, 20, 2);
  const hi5 = I.wma(highs, 5), hi10 = I.wma(highs, 10), lo5 = I.wma(lows, 5), lo10 = I.wma(lows, 10);
  const { upper: top, mid, lower: low } = bb;
  const n = candles.length - 2; // candle terakhir yang sudah close

  const events = [];
  const mk = () => ({ phase: 'none', idx: -1, dipped: false });
  const side = { SELL: mk(), BUY: mk() };
  const push = (i, type, dir) => events.push({ time: candles[i].time, index: i, type, dir });

  for (let i = 25; i <= n; i++) {
    if (top[i] == null || hi5[i] == null || lo5[i] == null) continue;
    // ---- SELL
    let s = side.SELL;
    if (hi5[i] > top[i]) {
      // Extreme baru hanya jika sebelumnya tidak ada setup, sudah MHV, atau harga sempat melewati Mid BB.
      if (s.phase === 'none' || s.phase === 'mhv' || (s.phase === 'inside' && s.dipped)) push(i, 'EXTREME', 'SELL');
      s.phase = 'extreme'; s.idx = i; s.dipped = false;
    } else if (s.phase === 'extreme') {
      if (closes[i] < top[i]) { s.phase = 'inside'; s.dipped = closes[i] < mid[i]; }
    } else if (s.phase === 'inside') {
      if (closes[i] < mid[i]) s.dipped = true;
      if (i - s.idx > MAX_AGE) s.phase = 'none';
      else if (s.dipped && highs[i] >= top[i] && closes[i] < top[i]) { push(i, 'MHV', 'SELL'); s.phase = 'mhv'; s.idx = i; }
    } else if (s.phase === 'mhv' && i - s.idx > MAX_AGE) s.phase = 'none';
    // ---- BUY
    s = side.BUY;
    if (lo5[i] < low[i]) {
      if (s.phase === 'none' || s.phase === 'mhv' || (s.phase === 'inside' && s.dipped)) push(i, 'EXTREME', 'BUY');
      s.phase = 'extreme'; s.idx = i; s.dipped = false;
    } else if (s.phase === 'extreme') {
      if (closes[i] > low[i]) { s.phase = 'inside'; s.dipped = closes[i] > mid[i]; }
    } else if (s.phase === 'inside') {
      if (closes[i] > mid[i]) s.dipped = true;
      if (i - s.idx > MAX_AGE) s.phase = 'none';
      else if (s.dipped && lows[i] <= low[i] && closes[i] > low[i]) { push(i, 'MHV', 'BUY'); s.phase = 'mhv'; s.idx = i; }
    } else if (s.phase === 'mhv' && i - s.idx > MAX_AGE) s.phase = 'none';
  }

  // Setup aktif = sisi dengan peristiwa terbaru yang belum kadaluarsa.
  let dir = null, st = null;
  for (const d of ['SELL', 'BUY']) {
    const x = side[d];
    if (x.phase !== 'none' && n - x.idx <= MAX_AGE && (st == null || x.idx > st.idx)) { dir = d; st = x; }
  }

  let stage = 'NONE', reentry = false, zone = null, note = `Belum ada setup Extreme/MHV dalam ${MAX_AGE} bar terakhir.`;
  if (st) {
    const age = n - st.idx;
    if (st.phase === 'extreme') {
      stage = 'EXTREME';
      note = dir === 'SELL'
        ? 'Extreme Sell: MA5 High di atas Top BB. Tunggu candle reversal dan harga kembali masuk BB.'
        : 'Extreme Buy: MA5 Low di bawah Low BB. Tunggu candle reversal dan harga kembali masuk BB.';
    } else if (st.phase === 'inside') {
      stage = 'POST_EXTREME';
      note = `Harga sudah kembali ke dalam BB setelah Extreme ${dir === 'SELL' ? 'Sell' : 'Buy'}${st.dipped ? ' dan sempat melewati Mid BB' : ''}. Menunggu MHV atau re-entry.`;
    } else {
      stage = 'MHV';
      note = `MHV ${dir === 'SELL' ? 'Sell' : 'Buy'}: harga menyentuh ${dir === 'SELL' ? 'Top' : 'Low'} BB lagi tapi gagal tutup di luar band.`;
    }
    // Zona re-entry: pullback ke MA5/10 setelah arah terbentuk.
    if ((stage === 'POST_EXTREME' || stage === 'MHV') && st.dipped) {
      if (dir === 'SELL') {
        const zl = Math.min(hi5[n], hi10[n]), zh = Math.max(hi5[n], hi10[n]);
        zone = { low: zl, high: zh };
        if (highs[n] >= zl && closes[n] <= zh && closes[n] < top[n]) reentry = true;
      } else {
        const zl = Math.min(lo5[n], lo10[n]), zh = Math.max(lo5[n], lo10[n]);
        zone = { low: zl, high: zh };
        if (lows[n] <= zh && closes[n] >= zl && closes[n] > low[n]) reentry = true;
      }
      if (reentry) note += ` Harga sedang di zona MA5/10 ${dir === 'SELL' ? 'High' : 'Low'} (area re-entry).`;
      else note += ` Zona re-entry: ${zone.low.toFixed(4)} - ${zone.high.toFixed(4)}.`;
    }
  }

  // Harga ekstrem sejak Extreme terakhir searah setup (dasar penempatan SL).
  let setup = null;
  if (st) {
    for (let k = events.length - 1; k >= 0; k--) {
      if (events[k].dir === dir && events[k].type === 'EXTREME') {
        const s0 = events[k].index;
        const extremePrice = dir === 'SELL' ? Math.max(...highs.slice(s0, n + 1)) : Math.min(...lows.slice(s0, n + 1));
        setup = { dir, startIndex: s0, extremePrice };
        break;
      }
    }
  }

  return {
    direction: dir, stage, reentry, zone, note, setup,
    last: { close: closes[n], top: top[n], mid: mid[n], low: low[n] },
    age: st ? n - st.idx : null,
    lastClosedTime: candles[n].time,
    events: events.slice(-14),
    series: {
      top: pair(candles, top), mid: pair(candles, mid), low: pair(candles, low),
      hi5: pair(candles, hi5), hi10: pair(candles, hi10), lo5: pair(candles, lo5), lo10: pair(candles, lo10),
    },
  };
}

function buildBBMA(candles, htfCandles, htfInterval) {
  const tf = computeBBMA(candles);
  let htf = null;
  if (htfCandles && htfCandles.length >= 60) {
    const h = computeBBMA(htfCandles);
    htf = { interval: htfInterval, direction: h.direction, stage: h.stage, reentry: h.reentry, note: h.note, age: h.age };
  }
  let alignment = 'Belum ada setup di salah satu timeframe.';
  let aligned = null;
  if (tf.direction && htf && htf.direction) {
    aligned = tf.direction === htf.direction;
    alignment = aligned ? `Searah: ${tf.direction} di timeframe ini dan di timeframe besar.` : 'Berlawanan: setup timeframe ini melawan timeframe besar.';
  } else if (tf.direction && !htf) alignment = 'Data timeframe besar tidak tersedia.';
  return { tf, htf, aligned, alignment };
}

module.exports = { buildBBMA, HTF };

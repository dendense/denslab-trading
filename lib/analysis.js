'use strict';
const I = require('./indicators');

const last = a => a[a.length - 1];

// Ubah kline Bybit (terbaru dulu) menjadi candle urut lama -> baru.
function parseKlines(list) {
  return list
    .map(r => ({
      time: Math.floor(Number(r[0]) / 1000),
      open: +r[1], high: +r[2], low: +r[3], close: +r[4], volume: +r[5],
    }))
    .sort((a, b) => a.time - b.time);
}

function analyze(candles) {
  const closes = candles.map(c => c.close);
  const vols = candles.map(c => c.volume);
  const ema20 = I.ema(closes, 20), ema50 = I.ema(closes, 50), ema100 = I.ema(closes, 100), ema200 = I.ema(closes, 200);
  const rsi14 = I.rsi(closes, 14);
  const atr14 = I.atr(candles, 14);
  const m = I.macd(closes);
  const bb = I.bollinger(closes);
  const vw = I.vwap(candles);
  const volSma = I.sma(vols, 20);

  const n = candles.length - 1;
  const price = closes[n];
  const v = {
    price,
    ema20: ema20[n], ema50: ema50[n], ema100: ema100[n], ema200: ema200[n],
    rsi: rsi14[n], atr: atr14[n],
    macd: m.line[n], macdSignal: m.signal[n], macdHist: m.hist[n], macdHistPrev: m.hist[n - 1],
    bbUpper: bb.upper[n], bbLower: bb.lower[n], bbMid: bb.mid[n],
    vwap: vw[n],
    volRatio: volSma[n] ? vols[n] / volSma[n] : null,
  };

  // Skor bias: -6 (sangat bearish) .. +6 (sangat bullish). Murni hitungan indikator.
  let score = 0;
  const reasons = [];
  const add = (pts, text) => { score += pts; reasons.push({ pts, text }); };

  if (v.ema20 != null && v.ema50 != null) {
    if (price > v.ema20 && v.ema20 > v.ema50) add(2, 'Harga > EMA20 > EMA50 (tren naik jangka pendek)');
    else if (price < v.ema20 && v.ema20 < v.ema50) add(-2, 'Harga < EMA20 < EMA50 (tren turun jangka pendek)');
    else reasons.push({ pts: 0, text: 'EMA20/EMA50 campur (tidak ada tren jelas)' });
  }
  if (v.ema200 != null) {
    if (price > v.ema200) add(1, 'Harga di atas EMA200');
    else add(-1, 'Harga di bawah EMA200');
  }
  if (v.macdHist != null) {
    const rising = v.macdHistPrev != null && v.macdHist > v.macdHistPrev;
    if (v.macdHist > 0) add(1, `MACD histogram positif${rising ? ' dan menguat' : ' tapi melemah'}`);
    else add(-1, `MACD histogram negatif${rising ? ' tapi membaik' : ' dan melemah'}`);
  }
  if (v.rsi != null) {
    if (v.rsi >= 55) add(1, `RSI ${v.rsi.toFixed(1)} (momentum naik)`);
    else if (v.rsi <= 45) add(-1, `RSI ${v.rsi.toFixed(1)} (momentum turun)`);
    else reasons.push({ pts: 0, text: `RSI ${v.rsi.toFixed(1)} (netral)` });
  }
  if (v.vwap != null) {
    if (price > v.vwap) add(1, 'Harga di atas VWAP harian');
    else add(-1, 'Harga di bawah VWAP harian');
  }

  const warnings = [];
  if (v.rsi != null && v.rsi >= 70) warnings.push('RSI overbought (>=70): risiko koreksi meningkat');
  if (v.rsi != null && v.rsi <= 30) warnings.push('RSI oversold (<=30): risiko pantulan meningkat');
  if (v.bbUpper != null && price > v.bbUpper) warnings.push('Harga di luar Bollinger atas (sudah meregang)');
  if (v.bbLower != null && price < v.bbLower) warnings.push('Harga di luar Bollinger bawah (sudah meregang)');
  if (v.volRatio != null && v.volRatio < 0.5) warnings.push('Volume sepi (<50% rata-rata 20 bar): sinyal kurang andal');
  if (v.bbUpper != null && v.bbMid) {
    const width = (v.bbUpper - v.bbLower) / v.bbMid;
    if (width < 0.01) warnings.push('Bollinger menyempit (squeeze): potensi pergerakan besar, arah belum jelas');
  }

  let bias = 'NETRAL';
  if (score >= 4) bias = 'BULLISH KUAT';
  else if (score >= 2) bias = 'BULLISH';
  else if (score <= -4) bias = 'BEARISH KUAT';
  else if (score <= -2) bias = 'BEARISH';

  // Level: swing terdekat di atas/bawah harga + high/low periode.
  const sw = I.swings(candles, 3);
  const above = sw.highs.map(s => s.price).filter(p => p > price).sort((a, b) => a - b);
  const below = sw.lows.map(s => s.price).filter(p => p < price).sort((a, b) => b - a);
  const rangeSlice = candles.slice(-200);
  const levels = {
    resistance: above.slice(0, 3),
    support: below.slice(0, 3),
    rangeHigh: Math.max(...rangeSlice.map(c => c.high)),
    rangeLow: Math.min(...rangeSlice.map(c => c.low)),
  };

  // Referensi jarak berbasis ATR (hitungan volatilitas, bukan rekomendasi entry).
  const atrRef = v.atr == null ? null : {
    atr: v.atr,
    atrPct: (v.atr / price) * 100,
    x1: v.atr, x15: v.atr * 1.5, x2: v.atr * 2,
  };

  return {
    values: v, score, bias, reasons, warnings, levels, atrRef,
    series: {
      ema20: pair(candles, ema20), ema50: pair(candles, ema50), ema100: pair(candles, ema100), ema200: pair(candles, ema200),
      vwap: pair(candles, vw),
    },
  };
}

function pair(candles, arr) {
  const out = [];
  candles.forEach((c, i) => { if (arr[i] != null) out.push({ time: c.time, value: arr[i] }); });
  return out;
}

module.exports = { parseKlines, analyze };

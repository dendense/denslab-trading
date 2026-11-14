'use strict';
// Filter regime pasar untuk engine portofolio: entry baru hanya saat harga close acuan (bawaan BTC harian)
// di atas EMA-nya. Hasil riset 2026-11-14: Donchian 4H long-only 0.11R -> 0.38R per trade dengan BTC > EMA100.
// Hanya memakai candle acuan yang SUDAH close sebelum waktu entry (tanpa lookahead).
const I = require('./indicators');

const SEC = { D: 86400, '240': 14400, '60': 3600 };
const emaCache = new WeakMap();

/**
 * @param candles candle acuan urut lama->baru (boleh termasuk candle yang sedang berjalan; diabaikan otomatis)
 * @param t       waktu entry (detik, open bar entry)
 * @param cfg     { interval: 'D', ema: 100 }
 * @returns { ok, close, ema, time } — ok=false juga bila data belum cukup
 */
function regimeAt(candles, t, cfg) {
  const len = SEC[cfg.interval] || 86400;
  let ema = emaCache.get(candles);
  if (!ema || ema.n !== cfg.ema) { ema = { n: cfg.ema, v: I.ema(candles.map(c => c.close), cfg.ema) }; emaCache.set(candles, ema); }
  let lo = 0, hi = candles.length - 1, j = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (candles[m].time + len <= t) { j = m; lo = m + 1; } else hi = m - 1; }
  if (j < 0 || ema.v[j] == null) return { ok: false, close: null, ema: null, time: null };
  return { ok: candles[j].close > ema.v[j], close: candles[j].close, ema: ema.v[j], time: candles[j].time };
}

module.exports = { regimeAt };

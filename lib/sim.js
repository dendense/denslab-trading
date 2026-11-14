'use strict';
// Simulasi posisi per candle (dipakai backtest dan mode paper). Asumsi konservatif:
//  - Entry market di open candle, fee taker.
//  - Jika SL dan TP tersentuh di candle yang sama, SL dianggap kena dulu.
//  - Gap melewati SL keluar di harga open (lebih buruk). TP dieksekusi sebagai market (fee taker).
//  - Slippage tambahan `slip` (desimal) dikenakan pada entry dan exit SL. Funding tidak dihitung.

function openPosition(sig, size, candle, opts = {}) {
  const slip = opts.slip ?? 0.0002;
  const fill = sig.dir === 'BUY' ? candle.open * (1 + slip) : candle.open * (1 - slip);
  return {
    dir: sig.dir, symbol: sig.symbol, entry: fill, sl: sig.sl, tp: sig.tp,
    qty: size.qty, leverage: size.leverage, liq: size.liqPrice,
    openTime: candle.time, bars: 0, fees: fill * size.qty * (opts.fee ?? 0.00055),
  };
}

// Proses satu candle. Kembalikan {closed:true, exit, reason, pnl} atau null jika masih terbuka.
function step(pos, c, opts = {}) {
  const fee = opts.fee ?? 0.00055, slip = opts.slip ?? 0.0002;
  const buy = pos.dir === 'BUY';
  let exit = null, reason = null;
  const slHit = buy ? c.low <= pos.sl : c.high >= pos.sl;
  // Di candle entry hanya SL yang dicek (urutan harga di dalam candle tidak diketahui).
  const tpHit = !opts.entryBar && (buy ? c.high >= pos.tp : c.low <= pos.tp);
  if (slHit) {
    const gap = buy ? c.open < pos.sl : c.open > pos.sl;
    exit = gap ? c.open : pos.sl;
    exit = buy ? exit * (1 - slip) : exit * (1 + slip);
    reason = gap ? 'SL (gap)' : 'SL';
  } else if (tpHit) {
    exit = pos.tp; reason = 'TP';
  }
  pos.bars++;
  if (!exit && opts.maxBars && pos.bars >= opts.maxBars) { exit = c.close; reason = 'waktu habis'; }
  if (!exit) return null;
  return close(pos, exit, reason, c.time, fee);
}

function close(pos, exit, reason, time, fee = 0.00055) {
  const gross = (pos.dir === 'BUY' ? exit - pos.entry : pos.entry - exit) * pos.qty;
  const fees = pos.fees + exit * pos.qty * fee;
  return { closed: true, exit, reason, closeTime: time, pnl: gross - fees, fees };
}

module.exports = { openPosition, step, close };

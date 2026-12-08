'use strict';
// Fair Value Gap (FVG) dari pola 3 candle:
//   bullish: low candle ke-3 > high candle ke-1  → zona [high c1, low c3]
//   bearish: high candle ke-3 < low candle ke-1  → zona [high c3, low c1]
// Candle ke-3 harus sudah close (candle terakhir yang masih berjalan tidak membentuk FVG),
// tetapi ikut dipakai untuk mengecek apakah gap sudah terisi.
// Gap dianggap terisi (dibuang) bila harga kemudian menembus seluruh zona:
//   bullish terisi bila low ≤ bawah zona; bearish terisi bila high ≥ atas zona.
// time = waktu buka candle tengah (candle impuls yang meninggalkan gap).

function findFvgs(candles, { max = 10 } = {}) {
  const c = candles || [], n = c.length, out = [];
  for (let i = 2; i <= n - 2; i++) {
    let z = null;
    if (c[i].low > c[i - 2].high) z = { dir: 'bull', bottom: c[i - 2].high, top: c[i].low };
    else if (c[i].high < c[i - 2].low) z = { dir: 'bear', bottom: c[i].high, top: c[i - 2].low };
    if (!z) continue;
    let filled = false;
    for (let k = i + 1; k < n && !filled; k++) filled = z.dir === 'bull' ? c[k].low <= z.bottom : c[k].high >= z.top;
    if (!filled) out.push({ ...z, time: c[i - 1].time });
  }
  return out.slice(-max);
}

module.exports = { findFvgs };

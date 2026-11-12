'use strict';
// Kalkulator level referensi dari setup BBMA. Murni aturan mekanis, BUKAN rekomendasi:
//   Entry zone : zona MA5/10 High (SELL) atau Low (BUY) saat setup Extreme/MHV aktif
//   SL         : di balik harga ekstrem sejak Extreme terakhir + buffer 0.25 ATR (minimal 0.5 ATR dari entry)
//   TP1 / TP2  : Mid BB dan band berlawanan (Low BB untuk SELL, Top BB untuk BUY)
// Semua angka dihitung dari candle close terakhir.
const SL_BUFFER_ATR = 0.25;
const MIN_RISK_ATR = 0.5;

function buildPlan(bbma, atr, price) {
  const t = bbma.tf;
  if (!t.direction) return { available: false, reason: 'Belum ada setup BBMA (Extreme/MHV) yang aktif.' };
  if (t.stage === 'EXTREME') {
    return { available: false, reason: 'Masih tahap Extreme: tunggu harga kembali ke dalam BB dan melewati Mid BB. Zona re-entry belum terbentuk.' };
  }
  if (!t.zone) {
    return { available: false, reason: 'Harga sudah kembali ke dalam BB setelah Extreme tapi belum melewati Mid BB: zona re-entry belum terbentuk.' };
  }
  if (!t.setup || !atr) return { available: false, reason: 'Data setup belum cukup untuk menghitung level.' };

  const dir = t.direction, z = t.zone, L = t.last;
  const inZone = t.reentry;
  const zoneMid = (z.low + z.high) / 2;
  const entry = inZone ? Math.min(Math.max(price, z.low), z.high) : zoneMid;

  let sl = dir === 'SELL' ? t.setup.extremePrice + SL_BUFFER_ATR * atr : t.setup.extremePrice - SL_BUFFER_ATR * atr;
  let slNote = 'di balik harga ekstrem + 0.25 ATR';
  if (Math.abs(entry - sl) < MIN_RISK_ATR * atr) {
    sl = dir === 'SELL' ? entry + MIN_RISK_ATR * atr : entry - MIN_RISK_ATR * atr;
    slNote = 'minimal 0.5 ATR dari entry (ekstrem terlalu dekat)';
  }
  const risk = Math.abs(entry - sl);

  const tp = (price0, name) => {
    const valid = dir === 'SELL' ? price0 < entry : price0 > entry;
    return { name, price: price0, valid, rr: valid ? Math.abs(price0 - entry) / risk : null };
  };
  const tp1 = tp(L.mid, 'Mid BB');
  const tp2 = tp(dir === 'SELL' ? L.low : L.top, dir === 'SELL' ? 'Low BB' : 'Top BB');

  const warnings = [];
  if (!inZone) warnings.push('Harga belum di zona re-entry: ini rencana level, bukan kondisi entry sekarang.');
  if (!tp1.valid) warnings.push('TP1 (Mid BB) sudah terlewati oleh harga entry.');
  else if (tp1.rr < 1) warnings.push(`RR ke TP1 hanya ${tp1.rr.toFixed(2)}: potensi kecil dibanding risiko.`);
  if (risk > 3 * atr) warnings.push(`Jarak SL ${(risk / atr).toFixed(1)}x ATR: lebar, ukuran posisi akan sangat kecil.`);
  if (bbma.aligned === false) warnings.push('Setup melawan timeframe besar.');
  else if (bbma.aligned == null) warnings.push('Timeframe besar belum punya setup yang bisa dibandingkan.');
  if (t.age != null && t.age > 30) warnings.push(`Setup sudah ${t.age} bar: makin tua makin kurang relevan.`);

  return {
    available: true, dir, stage: t.stage, inZone,
    entryZone: { low: z.low, high: z.high }, entry,
    sl, slNote, risk, riskAtr: risk / atr, tp1, tp2, warnings,
    basis: [
      `Zona entry: MA5/10 ${dir === 'SELL' ? 'High' : 'Low'}`,
      `SL: ${slNote}`,
      'TP: Mid BB dan band berlawanan (dihitung dari close terakhir; band bergerak tiap candle)',
    ],
  };
}

module.exports = { buildPlan };

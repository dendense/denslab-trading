'use strict';
// Aturan entry otomatis di atas setup BBMA OA + rencana level yang sudah ada di dashboard.
// Dipakai identik oleh backtest, paper, dan live supaya hasil backtest mewakili perilaku bot.
//
// Syarat entry (semua harus terpenuhi, dari candle yang SUDAH close):
//  1. Setup BBMA aktif (Extreme/MHV) dan zona re-entry terbentuk
//  2. Harga sedang di zona re-entry (MA5/10)
//  3. Searah dengan timeframe besar (jika requireHtfAlign)
//  4. RR ke target >= minRR, jarak SL <= maxRiskAtr x ATR, umur setup <= maxSetupAge bar
// Entry market di open candle berikutnya. SL = rencana SL, TP = Mid BB (tp1) atau band berlawanan (tp2).
const I = require('./indicators');
const { buildBBMA } = require('./bbma');
const { buildPlan } = require('./plan');

const DEFAULT_STRATEGY = {
  interval: '15',
  htfInterval: '60',
  requireHtfAlign: true,
  target: 'tp1',      // 'tp1' (Mid BB) | 'tp2' (band berlawanan) | 'auto' (tp2 jika tp1 RR < minRR)
  minRR: 1.2,
  maxRiskAtr: 3,
  maxSetupAge: 30,
  maxBarsInTrade: 96, // tutup paksa setelah N bar (96 x 15m = 24 jam)
};

/**
 * @param candles    candle TF entry, urut lama->baru; elemen terakhir = candle yang sedang berjalan
 * @param htfCandles candle TF besar, sama (elemen terakhir sedang berjalan)
 * @param price      harga acuan saat ini (open candle berjalan)
 */
function evaluateSignal(candles, htfCandles, price, s = DEFAULT_STRATEGY) {
  if (candles.length < 60) return { signal: null, reason: 'data candle kurang' };
  const bbma = buildBBMA(candles, htfCandles, s.htfInterval);
  const atrArr = I.atr(candles, 14);
  const atr = atrArr[candles.length - 2];
  const plan = buildPlan(bbma, atr, price);
  if (!plan.available) return { signal: null, reason: plan.reason };
  if (!plan.inZone) return { signal: null, reason: 'harga belum di zona re-entry' };
  if (s.requireHtfAlign && bbma.aligned !== true) return { signal: null, reason: 'tidak searah timeframe besar' };
  if (bbma.tf.age != null && bbma.tf.age > s.maxSetupAge) return { signal: null, reason: `setup terlalu tua (${bbma.tf.age} bar)` };
  if (plan.riskAtr > s.maxRiskAtr) return { signal: null, reason: `SL terlalu lebar (${plan.riskAtr.toFixed(1)} ATR)` };

  // Hitung ulang RR terhadap harga entry nyata (market di harga sekarang).
  const dir = plan.dir, entry = price, sl = plan.sl;
  if (dir === 'BUY' ? sl >= entry : sl <= entry) return { signal: null, reason: 'harga sudah melewati SL' };
  // SL terlalu sempit -> fee bolak-balik memakan porsi besar dari risiko dan noise mudah menyentuh SL.
  const slPct = Math.abs(entry - sl) / entry * 100;
  if (s.minSlPct && slPct < s.minSlPct) return { signal: null, reason: `SL terlalu sempit (${slPct.toFixed(2)}% < ${s.minSlPct}%)` };
  const rr = tp => (dir === 'BUY' ? tp > entry : tp < entry) ? Math.abs(tp - entry) / Math.abs(entry - sl) : -1;
  const r1 = rr(plan.tp1.price), r2 = rr(plan.tp2.price);
  let tp, r, tpName;
  if (s.target === 'tp2') { tp = plan.tp2.price; r = r2; tpName = plan.tp2.name; }
  else if (s.target === 'auto' && r1 < s.minRR) { tp = plan.tp2.price; r = r2; tpName = plan.tp2.name; }
  else { tp = plan.tp1.price; r = r1; tpName = plan.tp1.name; }
  if (r < s.minRR) return { signal: null, reason: `RR ${r.toFixed(2)} < ${s.minRR}` };

  return {
    signal: { dir, entry, sl, tp, rr: r, tpName, stage: plan.stage, riskAtr: plan.riskAtr, atr },
    reason: `${plan.stage} ${dir}, re-entry MA5/10, searah HTF, RR ${r.toFixed(2)} ke ${tpName}`,
  };
}

module.exports = { DEFAULT_STRATEGY, evaluateSignal };

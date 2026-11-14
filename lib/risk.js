'use strict';
// Manajemen risiko auto-trader: tier compounding, ukuran posisi, dan pengaman (guardrail).
// Murni fungsi (tanpa I/O) supaya bisa dites dan dipakai sama persis oleh backtest, paper, dan live.
//
// Prinsip:
//  - Risiko per trade = % dari EQUITY SAAT INI (compounding otomatis: equity naik -> nominal risiko naik).
//  - Leverage TIDAK menentukan risiko. Risiko ditentukan jarak SL x qty. Leverage hanya menentukan margin
//    yang dikunci dan jarak likuidasi. Bot memakai leverage TERKECIL yang cukup untuk margin, dibatasi
//    plafon tier, dan menolak trade jika likuidasi lebih dekat dari SL.
//  - Tier naik baru setelah equity >= 3x modal awal (profit 200%), lalu bertahap. Turun lagi otomatis
//    jika equity jatuh di bawah ambang tier dikurangi buffer, atau drawdown dari puncak terlalu dalam.

const DEFAULT_TIERS = [
  // minMultiple = equity / modal awal. 3x = profit 200%.
  { minMultiple: 0, riskPct: 2.0, maxLeverage: 10 },
  { minMultiple: 3, riskPct: 2.5, maxLeverage: 12 },
  { minMultiple: 5, riskPct: 3.0, maxLeverage: 15 },
  { minMultiple: 8, riskPct: 3.5, maxLeverage: 20 },
  { minMultiple: 12, riskPct: 4.0, maxLeverage: 25 },
];

const floorStep = (v, step) => Math.floor(v / step + 1e-9) * step;
const decimals = step => { const s = String(step); return s.includes('.') ? s.split('.')[1].length : 0; };
const roundStep = (v, step) => Number(floorStep(v, step).toFixed(decimals(step)));

// Tentukan tier dengan histeresis: naik saat equity >= ambang, turun saat < ambang x (1 - demoteBuffer).
// Drawdown dari puncak >= peakDrawdownDemotePct memaksa turun satu tier dari tier sekarang.
function resolveTier(cfg, state, equity) {
  const tiers = cfg.tiers || DEFAULT_TIERS;
  const base = cfg.initialCapital;
  const buf = cfg.demoteBuffer ?? 0.1;
  // Setelah demosi karena drawdown, naik tier lagi hanya jika equity melewati puncak lama (promoteAbove).
  const lock = state.promoteAbove || 0;
  let t = Math.min(state.tier ?? 0, tiers.length - 1);
  while (t + 1 < tiers.length && equity >= tiers[t + 1].minMultiple * base && equity >= lock) t++;
  while (t > 0 && equity < tiers[t].minMultiple * base * (1 - buf)) t--;
  const peak = Math.max(state.peakEquity ?? equity, equity);
  const ddPct = peak > 0 ? (1 - equity / peak) * 100 : 0;
  let reason = null;
  if (t > 0 && ddPct >= (cfg.peakDrawdownDemotePct ?? 25)) {
    t -= 1; // satu tier per kejadian; refreshState me-reset puncak agar tidak turun berulang tiap tick
    reason = `drawdown ${ddPct.toFixed(1)}% dari puncak`;
  }
  return { index: t, ...tiers[t], peak, ddPct, reason };
}

/**
 * Hitung ukuran posisi.
 * @param p.equity      equity sekarang (USDT)
 * @param p.entry, p.sl harga
 * @param p.riskPct, p.maxLeverage dari tier
 * @param p.inst        { minOrderQty, qtyStep, minNotionalValue, maxLeverage }
 * @param p.fee         fee taker (desimal), dipakai untuk entry market dan keluar SL
 * @param p.maxRiskOvershoot  izinkan risiko aktual sampai x kali target saat dibulatkan ke qty minimum (1 = tidak)
 * @param p.maxMarginUse      porsi equity maksimal yang boleh dikunci sebagai margin (mis. 0.9)
 * @param p.mmr         maintenance margin rate perkiraan
 * @param p.marginEquity  dana yang boleh dipakai sebagai margin posisi ini (bawaan = equity). Untuk multi-posisi
 *                        isi jatah per slot supaya satu posisi tidak memakan margin posisi lain.
 */
function sizePosition(p) {
  const { equity, entry, sl, riskPct, maxLeverage, inst } = p;
  const fee = p.fee ?? 0.00055;
  const overshoot = p.maxRiskOvershoot ?? 1;
  const marginUse = p.maxMarginUse ?? 0.9;
  const mmr = p.mmr ?? 0.005;
  if (!(equity > 0 && entry > 0 && sl > 0) || entry === sl) return { ok: false, reason: 'input tidak valid' };

  const riskUsd = equity * riskPct / 100;
  const perUnit = Math.abs(entry - sl) + entry * fee + sl * fee; // rugi per unit jika SL kena, termasuk fee
  const levCap = Math.min(maxLeverage, inst.maxLeverage ?? maxLeverage);
  const mEq = p.marginEquity ?? equity;
  const maxQtyByMargin = (mEq * marginUse * levCap) / entry;

  let qty = roundStep(Math.min(riskUsd / perUnit, maxQtyByMargin), inst.qtyStep);
  if (qty < inst.minOrderQty) {
    const minRisk = inst.minOrderQty * perUnit;
    if (minRisk <= riskUsd * overshoot && inst.minOrderQty <= maxQtyByMargin) qty = inst.minOrderQty;
    else return {
      ok: false,
      reason: `modal terlalu kecil: qty minimum ${inst.minOrderQty} berisiko $${minRisk.toFixed(2)} (target $${riskUsd.toFixed(2)})`,
    };
  }
  const notional = qty * entry;
  if (notional < (inst.minNotionalValue ?? 5)) {
    return { ok: false, reason: `nilai posisi $${notional.toFixed(2)} di bawah minimum Bybit $${inst.minNotionalValue ?? 5}` };
  }
  const leverage = Math.max(1, Math.ceil(notional / (mEq * marginUse)));
  if (leverage > levCap) return { ok: false, reason: `butuh leverage ${leverage}x, plafon tier ${levCap}x` };

  // Perkiraan likuidasi isolated: jarak = 1/lev - mmr. SL harus jelas lebih dekat dari likuidasi.
  const slDist = Math.abs(entry - sl) / entry;
  const liqDist = 1 / leverage - mmr;
  if (slDist >= liqDist * 0.8) {
    return { ok: false, reason: `SL ${(slDist * 100).toFixed(2)}% terlalu dekat dengan likuidasi (~${(liqDist * 100).toFixed(2)}%)` };
  }
  const liqPrice = entry > sl ? entry * (1 - liqDist) : entry * (1 + liqDist);
  return {
    ok: true, qty, notional, leverage,
    margin: notional / leverage,
    riskUsd: qty * perUnit, targetRiskUsd: riskUsd,
    liqPrice,
  };
}

const dayKey = ms => new Date(ms).toISOString().slice(0, 10);

// Pengaman: kembalikan alasan blokir, atau null jika boleh membuka trade baru.
function guard(cfg, state, equity, now) {
  const g = cfg.guards || {};
  if (state.halted) return `bot dihentikan: ${state.halted}`;
  if (equity <= cfg.initialCapital * (g.killSwitchMultiple ?? 0.5)) {
    return `KILL SWITCH: equity $${equity.toFixed(2)} <= ${(g.killSwitchMultiple ?? 0.5) * 100}% modal awal`;
  }
  if (state.pauseUntil && now < state.pauseUntil) {
    return `jeda sampai ${new Date(state.pauseUntil).toISOString()} (${state.pauseReason || ''})`;
  }
  const day = state.day && state.day.key === dayKey(now) ? state.day : null;
  if (day && day.startEquity > 0) {
    const lossPct = (1 - equity / day.startEquity) * 100;
    if (lossPct >= (g.maxDailyLossPct ?? 8)) return `rugi harian ${lossPct.toFixed(1)}% >= batas ${g.maxDailyLossPct ?? 8}%`;
    if (day.trades >= (g.maxTradesPerDay ?? 6)) return `sudah ${day.trades} trade hari ini (batas ${g.maxTradesPerDay ?? 6})`;
  }
  return null;
}

// Perbarui state setelah equity diketahui (awal hari, puncak, tier).
function refreshState(cfg, state, equity, now) {
  const key = dayKey(now);
  if (!state.day || state.day.key !== key) state.day = { key, startEquity: equity, trades: 0, pnl: 0 };
  const tier = resolveTier(cfg, state, equity);
  const events = [];
  if (tier.index !== (state.tier ?? 0)) {
    events.push(`Tier ${state.tier ?? 0} -> ${tier.index} (risk ${tier.riskPct}%, lev maks ${tier.maxLeverage}x)${tier.reason ? ' karena ' + tier.reason : ''}`);
    state.tier = tier.index;
  }
  if (tier.reason) { // demosi karena drawdown: kunci promosi sampai puncak lama terlampaui, reset puncak
    state.promoteAbove = tier.peak;
    state.peakEquity = equity;
  }
  if (state.promoteAbove && equity >= state.promoteAbove) state.promoteAbove = 0;
  state.peakEquity = Math.max(state.peakEquity ?? equity, equity);
  return { tier, events };
}

// Catat hasil trade tertutup ke state (streak rugi -> jeda).
function recordClose(cfg, state, pnl, now) {
  const g = cfg.guards || {};
  if (state.day) state.day.pnl += pnl;
  state.lossStreak = pnl < 0 ? (state.lossStreak || 0) + 1 : 0;
  if (state.lossStreak >= (g.maxConsecutiveLosses ?? 4)) {
    state.pauseUntil = now + (g.pauseHoursAfterStreak ?? 12) * 3600e3;
    state.pauseReason = `${state.lossStreak} rugi beruntun`;
    state.lossStreak = 0;
  }
}

module.exports = { DEFAULT_TIERS, resolveTier, sizePosition, guard, refreshState, recordClose, roundStep, dayKey };

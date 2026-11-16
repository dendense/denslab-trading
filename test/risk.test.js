'use strict';
const assert = require('assert');
const risk = require('../lib/risk');
const sim = require('../lib/sim');
const { runBacktest } = require('../lib/backtest');
const cfg = require('../bot/config.json');

let n = 0;
const t = (name, fn) => { fn(); n++; console.log('ok -', name); };

const SOL = { minOrderQty: 0.1, qtyStep: 0.1, minNotionalValue: 5, maxLeverage: 100 };
const ETH = { minOrderQty: 0.01, qtyStep: 0.01, minNotionalValue: 5, maxLeverage: 100 };

t('risiko 2% dari $20 = $0.40, qty dibulatkan ke bawah', () => {
  const s = risk.sizePosition({ equity: 20, entry: 150, sl: 147, riskPct: 2, maxLeverage: 10, inst: SOL });
  assert.ok(s.ok, s.reason);
  assert.ok(s.riskUsd <= 0.4 * 1.25 + 1e-9);
  assert.strictEqual(Math.round(s.qty * 10) / 10, s.qty);
  assert.ok(s.leverage >= 1 && s.leverage <= 10);
});

t('qty minimum terlalu berisiko -> ditolak', () => {
  const s = risk.sizePosition({ equity: 20, entry: 3000, sl: 2940, riskPct: 2, maxLeverage: 10, inst: ETH });
  assert.strictEqual(s.ok, false);
  assert.match(s.reason, /modal terlalu kecil/);
});

t('leverage minimum yang cukup dipakai, tidak melebihi plafon tier', () => {
  const s = risk.sizePosition({ equity: 20, entry: 150, sl: 149.4, riskPct: 2, maxLeverage: 10, inst: SOL });
  assert.ok(s.ok, s.reason);
  assert.ok(s.margin <= 20 * 0.9 + 1e-9);
  assert.ok(s.leverage <= 10);
});

t('SL harus lebih dekat dari likuidasi', () => {
  const s = risk.sizePosition({ equity: 20, entry: 150, sl: 120, riskPct: 50, maxLeverage: 10, inst: SOL, maxMarginUse: 0.05 });
  assert.strictEqual(s.ok, false);
});

t('tier naik di 3x modal (profit 200%), bukan sebelumnya', () => {
  const st = { tier: 0 };
  assert.strictEqual(risk.refreshState(cfg, st, 59, 0).tier.index, 0);
  assert.strictEqual(risk.refreshState(cfg, st, 60, 0).tier.index, 1);
  assert.strictEqual(risk.refreshState(cfg, st, 100, 0).tier.index, 2);
});

t('tier turun dengan buffer dan karena drawdown dari puncak', () => {
  const st = { tier: 0 };
  risk.refreshState(cfg, st, 100, 0); // tier 2 (5x)
  assert.strictEqual(st.tier, 2);
  risk.refreshState(cfg, st, 92, 0); // > 100*0.9, dd 8% -> tetap
  assert.strictEqual(st.tier, 2);
  risk.refreshState(cfg, st, 74, 0); // dd 26% -> turun satu; juga di bawah 90 -> tier 1
  assert.ok(st.tier <= 1);
  const before = st.tier;
  risk.refreshState(cfg, st, 95, 0); // belum melewati puncak lama (100) -> tidak naik lagi
  assert.strictEqual(st.tier, before);
  risk.refreshState(cfg, st, 101, 0);
  assert.strictEqual(st.tier, 2);
});

t('guard: kill switch, rugi harian, streak', () => {
  const st = { tier: 0 };
  risk.refreshState(cfg, st, 20, 0);
  assert.strictEqual(risk.guard(cfg, st, 20, 0), null);
  assert.match(risk.guard(cfg, st, 10, 0), /KILL/);
  assert.match(risk.guard(cfg, st, 18, 0), /rugi harian/);
  for (let i = 0; i < 4; i++) risk.recordClose(cfg, st, -0.4, 1000);
  assert.match(risk.guard(cfg, st, 19.9, 2000), /jeda/);
});

t('sim: SL dan TP di candle sama -> SL; candle entry hanya cek SL', () => {
  const pos = sim.openPosition({ dir: 'BUY', sl: 99, tp: 102, symbol: 'X' }, { qty: 1, leverage: 1 }, { open: 100, time: 0 });
  assert.strictEqual(sim.step({ ...pos }, { open: 100, high: 103, low: 98, close: 100 }).reason, 'SL');
  assert.strictEqual(sim.step({ ...pos }, { open: 100, high: 103, low: 99.5, close: 101 }, { entryBar: true }), null);
});

t('backtest berjalan end-to-end di data sintetis dan konsisten', () => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const mk = (step, count) => {
    const out = []; let p = 150;
    for (let i = 0; i < count; i++) {
      const o = p; p = Math.max(1, p * (1 + (rnd() - 0.5) * 0.012 + Math.sin(i / 40) * 0.002));
      out.push({ time: i * step, open: o, high: Math.max(o, p) * (1 + rnd() * 0.003), low: Math.min(o, p) * (1 - rnd() * 0.003), close: p, volume: 1 });
    }
    return out;
  };
  const candles = mk(900, 3000);
  const htf = []; // agregasi 15m -> 1H
  for (let i = 0; i + 4 <= candles.length; i += 4) {
    const g = candles.slice(i, i + 4);
    htf.push({ time: g[0].time, open: g[0].open, close: g[3].close, high: Math.max(...g.map(x => x.high)), low: Math.min(...g.map(x => x.low)), volume: 4 });
  }
  const r = runBacktest(cfg, { SYN: { candles, htf, inst: SOL } });
  const sum = r.trades.reduce((a, x) => a + x.pnl, 0);
  assert.ok(Math.abs(cfg.initialCapital + sum - r.finalEquity) < 1e-9);
  for (const x of r.trades) assert.ok(x.pnl >= -x.riskUsd * 3, 'rugi per trade tidak jauh melebihi risiko (gap)');
  console.log(`   sintetis: ${r.stats.trades} trade, equity akhir $${r.finalEquity.toFixed(2)}, maxDD ${r.maxDdPct.toFixed(1)}%`);
});

t('portofolio tanpa batas slot = simulasi per simbol (jumlah trade sama)', () => {
  const { runPortfolio } = require('../lib/portfolio');
  const { STRATEGIES, simulate } = require('../lib/research');
  let seed = 5;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const mk = () => {
    const out = []; let p = 100;
    for (let i = 0; i < 1500; i++) {
      const o = p; p *= 1 + (rnd() - 0.48) * 0.03;
      out.push({ time: i * 14400, open: o, high: Math.max(o, p) * (1 + rnd() * 0.01), low: Math.min(o, p) * (1 - rnd() * 0.01), close: p, volume: 1 });
    }
    return out;
  };
  const inst = { minOrderQty: 1e-6, qtyStep: 1e-6, minNotionalValue: 0, maxLeverage: 100 };
  const data = { A: { candles: mk(), inst }, B: { candles: mk(), inst }, C: { candles: mk(), inst } };
  const params = { n: 20, nx: 10, k: 2 };
  const ref = Object.values(data).reduce((a, d) => a + simulate(d.candles, STRATEGIES.donchian, params, { longOnly: true }).filter(x => x.why !== 'akhir data').length, 0);
  const big = { ...cfg, initialCapital: 1e6, tiers: [{ minMultiple: 0, riskPct: 0.5, maxLeverage: 100 }],
    guards: { ...cfg.guards, maxDailyLossPct: 999, maxTradesPerDay: 999, maxConsecutiveLosses: 999, killSwitchMultiple: 0 },
    sizing: { ...cfg.sizing, maxRiskOvershoot: 1, maxMarginUse: 0.99 },
    portfolio: { strategy: 'donchian', params, longOnly: true, maxPositions: 3, maxTotalRiskPct: 100 } };
  const r = runPortfolio(big, data);
  assert.ok(Math.abs(r.stats.trades - ref) <= 3, `portofolio ${r.stats.trades} vs per simbol ${ref}`);
});

t('bot paper portofolio (bar demi bar) = backtest portofolio', () => {
  const { runPortfolio } = require('../lib/portfolio');
  const { stepPortfolio } = require('../lib/pfstep');
  let seed = 9;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const mk = () => {
    const out = []; let p = 100;
    for (let i = 0; i < 900; i++) {
      const o = p; p *= 1 + (rnd() - 0.47) * 0.03;
      out.push({ time: i * 14400, open: o, high: Math.max(o, p) * (1 + rnd() * 0.01), low: Math.min(o, p) * (1 - rnd() * 0.01), close: p, volume: 1 });
    }
    return out;
  };
  const inst = { minOrderQty: 0.01, qtyStep: 0.01, minNotionalValue: 5, maxLeverage: 50 };
  const syms = ['A', 'B', 'C', 'D'];
  const series = Object.fromEntries(syms.map(s => [s, mk()]));
  // acuan regime sintetis: candle harian (6 bar 4H) dari seri A, EMA 20 supaya cepat panas
  const daily = [];
  for (let i = 0; i + 6 <= series.A.length; i += 6) {
    const g = series.A.slice(i, i + 6);
    daily.push({ time: g[0].time, open: g[0].open, close: g[5].close, high: Math.max(...g.map(x => x.high)), low: Math.min(...g.map(x => x.low)), volume: 6 });
  }
  const runBoth = regime => {
    const pcfg = { ...cfg, initialCapital: 500, portfolio: { ...cfg.portfolio, regime, maxPositions: 3, maxTotalRiskPct: 3, paperCost: 0.0017, paperStopSlip: 0.0005 } };
    const regimeCandles = regime ? daily : undefined;
    const bt = runPortfolio(pcfg, Object.fromEntries(syms.map(s => [s, { candles: series[s], inst }])), { regimeCandles });
    const st = { tier: 0, realized: 0 };
    const closed = [];
    for (let j = 1; j < 900; j++) {
      const kl = Object.fromEntries(syms.map(s => [s, series[s].slice(Math.max(0, j - 199), j + 1)]));
      // bot live hanya melihat candle harian yang sudah dimulai (yang berjalan diabaikan regimeAt)
      const rc = regime ? daily.filter(d => d.time <= series.A[j].time) : undefined;
      const r = stepPortfolio(pcfg, st, kl, Object.fromEntries(syms.map(s => [s, inst])), series.A[j].time * 1000, { regimeCandles: rc });
      closed.push(...r.closed);
    }
    assert.ok(bt.trades.length > 10, 'backtest harus menghasilkan trade');
    // posisi yang masih terbuka di akhir tidak dihitung backtest; selain itu harus sama persis
    assert.strictEqual(closed.length, bt.trades.length, `paper ${closed.length} vs backtest ${bt.trades.length}`);
    const sumBt = bt.trades.reduce((a, x) => a + x.pnl, 0), sumPp = closed.reduce((a, x) => a + x.pnl, 0);
    assert.ok(Math.abs(sumBt - sumPp) < Math.abs(sumBt) * 0.02 + 0.5, `PnL paper ${sumPp.toFixed(2)} vs backtest ${sumBt.toFixed(2)}`);
    return bt;
  };
  const off = runBoth(null);
  const on = runBoth({ symbol: 'A', interval: 'D', ema: 20 });
  assert.ok(on.trades.length < off.trades.length, 'filter regime harus mengurangi jumlah entry');
  assert.ok(on.skips['regime: acuan di bawah EMA'] > 0);
});

t('filter regime hanya memakai candle acuan yang sudah close', () => {
  const { regimeAt } = require('../lib/regime');
  const c = Array.from({ length: 30 }, (_, i) => ({ time: i * 86400, open: 100, high: 101, low: 99, close: 100, volume: 1 }));
  c.push({ time: 30 * 86400, open: 100, high: 200, low: 100, close: 200, volume: 1 }); // candle harian yang sedang berjalan, melonjak
  const cfgR = { interval: 'D', ema: 10 };
  // di tengah hari ke-30, lonjakan belum boleh terlihat
  assert.strictEqual(regimeAt(c, 30 * 86400 + 3600, cfgR).ok, false);
  // setelah candle itu close, lonjakan terlihat
  assert.strictEqual(regimeAt(c, 31 * 86400, cfgR).ok, true);
});

t('harmonic tidak repaint: trade sebelum T sama persis dengan atau tanpa data sesudah T', () => {
  const { runHarmonic } = require('../lib/harmonic');
  let seed = 21;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const c = []; let p = 100;
  for (let i = 0; i < 6000; i++) {
    const o = p; p *= 1 + (rnd() - 0.5) * 0.02 + Math.sin(i / 25) * 0.004;
    c.push({ time: i * 14400, open: o, high: Math.max(o, p) * (1 + rnd() * 0.006), low: Math.min(o, p) * (1 - rnd() * 0.006), close: p, volume: 1 });
  }
  const opts = { w: 3, tol: 0.1, arm: 'noRatio' };
  const full = runHarmonic(c, opts);
  assert.ok(full.length > 20, `harus ada cukup trade (${full.length})`);
  for (const T of [2000, 3500, 5000]) {
    const part = runHarmonic(c.slice(0, T), opts).filter(x => x.why !== 'akhir data');
    const ref = full.filter(x => x.t1 < c[T - 1].time && x.t0 < c[T - 1].time).slice(0, part.length);
    assert.strictEqual(part.length, ref.length, `T=${T}: jumlah trade berbeda`);
    part.forEach((x, k) => assert.ok(x.t0 === ref[k].t0 && x.t1 === ref[k].t1 && Math.abs(x.R - ref[k].R) < 1e-9, `T=${T}: trade #${k} berubah`));
  }
});

t('strategi struktur (BOS/CHoCH/retest/sweep) tidak lookahead: trade sebelum T sama dengan/tanpa data sesudah T', () => {
  const { STRATEGIES, simulate } = require('../lib/research');
  let seed = 33;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const c = []; let p = 100;
  for (let i = 0; i < 5000; i++) {
    const o = p; p *= 1 + (rnd() - 0.5) * 0.02 + Math.sin(i / 40) * 0.003;
    c.push({ time: i * 900, open: o, high: Math.max(o, p) * (1 + rnd() * 0.005), low: Math.min(o, p) * (1 - rnd() * 0.005), close: p, volume: 1 });
  }
  for (const name of ['bos', 'choch', 'bosRetest', 'sweep']) {
    const st = STRATEGIES[name];
    for (const prm of st.grid) {
      const full = simulate(c, st, prm);
      assert.ok(full.length > 3, `${name}: harus ada cukup trade (${full.length})`);
      for (const T of [1500, 3500]) {
        const cut = c[T - 1].time;
        const part = simulate(c.slice(0, T), st, prm).filter(x => x.t1 < cut);
        const ref = full.filter(x => x.t1 < cut);
        assert.strictEqual(part.length, ref.length, `${name} ${JSON.stringify(prm)} T=${T}: jumlah trade berbeda`);
        part.forEach((x, k) => assert.ok(x.t0 === ref[k].t0 && Math.abs(x.R - ref[k].R) < 1e-9, `${name} T=${T}: trade #${k} berubah`));
      }
    }
  }
});

console.log(`\n${n} tes lulus`);

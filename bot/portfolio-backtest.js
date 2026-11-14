'use strict';
// Backtest mode portofolio (config.portfolio) dengan data historis cache dan filter order Bybit asli.
// Pakai: node bot/portfolio-backtest.js [--capital 20] [--risk 0.75] [--slots 8] [--total 6] [--cost 0.0017]
//        [--no-regime]        matikan filter regime untuk perbandingan
//        [--approx-filters]   pakai perkiraan filter qty bila API Bybit tidak bisa diakses
// Data: npm run bot:fetch (data/cache/hist/<SYMBOL>_240.json)
const fs = require('fs');
const path = require('path');
const { createClient } = require('../lib/bybit');
const { runPortfolio } = require('../lib/portfolio');

const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : d; };
const ROOT = path.join(__dirname, '..');
const HIST = path.join(ROOT, 'data', 'cache', 'hist');
const INST_FILE = path.join(ROOT, 'data', 'cache', 'instruments.json');
// Perkiraan kasar (hanya untuk --approx-filters); bot dan backtest normal membaca filter asli dari API.
const APPROX = { BTC: .001, ETH: .01, SOL: .1, XRP: 1, DOGE: 1, BNB: .01, ADA: 1, LINK: .1, AVAX: .1, LTC: .1, SUI: 10, HYPE: .01, TRX: 1, DOT: .1, BCH: .01 };

async function instruments(symbols, approx) {
  let cache = {};
  try { cache = JSON.parse(fs.readFileSync(INST_FILE, 'utf8')); } catch (e) { /* belum ada */ }
  const client = createClient({ baseUrl: process.env.BYBIT_BASE_URL || 'https://api.bybit.nl' });
  const out = {};
  for (const s of symbols) {
    const fresh = cache[s] && Date.now() - cache[s].fetchedAt < 7 * 86400e3;
    if (!fresh && !approx) {
      for (let a = 1; a <= 3 && !out[s]; a++) {
        try { out[s] = await client.instrument(s); cache[s] = { ...out[s], fetchedAt: Date.now() }; } catch (e) { if (a === 3) console.error(`filter ${s} gagal: ${e.message}`); }
      }
    }
    if (!out[s] && cache[s]) out[s] = cache[s];
    if (!out[s] && approx) { const q = APPROX[s.replace('USDT', '')]; if (q) out[s] = { minOrderQty: q, qtyStep: q, minNotionalValue: 5, maxLeverage: 50 }; }
  }
  fs.mkdirSync(path.dirname(INST_FILE), { recursive: true });
  fs.writeFileSync(INST_FILE, JSON.stringify(cache, null, 1));
  return out;
}

async function main() {
  const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'));
  const P = cfg.portfolio;
  if (arg('capital')) cfg.initialCapital = Number(arg('capital'));
  if (arg('risk')) P.riskPct = Number(arg('risk'));
  if (arg('slots')) P.maxPositions = Number(arg('slots'));
  if (arg('total')) P.maxTotalRiskPct = Number(arg('total'));
  const cost = Number(arg('cost', P.paperCost ?? 0.0017));
  const approx = process.argv.includes('--approx-filters');

  const insts = await instruments(P.symbols, approx);
  const data = {};
  for (const s of P.symbols) {
    const f = path.join(HIST, `${s}_${P.interval}.json`);
    if (!fs.existsSync(f)) { console.error(`tidak ada data ${s} TF ${P.interval} (jalankan npm run bot:fetch)`); continue; }
    if (!insts[s]) { console.error(`lewati ${s}: filter instrumen tidak tersedia`); continue; }
    data[s] = { candles: JSON.parse(fs.readFileSync(f, 'utf8')), inst: insts[s] };
  }
  if (!Object.keys(data).length) { console.error('Tidak ada data yang bisa dipakai.'); process.exit(1); }

  if (process.argv.includes('--no-regime')) P.regime = null;
  let regimeCandles = null;
  if (P.regime) {
    const rf = path.join(HIST, `${P.regime.symbol}_${P.regime.interval}.json`);
    if (!fs.existsSync(rf)) { console.error(`filter regime butuh ${rf} (jalankan npm run bot:fetch)`); process.exit(1); }
    regimeCandles = JSON.parse(fs.readFileSync(rf, 'utf8'));
  }
  const r = runPortfolio(cfg, data, { cost, stopSlip: P.paperStopSlip ?? 0.0005, regimeCandles });
  const s = r.stats, f2 = n => n.toFixed(2);
  const first = Math.min(...Object.values(data).map(d => d.candles[0].time));
  const last = Math.max(...Object.values(data).map(d => d.candles.at(-1).time));
  console.log(`\n=== Backtest portofolio ${P.strategy} ${JSON.stringify(P.params)} TF ${P.interval} | ${Object.keys(data).length} simbol | ${new Date(first * 1000).toISOString().slice(0, 10)} s/d ${new Date(last * 1000).toISOString().slice(0, 10)} ===`);
  if (approx) console.log('PERINGATAN: memakai perkiraan filter qty, bukan data Bybit asli.');
  console.log(`Filter regime : ${P.regime ? `${P.regime.symbol} close ${P.regime.interval} > EMA${P.regime.ema}` : 'tidak aktif'}`);
  console.log(`Aturan        : ${P.longOnly ? 'long saja' : 'long & short'}, ${P.maxPositions} slot, risiko ${P.riskPct}%/posisi (diskalakan tier), total maks ${P.maxTotalRiskPct}%, biaya ${(cost * 100).toFixed(2)}%`);
  console.log(`Modal         : $${f2(cfg.initialCapital)} -> $${f2(r.finalEquity)} (${s.returnPct >= 0 ? '+' : ''}${f2(s.returnPct)}%)`);
  console.log(`Max drawdown  : ${f2(r.maxDdPct)}% (termasuk posisi terbuka)`);
  console.log(`Trade         : ${s.trades} | win ${(s.win * 100).toFixed(0)}% | rata-rata ${s.avgR.toFixed(3)}R | tier tertinggi ${s.maxTier}`);
  const half = (first + last) / 2;
  const p1 = r.trades.filter(t => t.t1 < half).reduce((a, t) => a + t.pnl, 0), p2 = r.trades.filter(t => t.t1 >= half).reduce((a, t) => a + t.pnl, 0);
  console.log(`PnL per paruh : paruh 1 ${p1 >= 0 ? '+' : ''}${f2(p1)} | paruh 2 ${p2 >= 0 ? '+' : ''}${f2(p2)}`);
  const sk = {};
  for (const [k, v] of Object.entries(r.skips)) { const kk = k.split(':')[0]; sk[kk] = (sk[kk] || 0) + v; }
  const skTotal = Object.values(sk).reduce((a, b) => a + b, 0);
  if (skTotal) console.log(`Sinyal dilewati: ${skTotal} (${Object.entries(sk).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, v]) => `${k} ${v}`).join(', ')})`);
  if (r.events.length) console.log('Peristiwa     :', r.events.slice(0, 6).map(e => new Date(e.t * 1000).toISOString().slice(0, 10) + ' ' + e.e).join(' | '));
  console.log('\nHasil masa lalu tidak menjamin hasil ke depan. Funding tidak dihitung.');
}
main().catch(e => { console.error(e.message); process.exit(1); });

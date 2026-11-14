'use strict';
// Backtest strategi auto-trader dengan data historis publik Bybit.
// Pakai: node bot/backtest.js [--days 90] [--symbols SOLUSDT,XRPUSDT] [--target tp1|tp2|auto] [--capital 20] [--json]
const fs = require('fs');
const path = require('path');
const { createClient } = require('../lib/bybit');
const { runBacktest } = require('../lib/backtest');

const ROOT = path.join(__dirname, '..');
const CACHE = path.join(ROOT, 'data', 'cache');
const arg = (name, def) => { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : def; };
const flag = name => process.argv.includes('--' + name);
const MIN = { '1': 1, '3': 3, '5': 5, '15': 15, '30': 30, '60': 60, '120': 120, '240': 240, D: 1440 };

async function history(client, symbol, interval, days) {
  const file = path.join(CACHE, `${symbol}_${interval}_${days}d.json`);
  try {
    const c = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (Date.now() - c.fetchedAt < 6 * 3600e3) return c.candles;
  } catch (e) { /* belum ada cache */ }
  const need = Math.ceil(days * 1440 / MIN[interval]) + 200;
  const out = new Map();
  let end;
  while (out.size < need) {
    let batch;
    for (let a = 1; ; a++) { // coba ulang saat timeout/jaringan putus
      try { batch = await client.klines(symbol, interval, 1000, end); break; } catch (e) { if (a >= 3) throw e; await new Promise(r => setTimeout(r, 2000 * a)); }
    }
    if (!batch.length) break;
    batch.forEach(c => out.set(c.time, c));
    const oldest = batch[0].time * 1000;
    if (end && oldest >= end) break;
    end = oldest - 1;
    if (batch.length < 1000) break;
  }
  const candles = [...out.values()].sort((a, b) => a.time - b.time).slice(-need);
  fs.mkdirSync(CACHE, { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ fetchedAt: Date.now(), candles }));
  return candles;
}

async function main() {
  const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'));
  const days = Number(arg('days', 90));
  if (arg('symbols')) cfg.symbols = arg('symbols').split(',');
  if (arg('target')) cfg.strategy.target = arg('target');
  if (arg('capital')) cfg.initialCapital = Number(arg('capital'));
  if (arg('interval')) cfg.strategy.interval = arg('interval');
  if (arg('htf')) cfg.strategy.htfInterval = arg('htf');
  const client = createClient({ baseUrl: process.env.BYBIT_BASE_URL || 'https://api.bybit.nl' });

  const data = {};
  for (const sym of cfg.symbols) {
    process.stderr.write(`ambil data ${sym}... `);
    try {
      data[sym] = {
        inst: await client.instrument(sym),
        candles: await history(client, sym, cfg.strategy.interval, days),
        htf: await history(client, sym, cfg.strategy.htfInterval, days + 10),
      };
      process.stderr.write(`${data[sym].candles.length} candle\n`);
    } catch (e) { process.stderr.write(`gagal: ${e.message}\n`); }
  }
  if (!Object.keys(data).length) { console.error('Tidak ada data. Cek koneksi ke Bybit (lihat README).'); process.exit(1); }

  const r = runBacktest(cfg, data);
  if (flag('json')) { console.log(JSON.stringify({ stats: r.stats, finalEquity: r.finalEquity, maxDdPct: r.maxDdPct, skips: r.skips, events: r.events }, null, 1)); return; }

  const st = r.stats, f = n => n.toFixed(2);
  console.log(`\n=== Backtest ${days} hari | TF ${cfg.strategy.interval}m, HTF ${cfg.strategy.htfInterval} | target ${cfg.strategy.target} ===`);
  console.log(`Modal awal     : $${f(cfg.initialCapital)}`);
  console.log(`Equity akhir   : $${f(r.finalEquity)}  (${st.returnPct >= 0 ? '+' : ''}${f(st.returnPct)}%)`);
  console.log(`Trade          : ${st.trades} | win rate ${f(st.winRate)}% | PF ${f(st.profitFactor)} | rata-rata ${f(st.avgR)}R`);
  console.log(`Max drawdown   : ${f(r.maxDdPct)}% | total fee $${f(st.fees)} | tier tertinggi ${st.maxTier}`);
  if (r.events.length) { console.log('\nPeristiwa:'); r.events.forEach(e => console.log(' ', new Date(e.time * 1000).toISOString().slice(0, 16), e.msg)); }
  const sk = Object.entries(r.skips).sort((a, b) => b[1] - a[1]);
  if (sk.length) { console.log('\nSinyal dilewati (ukuran posisi):'); sk.slice(0, 8).forEach(([k, v]) => console.log(`  ${v}x ${k}`)); }
  console.log('\nTrade terakhir:');
  r.trades.slice(-10).forEach(t => console.log(`  ${new Date(t.openTime * 1000).toISOString().slice(0, 16)} ${t.symbol.padEnd(9)} ${t.dir.padEnd(4)} ${t.reason.padEnd(11)} pnl ${t.pnl >= 0 ? '+' : ''}${f(t.pnl)}  equity $${f(t.equityAfter)}  (T${t.tier}, ${t.leverage}x)`));
  console.log('\nCatatan: hasil masa lalu tidak menjamin hasil ke depan. Funding tidak dihitung; slippage 0.02%.');
}

main().catch(e => { console.error(e.message); process.exit(1); });

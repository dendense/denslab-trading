'use strict';
// Unduh candle historis publik Bybit (linear) ke data/cache/hist/<SYMBOL>_<TF>.json untuk riset strategi.
// Pakai: node bot/fetch-history.js [--days 730] [--tf 60,240,D] [--symbols BTCUSDT,ETHUSDT,...] [--funding]
// Inkremental: file yang sudah ada hanya ditambah candle terbaru.
const fs = require('fs');
const path = require('path');
const { createClient } = require('../lib/bybit');

const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : d; };
const DIR = path.join(__dirname, '..', 'data', 'cache', 'hist');
const DEFAULT_SYMBOLS = 'BTCUSDT,ETHUSDT,SOLUSDT,XRPUSDT,DOGEUSDT,BNBUSDT,ADAUSDT,LINKUSDT,AVAXUSDT,LTCUSDT,SUIUSDT,HYPEUSDT,TRXUSDT,DOTUSDT,BCHUSDT';
const MIN = { '15': 15, '60': 60, '240': 240, D: 1440 };
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function withRetry(fn) {
  for (let a = 1; ; a++) {
    try { return await fn(); } catch (e) { if (a >= 4) throw e; await sleep(1500 * a); }
  }
}

async function fetchTf(client, sym, tf, days) {
  const file = path.join(DIR, `${sym}_${tf}.json`);
  let have = [];
  try { have = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { /* baru */ }
  const map = new Map(have.map(c => [c.time, c]));
  const startSec = Math.floor(Date.now() / 1000) - days * 86400;
  const newestHave = have.length ? have[have.length - 1].time : 0;
  const oldestHave = have.length ? have[0].time : Infinity;
  let end;
  for (let guard = 0; guard < 200; guard++) {
    const batch = await withRetry(() => client.klines(sym, tf, 1000, end));
    if (!batch.length) break;
    batch.forEach(c => map.set(c.time, c));
    const oldest = batch[0].time;
    // berhenti jika sudah menyambung ke data lama (dan data lama sudah cukup jauh) atau mencapai batas hari
    if (oldest <= startSec) break;
    if (oldest <= newestHave && oldestHave <= startSec) break;
    if (batch.length < 1000) break; // simbol belum listing lebih awal
    end = oldest * 1000 - 1;
    await sleep(120);
  }
  const out = [...map.values()].filter(c => c.time >= startSec).sort((a, b) => a.time - b.time);
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(out));
  return out.length;
}

// Riwayat funding (tiap 8 jam; beberapa koin bisa 4 jam/1 jam) ke data/cache/hist/<SYMBOL>_funding.json
async function fetchFunding(client, sym, days) {
  const file = path.join(DIR, `${sym}_funding.json`);
  const startSec = Math.floor(Date.now() / 1000) - days * 86400;
  const map = new Map();
  let end;
  for (let guard = 0; guard < 100; guard++) {
    const batch = await withRetry(() => client.fundingHistory(sym, end));
    if (!batch.length) break;
    batch.forEach(f => map.set(f.time, f));
    const oldest = Math.min(...batch.map(f => f.time));
    if (oldest <= startSec || batch.length < 200) break;
    end = oldest * 1000 - 1;
    await sleep(120);
  }
  const out = [...map.values()].filter(f => f.time >= startSec).sort((a, b) => a.time - b.time);
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(out));
  return out.length;
}

async function main() {
  const days = Number(arg('days', 730));
  const tfs = arg('tf', '60,240,D').split(',');
  const symbols = arg('symbols', DEFAULT_SYMBOLS).split(',');
  for (const tf of tfs) if (!MIN[tf]) throw new Error('TF tidak didukung: ' + tf);
  const client = createClient({ baseUrl: process.env.BYBIT_BASE_URL || 'https://api.bybit.nl' });
  if (process.argv.includes('--funding')) {
    const failedF = [];
    for (const pass of [1, 2]) {
      for (const sym of pass === 1 ? symbols : failedF.splice(0)) {
        process.stdout.write(`${sym} funding... `);
        try { console.log(`${await fetchFunding(client, sym, days)} baris`); } catch (e) { console.log('gagal: ' + e.message); if (pass === 1) failedF.push(sym); }
      }
    }
    console.log(`\nSelesai. Data di ${path.relative(process.cwd(), DIR)}`);
    return;
  }
  // Simbol pertama sering timeout saat koneksi awal masih "dingin"; yang gagal dicoba lagi di putaran kedua.
  const failed = [];
  for (const sym of symbols) {
    for (const tf of tfs) {
      process.stdout.write(`${sym} ${tf}... `);
      try { console.log(`${await fetchTf(client, sym, tf, days)} candle`); } catch (e) { console.log('gagal: ' + e.message); failed.push([sym, tf]); }
    }
  }
  if (failed.length) console.log('\nCoba ulang yang gagal:');
  for (const [sym, tf] of failed) {
    process.stdout.write(`${sym} ${tf}... `);
    try { console.log(`${await fetchTf(client, sym, tf, days)} candle`); } catch (e) { console.log('gagal lagi: ' + e.message); }
  }
  console.log(`\nSelesai. Data di ${path.relative(process.cwd(), DIR)}`);
}
main().catch(e => { console.error(e.message); process.exit(1); });

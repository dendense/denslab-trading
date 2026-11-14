'use strict';
// Uji harmonic pattern (lib/harmonic.js) di data cache, dengan arm kontrol:
//   harmonic  aturan penuh (rasio AB, BC, CD + D di level Fibonacci pola)
//   noCD      tanpa cek rasio CD
//   randomD   rasio AB/BC dicek, tapi level D ACAK (bukan Fibonacci) -> apakah level Fibonacci membawa informasi?
//   noRatio   hanya struktur X-A-B-C, tanpa cek rasio apa pun -> apakah penyaringan rasio membawa informasi?
// Pakai: node bot/harmonic-research.js [--tf 240] [--w 5] [--tol 0.05] [--target 0.382] [--long-only]
const fs = require('fs');
const path = require('path');
const { runHarmonic, PATTERNS } = require('../lib/harmonic');
const { summarize } = require('../lib/research');

const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : d; };
const DIR = path.join(__dirname, '..', 'data', 'cache', 'hist');

function load(tf) {
  const out = {};
  for (const f of fs.readdirSync(DIR)) {
    const m = f.match(/^([A-Z0-9]+)_([0-9A-Z]+)\.json$/);
    if (m && m[2] === tf) { const c = JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')); if (c.length > 500) out[m[1]] = c; }
  }
  return out;
}

function line(label, tr, mid) {
  const s = summarize(tr), h1 = summarize(tr.filter(t => t.t0 < mid)), h2 = summarize(tr.filter(t => t.t0 >= mid));
  // win rate impas dari geometri: rata-rata 1/(1+RR target)
  const be = tr.length ? tr.reduce((a, t) => a + 1 / (1 + Math.max(0.01, t.tpR)), 0) / tr.length : 0;
  return `${label.padEnd(22)} n ${String(s.n).padStart(5)} | avgR ${s.avgR.toFixed(3).padStart(6)} t ${s.t.toFixed(2).padStart(6)} PF ${s.pf.toFixed(2).padStart(5)} | win ${(s.win * 100).toFixed(0).padStart(3)}% (impas ${(be * 100).toFixed(0)}%) | paruh1 ${h1.avgR.toFixed(3).padStart(6)} paruh2 ${h2.avgR.toFixed(3).padStart(6)}`;
}

function main() {
  const tf = arg('tf', '240');
  const opts = { w: Number(arg('w', 5)), tol: Number(arg('tol', 0.05)), target: Number(arg('target', 0.382)), longOnly: process.argv.includes('--long-only') };
  const data = load(tf);
  const syms = Object.keys(data);
  if (!syms.length) { console.error(`tidak ada data TF ${tf} (jalankan npm run bot:fetch)`); process.exit(1); }
  const t0 = Math.min(...syms.map(s => data[s][0].time)), t1 = Math.max(...syms.map(s => data[s].at(-1).time)), mid = (t0 + t1) / 2;
  console.log(`TF ${tf} | ${syms.length} koin | ~${Math.round((t1 - t0) / 86400)} hari | pivot w=${opts.w} | toleransi ±${opts.tol * 100}% | TP ${opts.target} AD${opts.longOnly ? ' | long saja' : ''}\n`);

  const all = arm => syms.flatMap(s => runHarmonic(data[s], { ...opts, arm }).map(t => ({ ...t, sym: s })));
  const H = all('harmonic');
  console.log(line('harmonic (aturan penuh)', H, mid));
  console.log(line('noCD', all('noCD'), mid));
  // randomD: rata-rata beberapa seed
  let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const rd = [];
  for (let k = 0; k < 5; k++) rd.push(...syms.flatMap(s => runHarmonic(data[s], { ...opts, arm: 'randomD', rnd }).map(t => ({ ...t, sym: s }))));
  console.log(line('randomD (5 seed)', rd, mid));
  console.log(line('noRatio', all('noRatio'), mid));

  console.log('\nharmonic per pola / arah:');
  for (const p of Object.keys(PATTERNS)) console.log('  ' + line(p, H.filter(t => t.pattern === p), mid));
  console.log('  ' + line('long (bullish)', H.filter(t => t.dir > 0), mid));
  console.log('  ' + line('short (bearish)', H.filter(t => t.dir < 0), mid));
  console.log('\navgR = hasil rata-rata per trade dalam satuan risiko setelah biaya. "impas" = win rate minimum agar');
  console.log('impas menurut geometri TP/SL. Arm kontrol yang setara atau lebih baik = aturan harmonic tidak membawa informasi.');
}
main();

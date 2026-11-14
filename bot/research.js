'use strict';
// Bandingkan keluarga strategi dengan walk-forward di data historis cache.
// Pakai: node bot/research.js [--tf 240] [--folds 4] [--cost 0.0017] [--long-only] [--only donchian,rsi2]
// Data dari: node bot/fetch-history.js
const fs = require('fs');
const path = require('path');
const { STRATEGIES, walkForward, summarize } = require('../lib/research');

const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : d; };
const DIR = path.join(__dirname, '..', 'data', 'cache', 'hist');

function load(tf) {
  const out = {};
  if (!fs.existsSync(DIR)) return out;
  for (const f of fs.readdirSync(DIR)) {
    const m = f.match(/^([A-Z0-9]+)_([0-9A-Z]+)\.json$/);
    if (m && m[2] === tf) {
      const c = JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'));
      if (c.length > 300) out[m[1]] = c;
    }
  }
  return out;
}

function main() {
  const tf = arg('tf', '240');
  const folds = Number(arg('folds', 4));
  const cost = Number(arg('cost', 0.0017));
  const longOnly = process.argv.includes('--long-only');
  const only = arg('only') ? arg('only').split(',') : Object.keys(STRATEGIES);
  const data = load(tf);
  const syms = Object.keys(data);
  if (!syms.length) { console.error(`Tidak ada data TF ${tf} di ${DIR}. Jalankan: npm run bot:fetch`); process.exit(1); }
  const days = Math.round((Math.max(...syms.map(s => data[s].at(-1).time)) - Math.min(...syms.map(s => data[s][0].time))) / 86400);
  console.log(`TF ${tf} | ${syms.length} simbol | ~${days} hari | ${folds} fold (${folds - 1} periode uji) | biaya ${(cost * 100).toFixed(2)}%/trade${longOnly ? ' | long saja' : ''}\n`);
  console.log('strategi       OOS: trade  avgR    PF   win    t   simbol+   parameter terpilih per fold');
  for (const name of only) {
    const st = STRATEGIES[name];
    const wf = walkForward(data, st, { folds, cost, longOnly });
    const s = wf.summary;
    const bySym = {};
    wf.oos.forEach(t => (bySym[t.sym] = bySym[t.sym] || []).push(t));
    const pos = Object.values(bySym).filter(ts => summarize(ts).totalR > 0).length;
    console.log(`${name.padEnd(14)} ${String(s.n).padStart(10)} ${s.avgR.toFixed(3).padStart(6)} ${s.pf.toFixed(2).padStart(5)} ${(s.win * 100).toFixed(0).padStart(4)}% ${s.t.toFixed(2).padStart(5)} ${(pos + '/' + Object.keys(bySym).length).padStart(7)}   ${wf.picks.map(i => JSON.stringify(st.grid[i])).join(' ')}`);
  }
  console.log('\navgR = rata-rata hasil per trade dalam satuan risiko, setelah biaya. t > 2 kira-kira berarti edge-nya');
  console.log('kecil kemungkinan kebetulan. simbol+ = berapa simbol yang untung di periode uji.');
}
main();

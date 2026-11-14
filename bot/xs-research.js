'use strict';
// Uji faktor cross-sectional (lib/xsection.js) di data harian cache.
// Pakai: node bot/xs-research.js [--h 7] [--k 3] [--cost 0.00085]
// Validasi: parameter dipilih di paruh pertama data (latih), lalu dinilai di paruh kedua (uji) yang tidak dilihat.
const fs = require('fs');
const path = require('path');
const { FACTORS, buildPanel, evalFactor } = require('../lib/xsection');

const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : d; };
const DIR = path.join(__dirname, '..', 'data', 'cache', 'hist');

function main() {
  const h = Number(arg('h', 7)), k = Number(arg('k', 3)), costSide = Number(arg('cost', 0.00085));
  const by = {};
  for (const f of fs.readdirSync(DIR)) { const m = f.match(/^(\w+)_D\.json$/); if (m) by[m[1]] = JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')); }
  const P = buildPanel(by);
  const mid = P.days[Math.floor(P.days.length / 2)];
  const f2 = x => (x >= 0 ? '+' : '') + (x * 100).toFixed(2) + '%';
  console.log(`${P.syms.length} koin | ${P.days.length} hari | rebalance ${h} hari | beli ${k} teratas | biaya ${(costSide * 100).toFixed(3)}%/sisi`);
  console.log(`latih s/d ${new Date(mid * 1000).toISOString().slice(0, 10)}, uji sesudahnya\n`);
  console.log('faktor  param terpilih (latih)      | LATIH: IC    t   lebih-dari-EW/periode | UJI: IC     t   lebih-dari-EW/periode  t   | uji: top-k total  EW total  long-short total');
  for (const [name, F] of Object.entries(FACTORS)) {
    // pilih parameter dengan IC rata-rata tertinggi di data latih
    let best = null;
    for (const p of F.grid) {
      const r = evalFactor(P, F, p, { h, k, costSide, to: mid });
      if (!best || r.ic.m > best.r.ic.m) best = { p, r };
    }
    const te = evalFactor(P, F, best.p, { h, k, costSide, from: mid });
    const tr = best.r;
    console.log(`${name.padEnd(7)} ${JSON.stringify(best.p).padEnd(26)} | ${tr.ic.m.toFixed(3).padStart(6)} ${tr.ic.t.toFixed(2).padStart(5)} ${f2(tr.excess.m).padStart(8)} | ${te.ic.m.toFixed(3).padStart(6)} ${te.ic.t.toFixed(2).padStart(5)} ${f2(te.excess.m).padStart(8)} ${te.excess.t.toFixed(2).padStart(5)} | ${f2(te.longTotal).padStart(9)} ${f2(te.ewTotal).padStart(9)} ${f2(te.lsTotal).padStart(9)}`);
  }
  console.log('\nIC = korelasi peringkat skor dengan return periode berikutnya. EW = beli semua koin sama rata.');
  console.log('"lebih-dari-EW" = selisih return top-k dibanding EW per periode setelah biaya. Funding TIDAK dihitung.');
}
main();

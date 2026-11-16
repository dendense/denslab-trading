'use strict';
// Riset martingale, dua bentuk:
//  A) Martingale ukuran posisi: setelah rugi, risiko trade berikutnya dikali `mult` (reset setelah menang).
//     Diuji dengan Monte Carlo di atas aliran trade nyata (R setelah biaya) dari sebuah strategi.
//  B) Grid/DCA martingale ala bot Bybit: buka long, tambah posisi tiap harga turun `step`% dengan ukuran x`mult`,
//     maks `adds` kali, TP saat harga naik `tp`% di atas harga rata-rata. Tanpa stop = sampai likuidasi.
// Pakai: node bot/martingale-research.js [--tf 60] [--capital 20] [--lev 10]
const fs = require('fs');
const path = require('path');
const { STRATEGIES, simulate } = require('../lib/research');

const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : d; };
const DIR = path.join(__dirname, '..', 'data', 'cache', 'hist');
const TF = arg('tf', '60'), CAP = Number(arg('capital', 20)), LEV = Number(arg('lev', 10));
const FEE = 0.00055, SLIP = 0.0003; // per fill (taker + slippage)

function load(tf) {
  const o = {};
  for (const f of fs.readdirSync(DIR)) {
    const m = f.match(/^([A-Z0-9]+)_([0-9A-Z]+)\.json$/);
    if (m && m[2] === tf) { const c = JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')); if (c.length > 1000) o[m[1]] = c; }
  }
  return o;
}
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const pct = (a, q) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };

// ---------- A) martingale ukuran posisi ----------
function partA(data) {
  const st = STRATEGIES.bos, prm = st.grid[0];
  const R = Object.values(data).flatMap(c => simulate(c, st, prm)).map(t => t.R);
  const mean = R.reduce((a, b) => a + b, 0) / R.length;
  console.log(`\n=== A) Martingale ukuran posisi | aliran trade: BOS ${TF} (${R.length} trade, rata-rata ${mean.toFixed(3)}R, win ${(R.filter(r => r > 0).length / R.length * 100).toFixed(0)}%)`);
  console.log(`Monte Carlo 5000 jalur x 300 trade, modal $${CAP}, risiko dasar 2%. "Ruin" = equity < 50% modal (kill switch bot).`);
  const schemes = [
    ['flat 2%', () => 1],
    ['martingale x2 (reset saat menang)', (s) => 2 ** s.loss],
    ['martingale x2, maks 4 langkah', (s) => 2 ** Math.min(s.loss, 4)],
    ['martingale x1.5', (s) => 1.5 ** s.loss],
    ['anti-martingale x2 saat menang, maks 3', (s) => 2 ** Math.min(s.win, 3)],
  ];
  console.log('skema                                     ruin<50%  bangkrut<5%  median akhir   rata2 akhir   p90 akhir');
  for (const [name, f] of schemes) {
    const fin = []; let ruin = 0, bust = 0;
    for (let k = 0; k < 5000; k++) {
      let eq = CAP; const s = { loss: 0, win: 0 }; let hitR = false;
      for (let n = 0; n < 300 && eq > CAP * 0.05; n++) {
        const riskPct = Math.min(0.02 * f(s), 0.9); // tidak bisa merisikokan lebih dari equity
        const r = R[Math.floor(rnd() * R.length)];
        eq += eq * riskPct * r;
        if (r > 0) { s.loss = 0; s.win++; } else { s.loss++; s.win = 0; }
        if (eq < CAP * 0.5) hitR = true;
      }
      if (hitR) ruin++;
      if (eq <= CAP * 0.05) bust++;
      fin.push(Math.max(eq, 0));
    }
    const avg = fin.reduce((a, b) => a + b, 0) / fin.length;
    console.log(`${name.padEnd(41)} ${(ruin / 50).toFixed(1).padStart(7)}% ${(bust / 50).toFixed(1).padStart(10)}%   $${pct(fin, 0.5).toFixed(2).padStart(9)}   $${avg.toFixed(2).padStart(9)}   $${pct(fin, 0.9).toFixed(2).padStart(8)}`);
  }
}

// ---------- B) grid/DCA martingale ----------
function runGrid(c, p) {
  let eq = CAP, cycles = 0, wins = 0, peak = CAP, maxDD = 0, blown = false, stops = 0;
  const ladder = Array.from({ length: p.adds + 1 }, (_, k) => p.mult ** k);
  const unit = (CAP * LEV * 0.95) / ladder.reduce((a, b) => a + b, 0); // notional order dasar dalam fraksi equity
  let pos = null;
  for (let i = 1; i < c.length && !blown; i++) {
    const b = c[i];
    if (!pos) { // buka siklus baru di open
      const scale = eq / CAP;
      const n = unit * scale, px = b.open * (1 + SLIP);
      pos = { qty: n / px, cost: n, fills: 1, last: px, scale, fee: n * FEE };
    }
    // tambah posisi bila harga turun step% dari entry terakhir (bisa beberapa kali dalam satu candle)
    const fills0 = pos.fills;
    while (pos.fills <= p.adds && b.low <= pos.last * (1 - p.step)) {
      const px = pos.last * (1 - p.step);
      const n = unit * pos.scale * ladder[pos.fills];
      pos.qty += n / px; pos.cost += n; pos.fee += n * FEE; pos.last = px; pos.fills++;
    }
    const avg = pos.cost / pos.qty;
    // likuidasi (cross): rugi belum terealisasi di low >= equity
    if (eq - pos.fee + pos.qty * (b.low - avg) <= eq * 0.005) { eq = 0; blown = true; break; }
    // stop setelah semua tambahan terpakai
    if (p.sl && pos.fills > p.adds && b.low <= pos.last * (1 - p.sl)) {
      const px = pos.last * (1 - p.sl) * (1 - SLIP);
      eq += pos.qty * (px - avg) - pos.fee - pos.qty * px * FEE; pos = null; cycles++; stops++;
    } else if (pos.fills > fills0 ? b.close >= avg * (1 + p.tp) : b.high >= avg * (1 + p.tp)) {
      // konservatif: urutan high/low di dalam candle tidak diketahui. Bila candle ini menambah posisi (low),
      // TP dengan harga rata-rata baru hanya dihitung bila close sudah di atas target (keluar di target).
      const px = avg * (1 + p.tp);
      eq += pos.qty * (px - avg) - pos.fee - pos.qty * px * FEE; pos = null; cycles++; wins++;
    }
    if (pos) { const u = eq + pos.qty * (b.close - pos.cost / pos.qty); peak = Math.max(peak, u); maxDD = Math.max(maxDD, 1 - u / peak); }
    else { peak = Math.max(peak, eq); maxDD = Math.max(maxDD, 1 - eq / peak); }
    if (eq <= 0) { blown = true; eq = 0; }
  }
  if (pos && !blown) { const px = c[c.length - 1].close; eq += pos.qty * (px - pos.cost / pos.qty) - pos.fee - pos.qty * px * FEE; }
  return { eq: Math.max(0, eq), cycles, wins, stops, maxDD, blown };
}

function partB(data) {
  const syms = Object.keys(data);
  const days = Math.round((Math.max(...syms.map(s => data[s].at(-1).time)) - Math.min(...syms.map(s => data[s][0].time))) / 86400);
  console.log(`\n=== B) Grid/DCA martingale long (ala bot Martingale Bybit) | TF ${TF} | ${syms.length} koin | ~${days} hari | $${CAP} per koin, ${LEV}x`);
  console.log('Seluruh tangga order dimuat dalam modal x leverage. Biaya 0.055% + slippage 0.03% per fill.');
  console.log('parameter                                   win siklus  koin bangkrut  median akhir  koin untung  rata2 maxDD');
  const grid = [
    { step: 0.01, mult: 2, adds: 5, tp: 0.01, sl: 0 },
    { step: 0.02, mult: 2, adds: 5, tp: 0.015, sl: 0 },
    { step: 0.02, mult: 1.5, adds: 7, tp: 0.01, sl: 0 },
    { step: 0.03, mult: 2, adds: 4, tp: 0.02, sl: 0 },
    { step: 0.02, mult: 2, adds: 5, tp: 0.015, sl: 0.03 },
    { step: 0.01, mult: 1.5, adds: 6, tp: 0.008, sl: 0.02 },
  ];
  for (const p of grid) {
    const rs = syms.map(s => runGrid(data[s], p));
    const cyc = rs.reduce((a, r) => a + r.cycles, 0), w = rs.reduce((a, r) => a + r.wins, 0);
    const lbl = `step ${p.step * 100}% x${p.mult} maks ${p.adds} tp ${p.tp * 100}% ${p.sl ? 'sl ' + p.sl * 100 + '%' : 'tanpa SL'}`;
    console.log(`${lbl.padEnd(43)} ${(w / Math.max(1, cyc) * 100).toFixed(1).padStart(6)}% (${cyc})`.padEnd(58) +
      `${rs.filter(r => r.blown).length}/${rs.length}`.padStart(8) + `   $${pct(rs.map(r => r.eq), 0.5).toFixed(2).padStart(8)}` +
      `   ${rs.filter(r => r.eq > CAP).length}/${rs.length}`.padStart(13) + `   ${(rs.reduce((a, r) => a + r.maxDD, 0) / rs.length * 100).toFixed(0).padStart(6)}%`);
  }
}

const data = load(TF);
if (!Object.keys(data).length) { console.error(`Tidak ada data TF ${TF}`); process.exit(1); }
partA(data);
partB(data);
console.log('\nCatatan: martingale tidak mengubah ekspektasi per trade; ia hanya menukar banyak kemenangan kecil dengan');
console.log('kerugian besar yang jarang. Lihat kolom bangkrut, bukan win rate.');

const P = require('../lib/paper.js');
const T0 = Date.UTC(2026, 10, 12, 10, 0, 30);          // order dibuat 10:00:30
const m = (min, o, h, l, c) => ({ time: Math.floor(Date.UTC(2026, 10, 12, 10, min) / 1000), open: o, high: h, low: l, close: c });
const now = T0 + 3600e3;
let pass = 0, fail = 0;
const ok = (name, cond, extra) => { cond ? pass++ : fail++; console.log(cond ? 'PASS' : 'FAIL', name, cond ? '' : JSON.stringify(extra)); };
const mk = (p, acc) => { const db = P.DEFAULT_DB(); if (acc) Object.assign(db.account, acc); const r = P.createOrder(db, { symbol: 'XAUUSDT', interval: '15', ...p }, T0); return { db, r, o: r.order }; };

// 1. BUY limit terisi lalu TP
let { o, r } = mk({ dir: 'BUY', entry: 100, sl: 98, tp: 104 }, { startBalance: 100, leverage: 10, riskPct: 1 });
ok('sizing: risk $1 / jarak 2 = qty 0.5', Math.abs(o.qty - 0.5) < 1e-9, o.qty);
ok('margin = notional/lev', Math.abs(o.margin - 5) < 1e-9, o.margin);
P.evaluate(o, [m(0, 101, 101, 99.5, 100.5), m(1, 100.5, 100.6, 99.9, 100.2), m(2, 100.2, 105, 100, 104)], now);
ok('candle 10:00 (sebelum order) diabaikan, fill di 10:01', o.fill && o.fill.candleStart === Date.UTC(2026, 10, 12, 10, 1), o.fill);
ok('TP di candle berikutnya, PnL positif', o.status === 'closed' && o.close.reason === 'TP' && o.pnl > 1.9 && o.pnl < 2, [o.status, o.close, o.pnl]);

// 2. TP tidak dihitung di candle fill (konservatif)
({ o } = mk({ dir: 'BUY', entry: 100, sl: 98, tp: 104 }));
P.evaluate(o, [m(1, 101, 105, 99.9, 104)], now);
ok('fill + TP di candle sama => TP belum dihitung (status open)', o.status === 'open', o.status);

// 3. SL dan TP satu candle => SL
({ o } = mk({ dir: 'BUY', entry: 100, sl: 98, tp: 104 }));
P.evaluate(o, [m(1, 100.5, 100.6, 99.9, 100.2), m(2, 100.2, 105, 97, 101)], now);
ok('SL & TP satu candle => SL', o.status === 'closed' && o.close.reason === 'SL', o.close);
ok('SL rugi ~ -$1 plus fee', o.pnl < -1 && o.pnl > -1.1, o.pnl);

// 4. SELL TP
({ o } = mk({ dir: 'SELL', entry: 100, sl: 102, tp: 96 }));
P.evaluate(o, [m(1, 99, 100.5, 99, 100), m(2, 100, 100.1, 95, 96)], now);
ok('SELL kena TP', o.status === 'closed' && o.close.reason === 'TP' && o.pnl > 0, [o.close, o.pnl]);

// 5. Gap melewati SL
({ o } = mk({ dir: 'BUY', entry: 100, sl: 98, tp: 104 }));
P.evaluate(o, [m(1, 100.5, 100.6, 99.9, 100.2), m(2, 95, 96, 94, 95)], now);
ok('gap: keluar di open 95 (lebih buruk dari SL)', o.close.price === 95 && o.pnl < -2, [o.close, o.pnl]);

// 6. Likuidasi (leverage 50, SL jauh)
({ o } = mk({ dir: 'BUY', entry: 100, sl: 90, tp: 120 }, { startBalance: 100, leverage: 50, riskPct: 1 }));
ok('warning likuidasi lebih dekat dari SL', o.warnings.some(w => w.includes('likuidasi')), o.warnings);
P.evaluate(o, [m(1, 100, 100.2, 99.9, 100), m(2, 100, 100, 97, 98)], now);
ok('LIQ => rugi = margin', o.close.reason === 'LIQ' && Math.abs(o.pnl + o.margin) < 1e-9, [o.close, o.pnl, o.margin]);

// 7. Limit tidak tersentuh + kedaluwarsa
({ o } = mk({ dir: 'BUY', entry: 90, sl: 88, tp: 95 }));
P.evaluate(o, [m(1, 100, 101, 99, 100)], now);
ok('limit belum tersentuh => pending', o.status === 'pending', o.status);
P.evaluate(o, [], T0 + 49 * 3600e3);
ok('kedaluwarsa 48 jam => cancelled EXPIRED', o.status === 'cancelled' && o.close.reason === 'EXPIRED', o.close);

// 8. Cap margin
({ o } = mk({ dir: 'BUY', entry: 100, sl: 99.9, tp: 101 }, { startBalance: 100, leverage: 2, riskPct: 5 }));
ok('qty dibatasi margin (maks 2x modal = 2 unit)', Math.abs(o.qty - 2) < 1e-9 && o.capped, [o.qty, o.capped]);

// 9. Validasi
ok('BUY dgn SL di atas entry ditolak', !!mk({ dir: 'BUY', entry: 100, sl: 101, tp: 104 }).r.error);
ok('SELL dgn TP di atas entry ditolak', !!mk({ dir: 'SELL', entry: 100, sl: 102, tp: 101 + 5 }).r.error);
ok('SL terlalu dekat ditolak', !!mk({ dir: 'BUY', entry: 100, sl: 99.99, tp: 104 }).r.error);

// 10. Margin habis untuk order kedua + stats
{ const db = P.DEFAULT_DB(); db.account = { startBalance: 10, leverage: 1, riskPct: 100 };
  const a = P.createOrder(db, { symbol: 'BTCUSDT', dir: 'BUY', entry: 100, sl: 50, tp: 200 }, T0);
  const b = P.createOrder(db, { symbol: 'BTCUSDT', dir: 'BUY', entry: 100, sl: 50, tp: 200 }, T0);
  ok('order kedua ditolak saat margin habis', !!b.error, b); }
{ const { db, o } = mk({ dir: 'BUY', entry: 100, sl: 98, tp: 104 }); P.evaluate(o, [m(1, 100.5, 100.6, 99.9, 100.2), m(2, 100.2, 105, 100, 104)], now);
  const s = P.summarize(db, now); ok('stats: 1 trade, win 100%, equity = modal + pnl', s.stats.trades === 1 && s.stats.winRate === 1 && Math.abs(s.equity - (100 + o.pnl)) < 1e-9, s.stats); }

// 11. Sisi limit terhadap harga terakhir (limit di sisi salah akan langsung terisi di bursa asli)
{ const L = (dir, entry, sl, tp, last) => P.createOrder(P.DEFAULT_DB(), { symbol: 'BTCUSDT', dir, entry, sl, tp, lastPrice: last }, T0);
  ok('BUY limit di atas harga ditolak', !!L('BUY', 100.5, 98, 104, 100).error);
  ok('BUY limit di bawah harga diterima', !L('BUY', 99.5, 98, 104, 100).error);
  ok('BUY ~sama dengan harga diterima (toleransi 0.03%)', !L('BUY', 100.02, 98, 104, 100).error);
  ok('SELL limit di bawah harga ditolak', !!L('SELL', 99.5, 102, 96, 100).error);
  ok('SELL limit di atas harga diterima', !L('SELL', 100.5, 102, 96, 100).error);
  ok('tanpa lastPrice validasi sisi dilewati', !L('BUY', 100.5, 98, 104, undefined).error); }

console.log(`\n${pass} lulus, ${fail} gagal`);
process.exit(fail ? 1 : 0);

'use strict';
// Tes auto trader demo: keputusan entry/batal, ukuran lot, batas konfigurasi, dan pengaman akun
// (akun real / akun berubah = tidak ada order). MT5 dipalsukan; tidak ada koneksi nyata.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DESK_FILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'auto-')), 'desk.json');
const desk = require('../lib/desk');
const auto = require('../lib/autotrade');

const tests = [];
const t = (name, fn) => tests.push([name, fn]);
const SELL = { side: 'sell', entryFrom: 3600, entryTo: 3610, sl: 3630, tp1: 3550, invalidation: 3640 };

t('decide: sell masuk saat bid di zona', () => {
  assert.deepStrictEqual(auto.decide(SELL, { bid: 3605, ask: 3605.2 }), { action: 'enter', price: 3605 });
  assert.strictEqual(auto.decide(SELL, { bid: 3590, ask: 3590.2 }).action, 'wait');
});
t('decide: SL/TP1/invalidasi tersentuh sebelum entry = batal', () => {
  assert.strictEqual(auto.decide(SELL, { bid: 3631, ask: 3631.2 }).action, 'invalid');
  assert.strictEqual(auto.decide(SELL, { bid: 3549, ask: 3549.8 }).action, 'invalid');
  const buy = { side: 'buy', entryFrom: 3500, entryTo: 3510, sl: 3480, tp1: 3560 };
  assert.strictEqual(auto.decide(buy, { bid: 3504, ask: 3505 }).action, 'enter');
  assert.strictEqual(auto.decide(buy, { bid: 3479, ask: 3479.5 }).action, 'invalid');
});
t('sizeLots: bulat ke bawah sesuai step, null di bawah lot minimum', () => {
  const spec = { min: 0.01, step: 0.01, max: 200 };
  assert.strictEqual(auto.sizeLots(10, 300, spec), 0.03);   // $10 risiko, rugi $300/lot
  assert.strictEqual(auto.sizeLots(0.2, 3000, spec), null); // $20 x 1% vs SL 30 poin XAU
  assert.strictEqual(auto.sizeLots(1e6, 1, spec), 200);
});
t('setConfig menolak nilai di luar batas', () => {
  const db = desk.DEFAULT_DB();
  assert.ok(auto.setConfig(db, { riskPct: 10 }).error);
  assert.ok(auto.setConfig(db, { maxPositions: 0 }).error);
  assert.strictEqual(auto.setConfig(db, { enabled: true, riskPct: 2 }).config.riskPct, 2);
});
t('isDemo hanya untuk type demo', () => {
  assert.ok(auto.isDemo({ type: 'demo' }));
  assert.ok(!auto.isDemo({ type: 'real' }));
  assert.ok(!auto.isDemo({ type: 'contest' }));
  assert.ok(!auto.isDemo(null));
});

function fakeMt5({ type = 'demo', bid = 3605, equity = 10000, switchTo = null } = {}) {
  const sent = [];
  let accCalls = 0;
  return {
    sent,
    status: async () => ({ connected: true }),
    account: async () => { accCalls++; const tp = switchTo && accCalls > 1 ? switchTo : type; return { login: tp === type ? '1' : '2', server: 'Broker-Trial', type: tp, equity }; },
    positions: async () => ({ positions: [], orders: [] }),
    ticker: async () => ({ bid, ask: bid + 0.2 }),
    lossPerLot: async () => 2500,
    volumeSpec: async () => ({ min: 0.01, step: 0.01, max: 200 }),
    sendOrder: async (o, comment) => { sent.push({ o, comment }); return '{"ok":true}'; },
  };
}
function seed(enabled = true) {
  const db = desk.DEFAULT_DB();
  desk.createPlan(db, { symbol: 'XAUUSDm', source: 'mt5', ...SELL });
  desk.createPlan(db, { symbol: 'BTCUSDT', source: 'bybit', ...SELL }); // bukan MT5: tidak ikut
  auto.setConfig(db, { enabled, riskPct: 1 });
  desk.save(db);
}

t('akun REAL: tidak ada order, status jeda', async () => {
  seed(); const m = fakeMt5({ type: 'real' });
  await auto.tick({ mt5: m });
  assert.strictEqual(m.sent.length, 0);
  const st = auto.getState(desk.load());
  assert.strictEqual(st.status.state, 'paused');
  assert.strictEqual(desk.load().plans[0].status, 'active');
});
t('auto mati: tidak ada order', async () => {
  seed(false); const m = fakeMt5();
  await auto.tick({ mt5: m });
  assert.strictEqual(m.sent.length, 0);
});
t('demo + harga di zona: satu market order, plan jadi triggered', async () => {
  seed(); const m = fakeMt5();
  await auto.tick({ mt5: m });
  assert.strictEqual(m.sent.length, 1);
  const { o, comment } = m.sent[0];
  assert.deepStrictEqual([o.symbol, o.side, o.type, o.volume, o.sl, o.tp], ['XAUUSDm', 'sell', 'market', 0.04, 3630, 3550]);
  assert.ok(/plan#1/.test(comment));
  const db = desk.load();
  assert.strictEqual(db.plans[0].status, 'triggered');
  assert.strictEqual(db.plans[1].status, 'active', 'plan Bybit tidak disentuh');
  await auto.tick({ mt5: m });
  assert.strictEqual(m.sent.length, 1, 'tidak dobel');
});
t('akun berubah jadi real tepat sebelum kirim: dibatalkan', async () => {
  seed(); const m = fakeMt5({ switchTo: 'real' });
  await auto.tick({ mt5: m });
  assert.strictEqual(m.sent.length, 0);
});
t('plan dengan auto=false tidak dieksekusi', async () => {
  seed(); const db = desk.load(); desk.setPlanAuto(db, 1, false); desk.save(db);
  const m = fakeMt5();
  await auto.tick({ mt5: m });
  assert.strictEqual(m.sent.length, 0);
});
t('batas rugi harian menghentikan order', async () => {
  seed(); const m = fakeMt5({ equity: 10000 });
  const db = desk.load(); auto.setConfig(db, { maxDailyLossPct: 3 }); auto.getState(db).dayKey = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10); auto.getState(db).dayAcct = '1@Broker-Trial'; auto.getState(db).dayStartEquity = 10400; desk.save(db);
  await auto.tick({ mt5: m });
  assert.strictEqual(m.sent.length, 0);
  assert.strictEqual(auto.getState(desk.load()).status.state, 'halted');
});

(async () => {
  let n = 0;
  for (const [name, fn] of tests) {
    try { await fn(); n++; console.log('ok -', name); } catch (e) { console.error('GAGAL -', name, '\n ', e.message); process.exitCode = 1; }
  }
  console.log(`${n}/${tests.length} tes auto trader lulus`);
})();

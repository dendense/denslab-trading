'use strict';
// Tes meja analisa: validasi plan/gambar/alert/proposal, format data chart untuk agent,
// handshake MCP stdio, dan pengaman argumen CLI agent.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

process.env.DESK_FILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'desk-')), 'desk.json');
const desk = require('../lib/desk');
const tools = require('../lib/desk-tools');
const agent = require('../lib/agent');

let n = 0;
const tests = [];
const t = (name, fn) => tests.push([name, fn]);

t('plan sell valid: SL di atas zona, TP di bawah, RR dihitung', () => {
  const db = desk.DEFAULT_DB();
  const r = desk.createPlan(db, { symbol: 'BTCUSDT', side: 'sell', entryFrom: 60500, entryTo: 60900, sl: 62050, tp1: 55250 });
  assert.ok(r.plan, r.error);
  assert.strictEqual(r.plan.status, 'active');
  assert.ok(Math.abs(r.plan.rr - (60700 - 55250) / (62050 - 60700)) < 1e-9);
});

t('plan sell dengan SL di bawah entry ditolak', () => {
  const r = desk.createPlan(desk.DEFAULT_DB(), { symbol: 'BTCUSDT', side: 'sell', entryFrom: 60500, sl: 60000, tp1: 55000 });
  assert.ok(/SL/.test(r.error));
});

t('plan buy: tp2 harus lebih jauh dari tp1', () => {
  const r = desk.createPlan(desk.DEFAULT_DB(), { symbol: 'XAUUSDc', side: 'buy', entryFrom: 2600, sl: 2580, tp1: 2650, tp2: 2640 });
  assert.ok(/tp2/.test(r.error));
});

t('simbol aneh ditolak, simbol MT5 dengan suffix diterima', () => {
  assert.ok(desk.createAlert(desk.DEFAULT_DB(), { symbol: '../etc', price: 1, cond: 'above' }).error);
  assert.ok(desk.createAlert(desk.DEFAULT_DB(), { symbol: 'XAUUSDc', price: 2650, cond: 'above' }).alert);
});

t('alert terpicu sekali saat harga menyentuh', () => {
  const db = desk.DEFAULT_DB();
  desk.createAlert(db, { symbol: 'BTCUSDT', price: 60900, cond: 'above' });
  desk.createAlert(db, { symbol: 'BTCUSDT', price: 55000, cond: 'below' });
  assert.strictEqual(desk.evaluateAlerts(db, { 'bybit:BTCUSDT': 60800 }).length, 0);
  assert.strictEqual(desk.evaluateAlerts(db, { 'bybit:BTCUSDT': 60950 }).length, 1);
  assert.strictEqual(desk.evaluateAlerts(db, { 'bybit:BTCUSDT': 61000 }).length, 0);
  assert.strictEqual(db.alerts[0].triggeredPrice, 60950);
});

t('gambar trend butuh time2 > time; zone butuh price2', () => {
  const db = desk.DEFAULT_DB();
  assert.ok(desk.addDrawing(db, { symbol: 'BTCUSDT', kind: 'zone', price: 60500 }).error);
  assert.ok(desk.addDrawing(db, { symbol: 'BTCUSDT', kind: 'trend', price: 1, price2: 2, time: 200, time2: 200 }).error);
  const rev = desk.addDrawing(db, { symbol: 'BTCUSDT', kind: 'trend', price: 1, price2: 2, time: 200, time2: 100 }).drawing;
  assert.deepStrictEqual([rev.time, rev.price, rev.time2, rev.price2], [100, 2, 200, 1], 'trend kanan-ke-kiri ditukar');
  const fib = desk.addDrawing(db, { symbol: 'BTCUSDT', kind: 'fib', price: 100, price2: 80, time: 300, time2: 200, by: 'user' }).drawing;
  assert.deepStrictEqual([fib.time, fib.time2, fib.price, fib.price2, fib.by], [200, 300, 100, 80, 'user'], 'fib: waktu ditukar, harga tetap');
  assert.ok(desk.addDrawing(db, { symbol: 'BTCUSDT', kind: 'vline', time: 1763700000 }).drawing, 'vline tanpa harga');
  assert.ok(desk.addDrawing(db, { symbol: 'BTCUSDT', kind: 'rect', price: 1, price2: 1, time: 1, time2: 2 }).error, 'rect tinggi nol');
  desk.clearDrawings(db, 'BTCUSDT');
  assert.ok(desk.addDrawing(db, { symbol: 'BTCUSDT', kind: 'trend', price: 60900, price2: 57000, time: 1763700000, time2: 1763730000 }).drawing);
  assert.ok(desk.addDrawing(db, { symbol: 'BTCUSDT', kind: 'hline', price: 5 }).drawing);
  assert.strictEqual(desk.clearDrawings(db, 'BTCUSDT').removed, 2);
});

t('proposal: tanpa SL ditolak, token wajib cocok, kedaluwarsa 15 menit', () => {
  const db = desk.DEFAULT_DB();
  assert.ok(/SL/.test(desk.proposeOrder(db, { symbol: 'XAUUSDc', side: 'buy', volume: 0.01 }).error));
  assert.ok(desk.proposeOrder(db, { symbol: 'XAUUSDc', side: 'buy', volume: 0.01, sl: 2700, refPrice: 2650 }).error, 'SL di atas harga untuk buy');
  const now = 1_000_000;
  const p = desk.proposeOrder(db, { symbol: 'XAUUSDc', side: 'buy', volume: 0.01, sl: 2600, tp: 2700, refPrice: 2650 }, now).proposal;
  assert.strictEqual(p.status, 'pending');
  assert.ok(/token/.test(desk.decideProposal(db, p.id, 'salah', 'confirm', now).error));
  assert.strictEqual(desk.decideProposal(db, p.id, p.token, 'confirm', now).proposal.status, 'confirmed');
  const q = desk.proposeOrder(db, { symbol: 'XAUUSDc', side: 'sell', volume: 0.01, sl: 2700 }, now).proposal;
  assert.ok(/expired/.test(desk.decideProposal(db, q.id, q.token, 'confirm', now + desk.PROPOSAL_TTL + 1).error));
  assert.ok(!('token' in desk.stripToken(p)));
});

t('parseTime: WIB string → unix UTC', () => {
  assert.strictEqual(tools.parseTime('2026-11-21 07:00'), Date.UTC(2026, 10, 21, 0, 0) / 1000);
  assert.ok(Number.isNaN(tools.parseTime('21/11 07:00')));
  assert.strictEqual(tools.px(60259.18), '60259.2');
  assert.strictEqual(tools.px(1.083456), '1.08346');
});

// Candle sintetis: tren turun dengan pantulan, cukup untuk EMA200.
function fakeCandles(n, tfSec) {
  const out = [];
  let p = 70000;
  const t0 = 1763700000 - n * tfSec;
  for (let i = 0; i < n; i++) {
    const o = p; p = p * (1 - 0.001) + Math.sin(i / 5) * 120;
    out.push({ time: t0 + i * tfSec, open: o, high: Math.max(o, p) + 50, low: Math.min(o, p) - 50, close: p, volume: 1000 + i });
  }
  return out;
}
const SEC = { 15: 900, 60: 3600, 240: 14400, D: 86400 };
const ctx = {
  defaultSource: () => 'bybit',
  candles: async (src, sym, tf) => fakeCandles(300, SEC[tf] || 3600),
  ticker: async () => ({ last: 60000 }), symbols: async () => ['BTCUSDT'],
  mt5Read: async kind => { throw new Error('belum dipetakan ' + kind); },
};

t('get_chart: CSV ringkas dengan bar yang diminta, tanpa gambar', async () => {
  const r = await tools.call('get_chart', { symbol: 'BTCUSDT', timeframe: 'H1', bars: 40 }, ctx);
  assert.ok(r.text, r.error);
  const rows = r.text.split('\n').filter(l => /^\d{2}-\d{2} \d{2}:\d{2},/.test(l));
  assert.strictEqual(rows.length, 40);
  assert.ok(/EMA200/.test(r.text) && /swing H/.test(r.text));
  assert.ok(r.text.length < 4000, 'hemat token: 40 bar < 4000 karakter');
});

t('get_market_overview: 4 timeframe', async () => {
  const r = await tools.call('get_market_overview', { symbol: 'BTCUSDT' }, ctx);
  for (const tf of ['D1:', 'H4:', 'H1:', 'M15:']) assert.ok(r.text.includes(tf), tf);
});

t('tool create_plan + draw + get_desk menulis ke file meja', async () => {
  const p = await tools.call('create_plan', { symbol: 'BTCUSDT', side: 'sell', entryFrom: 60500, entryTo: 60900, sl: 62050, tp1: 55250 }, ctx);
  assert.ok(/Plan dibuat/.test(p.text), p.error);
  const d = await tools.call('draw', { symbol: 'BTCUSDT', items: [{ kind: 'hline', price: 64018, text: 'H4 LH' }, { kind: 'label', price: 1, time: 'kemarin' }] }, ctx);
  assert.ok(/Digambar: #\d+ hline/.test(d.text) && /gagal/.test(d.text));
  const g = await tools.call('get_desk', { symbol: 'BTCUSDT' }, ctx);
  assert.ok(/Plan aktif \(1\)/.test(g.text) && /H4 LH/.test(g.text));
});

t('propose_order hanya untuk MT5 dan hasilnya menyatakan BELUM terkirim', async () => {
  const bad = await tools.call('propose_order', { symbol: 'BTCUSDT', source: 'bybit', side: 'buy', volume: 0.01, sl: 50000 }, ctx);
  assert.ok(bad.error);
  const ok = await tools.call('propose_order', { symbol: 'XAUUSDc', source: 'mt5', side: 'buy', volume: 0.01, sl: 2600 }, ctx);
  assert.ok(/BELUM terkirim/.test(ok.text), ok.error);
  assert.ok(!/[0-9a-f]{32}/.test(ok.text), 'token tidak bocor ke agent');
});

t('CLI agent: tanpa Bash/Edit, MCP strict, setting user tidak dimuat', () => {
  const args = agent.buildArgs({ prompt: 'hai', model: 'opus', context: {}, deskUrl: 'http://127.0.0.1:4817' });
  assert.strictEqual(args[args.indexOf('--tools') + 1], 'WebSearch,WebFetch');
  assert.ok(args.includes('--strict-mcp-config'));
  assert.strictEqual(args[args.indexOf('--setting-sources') + 1], '');
  assert.ok(!args.some(a => /Bash|Edit|Write/.test(a)));
  const env = agent.childEnv.call(null);
  assert.ok(!Object.keys(env).some(k => k.startsWith('CLAUDE_CODE_')));
});

t('MCP stdio: initialize + tools/list', () => new Promise((resolve, reject) => {
  const p = spawn(process.execPath, [path.join(__dirname, '..', 'bot', 'desk-mcp.js')]);
  let buf = '';
  const got = {};
  p.stdout.on('data', c => {
    buf += c;
    for (const line of buf.split('\n').slice(0, -1)) { const m = JSON.parse(line); got[m.id] = m; }
    buf = buf.slice(buf.lastIndexOf('\n') + 1);
    if (got[1] && got[2]) {
      p.kill();
      try {
        assert.strictEqual(got[1].result.serverInfo.name, 'denslab');
        const names = got[2].result.tools.map(x => x.name);
        assert.ok(names.includes('get_chart') && names.includes('propose_order'));
        assert.ok(!names.some(x => /confirm/.test(x)), 'tidak ada tool konfirmasi order');
        resolve();
      } catch (e) { reject(e); }
    }
  });
  const w = m => p.stdin.write(JSON.stringify(m) + '\n');
  w({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
  w({ jsonrpc: '2.0', method: 'notifications/initialized' });
  w({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  setTimeout(() => { p.kill(); reject(new Error('timeout MCP')); }, 5000);
}));

(async () => {
  for (const [name, fn] of tests) {
    try { await fn(); n++; console.log('ok -', name); } catch (e) { console.error('GAGAL -', name, '\n ', e.message); process.exitCode = 1; }
  }
  console.log(`${n}/${tests.length} tes meja lulus`);
})();

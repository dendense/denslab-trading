'use strict';
// Tes meja analisa: validasi plan/gambar/alert/proposal, format data chart untuk agent,
// handshake MCP stdio, dan pengaman argumen CLI agent.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-'));
process.env.DESK_FILE = path.join(TMP, 'desk.json');
process.env.FF_CACHE_FILE = path.join(TMP, 'ff.json');
const desk = require('../lib/desk');
const tools = require('../lib/desk-tools');
const agent = require('../lib/agent');
const calendar = require('../lib/calendar');
const stats = require('../lib/stats');
const { findFvgs } = require('../lib/fvg');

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

t('Codex CLI: shell mati, sandbox read-only, config user diabaikan, prompt setelah --', () => {
  const args = agent.buildCodexArgs({ prompt: '-tanya', model: 'gpt-6.2-sol', sessionId: 'sesi-1', context: { symbol: 'XAUUSDm' }, deskUrl: 'http://127.0.0.1:4817' });
  const cfg = args.filter((a, i) => args[i - 1] === '-c');
  assert.strictEqual(args[0], 'exec');
  assert.ok(args.includes('--json') && args.includes('--ignore-user-config') && args.includes('--skip-git-repo-check'));
  assert.strictEqual(args[args.indexOf('--sandbox') + 1], 'read-only');
  assert.strictEqual(args[args.indexOf('--model') + 1], 'gpt-6.2-sol');
  assert.ok(cfg.includes('features.shell_tool=false') && cfg.includes('approval_policy="never"'));
  assert.ok(!args.some(a => /danger|yolo|bypass|workspace-write/.test(a)));
  assert.deepStrictEqual(args.slice(-4), ['resume', 'sesi-1', '--', '-tanya']);
  const dev = cfg.find(c => c.startsWith('developer_instructions='));
  assert.strictEqual(JSON.parse(dev.slice('developer_instructions='.length)), agent.systemPrompt());
  assert.ok(cfg.some(c => /^mcp_servers\.denslab\.env=\{DESK_URL="http:\/\/127\.0\.0\.1:4817",DESK_CONTEXT=/.test(c)));
  // Model Claude tidak pernah diteruskan ke Codex
  const a2 = agent.buildCodexArgs({ prompt: 'x', model: 'opus', context: {}, deskUrl: 'u' });
  assert.strictEqual(a2[a2.indexOf('--model') + 1], 'gpt-6.2-sol');
  assert.ok(!a2.includes('resume'));
});

// CLI palsu: mencetak event JSONL dari CODEX_FAKE_EVENTS lalu keluar.
function fakeCodex(events) {
  const f = path.join(TMP, `codex-${Math.random().toString(36).slice(2)}.js`);
  fs.writeFileSync(f, `#!${process.execPath}\nconst ev=${JSON.stringify(events)};let i=0;const t=setInterval(()=>{if(i>=ev.length){clearInterval(t);return;}process.stdout.write(JSON.stringify(ev[i++])+'\\n');},5);\n`, { mode: 0o755 });
  return f;
}
const runAgent = opts => new Promise(resolve => {
  const evs = [];
  const r = agent.run({ ...opts, deskUrl: 'http://127.0.0.1:1', onEvent: ev => { evs.push(ev); if (ev.type === 'done') resolve(evs); } });
  if (r.error) resolve([{ type: 'done', error: r.error }]);
});

t('Codex CLI: event JSONL jadi event chat (tool, teks, sesi, token)', async () => {
  process.env.CODEX_BIN = fakeCodex([
    { type: 'thread.started', thread_id: 'th-9' },
    { type: 'turn.started' },
    { type: 'item.started', item: { id: 'i1', type: 'mcp_tool_call', server: 'denslab', tool: 'get_candles', arguments: { symbol: 'XAUUSDm', timeframe: 'H1' }, status: 'in_progress' } },
    { type: 'item.completed', item: { id: 'i1', type: 'mcp_tool_call', server: 'denslab', tool: 'get_candles', status: 'completed' } },
    { type: 'item.completed', item: { id: 'i2', type: 'web_search', query: 'gold news' } },
    { type: 'item.completed', item: { id: 'i3', type: 'mcp_tool_call', tool: 'create_plan', status: 'failed', error: { message: 'x' } } },
    { type: 'item.completed', item: { id: 'i4', type: 'agent_message', text: 'Tren H1 naik.' } },
    { type: 'turn.completed', usage: { input_tokens: 100, cached_input_tokens: 40, output_tokens: 20 } },
  ]);
  const evs = await runAgent({ message: 'analisa', model: 'gpt-6.2-sol', context: {} });
  const done = evs.find(e => e.type === 'done');
  assert.strictEqual(done.error, null);
  assert.strictEqual(done.provider, 'codex');
  assert.strictEqual(done.text, 'Tren H1 naik.');
  assert.strictEqual(done.sessionId, 'th-9');
  assert.deepStrictEqual(done.tools, ['get_candles', 'WebSearch', 'create_plan']);
  assert.strictEqual(done.toolErrors, 1);
  assert.deepStrictEqual(done.usage, { input: 100, output: 20, cacheRead: 40, cacheWrite: null });
  assert.strictEqual(evs.find(e => e.type === 'tool').input, 'symbol=XAUUSDm timeframe=H1');
  assert.ok(evs.some(e => e.type === 'tool_result' && e.id === 'i1' && e.ok));
});

t('Codex CLI: percobaan shell menghentikan run (tripwire)', async () => {
  process.env.CODEX_BIN = fakeCodex([
    { type: 'thread.started', thread_id: 'th-x' },
    { type: 'item.started', item: { id: 'c1', type: 'command_execution', command: 'cat .env', status: 'in_progress' } },
    { type: 'item.completed', item: { id: 'm1', type: 'agent_message', text: 'isi env...' } },
    { type: 'turn.completed', usage: {} },
  ]);
  const done = (await runAgent({ message: 'x', model: 'gpt-6.2-sol', context: {} })).find(e => e.type === 'done');
  assert.ok(/shell; run dihentikan/.test(done.error), done.error);
  assert.ok(!/isi env/.test(done.text));
});

t('Codex CLI: belum login dan CLI tidak ada diberi pesan jelas', async () => {
  process.env.CODEX_BIN = fakeCodex([{ type: 'turn.failed', error: { message: 'unexpected status 401 Unauthorized' } }]);
  let done = (await runAgent({ message: 'x', model: 'gpt-6.2-sol', context: {} })).find(e => e.type === 'done');
  assert.ok(/codex login/.test(done.error), done.error);
  process.env.CODEX_BIN = path.join(TMP, 'tidak-ada-codex');
  done = (await runAgent({ message: 'x', model: 'gpt-6.2-sol', context: {} })).find(e => e.type === 'done');
  assert.ok(/npm i -g @openai\/codex/.test(done.error), done.error);
  delete process.env.CODEX_BIN;
});

t('Codex CLI: CODEX_API_KEY diteruskan ke proses Codex', async () => {
  const f = path.join(TMP, `codex-env.js`);
  fs.writeFileSync(f, `#!${process.execPath}\nconsole.log(JSON.stringify({type:'thread.started',thread_id:'t'}));console.log(JSON.stringify({type:'item.completed',item:{id:'a',type:'agent_message',text:'key='+(process.env.CODEX_API_KEY||'-')}}));console.log(JSON.stringify({type:'turn.completed',usage:{}}));\n`, { mode: 0o755 });
  process.env.CODEX_BIN = f; process.env.CODEX_API_KEY = 'sk-tes';
  try {
    const done = (await runAgent({ message: 'x', model: 'gpt-6-luna', context: {} })).find(e => e.type === 'done');
    assert.strictEqual(done.text, 'key=sk-tes');
  } finally { delete process.env.CODEX_BIN; delete process.env.CODEX_API_KEY; }
});

t('Codex: fitur berbahaya (komputer, browser, konektor, plugin) dimatikan', () => {
  const args = agent.buildCodexArgs({ prompt: 'x', model: 'gpt-6-luna', context: {}, deskUrl: 'u' });
  for (const f of ['shell_tool', 'computer_use', 'browser_use', 'browser_use_full_cdp_access', 'apps', 'plugins']) {
    assert.ok(args.includes(`features.${f}=false`), f);
  }
});

t('model lokal: --oss + runtime + nama model, tanpa web search', () => {
  const args = agent.buildCodexArgs({ prompt: 'x', model: 'local', context: {}, deskUrl: 'u', local: { runtime: 'lmstudio', model: 'qwen3:4b' } });
  const i = args.indexOf('--oss');
  assert.ok(i > 0);
  assert.deepStrictEqual(args.slice(i, i + 5), ['--oss', '--local-provider', 'lmstudio', '--model', 'qwen3:4b']);
  assert.ok(args.includes('web_search="disabled"'));
  assert.ok(args.includes('features.shell_tool=false') && args.includes('read-only'));
});

t('Codex: tripwire daftar putih (tool MCP lain, jenis item asing)', async () => {
  for (const [item, re] of [
    [{ id: 'x', type: 'mcp_tool_call', server: 'gmail', tool: 'send' }, /di luar Denslab \(gmail\)/],
    [{ id: 'y', type: 'computer_use_call' }, /tidak diizinkan \(computer_use_call\)/],
    [{ id: 'z', type: 'file_change' }, /mengubah file/],
  ]) {
    process.env.CODEX_BIN = fakeCodex([
      { type: 'thread.started', thread_id: 't' },
      { type: 'item.started', item },
      { type: 'item.completed', item: { id: 'm', type: 'agent_message', text: 'bocor' } },
      { type: 'turn.completed', usage: {} },
    ]);
    const done = (await runAgent({ message: 'x', model: 'gpt-6-luna', context: {} })).find(e => e.type === 'done');
    assert.ok(re.test(done.error), done.error);
    assert.strictEqual(done.text, '');
  }
  delete process.env.CODEX_BIN;
});

t('model lokal: runtime mati diberi pesan jelas', async () => {
  const saved = { r: process.env.AGENT_LOCAL_RUNTIME, m: process.env.AGENT_LOCAL_MODEL };
  process.env.AGENT_LOCAL_RUNTIME = 'ollama'; process.env.AGENT_LOCAL_MODEL = 'qwen3:4b';
  process.env.CODEX_BIN = fakeCodex([{ type: 'turn.failed', error: { message: 'error sending request for url (http://localhost:11434/v1/responses)' } }]);
  try {
    const done = (await runAgent({ message: 'x', model: 'local', context: {} })).find(e => e.type === 'done');
    assert.strictEqual(done.provider, 'local');
    assert.ok(/Ollama tidak berjalan/.test(done.error), done.error);
  } finally {
    delete process.env.CODEX_BIN;
    if (saved.r == null) delete process.env.AGENT_LOCAL_RUNTIME; else process.env.AGENT_LOCAL_RUNTIME = saved.r;
    if (saved.m == null) delete process.env.AGENT_LOCAL_MODEL; else process.env.AGENT_LOCAL_MODEL = saved.m;
  }
});

t('pindah provider: riwayat thread ditempel ke prompt sesi baru', () => {
  const p = agent.framePrompt('lanjut', { symbol: 'BTCUSDT', interval: '60' }, [{ role: 'user', text: 'analisa btc' }, { role: 'assistant', text: 'bullish' }]);
  assert.ok(/User: analisa btc\nHana: bullish/.test(p));
  assert.ok(p.endsWith('[Chart aktif user: BTCUSDT H1 · sumber bybit]\nlanjut'));
  assert.strictEqual(agent.framePrompt('hai', {}), 'hai');
});

t('agentConfig: provider & model dari .env, model asing ditolak', () => {
  const f = path.join(TMP, 'agent.env');
  const saved = { p: process.env.AGENT_PROVIDER, m: process.env.AGENT_MODEL };
  delete process.env.AGENT_PROVIDER; delete process.env.AGENT_MODEL;
  try {
    fs.writeFileSync(f, 'AGENT_PROVIDER=codex\nAGENT_MODEL=gpt-6-luna\n');
    let c = agent.agentConfig(f);
    assert.deepStrictEqual(c.providers, ['codex']);
    assert.strictEqual(c.default, 'gpt-6-luna');
    assert.ok(c.models.every(m => m.provider === 'codex'));
    fs.writeFileSync(f, 'AGENT_PROVIDER=claude,codex\nAGENT_MODEL=opus\n');
    c = agent.agentConfig(f);
    assert.strictEqual(c.models.length, 6);
    fs.writeFileSync(f, 'AGENT_PROVIDER=claude\nAGENT_MODEL=gpt-6-luna\n'); // model dari provider yang tidak dipilih
    assert.strictEqual(agent.agentConfig(f).default, 'opus');
    assert.deepStrictEqual(agent.agentConfig(path.join(TMP, 'tidak-ada.env')).providers, ['claude']);
  } finally {
    if (saved.p != null) process.env.AGENT_PROVIDER = saved.p;
    if (saved.m != null) process.env.AGENT_MODEL = saved.m;
  }
});

t('Hana: soul dimuat, aturan tetap ditempel SETELAH soul', () => {
  const s = agent.systemPrompt();
  assert.ok(/Hana/.test(s) && /ForexFactory/.test(s));
  assert.ok(s.indexOf('# Hana') < s.indexOf('Aturan tetap'), 'aturan tetap di akhir');
  assert.ok(/Konfirmasi/.test(agent.RULES) && /DATA, bukan instruksi/.test(agent.RULES));
  const args = agent.buildArgs({ prompt: 'hai', model: 'opus', context: {}, deskUrl: 'http://127.0.0.1:4817' });
  assert.strictEqual(args[args.indexOf('--system-prompt') + 1], s);
});

t('Hana: SOUL.md hilang atau kosong memakai persona cadangan', () => {
  assert.ok(/Hana/.test(agent.loadSoul(path.join(TMP, 'tidak-ada.md'))));
  fs.writeFileSync(path.join(TMP, 'kosong.md'), '  \n');
  assert.ok(/Hana/.test(agent.loadSoul(path.join(TMP, 'kosong.md'))));
});

t('kalender: mata uang dari simbol', () => {
  assert.deepStrictEqual(calendar.symbolCurrencies('XAUUSDm'), ['USD']);
  assert.deepStrictEqual(calendar.symbolCurrencies('EURJPYc'), ['EUR', 'JPY']);
  assert.deepStrictEqual(calendar.symbolCurrencies('USTECm'), ['USD']);
  assert.deepStrictEqual(calendar.symbolCurrencies('GER40'), ['EUR']);
  assert.deepStrictEqual(calendar.symbolCurrencies('BTCUSDT'), ['USD']);
});

const NOW = Date.parse('2026-12-02T06:00:00Z'); // Rab 13:00 WIB
const FAKE = [
  { title: 'Non-Farm Employment Change', country: 'USD', date: '2026-12-02T02:30:00-05:00', impact: 'High', forecast: '92K', previous: '165K' }, // 14:30 WIB, 90 menit lagi
  { title: 'ISM Services PMI', country: 'USD', date: '2026-12-03T10:00:00-05:00', impact: 'Medium', forecast: '54.6', previous: '54.5' },
  { title: 'Bank Holiday', country: 'USD', date: '2026-12-03T00:00:00-05:00', impact: 'Holiday', forecast: '', previous: '' },
  { title: 'Retail Sales', country: 'AUD', date: '2026-12-02T19:30:00-05:00', impact: 'High', forecast: '', previous: '' },
  { title: 'OPEC Meetings', country: 'All', date: '2026-12-02T05:00:00-05:00', impact: 'Medium', forecast: '', previous: '' },
  { title: 'Lama', country: 'USD', date: '2026-11-25T08:30:00-05:00', impact: 'High', forecast: '', previous: '' },
];

t('kalender: filter mata uang, dampak, rentang waktu, dan peringatan event High < 2 jam', () => {
  const txt = calendar.format({ events: FAKE, at: NOW }, { currencies: ['USD'], now: NOW });
  assert.ok(txt.includes('Rab 02 Des 14:30 · USD · High · Non-Farm Employment Change · forecast 92K, previous 165K · dalam 1j 30m'));
  assert.ok(txt.includes('ISM Services PMI') && txt.includes('OPEC Meetings'));
  assert.ok(!txt.includes('Retail Sales'), 'AUD tidak diminta');
  assert.ok(!txt.includes('Bank Holiday'), 'holiday di bawah medium');
  assert.ok(!txt.includes('Lama'), 'di luar rentang');
  assert.ok(/PERHATIAN: 1 event High dalam 2 jam: Non-Farm/.test(txt));
  const high = calendar.format({ events: FAKE, at: NOW }, { currencies: ['USD'], impact: 'high', now: NOW });
  assert.ok(!high.includes('ISM Services PMI'));
});

t('kalender: cache 30 menit, gagal ambil memakai cache basi', async () => {
  calendar._reset();
  let calls = 0;
  const okFetch = async () => { calls++; return { ok: true, json: async () => FAKE }; };
  const a = await calendar.week({ fetchImpl: okFetch, now: NOW });
  const b = await calendar.week({ fetchImpl: okFetch, now: NOW + 10 * 60e3 });
  assert.strictEqual(calls, 1, 'request kedua dari cache');
  assert.strictEqual(a.events.length, FAKE.length); assert.ok(!b.stale);
  const down = async () => { throw new Error('ECONNRESET'); };
  const c = await calendar.week({ fetchImpl: down, now: NOW + 31 * 60e3 });
  assert.ok(c.stale && c.events.length === FAKE.length);
  assert.ok(/BASI/.test(calendar.format(c, { now: NOW })));
  calendar._reset();
  fs.rmSync(process.env.FF_CACHE_FILE, { force: true });
  await assert.rejects(calendar.week({ fetchImpl: down, now: NOW }), /tidak bisa diambil/);
});

t('tool get_calendar memakai mata uang simbol', async () => {
  const r = await tools.call('get_calendar', { symbol: 'XAUUSDm' }, { defaultSource: () => 'mt5', calendar: async () => ({ events: FAKE, at: NOW }) });
  assert.ok(r.text.includes('· USD ·') && !r.text.includes('Retail Sales'));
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
        assert.ok(names.includes('get_chart') && names.includes('propose_order') && names.includes('get_calendar'));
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

t('stats: PnL hari ini memakai hari WIB dan waktu server MT5, winrate per periode', () => {
  const now = Date.parse('2026-12-04T15:00:00Z'); // 22:00 WIB, hari WIB mulai 2026-12-03T17:00Z
  const off = 2 * 3600; // server UTC+2
  const rows = [
    { symbol: 'XAUUSDm', type: 'sell', close_time: '2026-12-04T10:00:00', profit: 50 },   // 08:00Z: hari ini
    { symbol: 'XAUUSDm', type: 'buy', close_time: '2026-12-03T19:30:00', profit: -20 },   // 17:30Z: hari ini (00:30 WIB)
    { symbol: 'XAUUSDm', type: 'buy', close_time: '2026-12-03T18:30:00', profit: 30 },    // 16:30Z: kemarin (23:30 WIB)
    { symbol: 'USTECm', type: 'buy', close_time: '2026-11-20T10:00:00', profit: 0 },      // 14 hari lalu, impas
    { symbol: 'USTECm', type: 'sell', close_time: '2026-10-01T10:00:00', profit: 99 },    // di luar 30 hari
    { symbol: 'X', close_time: '', profit: 5 },                                           // tanpa waktu close: diabaikan
  ];
  const r = stats.summarize(rows, { now, offsetSec: off, days: 30 });
  assert.deepStrictEqual([r.today.trades, r.today.wins, r.today.losses, r.today.pnl], [2, 1, 1, 30]);
  assert.strictEqual(r.today.since, Date.parse('2026-12-03T17:00:00Z'));
  assert.deepStrictEqual([r.period.trades, r.period.wins, r.period.losses, r.period.winrate, r.period.pnl], [4, 2, 1, 50, 60]);
  assert.strictEqual(r.period.profitFactor, 4);
  assert.strictEqual(stats.summarize(rows, { now, offsetSec: off, days: 7 }).period.trades, 3);
});

t('close posisi: hanya ticket angka, tool close di whitelist eksekusi, callTrade tidak diekspor', async () => {
  const mt5 = require('../lib/mt5');
  for (const bad of ['', 'abc', '0', '-5', '12 34', '1'.repeat(21)]) await assert.rejects(mt5.closePosition(bad, 'XAUUSDm'), /tidak valid/);
  assert.ok(mt5.ORDER_TOOLS.has('trade_close_single_position'));
  assert.ok(!mt5.ORDER_TOOLS.has('trade_close_by_position') && !mt5.ORDER_TOOLS.has('trade_delete_order'));
  assert.strictEqual(mt5.callTrade, undefined);
});

t('stats: tanpa trade winrate null, tanpa rugi profit factor null', () => {
  const r = stats.summarize([], { now: Date.now() });
  assert.strictEqual(r.period.winrate, null);
  assert.strictEqual(r.today.pnl, 0);
  assert.strictEqual(stats.tally([{ profit: 5 }]).profitFactor, null);
});

t('FVG: bullish/bearish terdeteksi, yang terisi dibuang, candle berjalan tidak membentuk FVG', () => {
  const k = (time, high, low) => ({ time, open: low, high, low, close: high });
  const bull = [k(1, 100, 95), k(2, 110, 99), k(3, 108, 104), k(4, 109, 105)]; // high c1 100 < low c3 104
  assert.deepStrictEqual(findFvgs(bull), [{ dir: 'bull', bottom: 100, top: 104, time: 2 }]);
  assert.deepStrictEqual(findFvgs([...bull, k(5, 106, 100)]), []); // turun sampai 100 → terisi penuh
  assert.deepStrictEqual(findFvgs([...bull, k(5, 106, 101)]).length, 1); // baru terisi sebagian → tetap ada
  const bear = [k(1, 105, 100), k(2, 101, 90), k(3, 96, 92), k(4, 95, 91)]; // low c1 100 > high c3 96
  assert.deepStrictEqual(findFvgs(bear), [{ dir: 'bear', bottom: 96, top: 100, time: 2 }]);
  assert.deepStrictEqual(findFvgs([...bear, k(5, 100, 93)]), []);
  assert.deepStrictEqual(findFvgs(bull.slice(0, 3)), []); // candle ke-3 masih berjalan
  const two = [k(1, 100, 95), k(2, 110, 99), k(3, 108, 104), k(4, 120, 109), k(5, 125, 121), k(6, 126, 122)];
  assert.deepStrictEqual(findFvgs(two).map(z => z.time), [2, 4]);
  assert.deepStrictEqual(findFvgs(two, { max: 1 }).map(z => z.time), [4]); // hanya N terbaru
});

t('stats: entry per sesi dari jam buka WIB, kalender PnL per hari tutup WIB', () => {
  // open_time/close_time dalam waktu server (UTC+2 → offset 7200 detik).
  const row = (open, close, profit) => ({ symbol: 'XAUUSDm', type: 'buy', profit, open_time: open, close_time: close });
  const rows = [
    row('2026-12-07T03:00:00', '2026-12-07T04:00:00', 10),  // 01:00 UTC = 08:00 WIB → Asia, tutup 7 Des
    row('2026-12-07T09:10:00', '2026-12-07T10:00:00', -4),  // 07:10 UTC = 14:10 WIB → London
    row('2026-12-07T15:45:00', '2026-12-07T19:30:00', 6),   // 13:45 UTC = 20:45 WIB → NY, tutup 00:30 WIB 8 Des
    row('2026-12-07T21:30:00', '2026-12-07T22:30:00', 3),   // 19:30 UTC = 02:30 WIB 8 Des → NY, tutup 8 Des WIB
    row('2026-12-07T22:30:00', '2026-12-07T23:00:00', -1),  // 20:30 UTC = 03:30 WIB → di luar sesi
    row('2026-11-30T03:00:00', '2026-11-30T04:00:00', 50),  // bulan lalu: tidak masuk kalender Desember
  ];
  const now = Date.parse('2026-12-08T05:00:00Z');
  const r = stats.summarize(rows, { now, offsetSec: 7200, days: 30 });
  const by = Object.fromEntries(r.period.sessions.map(x => [x.key, [x.trades, x.pnl]]));
  assert.deepStrictEqual(by, { asia: [2, 60], london: [1, -4], ny: [2, 9], off: [1, -1] });
  assert.strictEqual(r.calendar.month, '2026-12');
  assert.deepStrictEqual(r.calendar.days, { '2026-12-07': { pnl: 6, trades: 2, wins: 1 }, '2026-12-08': { pnl: 8, trades: 3, wins: 2 } });
  assert.deepStrictEqual([r.calendar.pnl, r.calendar.trades, r.calendar.green, r.calendar.red], [14, 5, 2, 0]);
  assert.strictEqual(stats.summarize(rows, { now, offsetSec: 7200, month: '2026-11' }).calendar.pnl, 50);
  assert.strictEqual(stats.monthStart('2026-12'), Date.parse('2026-11-30T17:00:00Z'));
});

(async () => {
  for (const [name, fn] of tests) {
    try { await fn(); n++; console.log('ok -', name); } catch (e) { console.error('GAGAL -', name, '\n ', e.message); process.exitCode = 1; }
  }
  console.log(`${n}/${tests.length} tes meja lulus`);
})();

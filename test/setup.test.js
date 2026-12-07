'use strict';
// Tes wizard setup: penulisan .env (hanya MT5_MCP_TOKEN yang berubah, izin 600) dan probe MCP MT5
// terhadap server palsu (200 / 401 / tidak berjalan). Tidak menyentuh .env asli.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { upsertEnv, probeMt5, probeOpenAI, probeLocal, recommendLocal, planOf, readEnvToken, saveEnvToken, saveEnv, parseProviderChoice } = require('../scripts/setup');
const agent = require('../lib/agent');
const { cleanToken } = require('../lib/mt5');

let n = 0;
const tests = [];
const t = (name, fn) => tests.push([name, fn]);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'setup-'));

t('upsertEnv mengganti baris aktif dan membiarkan baris lain', () => {
  const src = '# MT5_MCP_TOKEN=lama-di-komentar\nBYBIT_BASE_URL=https://api.bybit.nl\nMT5_MCP_TOKEN=lama\nX=1\n';
  const out = upsertEnv(src, 'MT5_MCP_TOKEN', 'baru');
  assert.strictEqual(out, '# MT5_MCP_TOKEN=lama-di-komentar\nBYBIT_BASE_URL=https://api.bybit.nl\nMT5_MCP_TOKEN=baru\nX=1\n');
});

t('upsertEnv menambahkan kunci bila belum ada', () => {
  assert.strictEqual(upsertEnv('A=1', 'MT5_MCP_TOKEN', 'k'), 'A=1\nMT5_MCP_TOKEN=k\n');
  assert.strictEqual(upsertEnv('', 'MT5_MCP_TOKEN', 'k'), 'MT5_MCP_TOKEN=k\n');
});

t('saveEnvToken menulis .env dengan izin 600 dan bisa dibaca ulang', () => {
  const f = path.join(tmp, '.env');
  fs.writeFileSync(f, 'A=1\nMT5_MCP_TOKEN=\n', { mode: 0o644 });
  saveEnvToken(f, 'tok-123');
  assert.strictEqual(fs.statSync(f).mode & 0o777, 0o600);
  assert.strictEqual(readEnvToken(f), 'tok-123');
  assert.ok(fs.readFileSync(f, 'utf8').startsWith('A=1\n'));
});

t('saveEnvToken membuat .env dari .env.example bila belum ada', () => {
  const f = path.join(tmp, 'baru.env');
  saveEnvToken(f, 'tok-xyz');
  const txt = fs.readFileSync(f, 'utf8');
  assert.ok(/BYBIT_BASE_URL=/.test(txt));
  assert.strictEqual(readEnvToken(f), 'tok-xyz');
});

t('saveEnv menyimpan pilihan agent tanpa mengubah token MT5', () => {
  const f = path.join(tmp, 'agent.env');
  fs.writeFileSync(f, 'MT5_MCP_TOKEN=tok\nAGENT_MODEL=opus\n');
  saveEnv(f, { AGENT_PROVIDER: 'claude,codex', AGENT_MODEL: 'gpt-6.2-sol' });
  assert.strictEqual(fs.readFileSync(f, 'utf8'), 'MT5_MCP_TOKEN=tok\nAGENT_MODEL=gpt-6.2-sol\nAGENT_PROVIDER=claude,codex\n');
  assert.strictEqual(fs.statSync(f).mode & 0o777, 0o600);
});

t('parseProviderChoice: 1 Claude, 2 ChatGPT, 3 Lokal, boleh kombinasi, kosong tetap', () => {
  assert.deepStrictEqual(parseProviderChoice('1', ['codex']), ['claude']);
  assert.deepStrictEqual(parseProviderChoice('2', ['claude']), ['codex']);
  assert.deepStrictEqual(parseProviderChoice('3', ['claude']), ['local']);
  assert.deepStrictEqual(parseProviderChoice('1, 3', ['claude']), ['claude', 'local']);
  assert.deepStrictEqual(parseProviderChoice('', ['codex']), ['codex']);
  assert.deepStrictEqual(parseProviderChoice('x', ['claude']), ['claude']);
});

t('paket ChatGPT: Free/Go hanya GPT-6 Luna, berbayar/API semua model', () => {
  assert.strictEqual(planOf('free'), 'free'); assert.strictEqual(planOf('go'), 'free');
  assert.strictEqual(planOf('plus'), 'paid'); assert.strictEqual(planOf('api'), 'api'); assert.strictEqual(planOf(null), null);
  assert.deepStrictEqual(agent.modelsFor(['codex'], 'free').map(m => m.key), ['gpt-6-luna']);
  assert.strictEqual(agent.modelsFor(['codex'], 'api').length, 3);
  assert.strictEqual(agent.modelsFor(['claude', 'codex'], 'free').length, 4);
  const f = path.join(tmp, 'plan.env');
  fs.writeFileSync(f, 'AGENT_PROVIDER=codex\nAGENT_CODEX_PLAN=free\nAGENT_MODEL=gpt-6.2-sol\n');
  const saved = { p: process.env.AGENT_PROVIDER, m: process.env.AGENT_MODEL, c: process.env.AGENT_CODEX_PLAN };
  delete process.env.AGENT_PROVIDER; delete process.env.AGENT_MODEL; delete process.env.AGENT_CODEX_PLAN;
  try { assert.strictEqual(agent.agentConfig(f).default, 'gpt-6-luna'); } // model berbayar diganti Luna
  finally { for (const [k, v] of [['AGENT_PROVIDER', saved.p], ['AGENT_MODEL', saved.m], ['AGENT_CODEX_PLAN', saved.c]]) if (v != null) process.env[k] = v; }
});

t('codexPlanType membaca klaim paket dari auth.json tanpa token lain', () => {
  const home = path.join(tmp, 'codex-home'); fs.mkdirSync(home);
  const jwt = p => ['x', Buffer.from(JSON.stringify(p)).toString('base64url'), 'sig'].join('.');
  fs.writeFileSync(path.join(home, 'auth.json'), JSON.stringify({ tokens: { id_token: jwt({ 'https://api.openai.com/auth': { chatgpt_plan_type: 'go' } }) } }));
  assert.strictEqual(agent.codexPlanType(home), 'go');
  fs.writeFileSync(path.join(home, 'auth.json'), JSON.stringify({ OPENAI_API_KEY: 'sk-x', tokens: null }));
  assert.strictEqual(agent.codexPlanType(home), 'api');
  assert.strictEqual(agent.codexPlanType(path.join(tmp, 'tidak-ada')), null);
});

t('probeOpenAI: key benar ok, key salah unauthorized', async () => {
  const srv = http.createServer((req, res) => { res.writeHead(req.headers.authorization === 'Bearer sk-benar' ? 200 : 401); res.end('{}'); });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${srv.address().port}/v1/models`;
  try {
    assert.strictEqual(await probeOpenAI('sk-benar', url), 'ok');
    assert.strictEqual(await probeOpenAI('sk-salah', url), 'unauthorized');
  } finally { await new Promise(r => srv.close(r)); }
  assert.ok((await probeOpenAI('sk-benar', url)).startsWith('error:'));
});

t('model lokal: daftar model Ollama/LM Studio, mati = null, rekomendasi sesuai RAM', async () => {
  const srv = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(req.url === '/api/tags' ? JSON.stringify({ models: [{ name: 'qwen3:4b', size: 2.6e9 }] }) : JSON.stringify({ data: [{ id: 'openai/gpt-oss-20b' }] }));
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    assert.deepStrictEqual(await probeLocal('ollama', base + '/api/tags'), [{ name: 'qwen3:4b', gb: 2.6 }]);
    assert.deepStrictEqual(await probeLocal('lmstudio', base + '/v1/models'), [{ name: 'openai/gpt-oss-20b', gb: null }]);
  } finally { await new Promise(r => srv.close(r)); }
  assert.strictEqual(await probeLocal('ollama', base + '/api/tags'), null);
  assert.strictEqual(recommendLocal(8).name, 'qwen3:4b');
  assert.strictEqual(recommendLocal(32).name, 'gpt-oss:20b');
  const m = agent.modelsFor(['local'], null, { runtime: 'ollama', model: 'qwen3:4b' });
  assert.deepStrictEqual([m[0].key, m[0].id, m[0].label], ['local', 'qwen3:4b', 'Lokal · qwen3:4b']);
});

t('cleanToken membuang kutip dan awalan Bearer dari tempelan', () => {
  assert.strictEqual(cleanToken('  "Bearer abc123"  '), 'abc123');
  assert.strictEqual(cleanToken(''), null);
});

t('probeMt5: token benar ok, token salah unauthorized, port mati down', async () => {
  const srv = http.createServer((req, res) => {
    let b = ''; req.on('data', c => b += c).on('end', () => {
      if (req.headers.authorization !== 'Bearer benar') { res.writeHead(401); return res.end(); }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: JSON.parse(b).id, result: {} }));
    });
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${srv.address().port}/mcp`;
  try {
    assert.strictEqual(await probeMt5(url, 'benar'), 'ok');
    assert.strictEqual(await probeMt5(url, 'salah'), 'unauthorized');
    assert.strictEqual(await probeMt5(url, null), 'unauthorized');
  } finally { await new Promise(r => srv.close(r)); }
  assert.strictEqual(await probeMt5(url, 'benar'), 'down'); // koneksi lama terputus (MT5 ditutup)
  const closed = http.createServer();
  await new Promise(r => closed.listen(0, '127.0.0.1', r));
  const port = closed.address().port;
  await new Promise(r => closed.close(r));
  assert.strictEqual(await probeMt5(`http://127.0.0.1:${port}/mcp`, 'benar'), 'down'); // MT5 tidak berjalan
});

(async () => {
  for (const [name, fn] of tests) {
    try { await fn(); n++; console.log('ok -', name); } catch (e) { console.error('GAGAL -', name, '\n ', e.message); process.exitCode = 1; }
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`${n}/${tests.length} tes setup lulus`);
})();

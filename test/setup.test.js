'use strict';
// Tes wizard setup: penulisan .env (hanya MT5_MCP_TOKEN yang berubah, izin 600) dan probe MCP MT5
// terhadap server palsu (200 / 401 / tidak berjalan). Tidak menyentuh .env asli.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { upsertEnv, probeMt5, readEnvToken, saveEnvToken } = require('../scripts/setup');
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

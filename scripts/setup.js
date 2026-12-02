#!/usr/bin/env node
'use strict';
// Wizard setup awal: `npm run setup`.
//   1. Node.js 18+.
//   2. Claude Code CLI terpasang dan login dengan akun Claude milik user sendiri (atau ANTHROPIC_API_KEY).
//   3. Token MCP MetaTrader 5 milik user: ditempel (input tersembunyi), dites ke MT5 lokal, lalu disimpan
//      ke .env dengan izin 600. Token tidak pernah dicetak dan hanya dikirim ke endpoint MT5 lokal.
// `npm run setup -- --check` hanya memeriksa tanpa bertanya atau menulis (juga otomatis bila bukan terminal).
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { cleanToken } = require('../lib/mt5');
const { childEnv } = require('../lib/agent');

const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const opt = k => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const ENV_FILE = path.resolve(opt('--env') || path.join(ROOT, '.env'));
const MT5_URL = process.env.MT5_MCP_URL || 'http://127.0.0.1:22346/mcp';
const CLAUDE_BIN = process.env.CLAUDE_BIN || 'claude';
const INTERACTIVE = !args.includes('--check') && process.stdin.isTTY && process.stdout.isTTY;

const C = process.stdout.isTTY ? { g: '\x1b[32m', r: '\x1b[31m', y: '\x1b[33m', d: '\x1b[2m', b: '\x1b[1m', x: '\x1b[0m' } : { g: '', r: '', y: '', d: '', b: '', x: '' };
const ok = s => console.log(`  ${C.g}✓${C.x} ${s}`);
const bad = s => console.log(`  ${C.r}✗${C.x} ${s}`);
const warn = s => console.log(`  ${C.y}!${C.x} ${s}`);
const info = s => console.log(`    ${C.d}${s}${C.x}`);
const head = s => console.log(`\n${C.b}${s}${C.x}`);
const shown = f => (f.startsWith(ROOT + path.sep) ? path.relative(ROOT, f) : f);

// ---------- .env ----------
function readEnvToken(file) {
  try {
    const m = fs.readFileSync(file, 'utf8').match(/^\s*(?:export\s+)?MT5_MCP_TOKEN\s*=(.*)$/m);
    return m ? cleanToken(m[1]) : null;
  } catch (e) { return null; }
}

// Ganti baris KEY=… yang aktif (bukan komentar) atau tambahkan di akhir; baris lain tidak disentuh.
function upsertEnv(text, key, value) {
  const re = new RegExp(`^(\\s*(?:export\\s+)?${key}\\s*=).*$`, 'm');
  if (re.test(text)) return text.replace(re, `$1${value}`);
  return text + (text && !text.endsWith('\n') ? '\n' : '') + `${key}=${value}\n`;
}

function saveEnvToken(file, token) {
  let text = '';
  if (fs.existsSync(file)) text = fs.readFileSync(file, 'utf8');
  else { const ex = path.join(ROOT, '.env.example'); if (fs.existsSync(ex)) text = fs.readFileSync(ex, 'utf8'); }
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, upsertEnv(text, 'MT5_MCP_TOKEN', token), { mode: 0o600 });
  fs.renameSync(tmp, file);
  fs.chmodSync(file, 0o600);
}

// ---------- MT5 ----------
// Hasil: 'ok' | 'unauthorized' | 'down' | 'error:<pesan>'
async function probeMt5(url, token) {
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
  if (token) headers.Authorization = 'Bearer ' + token;
  const body = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'denslab-setup', version: '1' } } };
  try {
    const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(8000) });
    await res.text().catch(() => '');
    if (res.status === 401 || res.status === 403) return 'unauthorized';
    return res.ok ? 'ok' : `error:HTTP ${res.status}`;
  } catch (e) {
    const code = e.cause && e.cause.code;
    return code === 'ECONNREFUSED' || code === 'ECONNRESET' ? 'down' : `error:${(e.cause && e.cause.message) || e.message}`;
  }
}

// ---------- Claude ----------
function claudeStatus() {
  const env = childEnv();
  const v = spawnSync(CLAUDE_BIN, ['--version'], { env, encoding: 'utf8', timeout: 20000 });
  if (v.error || v.status !== 0) return { installed: false };
  const s = spawnSync(CLAUDE_BIN, ['auth', 'status', '--json'], { env, encoding: 'utf8', timeout: 20000 });
  let auth = null;
  try { auth = JSON.parse(s.stdout); } catch (e) { /* CLI lama tanpa `auth status` */ }
  return { installed: true, version: v.stdout.trim().split('\n')[0], auth };
}

// ---------- input ----------
function ask(q) {
  return new Promise(resolve => {
    const rl = require('readline').createInterface({ input: process.stdin, output: process.stdout });
    rl.question(q, a => { rl.close(); resolve(a.trim()); });
  });
}
const yes = async (q, def) => { const a = (await ask(`${q} ${def ? '(Y/n)' : '(y/N)'} `)).toLowerCase(); return a ? a.startsWith('y') : def; };

// Input tersembunyi: tidak ada karakter yang dicetak, hanya jumlahnya di akhir.
function askSecret(q) {
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    let val = '';
    stdin.setRawMode(true); stdin.resume(); stdin.setEncoding('utf8'); // echo mati sebelum prompt tampil
    process.stdout.write(q);
    const done = err => { stdin.setRawMode(false); stdin.pause(); stdin.removeListener('data', on); process.stdout.write('\n'); err ? reject(err) : resolve(val); };
    const on = chunk => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') return done();
        if (ch === '\u0003') return done(new Error('dibatalkan'));
        if (ch === '\u007f' || ch === '\b') val = val.slice(0, -1);
        else if (ch >= ' ') val += ch;
      }
    };
    stdin.on('data', on);
  });
}

const runInherit = (cmd, a) => new Promise(resolve => {
  const p = spawn(cmd, a, { env: childEnv(), stdio: 'inherit' });
  p.on('close', resolve); p.on('error', () => resolve(1));
});

// ---------- langkah ----------
async function stepNode() {
  head('1. Node.js');
  const major = Number(process.versions.node.split('.')[0]);
  if (major >= 18) { ok(`Node ${process.versions.node}`); return true; }
  bad(`Node ${process.versions.node}: butuh 18 atau lebih baru`);
  return false;
}

async function stepClaude() {
  head('2. Agent Claude (akun Claude milikmu sendiri)');
  let st = claudeStatus();
  if (!st.installed) {
    bad(`CLI \`${CLAUDE_BIN}\` tidak ditemukan`);
    info('Pasang Claude Code: https://claude.com/claude-code, lalu jalankan setup ini lagi.');
    info('Atau set CLAUDE_BIN ke lokasi CLI-nya.');
    return false;
  }
  ok(`Claude Code ${st.version}`);
  const isIn = s => s.auth && s.auth.loggedIn;
  if (!isIn(st) && process.env.ANTHROPIC_API_KEY) { ok('Memakai ANTHROPIC_API_KEY dari environment (tagihan API)'); return true; }
  if (!isIn(st) && INTERACTIVE && await yes('  Belum login. Login sekarang di browser?', true)) {
    const kind = (await ask('  Pakai langganan Claude (1) atau Anthropic Console/API (2)? [1] ')) === '2' ? '--console' : '--claudeai';
    await runInherit(CLAUDE_BIN, ['auth', 'login', kind]);
    st = claudeStatus();
  }
  if (isIn(st)) {
    const a = st.auth;
    ok(`Login: ${a.authMethod || 'ok'}${a.subscriptionType ? ' · ' + a.subscriptionType : ''}`);
    return true;
  }
  bad('Belum login');
  info(`Jalankan \`${CLAUDE_BIN} auth login\` (atau \`${CLAUDE_BIN}\` lalu /login), atau set ANTHROPIC_API_KEY.`);
  return false;
}

async function stepMt5() {
  head('3. MetaTrader 5 (MCP bawaan terminal, token milikmu sendiri)');
  info(`Endpoint: ${MT5_URL}`);
  const saved = process.env.MT5_MCP_TOKEN ? cleanToken(process.env.MT5_MCP_TOKEN) : readEnvToken(ENV_FILE);
  let r = await probeMt5(MT5_URL, saved);
  if (r === 'down') {
    bad('MT5 tidak berjalan atau server MCP-nya mati');
    info('Buka MetaTrader 5 (build 6275+), lalu Tools → Options → MCP → centang Enable internal server.');
    if (!INTERACTIVE || saved) return false;
    if (!await yes('  Tetap simpan token sekarang tanpa dites?', false)) return false;
  } else if (r.startsWith('error:')) {
    bad(`MT5 MCP: ${r.slice(6)}`);
    return false;
  } else if (r === 'ok' && saved) {
    ok('Terhubung dengan token di .env');
    if (!INTERACTIVE || !await yes('  Ganti token?', false)) return true;
  } else if (r === 'ok') {
    ok('Terhubung (MCP tidak meminta token)');
    return true;
  } else {
    (saved ? bad : warn)(saved ? 'Token di .env ditolak MT5 (401)' : 'Token MCP belum diisi');
    if (!INTERACTIVE) { info('Jalankan `npm run setup` di terminal untuk menempel token.'); return false; }
  }

  info('Salin token: MT5 → Tools → Options → MCP → Copy (awalan "Bearer " boleh ikut).');
  info('Tempel di bawah. Ketikan tidak ditampilkan. Enter kosong = lewati.');
  for (let i = 0; i < 3; i++) {
    const token = cleanToken(await askSecret('  Token MCP MT5: '));
    if (!token) { warn('Dilewati; token tidak diubah'); return r === 'ok'; }
    info(`(${token.length} karakter diterima)`);
    r = r === 'down' ? 'down' : await probeMt5(MT5_URL, token);
    if (r === 'unauthorized') { bad('Ditolak MT5 (401). Salin ulang; bila token baru dibuat, restart server MCP di MT5.'); continue; }
    saveEnvToken(ENV_FILE, token);
    if (r === 'ok') ok(`Token valid dan disimpan ke ${shown(ENV_FILE)} (izin 600)`);
    else warn(`Token disimpan ke ${shown(ENV_FILE)} tanpa dites (${r === 'down' ? 'MT5 tidak berjalan' : r.slice(6)})`);
    return r === 'ok';
  }
  bad('Tiga kali ditolak; token tidak disimpan');
  return false;
}

async function main() {
  console.log(`${C.b}Denslab Trading · setup${C.x}${INTERACTIVE ? '' : `  ${C.d}(mode cek, tanpa menulis)${C.x}`}`);
  const res = { node: await stepNode(), claude: await stepClaude(), mt5: await stepMt5() };

  head('Ringkasan');
  console.log(`  Dashboard Bybit ${C.g}siap${C.x} (data publik, tanpa akun)`);
  console.log(`  Agent Claude    ${res.claude ? C.g + 'siap' : C.r + 'belum'}${C.x}`);
  console.log(`  MetaTrader 5    ${res.mt5 ? C.g + 'siap' : C.r + 'belum'}${C.x}`);
  if (process.platform !== 'darwin') warn('Ganti akun MT5 dan LaunchAgent saat ini baru untuk macOS (MT5 via Wine).');
  console.log(`\nJalankan: ${C.b}npm start${C.x} → http://localhost:4817/desk`);
  if (process.platform === 'darwin') console.log(`Selalu hidup (macOS): ${C.b}scripts/launchagent.sh install${C.x}`);
  if (!res.node) process.exitCode = 1;
}

if (require.main === module) main().catch(e => { console.error('\n' + e.message); process.exitCode = 1; });
module.exports = { upsertEnv, probeMt5, readEnvToken, saveEnvToken };

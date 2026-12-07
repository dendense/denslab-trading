#!/usr/bin/env node
'use strict';
// Wizard setup awal: `npm run setup`.
//   1. Node.js 18+.
//   2. Agent AI: pilih Claude (Claude Code CLI, akun Claude milik user atau ANTHROPIC_API_KEY), ChatGPT
//      (Codex CLI, akun ChatGPT milik user atau API key OpenAI), Lokal (Codex CLI --oss + Ollama/LM Studio,
//      gratis tanpa akun), atau kombinasinya, plus model default. Disimpan ke .env (AGENT_*).
//   3. Token MCP MetaTrader 5 milik user: ditempel (input tersembunyi), dites ke MT5 lokal, lalu disimpan
//      ke .env dengan izin 600. Token tidak pernah dicetak dan hanya dikirim ke endpoint MT5 lokal.
// `npm run setup -- --check` hanya memeriksa tanpa bertanya atau menulis (juga otomatis bila bukan terminal).
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { cleanToken } = require('../lib/mt5');
const os = require('os');
const { childEnv, agentConfig, readEnvKey, modelsFor, codexPlanType, FREE_PLANS, LOCAL_RUNTIMES, PROVIDERS } = require('../lib/agent');

const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const opt = k => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const ENV_FILE = path.resolve(opt('--env') || path.join(ROOT, '.env'));
const MT5_URL = process.env.MT5_MCP_URL || 'http://127.0.0.1:22346/mcp';
const CLAUDE_BIN = process.env.CLAUDE_BIN || 'claude';
const CODEX_BIN = process.env.CODEX_BIN || 'codex';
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

function saveEnv(file, pairs) {
  let text = '';
  if (fs.existsSync(file)) text = fs.readFileSync(file, 'utf8');
  else { const ex = path.join(ROOT, '.env.example'); if (fs.existsSync(ex)) text = fs.readFileSync(ex, 'utf8'); }
  for (const [k, v] of Object.entries(pairs)) text = upsertEnv(text, k, v);
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, text, { mode: 0o600 });
  fs.renameSync(tmp, file);
  fs.chmodSync(file, 0o600);
}
const saveEnvToken = (file, token) => saveEnv(file, { MT5_MCP_TOKEN: token });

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

// ---------- Codex (ChatGPT) ----------
function codexStatus() {
  const env = childEnv();
  const v = spawnSync(CODEX_BIN, ['--version'], { env, encoding: 'utf8', timeout: 20000 });
  if (v.error || v.status !== 0) return { installed: false };
  const s = spawnSync(CODEX_BIN, ['login', 'status'], { env, encoding: 'utf8', timeout: 20000 });
  const line = `${s.stdout || ''}\n${s.stderr || ''}`.split('\n').map(x => x.trim()).find(Boolean) || '';
  return { installed: true, version: v.stdout.trim().split('\n')[0], loggedIn: s.status === 0 && !/not logged in/i.test(line), method: line };
}

// API key OpenAI (opsi tanpa langganan ChatGPT). Hanya dikirim ke api.openai.com. 'ok' | 'unauthorized' | 'error:<pesan>'
async function probeOpenAI(key, url = process.env.OPENAI_PROBE_URL || 'https://api.openai.com/v1/models') {
  try {
    const res = await fetch(url, { headers: { Authorization: 'Bearer ' + key }, signal: AbortSignal.timeout(10000) });
    await res.text().catch(() => '');
    if (res.status === 401) return 'unauthorized';
    return res.ok ? 'ok' : `error:HTTP ${res.status}`;
  } catch (e) { return `error:${(e.cause && e.cause.message) || e.message}`; }
}
// Jenis paket → yang dipakai filter model: free (Free/Go) | paid | api | null (tidak diketahui).
const planOf = t => !t ? null : t === 'api' ? 'api' : FREE_PLANS.has(t) ? 'free' : 'paid';
const PLAN_LABEL = { free: 'ChatGPT Free/Go', paid: 'ChatGPT berbayar', api: 'API key OpenAI' };

// "1" / "2,3" / "1 2 3" → daftar provider. Kosong = pilihan sekarang.
const CHOICE = { 1: 'claude', 2: 'codex', 3: 'local' };
function parseProviderChoice(a, current) {
  const t = String(a || '').trim();
  if (!t) return current;
  const out = [...new Set(t.split(/[\s,]+/).map(x => CHOICE[x]).filter(Boolean))];
  return out.length ? out : current;
}
const choiceOf = providers => providers.map(p => Object.keys(CHOICE).find(k => CHOICE[k] === p)).join(',');

// ---------- model lokal ----------
// Daftar model yang sudah terpasang. null = runtime tidak berjalan.
async function probeLocal(runtime, base) {
  const url = base || (runtime === 'ollama' ? 'http://127.0.0.1:11434/api/tags' : 'http://127.0.0.1:1234/v1/models');
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) return null;
    const j = await res.json();
    return runtime === 'ollama' ? (j.models || []).map(m => ({ name: m.name, gb: m.size ? m.size / 1e9 : null }))
      : (j.data || []).map(m => ({ name: m.id, gb: null }));
  } catch (e) { return null; }
}
// Rekomendasi sesuai RAM: gpt-oss:20b butuh ±16 GB; di bawah itu model kecil (kualitas tools jauh lebih rendah).
const recommendLocal = ramGb => ramGb >= 16 ? { name: 'gpt-oss:20b', gb: 13 } : { name: 'qwen3:4b', gb: 2.6 };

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
  head('   Claude (akun Claude milikmu sendiri)');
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

// Hasil: { ready, plan } dengan plan free | paid | api | null.
// Codex CLI dipakai provider ChatGPT dan Lokal. Hasil: status CLI atau null bila tidak terpasang.
async function ensureCodex() {
  let st = codexStatus();
  if (!st.installed) {
    bad(`CLI \`${CODEX_BIN}\` tidak ditemukan`);
    if (INTERACTIVE && await yes('  Pasang Codex CLI sekarang (npm i -g @openai/codex)?', true)) {
      await runInherit('npm', ['i', '-g', '@openai/codex']);
      st = codexStatus();
    }
    if (!st.installed) {
      info('Pasang: npm i -g @openai/codex (atau brew install --cask codex), lalu jalankan setup ini lagi.');
      info('Atau set CODEX_BIN ke lokasi CLI-nya.');
      return null;
    }
  }
  ok(`Codex CLI ${st.version}`);
  return st;
}

async function stepCodex() {
  head('   ChatGPT lewat Codex CLI (akun ChatGPT atau API key milikmu sendiri)');
  let st = await ensureCodex();
  if (!st) return { ready: false, plan: null };

  // 1) API key OpenAI yang sudah tersimpan (di .env atau environment).
  const key = readEnvKey('CODEX_API_KEY', ENV_FILE);
  if (key) {
    const r = await probeOpenAI(key);
    if (r === 'ok') ok('API key OpenAI valid (bayar per token, semua model)');
    else if (r === 'unauthorized') bad('API key OpenAI ditolak (401)');
    else warn(`API key OpenAI belum bisa dites: ${r.slice(6)}`);
    if (r !== 'unauthorized' && (!INTERACTIVE || !await yes('  Ganti cara login Codex?', false))) return { ready: true, plan: 'api' };
    if (!INTERACTIVE) return { ready: false, plan: null };
    if (!process.env.CODEX_API_KEY) saveEnv(ENV_FILE, { CODEX_API_KEY: '' }); // key lama tidak dipakai lagi
  } else if (st.loggedIn) {
    // 2) Login akun ChatGPT yang sudah ada (juga dipakai aplikasi Codex).
    const plan = planOf(codexPlanType());
    ok(`Login: ${st.method || 'ok'}${plan ? ' · ' + PLAN_LABEL[plan] : ''}`);
    if (!INTERACTIVE || !await yes('  Pakai API key OpenAI sebagai gantinya?', false)) return { ready: true, plan: plan || await askPlan() };
  }
  if (!INTERACTIVE) {
    bad('Belum login');
    info(`Jalankan \`npm run setup\` di terminal, atau \`${CODEX_BIN} login\` (Sign in with ChatGPT).`);
    return { ready: false, plan: null };
  }

  info('1) Login akun ChatGPT di browser (Free/Go juga bisa: model GPT-6 Luna)');
  info('2) Tempel API key OpenAI (tanpa langganan; bayar per token di platform.openai.com)');
  if ((await ask('  Pilih [1] ')) !== '2') {
    if (!st.loggedIn) { await runInherit(CODEX_BIN, ['login']); st = codexStatus(); }
    if (!st.loggedIn) { bad('Belum login'); info(`Jalankan \`${CODEX_BIN} login\` lalu ulangi setup.`); return { ready: false, plan: null }; }
    const plan = planOf(codexPlanType());
    ok(`Login: ${st.method || 'ok'}${plan ? ' · ' + PLAN_LABEL[plan] : ''}`);
    return { ready: true, plan: plan || await askPlan() };
  }
  info('Buat key di https://platform.openai.com/api-keys. Ketikan tidak ditampilkan. Enter kosong = batal.');
  for (let i = 0; i < 3; i++) {
    const k = (await askSecret('  API key OpenAI: ')).trim().replace(/^Bearer\s+/i, '');
    if (!k) { warn('Dibatalkan; tidak ada yang disimpan'); return { ready: false, plan: null }; }
    info(`(${k.length} karakter diterima)`);
    const r = await probeOpenAI(k);
    if (r === 'unauthorized') { bad('Ditolak OpenAI (401). Salin ulang key-nya.'); continue; }
    saveEnv(ENV_FILE, { CODEX_API_KEY: k });
    if (r === 'ok') ok(`API key valid dan disimpan ke ${shown(ENV_FILE)} (izin 600)`);
    else warn(`API key disimpan ke ${shown(ENV_FILE)} tanpa dites (${r.slice(6)})`);
    return { ready: true, plan: 'api' };
  }
  bad('Tiga kali ditolak; key tidak disimpan');
  return { ready: false, plan: null };
}

// Paket tidak terbaca dari login (mis. kredensial di keyring): tanya user.
async function askPlan() {
  if (!INTERACTIVE) return null;
  return (await ask('  Paket ChatGPT-mu: 1) Free/Go  2) Plus/Pro/Business? [1] ')) === '2' ? 'paid' : 'free';
}

// Hasil: { ready, runtime, model }
async function stepLocal(current) {
  head('   Model lokal lewat Codex CLI + Ollama/LM Studio (gratis, tanpa akun)');
  const ramGb = Math.round(os.totalmem() / 2 ** 30);
  const rec = recommendLocal(ramGb);
  info(`RAM ${ramGb} GB → disarankan ${rec.name} (±${rec.gb} GB).${ramGb < 16 ? ' Model kecil sering salah memakai tools; analisa jauh di bawah Claude/GPT.' : ''}`);
  info('Model lokal tidak punya pencarian web: Hana tidak bisa membaca berita, hanya data chart dan kalender.');
  if (!await ensureCodex()) return { ready: false, ...current };

  const has = cmd => !spawnSync(cmd, ['--version'], { encoding: 'utf8' }).error;
  const found = { ollama: await probeLocal('ollama'), lmstudio: await probeLocal('lmstudio') };
  if (!found.ollama && !found.lmstudio) {
    bad('Ollama atau LM Studio belum berjalan');
    if (INTERACTIVE && has('brew')) {
      if (!has('ollama') && await yes('  Pasang Ollama lewat Homebrew (brew install ollama)?', true)) await runInherit('brew', ['install', 'ollama']);
      if (has('ollama') && await yes('  Jalankan Ollama di latar belakang (brew services start ollama)?', true)) {
        await runInherit('brew', ['services', 'start', 'ollama']);
        for (let i = 0; i < 10 && !found.ollama; i++) { await new Promise(r => setTimeout(r, 1000)); found.ollama = await probeLocal('ollama'); }
      }
    }
    if (!found.ollama && !found.lmstudio) {
      info('Pasang Ollama: https://ollama.com (atau brew install ollama), lalu buka aplikasinya / `ollama serve`.');
      info('Atau LM Studio: https://lmstudio.ai, lalu aktifkan Local Server (port 1234).');
      return { ready: false, ...current };
    }
  }
  let runtime = found.ollama ? 'ollama' : 'lmstudio';
  if (found.ollama && found.lmstudio && INTERACTIVE) runtime = (await ask(`  Pakai 1) Ollama atau 2) LM Studio? [${current.runtime === 'lmstudio' ? 2 : 1}] `)) === '2' ? 'lmstudio' : 'ollama';
  ok(`${LOCAL_RUNTIMES[runtime]} berjalan`);

  let models = found[runtime];
  if (!models.length && runtime === 'ollama' && INTERACTIVE && await yes(`  Belum ada model. Unduh ${rec.name} (±${rec.gb} GB) sekarang?`, true)) {
    await runInherit('ollama', ['pull', rec.name]);
    models = (await probeLocal('ollama')) || [];
  }
  if (!models.length) {
    bad('Belum ada model terpasang');
    info(runtime === 'ollama' ? `Unduh: ollama pull ${rec.name}` : 'Unduh dan muat model di LM Studio (pilih yang mendukung tool calling).');
    return { ready: false, runtime, model: current.model };
  }
  let model = models.some(m => m.name === current.model) ? current.model : (models.find(m => m.name === rec.name) || models[0]).name;
  if (INTERACTIVE && models.length > 1) {
    models.forEach((m, i) => info(`${i + 1}) ${m.name}${m.gb ? ` (${m.gb.toFixed(1)} GB)` : ''}${m.name === model ? '  ← sekarang' : ''}`));
    const a = Number(await ask(`  Pilih model lokal [${models.findIndex(m => m.name === model) + 1}] `));
    if (a >= 1 && a <= models.length) model = models[a - 1].name;
  }
  ok(`Model lokal: ${model}`);
  return { ready: true, runtime, model };
}

async function stepAgent() {
  head('2. Agent AI (Hana)');
  const cfg = agentConfig(ENV_FILE);
  let providers = cfg.providers, model = cfg.default;
  const name = p => `${PROVIDERS[p].label} (${PROVIDERS[p].cli})`;
  if (INTERACTIVE) {
    info('1) Claude  ·  2) ChatGPT  ·  3) Lokal (gratis, tanpa akun). Boleh lebih dari satu, mis. 1,3');
    providers = parseProviderChoice(await ask(`  Pakai AI apa? [${choiceOf(providers)}] `), providers);
  } else info(`Provider: ${providers.map(name).join(' + ')}`);
  let ready = true, plan = cfg.codexPlan, local = cfg.local;
  for (const p of providers) {
    if (p === 'codex') { const r = await stepCodex(); ready = r.ready && ready; plan = r.plan || plan; }
    else if (p === 'local') { const r = await stepLocal(local); ready = r.ready && ready; local = { runtime: r.runtime || local.runtime, model: r.model || local.model }; }
    else ready = await stepClaude() && ready;
  }

  const models = modelsFor(providers, plan, local);
  const label = k => (models.find(m => m.key === k) || {}).label || k;
  if (!models.some(m => m.key === model)) model = models.some(m => m.key === PROVIDERS[providers[0]].defaultModel) ? PROVIDERS[providers[0]].defaultModel : models[0].key;
  if (providers.includes('codex') && plan === 'free') info('Akun ChatGPT Free/Go: hanya GPT-6 Luna. GPT-6.2 Sol/Astra butuh Plus/Pro atau API key.');
  if (INTERACTIVE) {
    head('   Model default');
    models.forEach((m, i) => info(`${i + 1}) ${m.label}${m.key === model ? '  ← sekarang' : ''}`));
    const a = Number(await ask(`  Pilih model default [${models.findIndex(m => m.key === model) + 1}] `));
    if (a >= 1 && a <= models.length) model = models[a - 1].key;
    saveEnv(ENV_FILE, {
      AGENT_PROVIDER: providers.join(','), AGENT_MODEL: model,
      ...(providers.includes('codex') ? { AGENT_CODEX_PLAN: plan || '' } : {}),
      ...(providers.includes('local') ? { AGENT_LOCAL_RUNTIME: local.runtime, AGENT_LOCAL_MODEL: local.model } : {}),
    });
    ok(`Disimpan ke ${shown(ENV_FILE)}: ${providers.map(p => PROVIDERS[p].label).join(' + ')}, default ${label(model)}`);
  } else info(`Model default: ${label(model)}`);
  return { ready, providers, model, modelLabel: label(model) };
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
  const res = { node: await stepNode(), agent: await stepAgent(), mt5: await stepMt5() };

  head('Ringkasan');
  console.log(`  Dashboard Bybit ${C.g}siap${C.x} (data publik, tanpa akun)`);
  const ag = res.agent;
  console.log(`  Agent AI        ${ag.ready ? C.g + 'siap' : C.r + 'belum'}${C.x}  ${C.d}${ag.providers.map(p => PROVIDERS[p].label).join(' + ')} · default ${ag.modelLabel}${C.x}`);
  console.log(`  MetaTrader 5    ${res.mt5 ? C.g + 'siap' : C.r + 'belum'}${C.x}`);
  if (process.platform !== 'darwin') warn('Ganti akun MT5 dan LaunchAgent saat ini baru untuk macOS (MT5 via Wine).');
  console.log(`\nJalankan: ${C.b}npm start${C.x} → http://localhost:4817/desk`);
  if (process.platform === 'darwin') console.log(`Selalu hidup (macOS): ${C.b}scripts/launchagent.sh install${C.x}`);
  if (!res.node) process.exitCode = 1;
}

if (require.main === module) main().catch(e => { console.error('\n' + e.message); process.exitCode = 1; });
module.exports = { upsertEnv, probeMt5, probeOpenAI, probeLocal, recommendLocal, planOf, readEnvToken, saveEnvToken, saveEnv, parseProviderChoice };

'use strict';
// Daftar akun MT5 dan ganti login terminal.
// MCP MT5 tidak punya tool daftar/ganti akun, jadi:
// - Daftar akun diambil dari riwayat login di log terminal ("'<login>': authorized on <server>") dan
//   akun terakhir di config/common.ini. Tidak ada password yang dibaca.
// - Ganti akun: tutup terminal dengan sopan (wine taskkill tanpa /F), lalu jalankan ulang dengan
//   /config berisi [Common] Login/Server. MT5 memakai password yang tersimpan di terminal; bila tidak
//   tersimpan, MT5 menampilkan dialog login dan user mengisinya sendiri.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFile } = require('child_process');

const PREFIX = process.env.MT5_WINEPREFIX || path.join(os.homedir(), 'Library/Application Support/net.metaquotes.wine.metatrader5');
const TERM = path.join(PREFIX, 'drive_c/Program Files/MetaTrader 5');
const WINE = process.env.MT5_WINE || '/Applications/MetaTrader 5.app/Contents/SharedSupport/wine/bin/wine';
const LOGIN_INI = 'denslab_login.ini';

function readUtf16(file) {
  const b = fs.readFileSync(file);
  return b[0] === 0xff && b[1] === 0xfe ? b.toString('utf16le').slice(1) : b.toString('utf8');
}

// Tebakan jenis dari nama server. Jenis pasti dibaca dari MT5 setelah login (account.type).
function guessType(server) {
  if (/demo|trial|contest/i.test(server)) return 'demo';
  if (/real|live/i.test(server)) return 'real';
  return 'unknown';
}

function listAccounts() {
  const map = new Map();
  let files = [];
  try { files = fs.readdirSync(path.join(TERM, 'logs')).filter(f => /^\d{8}\.log$/.test(f)).sort(); } catch (e) { /* belum ada log */ }
  for (const f of files) {
    let text;
    try { text = readUtf16(path.join(TERM, 'logs', f)); } catch (e) { continue; }
    const day = `${f.slice(0, 4)}-${f.slice(4, 6)}-${f.slice(6, 8)}`;
    for (const m of text.matchAll(/'(\d{3,12})': authorized on ([A-Za-z0-9._ -]+?)(?:\s+through|\s*$)/gm)) {
      const key = `${m[1]}@${m[2].trim()}`;
      const prev = map.get(key);
      map.set(key, { login: m[1], server: m[2].trim(), type: guessType(m[2]), lastSeen: day, logins: (prev ? prev.logins : 0) + 1 });
    }
  }
  let current = null;
  try {
    const ini = readUtf16(path.join(TERM, 'config', 'common.ini'));
    const login = (ini.match(/^Login=(\d+)/m) || [])[1], server = ((ini.match(/^Server=(.+)$/m) || [])[1] || '').trim();
    if (login && server) {
      current = { login, server };
      const key = `${login}@${server}`;
      if (!map.has(key)) map.set(key, { login, server, type: guessType(server), lastSeen: null, logins: 0 });
    }
  } catch (e) { /* abaikan */ }
  const accounts = [...map.values()].sort((a, b) => String(b.lastSeen).localeCompare(String(a.lastSeen)));
  return { current, accounts };
}

const terminalPid = () => new Promise(resolve => {
  execFile('pgrep', ['-f', 'terminal64.exe'], (err, out) => resolve(err ? null : Number(String(out).trim().split('\n')[0]) || null));
});
const sleep = ms => new Promise(r => setTimeout(r, ms));
const wineEnv = () => ({ ...process.env, WINEPREFIX: PREFIX, WINEDEBUG: '-all' });

let switching = null;
// Tutup terminal lalu buka lagi dengan akun yang dipilih. onStep(teks) untuk progres.
async function switchAccount({ login, server }, onStep = () => {}) {
  if (switching) throw new Error('pergantian akun sedang berjalan');
  if (!/^\d{3,12}$/.test(String(login)) || !/^[A-Za-z0-9._ -]{3,60}$/.test(String(server))) throw new Error('login/server tidak valid');
  const known = listAccounts().accounts.some(a => a.login === String(login) && a.server === server);
  if (!known) throw new Error('akun tidak ada di riwayat login MT5');
  if (!fs.existsSync(WINE)) throw new Error('wine MetaTrader 5.app tidak ditemukan');
  switching = { login, server, at: Date.now() };
  try {
    fs.writeFileSync(path.join(TERM, LOGIN_INI), `[Common]\r\nLogin=${login}\r\nServer=${server}\r\n`);
    if (await terminalPid()) {
      onStep('Menutup MetaTrader 5…');
      spawn(WINE, ['taskkill', '/IM', 'terminal64.exe'], { cwd: TERM, env: wineEnv(), stdio: 'ignore' });
      for (let i = 0; i < 30 && await terminalPid(); i++) await sleep(1000);
      if (await terminalPid()) throw new Error('MT5 tidak menutup dalam 30 detik; tutup manual lalu coba lagi');
    }
    onStep(`Membuka MetaTrader 5 dengan akun ${login} @ ${server}…`);
    const p = spawn(WINE, ['terminal64.exe', `/config:C:\\Program Files\\MetaTrader 5\\${LOGIN_INI}`], { cwd: TERM, env: wineEnv(), stdio: 'ignore', detached: true });
    p.unref();
    return { started: true };
  } finally { switching = null; }
}

module.exports = { listAccounts, switchAccount, guessType, isSwitching: () => !!switching };

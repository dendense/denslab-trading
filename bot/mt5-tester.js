'use strict';
// Simulasi EA MT5 lewat Strategy Tester asli (MetaTrader 5.app via Wine), lalu ringkas laporannya.
// Pakai: node bot/mt5-tester.js [--ea NAS|XAU|all] [--from 2026.01.01] [--to 2026.11.01]
//        [--model 1] [--deposit 10000] [--leverage 100] [--login 12345 --server Broker-Server]
//        [--symbol USTECm]
//        [--set Inp=nilai,Inp2=nilai] [--timeout 1800] [--json]
// Model: 0=every tick, 1=1 menit OHLC, 2=open price, 4=every tick real ticks.
// Hanya menjalankan tester (simulasi); tidak ada order live yang dikirim.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'data', 'mt5');
const PREFIX = path.join(os.homedir(), 'Library/Application Support/net.metaquotes.wine.metatrader5');
const TERM = path.join(PREFIX, 'drive_c/Program Files/MetaTrader 5');
const WINE = '/Applications/MetaTrader 5.app/Contents/SharedSupport/wine/bin/wine';

const EAS = {
  NAS: { expert: 'EA_NAS_ORB.ex5', symbol: 'USTECc', period: 'M5' },
  XAU: { expert: 'EA_XAU_Asia.ex5', symbol: 'XAUUSDc', period: 'M5' },
};

const arg = (name, def) => { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : def; };
const flag = name => process.argv.includes('--' + name);

function buildIni(o) {
  const lines = [];
  if (o.login) lines.push('[Common]', `Login=${o.login}`, `Server=${o.server}`);
  lines.push('[Tester]',
    `Expert=${o.expert}`, `Symbol=${o.symbol}`, `Period=${o.period}`, `Model=${o.model}`,
    'Optimization=0', `FromDate=${o.from}`, `ToDate=${o.to}`, 'ForwardMode=0',
    `Deposit=${o.deposit}`, `Currency=${o.currency}`, `Leverage=${o.leverage}`,
    `Report=reports\\${o.report}`, 'ReplaceReport=1', 'ShutdownTerminal=1', 'Visual=0');
  if (o.params.length) lines.push('[TesterInputs]', ...o.params.map(([k, v]) => `${k}=${v}`));
  return lines.join('\r\n') + '\r\n';
}

function runTerminal(iniName, timeoutSec) {
  return new Promise(resolve => {
    const p = spawn(WINE, ['terminal64.exe', `/config:C:\\Program Files\\MetaTrader 5\\${iniName}`], {
      cwd: TERM, env: { ...process.env, WINEPREFIX: PREFIX, WINEDEBUG: '-all' }, stdio: 'ignore',
    });
    const t = setTimeout(() => { p.kill('SIGKILL'); resolve('timeout'); }, timeoutSec * 1000);
    p.on('exit', code => { clearTimeout(t); resolve(code); });
  });
}

function readUtf16(file) {
  const b = fs.readFileSync(file);
  return b[0] === 0xff && b[1] === 0xfe ? b.toString('utf16le').slice(1) : b.toString('utf8');
}

// Laporan MT5: sel <td>Label:</td><td><b>nilai</b></td>. Ambil semua pasangan label → nilai.
function parseReport(html) {
  const cells = [...html.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)]
    .map(m => m[1].replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim());
  const stats = {};
  for (let i = 0; i < cells.length - 1; i++) {
    if (/:$/.test(cells[i]) && cells[i + 1] !== '' && !/:$/.test(cells[i + 1])) {
      const k = cells[i].slice(0, -1);
      if (!(k in stats)) stats[k] = cells[i + 1];
    }
  }
  return stats;
}

const PICK = ['Total Net Profit', 'Profit Factor', 'Expected Payoff', 'Recovery Factor', 'Sharpe Ratio',
  'Balance Drawdown Maximal', 'Equity Drawdown Relative', 'Total Trades', 'Profit Trades (% of total)',
  'Loss Trades (% of total)', 'Bars', 'History Quality'];

function tailTesterLog(n = 6) {
  const dir = path.join(TERM, 'Tester', 'logs');
  const f = fs.readdirSync(dir).sort().pop();
  return f ? readUtf16(path.join(dir, f)).trim().split('\n').slice(-n).map(l => l.split('\t').slice(2).join(' ')).join('\n') : '';
}

async function main() {
  if (!fs.existsSync(WINE) || !fs.existsSync(TERM)) throw new Error('MetaTrader 5.app (Wine) tidak ditemukan');
  const which = (arg('ea', 'all')).toUpperCase();
  const keys = which === 'ALL' ? Object.keys(EAS) : which.split(',');
  const params = (arg('set', '') || '').split(',').filter(Boolean).map(s => s.split('='));
  const base = {
    from: arg('from', '2026.01.01'), to: arg('to', '2026.11.01'), model: arg('model', '1'),
    deposit: arg('deposit', '10000'), currency: arg('currency', 'USD'), leverage: arg('leverage', '100'),
    // Tanpa --login: pakai akun yang terakhir login (password harus tersimpan di MT5).
    login: arg('login', ''), server: arg('server', ''), params,
  };
  const timeout = Number(arg('timeout', '1800'));
  fs.mkdirSync(OUT, { recursive: true });
  fs.mkdirSync(path.join(TERM, 'reports'), { recursive: true });

  const results = [];
  for (const k of keys) {
    const ea = EAS[k];
    if (!ea) throw new Error(`EA tidak dikenal: ${k} (pilihan: ${Object.keys(EAS).join(', ')})`);
    const o = { ...base, ...ea, symbol: arg('symbol', ea.symbol), period: arg('period', ea.period), report: `denslab_${k}` };
    const iniName = `denslab_${k}.ini`;
    fs.writeFileSync(path.join(TERM, iniName), buildIni(o));
    const reportFile = path.join(TERM, 'reports', `${o.report}.htm`);
    try { fs.unlinkSync(reportFile); } catch (e) { /* belum ada */ }

    process.stderr.write(`[${k}] ${o.expert} ${o.symbol} ${o.period} ${o.from}→${o.to} model=${o.model} ... `);
    const t0 = Date.now();
    const code = await runTerminal(iniName, timeout);
    try { execSync('pkill -f metatester64', { stdio: 'ignore' }); } catch (e) { /* tidak ada agent */ }
    const secs = Math.round((Date.now() - t0) / 1000);
    process.stderr.write(`${code === 'timeout' ? 'TIMEOUT' : 'selesai'} (${secs}s)\n`);

    if (!fs.existsSync(reportFile)) {
      results.push({ ea: k, ...o, error: 'laporan tidak dibuat', log: tailTesterLog() });
      continue;
    }
    const stats = parseReport(readUtf16(reportFile));
    const copy = path.join(OUT, `${k}_${o.from}_${o.to}.htm`.replace(/\./g, '-').replace(/-htm$/, '.htm'));
    fs.copyFileSync(reportFile, copy);
    results.push({ ea: k, expert: o.expert, symbol: o.symbol, period: o.period, from: o.from, to: o.to, model: o.model, secs, report: path.relative(ROOT, copy), stats });
  }

  fs.writeFileSync(path.join(OUT, 'last-run.json'), JSON.stringify(results, null, 2));
  if (flag('json')) return console.log(JSON.stringify(results, null, 2));
  for (const r of results) {
    console.log(`\n=== ${r.ea}: ${r.expert} ${r.symbol} ${r.period} ${r.from} → ${r.to}`);
    if (r.error) { console.log(`GAGAL: ${r.error}\n${r.log}`); continue; }
    for (const k of PICK) if (r.stats[k] != null) console.log(`${k.padEnd(28)} ${r.stats[k]}`);
    console.log(`Laporan lengkap: ${r.report}`);
  }
}

main().catch(e => { console.error(e.message); process.exit(1); });

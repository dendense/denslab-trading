'use strict';
// Ringkasan performa akun MT5 untuk modal Statistik di Desk: PnL hari ini dan winrate.
// Sumbernya posisi yang sudah ditutup (get_trading_history_positions, read-only). close_time memakai
// waktu server trade, jadi dikurangi selisih server ke UTC dulu. "Hari ini" = hari kalender WIB,
// sama dengan batas rugi harian auto trader. Winrate = posisi profit / semua posisi tertutup
// (posisi impas dihitung bukan menang). Fungsi di sini murni; pengambilan data ada di server.js.
// Entry per sesi memakai jam BUKA posisi (WIB); kalender PnL memakai hari WIB saat posisi DITUTUP.
const DAY = 86400e3, WIB = 7 * 3600e3;

const wibDayStart = ms => Math.floor((ms + WIB) / DAY) * DAY - WIB;

const parseMs = (v, offsetSec) => {
  const s = String(v || '');
  return Date.parse(/[zZ]$|[+-]\d\d:?\d\d$/.test(s) ? s : s + 'Z') - offsetSec * 1000;
};

function closedTrades(rows, offsetSec = 0) {
  return (rows || [])
    .map(p => ({ symbol: p.symbol, type: p.type, profit: Number(p.profit) || 0, closeMs: parseMs(p.close_time, offsetSec), openMs: parseMs(p.open_time, offsetSec) }))
    .filter(t => Number.isFinite(t.closeMs));
}

// Sesi dalam menit WIB [mulai, selesai). NY melewati tengah malam. 03:00–06:59 WIB = di luar sesi.
const SESSIONS = [
  { key: 'asia', name: 'Asia', label: '07:00–13:59', ranges: [[420, 840]] },
  { key: 'london', name: 'London', label: '14:00–20:29', ranges: [[840, 1230]] },
  { key: 'ny', name: 'New York', label: '20:30–02:59', ranges: [[1230, 1440], [0, 180]] },
  { key: 'off', name: 'Di luar sesi', label: '03:00–06:59', ranges: [[180, 420]] },
];
function sessionOf(ms) {
  const m = Math.floor(((ms + WIB) % DAY + DAY) % DAY / 60000);
  return SESSIONS.find(s => s.ranges.some(([a, b]) => m >= a && m < b)).key;
}
// Entry per sesi (jam buka). Posisi tanpa open_time tidak dihitung.
function bySession(trades) {
  return SESSIONS.map(s => ({ key: s.key, name: s.name, label: s.label, ...tally(trades.filter(t => Number.isFinite(t.openMs) && sessionOf(t.openMs) === s.key)) }));
}

const ymd = ms => new Date(ms + WIB).toISOString().slice(0, 10); // tanggal WIB
// Kalender PnL satu bulan WIB ('YYYY-MM'): PnL dan jumlah posisi per hari tutup.
function calendar(trades, month) {
  const days = {};
  for (const t of trades) {
    const d = ymd(t.closeMs);
    if (d.slice(0, 7) !== month) continue;
    const x = days[d] || (days[d] = { pnl: 0, trades: 0, wins: 0 });
    x.pnl += t.profit; x.trades++; if (t.profit > 0) x.wins++;
  }
  let pnl = 0, trades_ = 0, green = 0, red = 0;
  for (const x of Object.values(days)) { x.pnl = round(x.pnl); pnl += x.pnl; trades_ += x.trades; if (x.pnl > 0) green++; else if (x.pnl < 0) red++; }
  return { month, days, pnl: round(pnl), trades: trades_, green, red };
}
// Awal bulan WIB (ms UTC) untuk 'YYYY-MM'.
const monthStart = month => Date.parse(month + '-01T00:00:00Z') - WIB;

const round = x => Math.round(x * 100) / 100;

function tally(trades) {
  const wins = trades.filter(t => t.profit > 0), losses = trades.filter(t => t.profit < 0);
  const grossWin = wins.reduce((a, t) => a + t.profit, 0), grossLoss = -losses.reduce((a, t) => a + t.profit, 0);
  return {
    trades: trades.length,
    wins: wins.length,
    losses: losses.length,
    winrate: trades.length ? round(wins.length / trades.length * 100) : null,
    pnl: round(grossWin - grossLoss),
    avgWin: wins.length ? round(grossWin / wins.length) : null,
    avgLoss: losses.length ? round(-grossLoss / losses.length) : null,
    profitFactor: grossLoss > 0 ? round(grossWin / grossLoss) : null,
  };
}

// rows: posisi riwayat MT5. Hasil: { today, period: { days, ... } }
// month: 'YYYY-MM' untuk kalender (default bulan WIB berjalan).
function summarize(rows, { now = Date.now(), offsetSec = 0, days = 30, month } = {}) {
  const all = closedTrades(rows, offsetSec);
  const dayStart = wibDayStart(now), from = now - days * DAY;
  const inPeriod = all.filter(t => t.closeMs >= from);
  return {
    today: { since: dayStart, ...tally(all.filter(t => t.closeMs >= dayStart)) },
    period: { days, ...tally(inPeriod), sessions: bySession(inPeriod) },
    calendar: calendar(all, month || ymd(now).slice(0, 7)),
  };
}

module.exports = { summarize, closedTrades, tally, wibDayStart, sessionOf, bySession, calendar, monthStart, SESSIONS };

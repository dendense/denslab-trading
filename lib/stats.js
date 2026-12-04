'use strict';
// Ringkasan performa akun MT5 untuk modal Statistik di Desk: PnL hari ini dan winrate.
// Sumbernya posisi yang sudah ditutup (get_trading_history_positions, read-only). close_time memakai
// waktu server trade, jadi dikurangi selisih server ke UTC dulu. "Hari ini" = hari kalender WIB,
// sama dengan batas rugi harian auto trader. Winrate = posisi profit / semua posisi tertutup
// (posisi impas dihitung bukan menang). Fungsi di sini murni; pengambilan data ada di server.js.
const DAY = 86400e3, WIB = 7 * 3600e3;

const wibDayStart = ms => Math.floor((ms + WIB) / DAY) * DAY - WIB;

function closedTrades(rows, offsetSec = 0) {
  return (rows || [])
    .map(p => {
      const ct = String(p.close_time || '');
      const ms = Date.parse(/[zZ]$|[+-]\d\d:?\d\d$/.test(ct) ? ct : ct + 'Z');
      return { symbol: p.symbol, type: p.type, profit: Number(p.profit) || 0, closeMs: ms - offsetSec * 1000 };
    })
    .filter(t => Number.isFinite(t.closeMs));
}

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
function summarize(rows, { now = Date.now(), offsetSec = 0, days = 30 } = {}) {
  const all = closedTrades(rows, offsetSec);
  const dayStart = wibDayStart(now), from = now - days * DAY;
  return {
    today: { since: dayStart, ...tally(all.filter(t => t.closeMs >= dayStart)) },
    period: { days, ...tally(all.filter(t => t.closeMs >= from)) },
  };
}

module.exports = { summarize, closedTrades, tally, wibDayStart };

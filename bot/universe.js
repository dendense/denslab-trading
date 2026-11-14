'use strict';
// Susun daftar kandidat koin: semua USDT perpetual Bybit yang aktif, diurutkan nilai transaksi 24 jam.
// Stablecoin (USDC, DAI, FDUSD, ...) dan aset non-crypto (emas, saham ter-tokenisasi) dikeluarkan karena
// harganya hampir tidak bergerak atau mengikuti pasar lain.
// Pakai: node bot/universe.js [--top 40] [--min-days 730]   -> data/cache/universe.json
const fs = require('fs');
const path = require('path');

const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : d; };
const BASE = process.env.BYBIT_BASE_URL || 'https://api.bybit.nl';
const OUT = path.join(__dirname, '..', 'data', 'cache', 'universe.json');
const STABLE = new Set(['USDC', 'DAI', 'FDUSD', 'TUSD', 'USDE', 'USD1', 'PYUSD', 'USDD', 'RLUSD', 'BUSD', 'EURC', 'USTC']);
const NON_CRYPTO = /^(XAU|XAG|PAXG|XAUT|GOLD|QQQ|SPY|TSLA|NVDA|AAPL|MSTR|COIN|HOOD|AMZN|GOOGL|META|MSFT)/;

async function get(p, params) {
  const url = `${BASE}${p}?${new URLSearchParams(params)}`;
  for (let a = 1; ; a++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
      const j = await res.json();
      if (j.retCode !== 0) throw new Error(j.retMsg);
      return j.result;
    } catch (e) { if (a >= 4) throw e; await new Promise(r => setTimeout(r, 1500 * a)); }
  }
}

async function main() {
  const top = Number(arg('top', 40)), minDays = Number(arg('min-days', 730));
  const insts = [];
  let cursor = '';
  do {
    const r = await get('/v5/market/instruments-info', { category: 'linear', limit: 1000, ...(cursor ? { cursor } : {}) });
    insts.push(...r.list);
    cursor = r.nextPageCursor;
  } while (cursor);
  const tick = new Map((await get('/v5/market/tickers', { category: 'linear' })).list.map(t => [t.symbol, t]));
  const now = Date.now();
  const rows = insts
    .filter(i => i.status === 'Trading' && i.contractType === 'LinearPerpetual' && i.quoteCoin === 'USDT' && i.settleCoin === 'USDT')
    .filter(i => !STABLE.has(i.baseCoin) && !NON_CRYPTO.test(i.baseCoin))
    .map(i => {
      const t = tick.get(i.symbol) || {};
      return {
        symbol: i.symbol, base: i.baseCoin,
        turnover24h: Number(t.turnover24h || 0), price: Number(t.lastPrice || 0),
        ageDays: Math.floor((now - Number(i.launchTime)) / 86400e3),
        minOrderQty: Number(i.lotSizeFilter.minOrderQty), qtyStep: Number(i.lotSizeFilter.qtyStep),
        minNotionalValue: Number(i.lotSizeFilter.minNotionalValue || 5), maxLeverage: Number(i.leverageFilter.maxLeverage),
      };
    })
    .map(r => ({ ...r, minOrderUsd: r.minOrderQty * r.price }))
    .sort((a, b) => b.turnover24h - a.turnover24h);
  const eligible = rows.filter(r => r.ageDays >= minDays).slice(0, top);
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({ fetchedAt: now, minDays, all: rows.length, symbols: eligible }, null, 1));
  console.log(`${rows.length} USDT perpetual crypto aktif; ${eligible.length} teratas (umur >= ${minDays} hari):`);
  for (const r of eligible) console.log(`  ${r.symbol.padEnd(14)} transaksi 24j $${(r.turnover24h / 1e6).toFixed(0).padStart(6)}jt | order min ${r.minOrderQty} (~$${r.minOrderUsd.toFixed(2)}) | umur ${r.ageDays} hari`);
  console.log(`\nDaftar simbol: ${eligible.map(r => r.symbol).join(',')}`);
}
main().catch(e => { console.error(e.message); process.exit(1); });

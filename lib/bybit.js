'use strict';
// Klien REST Bybit v5 minimal (tanpa dependensi). Endpoint privat ditandatangani HMAC-SHA256.
// API key dibaca dari environment oleh pemanggil; modul ini tidak pernah mencetak atau menyimpan key.
const crypto = require('crypto');
const { parseKlines } = require('./analysis');

const RECV_WINDOW = '10000';

function createClient({ baseUrl, publicUrl, apiKey, apiSecret, timeoutMs = 10000 }) {
  const pub = publicUrl || baseUrl;

  async function request(base, method, path, params = {}, signed = false) {
    let url = base + path, body;
    const headers = {};
    let payload = '';
    if (method === 'GET') {
      const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v != null).map(([k, v]) => [k, String(v)])).toString();
      if (qs) url += '?' + qs;
      payload = qs;
    } else {
      body = JSON.stringify(params);
      payload = body;
      headers['Content-Type'] = 'application/json';
    }
    if (signed) {
      if (!apiKey || !apiSecret) throw new Error('API key/secret belum diisi di .env');
      const ts = String(Date.now());
      headers['X-BAPI-API-KEY'] = apiKey;
      headers['X-BAPI-TIMESTAMP'] = ts;
      headers['X-BAPI-RECV-WINDOW'] = RECV_WINDOW;
      headers['X-BAPI-SIGN'] = crypto.createHmac('sha256', apiSecret).update(ts + apiKey + RECV_WINDOW + payload).digest('hex');
    }
    const res = await fetch(url, { method, headers, body, signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) throw new Error(`Bybit HTTP ${res.status} ${path}`);
    const json = await res.json();
    if (json.retCode !== 0) {
      const err = new Error(`Bybit ${path}: ${json.retMsg} (${json.retCode})`);
      err.code = json.retCode;
      throw err;
    }
    return json.result;
  }
  // Data publik (GET tanpa tanda tangan) aman diulang: coba lagi saat kena rate limit (10006 / HTTP 403/429).
  const get = async (path, params) => {
    for (let a = 0; ; a++) {
      try { return await request(pub, 'GET', path, params); } catch (e) {
        const limited = e.code === 10006 || /HTTP (403|429)/.test(e.message);
        if (!limited || a >= 3) throw e;
        await new Promise(r => setTimeout(r, 1000 * 2 ** a + Math.random() * 500));
      }
    }
  };
  const sget = (path, params) => request(baseUrl, 'GET', path, params, true);
  const spost = (path, params) => request(baseUrl, 'POST', path, params, true);

  return {
    async klines(symbol, interval, limit = 300, end) {
      const r = await get('/v5/market/kline', { category: 'linear', symbol, interval, limit, end });
      return parseKlines(r.list);
    },
    // Riwayat funding rate (publik). Maks 200 baris per panggilan, urut terbaru dulu.
    async fundingHistory(symbol, endTime) {
      const r = await get('/v5/market/funding/history', { category: 'linear', symbol, limit: 200, endTime });
      return r.list.map(x => ({ time: Math.floor(Number(x.fundingRateTimestamp) / 1000), rate: Number(x.fundingRate) }));
    },
    async instrument(symbol) {
      const r = await get('/v5/market/instruments-info', { category: 'linear', symbol });
      const i = r.list[0];
      if (!i) throw new Error(`simbol ${symbol} tidak ditemukan`);
      return {
        symbol, tickSize: +i.priceFilter.tickSize,
        minOrderQty: +i.lotSizeFilter.minOrderQty, qtyStep: +i.lotSizeFilter.qtyStep,
        minNotionalValue: +(i.lotSizeFilter.minNotionalValue || 5), maxLeverage: +i.leverageFilter.maxLeverage,
      };
    },
    async equityUSDT() {
      const r = await sget('/v5/account/wallet-balance', { accountType: 'UNIFIED', coin: 'USDT' });
      const acct = r.list[0];
      const coin = (acct.coin || []).find(c => c.coin === 'USDT');
      return Number(coin ? coin.equity : acct.totalEquity);
    },
    async positions() {
      const r = await sget('/v5/position/list', { category: 'linear', settleCoin: 'USDT' });
      return r.list.filter(p => Number(p.size) > 0).map(p => ({
        symbol: p.symbol, dir: p.side === 'Buy' ? 'BUY' : 'SELL', qty: +p.size, entry: +p.avgPrice,
        sl: +p.stopLoss || null, tp: +p.takeProfit || null, leverage: +p.leverage, liq: +p.liqPrice || null,
        unrealised: +p.unrealisedPnl, createdTime: +p.createdTime,
      }));
    },
    async setLeverage(symbol, lev) {
      try {
        await spost('/v5/position/set-leverage', { category: 'linear', symbol, buyLeverage: String(lev), sellLeverage: String(lev) });
      } catch (e) { if (e.code !== 110043) throw e; } // 110043 = leverage tidak berubah
    },
    // Market order dengan SL/TP terpasang di bursa sejak awal (tetap aktif walau bot mati).
    async marketWithTpSl({ symbol, dir, qty, sl, tp, linkId }) {
      return spost('/v5/order/create', {
        category: 'linear', symbol, side: dir === 'BUY' ? 'Buy' : 'Sell', orderType: 'Market',
        qty: String(qty), positionIdx: 0, tpslMode: 'Full',
        stopLoss: String(sl), slTriggerBy: 'MarkPrice',
        takeProfit: String(tp), tpTriggerBy: 'LastPrice',
        orderLinkId: linkId,
      });
    },
    async closeMarket({ symbol, dir, qty }) {
      return spost('/v5/order/create', {
        category: 'linear', symbol, side: dir === 'BUY' ? 'Sell' : 'Buy', orderType: 'Market',
        qty: String(qty), positionIdx: 0, reduceOnly: true,
      });
    },
    async closedPnl(symbol, startTime) {
      const r = await sget('/v5/position/closed-pnl', { category: 'linear', symbol, startTime, limit: 20 });
      return r.list.map(x => ({ pnl: +x.closedPnl, exit: +x.avgExitPrice, entry: +x.avgEntryPrice, time: +x.updatedTime, qty: +x.closedSize }));
    },
  };
}

module.exports = { createClient };

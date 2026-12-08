'use strict';
// Tools untuk agent di meja analisa. Prinsip: Claude menerima DATA chart (angka ringkas), bukan gambar,
// supaya hemat token. Skema di sini dipakai MCP stdio (bot/desk-mcp.js); eksekusinya di server (call()).
const desk = require('./desk');
const calendar = require('./calendar');
const { analyze } = require('./analysis');
const I = require('./indicators');

const WIB = 7 * 3600;
const TF_ALIAS = {
  1: '1', m1: '1', '1m': '1', 3: '3', m3: '3', '3m': '3', 5: '5', m5: '5', '5m': '5', 15: '15', m15: '15', '15m': '15', 30: '30', m30: '30', '30m': '30',
  60: '60', h1: '60', '1h': '60', 240: '240', h4: '240', '4h': '240', d: 'D', d1: 'D', '1d': 'D', w: 'W', w1: 'W', '1w': 'W',
};
const TF_NAME = { 1: 'M1', 3: 'M3', 5: 'M5', 15: 'M15', 30: 'M30', 60: 'H1', 240: 'H4', D: 'D1', W: 'W1' };
const normTf = tf => TF_ALIAS[String(tf || '').toLowerCase()] || null;

// 6 angka penting: BTC 60259.2, XAU 2650.45, EURUSD 1.08345.
function px(p) {
  if (p == null || !Number.isFinite(p)) return '-';
  const mag = Math.floor(Math.log10(Math.abs(p) || 1)) + 1;
  return Number(p).toFixed(Math.min(8, Math.max(0, 6 - mag)));
}
const pad = n => String(n).padStart(2, '0');
function wib(t, year) {
  const d = new Date((t + WIB) * 1000);
  return `${year ? d.getUTCFullYear() + '-' : ''}${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}
// "2026-11-21 13:00" (WIB) atau unix detik → unix detik UTC.
function parseTime(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number' || /^\d{9,11}$/.test(String(v))) return Number(v);
  const m = String(v).trim().match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/);
  if (!m) return NaN;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) / 1000 - WIB;
}
const vol = v => (v >= 1e6 ? (v / 1e6).toFixed(2) + 'M' : v >= 1e3 ? (v / 1e3).toFixed(1) + 'K' : String(Math.round(v)));

// Struktur pasar dari swing (fraktal w bar kiri-kanan): label HH/LH dan HL/LL.
function structureLines(c, w = 3, keep = 5) {
  const sw = I.swings(c, w);
  const tag = (arr, up, down) => arr.map((s, i) => ({ ...s, tag: i === 0 ? '' : s.price > arr[i - 1].price ? up : down }));
  const hs = tag(sw.highs, 'HH', 'LH').slice(-keep), ls = tag(sw.lows, 'HL', 'LL').slice(-keep);
  const fmt = s => `${s.tag ? s.tag + ' ' : ''}${px(s.price)} (${wib(c[s.index].time)})`;
  return { highs: hs.map(fmt).join(', ') || '-', lows: ls.map(fmt).join(', ') || '-', lastH: hs[hs.length - 1], lastL: ls[ls.length - 1] };
}

function trendWord(v) {
  if (v.ema20 == null || v.ema50 == null) return 'data kurang';
  const up = v.ema20 > v.ema50, above200 = v.ema200 == null ? null : v.price > v.ema200;
  if (up && above200 !== false) return 'naik';
  if (!up && above200 !== true) return 'turun';
  return 'campuran';
}

// ===== Skema tools (JSON Schema untuk MCP) =====
const S = (props, required = []) => ({ type: 'object', properties: props, required, additionalProperties: false });
const symbol = { type: 'string', description: 'Simbol, mis. BTCUSDT (bybit) atau XAUUSDc (mt5)' };
const source = { type: 'string', enum: ['bybit', 'mt5'], description: 'Sumber data. Bawaan: sumber chart aktif user' };
const TOOLS = [
  { name: 'get_market_overview', description: 'Ringkasan multi-timeframe (D1, H4, H1, M15): tren EMA, RSI, struktur swing HH/LH/HL/LL, support/resistance. Panggil ini PERTAMA sebelum get_chart.', inputSchema: S({ symbol, source }, ['symbol']) },
  { name: 'get_chart', description: 'Data candle OHLCV ringkas (CSV, waktu WIB) + indikator terakhir (EMA20/50/100/200, RSI14, MACD hist, BB 20,2, ATR14) + struktur swing. Minta bar secukupnya (bawaan 80).', inputSchema: S({ symbol, timeframe: { type: 'string', description: 'M1 M3 M5 M15 M30 H1 H4 D1 W1' }, bars: { type: 'integer', minimum: 10, maximum: 300 }, source }, ['symbol', 'timeframe']) },
  { name: 'get_ticker', description: 'Harga terakhir, high/low 24 jam, perubahan %, funding (bybit).', inputSchema: S({ symbol, source }, ['symbol']) },
  { name: 'search_symbols', description: 'Cari simbol yang tersedia di sumber data.', inputSchema: S({ query: { type: 'string' }, source }, ['query']) },
  { name: 'get_desk', description: 'Isi meja: plan aktif, alert aktif, gambar di chart, proposal order, journal terbaru. Panggil sebelum membuat plan baru agar tidak dobel.', inputSchema: S({ symbol }) },
  { name: 'create_plan', description: 'Simpan plan trading (skenario) dan gambar otomatis di chart: zona entry, SL, TP1/TP2, harga invalidasi. Bukan order.', inputSchema: S({ symbol, source, interval: { type: 'string' }, side: { type: 'string', enum: ['buy', 'sell'] }, entryFrom: { type: 'number' }, entryTo: { type: 'number' }, sl: { type: 'number' }, tp1: { type: 'number' }, tp2: { type: 'number' }, invalidation: { type: 'number', description: 'Harga yang membatalkan skenario' }, invalidationNote: { type: 'string', description: 'mis. "batal bila H4 close di atas"' }, trigger: { type: 'string', description: 'Syarat masuk, mis. "sweep HH H1 lalu close kembali di bawah"' }, note: { type: 'string' }, auto: { type: 'boolean', description: 'Plan MT5 ikut auto trading demo (bawaan true). Isi false untuk plan yang hanya analisa.' } }, ['symbol', 'side', 'entryFrom', 'sl', 'tp1']) },
  { name: 'update_plan', description: 'Ubah status plan: active|triggered|invalid|done|cancelled.', inputSchema: S({ id: { type: 'integer' }, status: { type: 'string', enum: ['active', 'triggered', 'invalid', 'done', 'cancelled'] }, note: { type: 'string' } }, ['id', 'status']) },
  { name: 'draw', description: 'Gambar anotasi di chart user. kind: hline (price), vline (time), zone (price..price2 selebar chart), trend (garis time,price → time2,price2; arrow:true untuk panah), rect (kotak dua titik), fib (retracement + ekstensi 1.382/1.618: titik 1 = level 1, titik 2 = level 0), label (teks di time,price). time format "YYYY-MM-DD HH:mm" WIB. Warna opsional #rrggbb.', inputSchema: S({ symbol, items: { type: 'array', maxItems: 12, items: { type: 'object', properties: { kind: { type: 'string', enum: ['hline', 'vline', 'zone', 'trend', 'rect', 'fib', 'label'] }, price: { type: 'number' }, price2: { type: 'number' }, time: { type: 'string' }, time2: { type: 'string' }, text: { type: 'string' }, color: { type: 'string' }, dashed: { type: 'boolean' }, arrow: { type: 'boolean' } }, required: ['kind'] } } }, ['symbol', 'items']) },
  { name: 'clear_drawings', description: 'Hapus gambar di chart untuk simbol (semua, atau ids tertentu).', inputSchema: S({ symbol, ids: { type: 'array', items: { type: 'integer' } } }, ['symbol']) },
  { name: 'create_alert', description: 'Pasang alert harga. Server memantau dan memberi notifikasi di panel saat tersentuh.', inputSchema: S({ symbol, source, price: { type: 'number' }, cond: { type: 'string', enum: ['above', 'below'] }, note: { type: 'string' } }, ['symbol', 'price', 'cond']) },
  { name: 'cancel_alert', description: 'Batalkan alert.', inputSchema: S({ id: { type: 'integer' } }, ['id']) },
  { name: 'add_journal', description: 'Catat ke journal (alasan, hasil review, pelajaran).', inputSchema: S({ symbol, text: { type: 'string' } }, ['text']) },
  { name: 'propose_order', description: 'Siapkan PROPOSAL order MT5. Order TIDAK terkirim: user harus klik Konfirmasi di panel (kedaluwarsa 15 menit). Hanya bila user memintanya. SL wajib.', inputSchema: S({ symbol, side: { type: 'string', enum: ['buy', 'sell'] }, type: { type: 'string', enum: ['market', 'limit', 'stop'] }, volume: { type: 'number', description: 'lot' }, price: { type: 'number', description: 'wajib untuk limit/stop' }, sl: { type: 'number' }, tp: { type: 'number' }, planId: { type: 'integer' }, reason: { type: 'string' } }, ['symbol', 'side', 'volume', 'sl']) },
  { name: 'get_calendar', description: 'Kalender ekonomi ForexFactory minggu ini: event, negara, dampak, forecast, previous, waktu WIB, dan jarak ke sekarang. Panggil SEBELUM memberi entry model. Isi symbol (mata uang dipilih otomatis, mis. XAUUSDm -> USD, EURUSD -> EUR+USD) atau currencies.', inputSchema: S({ symbol, currencies: { type: 'array', items: { type: 'string', pattern: '^[A-Za-z]{3}$' }, maxItems: 9, description: 'mis. ["USD","EUR"]' }, impact: { type: 'string', enum: ['low', 'medium', 'high'], description: 'dampak minimum (bawaan medium)' }, hours_ahead: { type: 'integer', minimum: 1, maximum: 168, description: 'bawaan 120 (sisa minggu ini)' } }) },
  { name: 'get_account', description: 'Saldo, equity, margin akun MT5 (read-only).', inputSchema: S({}) },
  { name: 'get_positions', description: 'Posisi terbuka dan order pending di akun MT5 (read-only).', inputSchema: S({ symbol }) },
];
const TOOL_NAMES = new Set(TOOLS.map(t => t.name));

// ===== Eksekusi =====
// ctx: { defaultSource, candles(source, symbol, tf, limit), ticker(source, symbol), symbols(source, q), mt5Read(kind, args) }
async function call(name, args = {}, ctx) {
  if (!TOOL_NAMES.has(name)) return { error: `tool ${name} tidak ada` };
  const a = { ...args };
  if ('symbol' in TOOLS.find(t => t.name === name).inputSchema.properties && a.symbol && !a.source) a.source = ctx.defaultSource(a.symbol);
  if (a.symbol && !desk.SYMBOL_RE.test(String(a.symbol))) return { error: 'symbol tidak valid' };
  switch (name) {
    case 'get_market_overview': return overview(a, ctx);
    case 'get_chart': return chartData(a, ctx);
    case 'get_ticker': {
      const t = await ctx.ticker(a.source, a.symbol);
      return { text: Object.entries(t).filter(([, v]) => v != null).map(([k, v]) => `${k}: ${typeof v === 'number' && !['funding', 'spread', 'chg24Pct'].includes(k) ? px(v) : v}`).join('\n') };
    }
    case 'search_symbols': {
      const list = await ctx.symbols(a.source || 'bybit', String(a.query || '').toUpperCase());
      return { text: list.slice(0, 30).join(', ') || 'tidak ada' };
    }
    case 'get_calendar': {
      const cal = await (ctx.calendar || calendar.week)();
      const currencies = Array.isArray(a.currencies) && a.currencies.length ? a.currencies : calendar.symbolCurrencies(a.symbol);
      return { text: calendar.format(cal, { currencies, impact: a.impact, hoursAhead: a.hours_ahead || 120 }) };
    }
    case 'get_account': return { text: await ctx.mt5Read('account', {}) };
    case 'get_positions': return { text: await ctx.mt5Read('positions', { symbol: a.symbol }) };
    case 'propose_order': {
      // Harga acuan untuk validasi arah SL/TP. Simbol yang tidak ada di MT5 ditolak; MT5 mati = tanpa acuan.
      let refPrice = null;
      try { refPrice = (await ctx.ticker('mt5', a.symbol)).last; } catch (e) { if (/Market Watch/.test(e.message)) return { error: e.message }; }
      return deskOp(name, { ...a, refPrice }, ctx);
    }
    default: return deskOp(name, a, ctx);
  }
}

async function overview(a, ctx) {
  const tfs = ['D', '240', '60', '15'];
  const out = [`${a.symbol} (${a.source}) · waktu WIB · sekarang ${wib(Math.floor(Date.now() / 1000), true)}`];
  const res = await Promise.all(tfs.map(tf => ctx.candles(a.source, a.symbol, tf, 300).then(c => ({ tf, c }), e => ({ tf, e }))));
  for (const { tf, c, e } of res) {
    if (e || !c || c.length < 60) { out.push(`${TF_NAME[tf]}: data tidak tersedia${e ? ' (' + e.message + ')' : ''}`); continue; }
    const r = analyze(c), v = r.values, st = structureLines(c, 3, 3);
    out.push(`${TF_NAME[tf]}: ${trendWord(v)} · close ${px(v.price)} · EMA20 ${px(v.ema20)} EMA50 ${px(v.ema50)} EMA200 ${px(v.ema200)} · RSI ${v.rsi == null ? '-' : v.rsi.toFixed(1)} · skor ${r.score > 0 ? '+' : ''}${r.score}`);
    out.push(`  swing H: ${st.highs}`);
    out.push(`  swing L: ${st.lows}`);
    out.push(`  R: ${r.levels.resistance.map(px).join(', ') || '-'} · S: ${r.levels.support.map(px).join(', ') || '-'}`);
  }
  return { text: out.join('\n') };
}

async function chartData(a, ctx) {
  const tf = normTf(a.timeframe);
  if (!tf) return { error: 'timeframe tidak valid (M1 M3 M5 M15 M30 H1 H4 D1 W1)' };
  const bars = Math.max(10, Math.min(300, Number(a.bars) || 80));
  const c = await ctx.candles(a.source, a.symbol, tf, Math.max(300, bars));
  if (!c || c.length < 30) return { error: 'data candle terlalu sedikit' };
  const r = analyze(c), v = r.values;
  const b = { up: v.bbUpper, mid: v.bbMid, lo: v.bbLower };
  const st = structureLines(c, 3, 5);
  const view = c.slice(-bars);
  const lines = [
    `${a.symbol} ${TF_NAME[tf]} (${a.source}) · ${view.length} bar terakhir · waktu WIB, tahun ${new Date((view[0].time + WIB) * 1000).getUTCFullYear()}`,
    `last ${px(v.price)} · ATR14 ${px(v.atr)} (${(v.atr / v.price * 100).toFixed(2)}%) · RSI14 ${v.rsi == null ? '-' : v.rsi.toFixed(1)} · MACD hist ${px(v.macdHist)}`,
    `EMA20 ${px(v.ema20)} · EMA50 ${px(v.ema50)} · EMA100 ${px(v.ema100)} · EMA200 ${px(v.ema200)} · BB20,2 ${px(b.lo)}/${px(b.mid)}/${px(b.up)}`,
    `swing H: ${st.highs}`, `swing L: ${st.lows}`,
    `range ${bars} bar: H ${px(Math.max(...view.map(x => x.high)))} L ${px(Math.min(...view.map(x => x.low)))}`,
    'time,open,high,low,close,vol',
    ...view.map(x => `${wib(x.time)},${px(x.open)},${px(x.high)},${px(x.low)},${px(x.close)},${vol(x.volume || 0)}`),
  ];
  return { text: lines.join('\n') };
}

function planText(p) {
  return `#${p.id} ${p.symbol} ${p.side.toUpperCase()} [${p.status}] entry ${px(p.entryFrom)}-${px(p.entryTo)} SL ${px(p.sl)} TP1 ${px(p.tp1)}${p.tp2 ? ' TP2 ' + px(p.tp2) : ''} RR ${p.rr.toFixed(2)}${p.invalidation ? ' invalid ' + px(p.invalidation) : ''}${p.trigger ? ' · trigger: ' + p.trigger : ''}`;
}

function deskOp(name, a, ctx) {
  const db = desk.load();
  let r, msg;
  switch (name) {
    case 'get_desk': {
      desk.expireProposals(db);
      const f = x => !a.symbol || x.symbol === a.symbol;
      const plans = db.plans.filter(p => f(p) && p.status === 'active');
      const alerts = db.alerts.filter(x => f(x) && x.status === 'active');
      const dr = db.drawings.filter(f);
      const pr = db.proposals.filter(f).slice(-5);
      const jr = db.journal.filter(f).slice(-5);
      return { text: [
        `Plan aktif (${plans.length}):`, ...plans.map(planText),
        `Alert aktif (${alerts.length}):`, ...alerts.map(x => `#${x.id} ${x.symbol} ${x.cond} ${px(x.price)} ${x.note}`),
        `Gambar (${dr.length}):`, ...dr.slice(-15).map(d => `#${d.id} ${d.symbol} ${d.kind}${d.by === 'user' ? ' (user)' : ''} ${d.price ? px(d.price) : ''}${d.price2 ? '-' + px(d.price2) : ''}${d.time ? ' @' + wib(d.time) : ''}${d.time2 ? '→' + wib(d.time2) : ''} "${d.text}"`),
        `Proposal terbaru (${pr.length}):`, ...pr.map(p => `#${p.id} ${p.symbol} ${p.side} ${p.type} ${p.volume} lot SL ${px(p.sl)} TP ${px(p.tp)} [${p.status}]`),
        `Journal terbaru:`, ...jr.map(j => `- ${wib(Math.floor(j.at / 1000))} ${j.symbol || ''} ${j.text.slice(0, 160)}`),
      ].join('\n') };
    }
    case 'create_plan': r = desk.createPlan(db, a); msg = r.plan && `Plan dibuat dan digambar di chart: ${planText(r.plan)}`; break;
    case 'update_plan': r = desk.setPlanStatus(db, a.id, a.status, a.note); msg = r.plan && `Plan #${r.plan.id} → ${r.plan.status}`; break;
    case 'draw': {
      const items = Array.isArray(a.items) ? a.items.slice(0, 12) : [];
      if (!items.length) return { error: 'items kosong' };
      const ok = [], bad = [];
      for (const it of items) {
        const t = parseTime(it.time), t2 = parseTime(it.time2);
        if (Number.isNaN(t) || Number.isNaN(t2)) { bad.push(`${it.kind}: format time harus "YYYY-MM-DD HH:mm"`); continue; }
        const x = desk.addDrawing(db, { ...it, symbol: a.symbol, time: t, time2: t2, by: ctx.by === 'user' ? 'user' : 'agent' });
        if (x.error) bad.push(`${it.kind}: ${x.error}`); else ok.push(`#${x.drawing.id} ${it.kind}`);
      }
      if (!ok.length) return { error: bad.join('; ') };
      r = {}; msg = `Digambar: ${ok.join(', ')}${bad.length ? ' · gagal: ' + bad.join('; ') : ''}`;
      break;
    }
    case 'clear_drawings': r = desk.clearDrawings(db, a.symbol, a.ids); msg = `${r.removed} gambar dihapus`; break;
    case 'create_alert': r = desk.createAlert(db, a); msg = r.alert && `Alert #${r.alert.id} ${a.symbol} ${a.cond} ${px(r.alert.price)} aktif`; break;
    case 'cancel_alert': r = desk.cancelAlert(db, a.id); msg = r.alert && `Alert #${r.alert.id} dibatalkan`; break;
    case 'add_journal': r = desk.addJournal(db, { ...a, by: ctx.by || 'agent' }); msg = r.entry && `Journal #${r.entry.id} dicatat`; break;
    case 'propose_order':
      if (a.source && a.source !== 'mt5') return { error: 'proposal order hanya untuk simbol MT5' };
      r = desk.proposeOrder(db, { ...a, source: 'mt5', refPrice: a.refPrice });
      msg = r.proposal && `Proposal #${r.proposal.id} dibuat: ${a.side} ${a.volume} lot ${a.symbol}. BELUM terkirim — menunggu user klik Konfirmasi di panel (kedaluwarsa 15 menit).`;
      break;
    default: return { error: `tool ${name} tidak ditangani` };
  }
  if (r.error) return { error: r.error };
  desk.save(db);
  return { text: msg };
}

module.exports = { TOOLS, call, px, wib, parseTime, normTf, TF_NAME, structureLines };

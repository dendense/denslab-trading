'use strict';
const $ = id => document.getElementById(id);
const store = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v == null ? d : v; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* abaikan */ } },
};

const TFS = [['1', '1m'], ['5', '5m'], ['15', '15m'], ['60', '1H'], ['240', '4H'], ['D', '1D']];
const TFNAME = { '1': '1m', '3': '3m', '5': '5m', '15': '15m', '30': '30m', '60': '1H', '120': '2H', '240': '4H', 'D': '1D', 'W': '1W' };
const SYMS = [['BTCUSDT', 'BTC'], ['ETHUSDT', 'ETH'], ['SOLUSDT', 'SOL'], ['HYPEUSDT', 'HYPE'], ['XAUUSDT', 'XAU'], ['QQQUSDT', 'NASDAQ']];
const STAGE = { NONE: 'Tidak ada setup', EXTREME: 'Extreme', POST_EXTREME: 'Setelah Extreme', MHV: 'MHV' };

let state = { symbol: 'BTCUSDT', interval: '5' };
try { Object.assign(state, JSON.parse(store.get('dl-state', '{}'))); } catch (e) { /* abaikan */ }
let lastData = null, bbmaOn = store.get('dl-bbma') === '1', tpChoice = store.get('dl-tp', '1') === '2' ? '2' : '1';

// ===== Helper umum =====
const fmt = (n, d) => (n == null ? '-' : Number(n).toLocaleString('en-US', { maximumFractionDigits: d ?? (Math.abs(n) >= 100 ? 2 : 4) }));
const money = n => (n == null ? '-' : (n < 0 ? '-$' : '$') + Math.abs(n).toFixed(2));
const pc = n => (n > 0 ? 'pos' : n < 0 ? 'neg' : '');
const when = ms => (ms ? new Date(ms).toLocaleString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }) : '-');
function el(tag, text, cls) { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; }

function toast(text, kind) {
  const t = el('div', text, 'toast ' + (kind || ''));
  $('toasts').append(t);
  setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 280); }, kind === 'neg' || kind === 'w' ? 6500 : 3500);
}
const say = (_el, text, cls) => toast(text, cls); // pesan inline lama dialihkan ke toast

// ===== Chart & tema =====
const THEME = {
  dark: { bg: '#14171d', text: '#8a93a3', grid: '#1b1f27', border: '#262b36', up: '#2ebd85', down: '#f6465d' },
  light: { bg: '#ffffff', text: '#667085', grid: '#eef0f4', border: '#e2e6ed', up: '#0e9f6e', down: '#e0314a' },
};
const chart = LightweightCharts.createChart($('chart'), {
  layout: { background: { color: THEME.dark.bg }, textColor: THEME.dark.text },
  grid: { vertLines: { color: THEME.dark.grid }, horzLines: { color: THEME.dark.grid } },
  timeScale: { timeVisible: true, secondsVisible: false, borderColor: THEME.dark.border },
  rightPriceScale: { borderColor: THEME.dark.border },
  crosshair: { mode: LightweightCharts.CrosshairMode.Normal },
  autoSize: true,
});
// Semua waktu di chart ditampilkan dalam WIB (UTC+7), selaras dengan jam sesi & header.
const WIB_OFF = 7 * 3600;
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const pad2 = n => String(n).padStart(2, '0');
const wibDate = t => new Date((t + WIB_OFF) * 1000);
chart.applyOptions({
  localization: {
    locale: 'id-ID',
    timeFormatter: t => {
      const d = wibDate(t), date = `${pad2(d.getUTCDate())} ${MON[d.getUTCMonth()]} ${String(d.getUTCFullYear()).slice(2)}`;
      return state.interval === 'D' || state.interval === 'W' ? date : `${date}  ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())} WIB`;
    },
  },
  timeScale: {
    tickMarkFormatter: (t, type) => {
      const d = wibDate(t);
      if (type === 0) return String(d.getUTCFullYear());
      if (type === 1) return MON[d.getUTCMonth()];
      if (type === 2) return `${d.getUTCDate()} ${MON[d.getUTCMonth()]}`;
      return `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
    },
  },
});
const candles = chart.addCandlestickSeries({ upColor: '#2ebd85', downColor: '#f6465d', borderVisible: false, wickUpColor: '#2ebd85', wickDownColor: '#f6465d' });
const line = (color, w = 1) => chart.addLineSeries({ color, lineWidth: w, priceLineVisible: false, lastValueVisible: false });
const sEma20 = line('#58a6ff'), sEma50 = line('#e3b341'), sEma200 = line('#bc8cff', 2), sVwap = line('#f778ba');
const bb = (color, w = 1, style = 0) => chart.addLineSeries({ color, lineWidth: w, lineStyle: style, priceLineVisible: false, lastValueVisible: false, visible: false });
const bbS = {
  top: bb('#6e7681', 1, 2), mid: bb('#8b949e', 1, 0), low: bb('#6e7681', 1, 2),
  hi5: bb('#ffb74d', 1), hi10: bb('#ff8a65', 2), lo5: bb('#4dd0e1', 1), lo10: bb('#26a69a', 2),
};
let levelLines = [], planLines = [], orderLines = [], botLines = [];

// Legenda indikator: warna tiap garis + klik untuk menyembunyikan/menampilkan (diingat di browser).
const IND = [['ema20', 'EMA 20', '#58a6ff', sEma20], ['ema50', 'EMA 50', '#e3b341', sEma50], ['ema200', 'EMA 200', '#bc8cff', sEma200], ['vwap', 'VWAP', '#f778ba', sVwap]];
let indOff = {};
try { indOff = JSON.parse(store.get('dl-ind', '{}')) || {}; } catch (e) { /* abaikan */ }
function renderIndLegend() {
  $('indLeg').replaceChildren(...IND.map(([k, label, color, series]) => {
    const b = el('button', null, indOff[k] ? 'off' : '');
    const i = el('i'); i.style.background = color;
    b.append(i, document.createTextNode(label));
    b.title = (indOff[k] ? 'Tampilkan ' : 'Sembunyikan ') + label;
    b.setAttribute('aria-pressed', String(!indOff[k]));
    b.onclick = () => { indOff[k] = !indOff[k]; store.set('dl-ind', JSON.stringify(indOff)); series.applyOptions({ visible: !indOff[k] }); renderIndLegend(); };
    return b;
  }));
}
IND.forEach(([k, , , series]) => series.applyOptions({ visible: !indOff[k] }));
renderIndLegend();

function applyTheme(t) {
  const c = THEME[t];
  document.documentElement.dataset.theme = t;
  chart.applyOptions({
    layout: { background: { color: c.bg }, textColor: c.text },
    grid: { vertLines: { color: c.grid }, horzLines: { color: c.grid } },
    timeScale: { borderColor: c.border }, rightPriceScale: { borderColor: c.border },
  });
  candles.applyOptions({ upColor: c.up, downColor: c.down, wickUpColor: c.up, wickDownColor: c.down });
  // ikon menunjukkan tema tujuan: bulan saat terang, matahari saat gelap
  $('themeBtn').innerHTML = t === 'dark'
    ? '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>'
    : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>';
  $('themeBtn').setAttribute('aria-label', t === 'dark' ? 'Ganti ke tema terang' : 'Ganti ke tema gelap');
  document.dispatchEvent(new Event('dl-theme'));
  store.set('dl-theme', t);
}
$('themeBtn').onclick = () => applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
applyTheme(store.get('dl-theme') === 'light' ? 'light' : 'dark');

// Legenda OHLC mengikuti crosshair.
function showLegend(c) {
  const box = $('ohlc');
  if (!c) { box.replaceChildren(); return; }
  const chg = (c.close - c.open) / c.open * 100, cls = c.close >= c.open ? 'pos' : 'neg';
  const part = (k, v, kcls) => { const s = el('span'); s.append(el('b', k), el('span', v, kcls)); return s; };
  box.replaceChildren(part('O', fmt(c.open)), part('H', fmt(c.high)), part('L', fmt(c.low)), part('C', fmt(c.close), cls), part('Δ', (chg >= 0 ? '+' : '') + chg.toFixed(2) + '%', cls));
}
chart.subscribeCrosshairMove(p => {
  let c = null;
  if (p.time && p.seriesData) c = p.seriesData.get(candles);
  if (!c && lastData) c = lastData.candles[lastData.candles.length - 1];
  showLegend(c);
});

// ===== Render list/tabel kecil =====
function setList(ul, items, cls) {
  ul.replaceChildren(...items.map(it => {
    const li = el('li'); li.append(el('span', it.text));
    if (it.pts != null && it.pts !== 0) li.append(el('span', (it.pts > 0 ? '+' : '') + it.pts, it.pts > 0 ? 'pos' : 'neg'));
    if (cls) li.className = cls;
    return li;
  }));
  if (!items.length) ul.append(el('li', 'Tidak ada', 'muted'));
}
function setTable(t, rows) {
  t.replaceChildren(...rows.map(([k, v, c]) => {
    const tr = el('tr'); tr.append(el('td', k), el('td', v, c)); return tr;
  }));
}

// ===== Muat data =====
let loadSeq = 0, lastErrAt = 0, firstLoad = true;
async function load(manual) {
  const seq = ++loadSeq;
  if (manual) $('wrap').classList.add('loading');
  try {
    const r = await fetch(`/api/analysis?symbol=${state.symbol}&interval=${state.interval}`);
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || r.status);
    if (seq !== loadSeq) return; // respons usang (simbol/timeframe sudah berganti)
    render(d); setLive(true);
    if (manual || firstLoad) chart.timeScale().scrollToRealTime();
    firstLoad = false;
  } catch (e) {
    if (seq !== loadSeq) return;
    setLive(false);
    if (Date.now() - lastErrAt > 30000) { lastErrAt = Date.now(); toast('Gagal memuat ' + state.symbol + ': ' + e.message, 'neg'); }
  } finally { if (seq === loadSeq) $('wrap').classList.remove('loading'); }
}
function setLive(ok) { const d = $('live'); d.className = 'live ' + (ok ? 'ok' : 'bad'); d.title = ok ? 'Data live, diperbarui tiap 10 detik' : 'Koneksi data bermasalah'; }

function renderBBMA(d) {
  const b = d.bbma, box = $('bbma');
  const row = (label, t) => {
    const r = el('div'); r.style.cssText = 'padding:6px 0';
    const h = el('div'); h.append(el('b', label + ' '));
    const txt = t.direction ? `${t.direction} · ${STAGE[t.stage]}${t.reentry ? ' · ZONA RE-ENTRY' : ''}` : STAGE.NONE;
    h.append(el('span', txt, 'chip ' + (t.direction === 'SELL' ? 'neg' : t.direction === 'BUY' ? 'pos' : '')));
    r.append(h, el('div', t.note, 'note')); return r;
  };
  const kids = [row(TFNAME[d.interval] || d.interval, b.tf)];
  if (b.htf) kids.push(row('TF besar ' + (TFNAME[b.htf.interval] || b.htf.interval), b.htf));
  const al = el('div', b.alignment, 'chip ' + (b.aligned === true ? 'pos' : b.aligned === false ? 'w' : '')); al.style.marginTop = '6px';
  kids.push(al, el('div', 'Dihitung dari candle yang sudah close. Tafsiran umum aturan BBMA OA; bukan sinyal beli/jual.', 'note'));
  box.replaceChildren(...kids);
}

function applyBBMA() {
  $('bbmaBtn').classList.toggle('on', bbmaOn);
  [sEma20, sEma200, sVwap].forEach(s => s.applyOptions({ visible: !bbmaOn }));
  Object.values(bbS).forEach(s => s.applyOptions({ visible: bbmaOn }));
  if (!lastData) return;
  const s = lastData.bbma.tf.series;
  Object.keys(bbS).forEach(k => bbS[k].setData(bbmaOn ? s[k] : []));
  const up = THEME[document.documentElement.dataset.theme].up, dn = THEME[document.documentElement.dataset.theme].down;
  candles.setMarkers(bbmaOn ? lastData.bbma.tf.events.map(e => ({
    time: e.time, position: e.dir === 'SELL' ? 'aboveBar' : 'belowBar', color: e.dir === 'SELL' ? dn : up,
    shape: e.dir === 'SELL' ? 'arrowDown' : 'arrowUp', text: e.type === 'EXTREME' ? 'EXT' : 'MHV',
  })) : []);
}
$('bbmaBtn').onclick = () => { bbmaOn = !bbmaOn; store.set('dl-bbma', bbmaOn ? '1' : '0'); applyBBMA(); };

function renderPlan(d) {
  const p = d.plan, box = $('plan');
  planLines.forEach(l => candles.removePriceLine(l)); planLines = [];
  if (!p || !p.available) {
    box.replaceChildren(el('div', p ? p.reason : '-', 'muted')); $('size').textContent = ''; updateLimitBtn(d); return;
  }
  const ln = (price, color, title, style = 0) => planLines.push(candles.createPriceLine({ price, color, lineStyle: style, lineWidth: 1, title }));
  ln(p.entry, '#58a6ff', 'ENTRY', 1); ln(p.sl, '#f6465d', 'SL');
  if (p.tp1.valid) ln(p.tp1.price, '#2ebd85', 'TP1'); if (p.tp2.valid) ln(p.tp2.price, '#2ebd85', 'TP2', 1);

  const head = el('div'); head.style.marginBottom = '6px';
  head.append(el('span', p.dir, 'chip ' + (p.dir === 'SELL' ? 'neg' : 'pos')), el('span', p.inZone ? '  harga sedang di zona' : '  menunggu harga ke zona', 'note'));
  const tbl = el('table'); setTable(tbl, [
    ['Zona entry', `${fmt(p.entryZone.low)} - ${fmt(p.entryZone.high)}`],
    [`Entry ref ${p.inZone ? '(di zona)' : '(tengah zona)'}`, fmt(p.entry)],
    ['SL', `${fmt(p.sl)}  (${p.riskAtr.toFixed(1)}x ATR)`, 'neg'],
    [`TP1 ${p.tp1.name}`, p.tp1.valid ? `${fmt(p.tp1.price)}  (RR ${p.tp1.rr.toFixed(2)})` : 'terlewati', p.tp1.valid ? 'pos' : ''],
    [`TP2 ${p.tp2.name}`, p.tp2.valid ? `${fmt(p.tp2.price)}  (RR ${p.tp2.rr.toFixed(2)})` : 'terlewati', p.tp2.valid ? 'pos' : ''],
  ]);
  const ws = el('ul'); p.warnings.forEach(w => ws.append(el('li', w, 'w'))); ws.style.marginTop = '6px';
  box.replaceChildren(head, tbl, ws, el('div', p.basis.join(' · ') + '. Level referensi hasil rumus, bukan saran entry.', 'note'));
  renderSize(d); updateLimitBtn(d);
}

// Ukuran posisi dari modal & risiko yang diisi sendiri (hitungan murni, disimpan lokal di browser).
function renderSize(d) {
  const p = d.plan, out = $('size');
  const bal = parseFloat($('bal').value), rsk = parseFloat($('rsk').value);
  if (!p || !p.available || !(bal > 0) || !(rsk > 0)) { out.replaceChildren(); return; }
  const riskUsd = bal * rsk / 100, qty = riskUsd / p.risk, notional = qty * p.entry;
  const gain = tp => (tp.valid ? qty * Math.abs(tp.price - p.entry) : null);
  const lines = [
    `Risiko jika kena SL: $${riskUsd.toFixed(2)}`,
    `Ukuran: ${qty.toPrecision(3)} unit (nilai $${notional.toFixed(2)}, leverage ~${(notional / bal).toFixed(1)}x)`,
    gain(p.tp1) != null ? `Hasil di TP1: $${gain(p.tp1).toFixed(2)}` : null,
    gain(p.tp2) != null ? `Hasil di TP2: $${gain(p.tp2).toFixed(2)}` : null,
    d.symbol.startsWith('XAU') ? `Perkiraan lot Exness (1 lot = 100 oz): ${(qty / 100).toFixed(3)}` : null,
    'Belum termasuk spread, fee, funding/swap, dan slippage.',
  ].filter(Boolean);
  out.replaceChildren(...lines.map((t, i) => el('div', t, i === lines.length - 1 ? 'note' : '')));
}
try { const s = JSON.parse(store.get('dl-size', '{}')); if (s.bal) $('bal').value = s.bal; if (s.rsk) $('rsk').value = s.rsk; } catch (e) { /* abaikan */ }
['bal', 'rsk'].forEach(id => { $(id).oninput = () => { store.set('dl-size', JSON.stringify({ bal: $('bal').value, rsk: $('rsk').value })); if (lastData) renderSize(lastData); }; });

let lastPrice = null;
function render(d) {
  lastData = d;
  const a = d.analysis, v = a.values;
  candles.setData(d.candles);
  sEma20.setData(a.series.ema20); sEma50.setData(a.series.ema50); sEma200.setData(a.series.ema200); sVwap.setData(a.series.vwap);
  renderBBMA(d); applyBBMA(); renderPlan(d); drawOrderLines(); drawBotLines();
  levelLines.forEach(l => candles.removePriceLine(l)); levelLines = [];
  a.levels.resistance.slice(0, 2).forEach(p => levelLines.push(candles.createPriceLine({ price: p, color: '#f6465d', lineStyle: 2, lineWidth: 1, title: 'R' })));
  a.levels.support.slice(0, 2).forEach(p => levelLines.push(candles.createPriceLine({ price: p, color: '#2ebd85', lineStyle: 2, lineWidth: 1, title: 'S' })));

  // Header harga: kedip saat berubah, perubahan % terhadap open hari ini (UTC).
  const sym = SYMS.find(s => s[0] === d.symbol);
  $('symLabel').textContent = sym ? sym[1] + ' · ' + d.symbol : d.symbol;
  const pe = $('price'); pe.textContent = fmt(v.price);
  if (lastPrice != null && v.price !== lastPrice) {
    pe.classList.remove('flash-up', 'flash-down'); void pe.offsetWidth; pe.classList.add(v.price > lastPrice ? 'flash-up' : 'flash-down');
  }
  lastPrice = v.price;
  const dayStart = Math.floor(d.candles[d.candles.length - 1].time / 86400) * 86400;
  const dayOpen = (d.candles.find(c => c.time >= dayStart) || d.candles[0]).open;
  const chgPct = (v.price - dayOpen) / dayOpen * 100;
  const ce = $('chg');
  if (ticker && ticker.symbol === d.symbol) renderChg();
  else { ce.textContent = `${chgPct >= 0 ? '+' : ''}${chgPct.toFixed(2)}% sejak 07:00`; ce.className = 'num ' + pc(chgPct); ce.title = 'Perubahan sejak open harian Bybit (00:00 UTC = 07:00 WIB)'; }
  if (!$('ohlc').childElementCount) showLegend(d.candles[d.candles.length - 1]);
  applySessBtn();

  const b = $('bias'); b.textContent = a.bias; b.className = 'bias ' + (a.score >= 2 ? 'up' : a.score <= -2 ? 'down' : 'flat');
  const bc = $('biasChip'); bc.hidden = false; bc.textContent = a.bias; bc.className = 'chip ' + (a.score >= 2 ? 'pos' : a.score <= -2 ? 'neg' : ''); // terlihat di dekat chart, penting di ponsel
  $('score').textContent = (a.score > 0 ? '+' : '') + a.score;
  $('needle').style.left = ((a.score + 6) / 12 * 100) + '%';
  setList($('reasons'), a.reasons);
  setList($('warnings'), a.warnings.map(text => ({ text })), 'w');
  setTable($('ind'), [
    ['EMA 20', fmt(v.ema20)], ['EMA 50', fmt(v.ema50)], ['EMA 200', fmt(v.ema200)],
    ['VWAP (harian)', fmt(v.vwap)], ['RSI 14', fmt(v.rsi, 1)],
    ['MACD hist', fmt(v.macdHist, 4), v.macdHist > 0 ? 'pos' : 'neg'],
    ['Volume vs rata-rata', v.volRatio ? v.volRatio.toFixed(2) + 'x' : '-'],
  ]);
  setTable($('lv'), [
    ...a.levels.resistance.map((p, i) => [`Resistance ${i + 1}`, fmt(p), 'neg']),
    ...a.levels.support.map((p, i) => [`Support ${i + 1}`, fmt(p), 'pos']),
    ['High 200 bar', fmt(a.levels.rangeHigh)], ['Low 200 bar', fmt(a.levels.rangeLow)],
  ]);
  setTable($('atr'), a.atrRef ? [
    ['ATR 14', `${fmt(a.atrRef.atr)} (${a.atrRef.atrPct.toFixed(2)}%)`],
    ['1.5 x ATR', fmt(a.atrRef.x15)], ['2 x ATR', fmt(a.atrRef.x2)],
  ] : []);
}

// ===== Kontrol header: simbol, timeframe =====
function markSymbols() { [...$('symbols').children].forEach(b => b.classList.toggle('on', b.dataset.v === state.symbol)); }
function markTfs() { [...$('tfs').children].forEach(b => b.classList.toggle('on', b.dataset.v === state.interval)); }
function save() { store.set('dl-state', JSON.stringify(state)); }
function go(symbol, interval) {
  if (symbol) state.symbol = symbol;
  if (interval) state.interval = interval;
  lastPrice = null; save(); markSymbols(); markTfs();
  if (symbol && ticker && ticker.symbol !== state.symbol) { ticker = null; renderStats(); }
  if (symbol) loadTicker();
  $('search').value = SYMS.some(s => s[0] === state.symbol) ? '' : state.symbol;
  load(true);
}
SYMS.forEach(([sym, label]) => {
  const b = el('button', label); b.dataset.v = sym; b.title = sym; b.onclick = () => go(sym); $('symbols').append(b);
});
TFS.forEach(([val, label]) => { const b = el('button', label); b.dataset.v = val; b.onclick = () => go(null, val); $('tfs').append(b); });
$('search').onkeydown = e => {
  if (e.key === 'Enter') { const c = $('search').value.trim().toUpperCase(); if (/^[A-Z0-9]{3,20}$/.test(c)) { go(c); $('search').blur(); } else toast('Simbol tidak valid', 'w'); }
};

// ===== Sesi pasar (jam WIB tetap) & pembatas di chart =====
// Rentang dalam menit WIB [mulai, selesai). New York melewati tengah malam: 20:30-23:59 dan 00:00-02:59.
const SESS = [
  { name: 'Tokyo', short: 'TYO', label: '07:00–13:59', cls: 's-tokyo', color: '240,185,11', ranges: [[420, 840]] },
  { name: 'London', short: 'LDN', label: '14:00–20:29', cls: 's-london', color: '88,166,255', ranges: [[840, 1230]] },
  { name: 'New York', short: 'NY', label: '20:30–02:59', cls: 's-ny', color: '188,140,255', ranges: [[1230, 1440], [0, 180]] },
];
const SESS_TF = new Set(['1', '3', '5', '15', '30', '60']); // di 4H/1D satu candle mencakup beberapa sesi
const wibMinute = t => (((Math.floor(t / 60) + 7 * 60) % 1440) + 1440) % 1440; // t = detik UTC
const sessionAt = m => SESS.find(x => x.ranges.some(([a, b]) => m >= a && m < b)) || null;
let sessOn = store.get('dl-sess', '1') === '1', sessRaf = 0;

function drawSessions() {
  sessRaf = 0;
  const cv = $('sessCanvas'), ctx = cv.getContext('2d');
  const size = chart.paneSize();
  const dpr = window.devicePixelRatio || 1;
  if (cv.width !== Math.round(size.width * dpr) || cv.height !== Math.round(size.height * dpr)) {
    cv.width = Math.round(size.width * dpr); cv.height = Math.round(size.height * dpr);
    cv.style.width = size.width + 'px'; cv.style.height = size.height + 'px';
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, size.width, size.height);
  const cs = lastData && lastData.candles;
  if (!sessOn || !cs || !cs.length || !SESS_TF.has(state.interval)) return;
  const ts = chart.timeScale(), range = ts.getVisibleLogicalRange();
  if (!range) return;
  const dark = document.documentElement.dataset.theme !== 'light';
  const from = Math.max(0, Math.floor(range.from) - 1), to = Math.min(cs.length - 1, Math.ceil(range.to) + 1);
  const x0 = ts.logicalToCoordinate(from), x1 = ts.logicalToCoordinate(from + 1);
  if (x0 == null || x1 == null) return;
  const half = Math.max(0.5, (x1 - x0) / 2);
  ctx.font = '600 10px system-ui, -apple-system, Segoe UI, sans-serif';
  ctx.textBaseline = 'bottom';
  let prev = from > 0 ? sessionAt(wibMinute(cs[from - 1].time)) : undefined;
  for (let i = from; i <= to; i++) {
    const x = ts.logicalToCoordinate(i);
    if (x == null) continue;
    const s = sessionAt(wibMinute(cs[i].time));
    if (s) {
      ctx.fillStyle = `rgba(${s.color},${dark ? 0.07 : 0.09})`;
      ctx.fillRect(x - half, 0, half * 2, size.height);
    }
    if (s && s !== prev) { // awal sesi: garis pembatas + label
      const lx = Math.round(x - half) + 0.5;
      ctx.strokeStyle = `rgba(${s.color},${dark ? 0.55 : 0.7})`;
      ctx.setLineDash([4, 3]); ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(lx, 0); ctx.lineTo(lx, size.height); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = `rgba(${s.color},${dark ? 0.9 : 1})`;
      ctx.fillText(s.name, lx + 4, size.height - 4);
    }
    prev = s;
  }
}
const redrawSessions = () => { if (!sessRaf) sessRaf = requestAnimationFrame(drawSessions); };
chart.timeScale().subscribeVisibleLogicalRangeChange(redrawSessions);
chart.timeScale().subscribeSizeChange(redrawSessions);
document.addEventListener('dl-theme', redrawSessions);
function applySessBtn() {
  const b = $('sessBtn');
  b.classList.toggle('on', sessOn);
  b.disabled = !SESS_TF.has(state.interval);
  b.title = SESS_TF.has(state.interval)
    ? 'Pembatas sesi Tokyo / London / New York di chart, jam WIB (tombol S)'
    : 'Pembatas sesi hanya tampil di timeframe 1H ke bawah';
  redrawSessions();
}
$('sessBtn').onclick = () => { sessOn = !sessOn; store.set('dl-sess', sessOn ? '1' : '0'); applySessBtn(); };

// Jam sesi (WIB + status buka)
function sessions() {
  const wib = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());
  const now = wibMinute(Date.now() / 1000);
  const time = el('span', null, 'time'); time.append(document.createTextNode(wib.replace('.', ':')), el('small', 'WIB'));
  time.title = 'Waktu Indonesia Barat (UTC+7)';
  const track = el('div', null, 'sess-track');
  const cur = sessionAt(now);
  SESS.forEach(x => {
    const on = cur === x;
    const d = el('span', null, 'sd ' + x.cls + (on ? ' on' : ''));
    d.append(el('i'), document.createTextNode(x.short));
    const start = x.ranges[0][0], until = (start - now + 1440) % 1440;
    d.title = `${x.name} · ${x.label} WIB\n` + (on ? 'Sedang berlangsung' : `Mulai dalam ${Math.floor(until / 60)}j ${until % 60}m`);
    d.setAttribute('aria-label', `Sesi ${x.name} ${x.label} WIB${on ? ', sedang berlangsung' : ''}`);
    track.append(d);
  });
  $('sessions').replaceChildren(time, track);
}

// ===== Tab sidebar =====
function showTab(t) {
  document.querySelectorAll('.pane').forEach(p => p.classList.toggle('show', p.dataset.pane === t));
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.t === t));
  store.set('dl-tab', t);
}
document.querySelectorAll('#tabs button').forEach(b => { b.onclick = () => showTab(b.dataset.t); });
{ const t = store.get('dl-tab', 'setup'); showTab(['setup', 'level', 'data'].includes(t) ? t : 'setup'); }

// ===== Layout chart =====
const mainEl = document.querySelector('main');
function setFocus(on) { mainEl.classList.toggle('focus', on); $('panelBtn').classList.toggle('on', on); store.set('dl-focus', on ? '1' : '0'); }
function toggleFullscreen() { if (document.fullscreenElement) document.exitFullscreen(); else if ($('chartCard').requestFullscreen) $('chartCard').requestFullscreen().catch(() => {}); }
// Tinggi header berubah saat membungkus di layar sempit; sidebar sticky memakai nilainya agar tidak tertimpa header.
const hdrEl = document.querySelector('header.top');
const syncHdr = () => document.documentElement.style.setProperty('--hdr', hdrEl.offsetHeight + 'px');
new ResizeObserver(syncHdr).observe(hdrEl); syncHdr();
if (!document.fullscreenEnabled || !$('chartCard').requestFullscreen) $('fsBtn').hidden = true; // mis. iPhone Safari
$('panelBtn').onclick = () => setFocus(!mainEl.classList.contains('focus'));
$('fsBtn').onclick = toggleFullscreen;
if (store.get('dl-focus') === '1') setFocus(true);

// ===== Order simulasi: TP dan tombol limit =====
const jpost = (url, body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  .then(async r => { const j = await r.json(); if (!r.ok) throw new Error(j.error || r.status); return j; });

function markTp() { [...$('tpSeg').children].forEach(b => b.classList.toggle('on', b.dataset.v === tpChoice)); }
[...$('tpSeg').children].forEach(b => { b.onclick = () => { tpChoice = b.dataset.v; store.set('dl-tp', tpChoice); markTp(); if (lastData) updateLimitBtn(lastData); }; });
markTp();

function updateLimitBtn(d) {
  const p = d && d.plan, b = $('limitBtn');
  $('tabLevel').textContent = p && p.available ? 'Level ●' : 'Level'; // titik = ada rencana level valid
  const tp = p && p.available ? (tpChoice === '1' ? p.tp1 : p.tp2) : null;
  b.disabled = !(tp && tp.valid);
  b.textContent = 'Pasang limit entry · TP' + tpChoice;
  b.title = b.disabled ? 'Belum ada rencana level yang valid untuk simbol/timeframe ini' : `Limit ${p.dir} di ${fmt(p.entry)}, SL ${fmt(p.sl)}, TP ${fmt(tp.price)}`;
}
$('limitBtn').onclick = async () => {
  const d = lastData, p = d && d.plan; if (!p || !p.available) return;
  const t = tpChoice === '1' ? p.tp1 : p.tp2;
  try {
    const r = await jpost('/api/paper/order', { symbol: d.symbol, interval: d.interval, dir: p.dir, entry: p.entry, sl: p.sl, tp: t.price, tpName: 'TP' + tpChoice });
    toast(`Order #${r.order.id} dipasang: ${p.dir} limit ${fmt(p.entry)} · TP${tpChoice}${r.order.warnings.length ? ' | ' + r.order.warnings.join(' ') : ''}`, r.order.warnings.length ? 'w' : 'pos');
    renderPaper(r);
  } catch (e) { toast('Gagal memasang order: ' + e.message, 'neg'); }
};

// ===== Paper trading =====
let paperState = null, lastPrices = {}, paperView = store.get('dl-pview') === 'log' ? 'log' : 'active';

function cell(content, cls) {
  const td = el('td'); if (content instanceof Node) td.append(content); else td.textContent = content;
  if (cls) td.className = cls; return td;
}
// rows: array sel, atau {cells, click}
function fillTable(t, heads, rows, empty) {
  const thead = el('thead'), hr = el('tr'); heads.forEach(h => hr.append(el('th', h))); thead.append(hr);
  const tbody = el('tbody');
  rows.forEach(r => {
    const tr = el('tr'); (Array.isArray(r) ? r : r.cells).forEach((c, i) => { c.dataset.l = heads[i] || ''; tr.append(c); }); // data-l dipakai tampilan kartu di layar kecil
    if (r.click) { tr.className = 'click'; tr.title = 'Klik untuk membuka simbol & timeframe ini'; tr.onclick = r.click; }
    tbody.append(tr);
  });
  if (!rows.length) { const tr = el('tr'), td = cell(empty, 'muted'); td.colSpan = heads.length; tr.append(td); tbody.append(tr); }
  t.replaceChildren(thead, tbody);
}

// Garis level order aktif (beku sejak dibuat) untuk simbol yang sedang dibuka. Beda dari garis rencana yang bergerak.
function drawOrderLines() {
  orderLines.forEach(l => candles.removePriceLine(l)); orderLines = [];
  if (!paperState || !lastData) return;
  paperState.orders.filter(o => o.symbol === lastData.symbol && (o.status === 'pending' || o.status === 'open')).forEach(o => {
    const style = o.status === 'pending' ? 2 : 0;
    const add = (price, color, t) => orderLines.push(candles.createPriceLine({ price, color, lineStyle: style, lineWidth: 2, axisLabelVisible: true, title: `#${o.id} ${t}` }));
    add(o.entry, '#58a6ff', o.status === 'pending' ? 'LIMIT' : 'ENTRY'); add(o.sl, '#ff6b6b', 'SL'); add(o.tp, '#3ddc97', o.tpName);
  });
}

function openOrder(o) { go(o.symbol, TFS.some(t => t[0] === o.interval) ? o.interval : null); window.scrollTo({ top: 0, behavior: 'smooth' }); }

function setPaperView(v) {
  paperView = v; store.set('dl-pview', v);
  [...$('pTabs').children].forEach(b => b.classList.toggle('on', b.dataset.v === v));
  $('pActiveBox').hidden = v !== 'active'; $('pLogBox').hidden = v !== 'log';
}
[...$('pTabs').children].forEach(b => { b.onclick = () => setPaperView(b.dataset.v); });

function renderPaper(s) {
  paperState = s; if (s.prices) lastPrices = s.prices; drawOrderLines();
  const a = s.account, st = s.stats;
  [['pBal', a.startBalance], ['pLev', a.leverage], ['pRsk', a.riskPct]].forEach(([id, v]) => { if (document.activeElement !== $(id)) $(id).value = v; });
  const tile = (k, v, cls) => { const d = el('div', null, 'tile'); d.append(el('div', k, 'k'), el('div', v, 'v ' + (cls || ''))); return d; };
  $('pStats').replaceChildren(
    tile('Ekuitas', money(s.equity)), tile('Margin tersedia', money(s.available)),
    tile('PnL hari ini (target $5)', money(st.todayPnl), pc(st.todayPnl)), tile('Total PnL', money(st.totalPnl), pc(st.totalPnl)),
    tile('Trade', st.trades), tile('Win rate', st.winRate == null ? '-' : (st.winRate * 100).toFixed(0) + '%'),
    tile('Rata-rata R', st.avgR == null ? '-' : st.avgR.toFixed(2)),
  );
  const act = s.orders.filter(o => o.status === 'pending' || o.status === 'open');
  const done = s.orders.filter(o => o.status === 'closed' || o.status === 'cancelled').sort((p, q) => q.close.time - p.close.time).slice(0, 100);
  [...$('pTabs').children][0].textContent = `Order aktif (${act.length})`;
  [...$('pTabs').children][1].textContent = `Log hasil (${done.length})`;
  const badge = $('pBadge'); badge.hidden = !act.length; badge.textContent = act.length + ' order aktif'; badge.className = 'chip w';

  fillTable($('pActive'), ['#', 'Dibuat', 'Simbol', 'TF', 'Arah', 'Status', 'Entry', 'SL', 'TP', 'Harga skrg', 'Jarak', 'PnL float', 'Qty', 'Margin', ''],
    act.map(o => {
      const x = el('button', 'Batalkan', 'danger'); x.hidden = o.status !== 'pending';
      x.onclick = async ev => { ev.stopPropagation(); try { renderPaper(await jpost('/api/paper/cancel', { id: o.id })); toast(`Order #${o.id} dibatalkan`, ''); } catch (e) { toast(e.message, 'neg'); } };
      const c = cell(o.status === 'pending' ? 'Menunggu terisi' : 'Terbuka (' + when(o.fill.time) + ')', o.status === 'open' ? 'pos' : 'w');
      if (o.warnings.length) c.title = o.warnings.join('\n');
      const px = lastPrices[o.symbol], pct = v => (Math.abs(v - px) / px * 100).toFixed(2) + '%';
      const sign = o.dir === 'BUY' ? 1 : -1, float = px && o.status === 'open' ? sign * o.qty * (px - o.entry) : null;
      const dist = !px ? '-' : o.status === 'open' ? `TP ${pct(o.tp)} · SL ${pct(o.sl)}` : `ke entry ${pct(o.entry)}`;
      return {
        click: () => openOrder(o),
        cells: [cell(o.id), cell(when(o.createdAt)), cell(o.symbol), cell(TFNAME[o.interval] || o.interval), cell(o.dir, o.dir === 'BUY' ? 'pos' : 'neg'), c,
          cell(fmt(o.entry)), cell(fmt(o.sl), 'neg'), cell(`${o.tpName} ${fmt(o.tp)}`, 'pos'),
          cell(px ? fmt(px) : '-'), cell(dist), cell(float == null ? '-' : money(float), float == null ? '' : pc(float)),
          cell(o.qty.toPrecision(3)), cell(money(o.margin)), cell(x)],
      };
    }), 'Tidak ada order aktif. Pasang limit entry dari tab Level.');

  const RES = { TP: 'TP', SL: 'SL', LIQ: 'Likuidasi', CANCEL: 'Dibatalkan', EXPIRED: 'Kedaluwarsa' };
  fillTable($('pLog'), ['#', 'Terisi', 'Ditutup', 'Simbol', 'Arah', 'Entry', 'Keluar', 'Hasil', 'PnL', 'R', 'Fee'],
    done.map(o => {
      const closed = o.status === 'closed';
      return {
        click: () => openOrder(o),
        cells: [cell(o.id), cell(o.fill ? when(o.fill.time) : '-'), cell(when(o.close.time)), cell(o.symbol), cell(o.dir, o.dir === 'BUY' ? 'pos' : 'neg'),
          cell(fmt(o.entry)), cell(o.close.price != null ? fmt(o.close.price) : '-'),
          cell(RES[o.close.reason], closed ? (o.pnl > 0 ? 'pos' : 'neg') : 'muted'),
          cell(closed ? money(o.pnl) : '-', closed ? pc(o.pnl) : ''), cell(closed ? o.r.toFixed(2) : '-'), cell(o.fees != null ? money(o.fees) : '-')],
      };
    }), 'Belum ada hasil. Pasang limit entry dari tab Level.');
  setPaperView(paperView);
}
async function refreshPaper() { try { renderPaper(await (await fetch('/api/paper')).json()); } catch (e) { /* server mati sesaat */ } }
$('pSave').onclick = async () => {
  try { renderPaper(await jpost('/api/paper/account', { startBalance: +$('pBal').value, leverage: +$('pLev').value, riskPct: +$('pRsk').value })); toast('Pengaturan disimpan (berlaku untuk order berikutnya)', 'pos'); }
  catch (e) { toast('Gagal menyimpan: ' + e.message, 'neg'); }
};
$('pReset').onclick = async () => {
  if (!confirm('Hapus SEMUA order dan log paper trading? Tidak bisa dibatalkan.')) return;
  try { renderPaper(await jpost('/api/paper/reset', { confirm: true })); toast('Log direset', ''); } catch (e) { toast('Gagal: ' + e.message, 'neg'); }
};
// Panel paper bisa dilipat
function setCollapsed(c) { $('paper').classList.toggle('collapsed', c); store.set('dl-pcol', c ? '1' : '0'); }
$('pHead').onclick = () => setCollapsed(!$('paper').classList.contains('collapsed'));
setCollapsed(store.get('dl-pcol') === '1');

// ===== Pintasan keyboard =====
document.addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const tag = (e.target.tagName || '').toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA') { if (e.key === 'Escape') e.target.blur(); return; }
  const k = e.key.toLowerCase(), idx = SYMS.findIndex(s => s[0] === state.symbol);
  if (k >= '1' && k <= String(TFS.length)) go(null, TFS[+k - 1][0]);
  else if (k === 'b') $('bbmaBtn').click();
  else if (k === 's') { if (!$('sessBtn').disabled) $('sessBtn').click(); }
  else if (k === 'p') $('panelBtn').click();
  else if (k === 'f') toggleFullscreen();
  else if (k === 't') $('themeBtn').click();
  else if (k === '/') { e.preventDefault(); $('search').focus(); $('search').select(); }
  else if (k === '[' || k === ']') go(SYMS[((idx < 0 ? 0 : idx) + (k === ']' ? 1 : SYMS.length - 1)) % SYMS.length][0]);
});

// ===== Statistik pasar 24 jam (ticker Bybit) =====
let ticker = null, tickerSeq = 0;
const compact = n => {
  if (n == null || !isFinite(n)) return '-';
  const a = Math.abs(n);
  return a >= 1e9 ? (n / 1e9).toFixed(2) + 'B' : a >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : a >= 1e3 ? (n / 1e3).toFixed(1) + 'K' : n.toFixed(0);
};
async function loadTicker() {
  const sym = state.symbol, seq = ++tickerSeq;
  try {
    const r = await fetch('/api/ticker?symbol=' + sym);
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || r.status);
    if (seq !== tickerSeq || sym !== state.symbol) return;
    ticker = d;
  } catch (e) {
    if (seq !== tickerSeq) return;
    // gagal sesaat (mis. timeout Bybit): pertahankan data terakhir simbol yang sama agar bar tidak berkedip
    if (ticker && ticker.symbol === sym) return;
    ticker = null;
  }
  renderStats();
}
function renderChg() {
  const ce = $('chg');
  ce.textContent = `${ticker.chg24Pct >= 0 ? '+' : ''}${ticker.chg24Pct.toFixed(2)}% 24j`;
  ce.className = 'num ' + pc(ticker.chg24Pct);
  ce.title = 'Perubahan harga 24 jam terakhir';
}
function renderStats() {
  const box = $('stats');
  if (!ticker || ticker.symbol !== state.symbol) { box.replaceChildren(); return; }
  const t = ticker;
  const item = (k, v, cls, tip, id) => { const d = el('div'); const b = el('b', v, cls); if (id) b.id = id; d.append(el('span', k), b); if (tip) d.title = tip; return d; };
  box.replaceChildren(...[
    item('Tertinggi 24j', fmt(t.high24)),
    item('Terendah 24j', fmt(t.low24)),
    item('Volume 24j', '$' + compact(t.turnover24), '', 'Nilai transaksi 24 jam dalam USDT'),
    t.mark ? item('Mark', fmt(t.mark), '', 'Harga mark: dipakai bursa untuk PnL mengambang dan likuidasi') : null,
    t.funding != null ? item('Funding · berikutnya', '-', t.funding > 0 ? 'w' : t.funding < 0 ? 'pos' : '', 'Funding rate per periode. Positif: posisi long membayar short. Negatif: short membayar long.', 'fundCd') : null,
    t.oiValue ? item('Open interest', '$' + compact(t.oiValue), '', 'Nilai total posisi terbuka di kontrak ini') : null,
  ].filter(Boolean));
  renderChg();
  tickCountdown();
}
function tickCountdown() {
  const e = $('fundCd');
  if (!e || !ticker || ticker.funding == null) return;
  const rate = (ticker.funding * 100).toFixed(4) + '%';
  if (!ticker.nextFunding) { e.textContent = rate; return; }
  const ms = Math.max(0, ticker.nextFunding - Date.now());
  const h = Math.floor(ms / 3600e3), m = Math.floor(ms % 3600e3 / 60e3), sec = Math.floor(ms % 60e3 / 1000);
  e.textContent = `${rate} · ${pad2(h)}:${pad2(m)}:${pad2(sec)}`;
}

// ===== Panel auto-trader (bot paper portofolio, hanya baca) =====
let botState = null;
async function loadBot() {
  try {
    const r = await fetch('/api/bot');
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || r.status);
    botState = d; renderBot();
  } catch (e) { $('bMeta').textContent = 'Gagal memuat status bot: ' + e.message; }
}
function drawBotLines() {
  botLines.forEach(l => candles.removePriceLine(l)); botLines = [];
  if (!botState || !botState.positions || !lastData) return;
  const p = botState.positions.find(x => x.symbol === lastData.symbol);
  if (!p) return;
  botLines.push(candles.createPriceLine({ price: p.entry, color: '#3b82f6', lineWidth: 2, lineStyle: 0, axisLabelVisible: true, title: 'BOT ENTRY' }));
  botLines.push(candles.createPriceLine({ price: p.stop, color: '#f0b90b', lineWidth: 2, lineStyle: 2, axisLabelVisible: true, title: 'BOT STOP' }));
}
function renderBot() {
  const b = botState, badge = $('bBadge');
  const tile = (k, v, cls, tip) => { const d = el('div', null, 'tile'); d.append(el('div', k, 'k'), el('div', v, 'v ' + (cls || ''))); if (tip) d.title = tip; return d; };
  if (!b.available) {
    badge.textContent = 'belum ada data'; badge.className = 'chip';
    $('bMeta').textContent = 'Jalankan npm run bot:paper:portfolio untuk mulai.';
    $('bStats').replaceChildren();
    fillTable($('bPos'), ['Simbol'], [], 'Belum ada posisi.');
    fillTable($('bTrades'), ['Ditutup'], [], 'Belum ada trade.');
    drawBotLines(); return;
  }
  const status = b.halted ? ['HALT', 'neg', b.halted] : b.pauseUntil ? ['jeda', 'w', 'Jeda sampai ' + when(b.pauseUntil)] : b.running ? ['berjalan', 'pos', 'Bot memperbarui state dalam beberapa menit terakhir'] : ['tidak berjalan', 'neg', 'State bot tidak diperbarui. Jalankan npm run bot:paper:portfolio'];
  badge.replaceChildren(el('span', null, 'dot ' + (status[1] === 'pos' ? 'ok' : 'bad')), document.createTextNode(status[0]));
  badge.className = 'chip ' + status[1]; badge.title = status[2];
  $('bMeta').textContent = `${b.strategy} · ${b.symbols} koin · candle terakhir diproses ${b.lastBar ? when(b.lastBar) : '-'}`;
  const ret = (b.equity / b.initialCapital - 1) * 100;
  const upnl = b.positions.reduce((a, p) => a + (p.upnl || 0), 0);
  const rg = b.regime;
  const rgText = !rg ? 'tidak aktif' : rg.error ? 'gagal dimuat' : rg.ok ? `${rg.symbol.replace('USDT', '')} NAIK` : `${rg.symbol.replace('USDT', '')} TURUN`;
  const rgTip = rg && rg.close ? `Close harian ${fmt(rg.close)} vs EMA${rg.ema} ${fmt(rg.ema != null && typeof rg.ema === 'number' ? rg.ema : null)}. Entry baru hanya saat NAIK.` : 'Filter regime';
  $('bStats').replaceChildren(
    tile('Equity bot', money(b.equity), '', `Modal awal ${money(b.initialCapital)} + PnL realisasi`),
    tile('Return', `${ret >= 0 ? '+' : ''}${ret.toFixed(2)}%`, pc(ret)),
    tile('PnL mengambang', money(upnl), pc(upnl)),
    tile('Posisi', `${b.positions.length}/${b.maxPositions}`),
    tile('Tier · risiko', `T${b.tier} · ${b.riskPct.toFixed(2)}%`, '', `Leverage maks ${b.maxLeverage}x. Tier berikut di equity ${b.nextTierAt ? money(b.nextTierAt) : '-'}`),
    tile('Filter regime', rgText, rg && rg.ok ? 'pos' : 'neg', rgTip),
    tile('Trade', `${b.tradeCount} · ${b.wins} menang`),
  );
  fillTable($('bPos'), ['Simbol', 'Arah', 'Entry', 'Stop', 'Harga', 'PnL', 'R', 'Lev', 'Sejak'],
    b.positions.map(p => ({
      click: () => { go(p.symbol, '240'); window.scrollTo({ top: 0, behavior: 'smooth' }); },
      cells: [cell(p.symbol.replace('USDT', '')), cell(p.dir > 0 ? 'LONG' : 'SHORT', p.dir > 0 ? 'pos' : 'neg'), cell(fmt(p.entry)), cell(fmt(p.stop), 'w'),
        cell(p.price == null ? '-' : fmt(p.price)), cell(p.upnl == null ? '-' : money(p.upnl), p.upnl == null ? '' : pc(p.upnl)),
        cell(p.r == null ? '-' : p.r.toFixed(2)), cell(p.lev + 'x'), cell(when(p.openedAt))],
    })), 'Belum ada posisi terbuka.');
  fillTable($('bTrades'), ['Ditutup', 'Simbol', 'Alasan', 'PnL', 'R'],
    b.trades.map(t => ({
      click: () => { go(t.symbol || t.sym, '240'); window.scrollTo({ top: 0, behavior: 'smooth' }); },
      cells: [cell(when(t.closedAt)), cell(String(t.symbol || t.sym).replace('USDT', '')), cell(t.reason || t.why || '-'),
        cell(money(t.pnl), pc(t.pnl)), cell(t.R != null ? t.R.toFixed(2) : '-')],
    })), 'Belum ada trade tertutup.');
  drawBotLines();
}
function setBotCollapsed(c) { $('bot').classList.toggle('collapsed', c); store.set('dl-bcol', c ? '1' : '0'); }
$('bHead').onclick = () => setBotCollapsed(!$('bot').classList.contains('collapsed'));
setBotCollapsed(store.get('dl-bcol') === '1');

// ===== Mulai =====
$('search').value = SYMS.some(s => s[0] === state.symbol) ? '' : state.symbol;
markSymbols(); markTfs(); sessions(); load(true); refreshPaper(); loadTicker(); loadBot();
setInterval(() => load(false), 10000); setInterval(sessions, 30000); setInterval(refreshPaper, 5000);
setInterval(loadTicker, 5000); setInterval(tickCountdown, 1000); setInterval(loadBot, 15000);

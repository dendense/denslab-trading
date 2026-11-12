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
const candles = chart.addCandlestickSeries({ upColor: '#2ebd85', downColor: '#f6465d', borderVisible: false, wickUpColor: '#2ebd85', wickDownColor: '#f6465d' });
const line = (color, w = 1) => chart.addLineSeries({ color, lineWidth: w, priceLineVisible: false, lastValueVisible: false });
const sEma20 = line('#58a6ff'), sEma50 = line('#e3b341'), sEma200 = line('#bc8cff', 2), sVwap = line('#f778ba');
const bb = (color, w = 1, style = 0) => chart.addLineSeries({ color, lineWidth: w, lineStyle: style, priceLineVisible: false, lastValueVisible: false, visible: false });
const bbS = {
  top: bb('#6e7681', 1, 2), mid: bb('#8b949e', 1, 0), low: bb('#6e7681', 1, 2),
  hi5: bb('#ffb74d', 1), hi10: bb('#ff8a65', 2), lo5: bb('#4dd0e1', 1), lo10: bb('#26a69a', 2),
};
let levelLines = [], planLines = [], orderLines = [];

function applyTheme(t) {
  const c = THEME[t];
  document.documentElement.dataset.theme = t;
  chart.applyOptions({
    layout: { background: { color: c.bg }, textColor: c.text },
    grid: { vertLines: { color: c.grid }, horzLines: { color: c.grid } },
    timeScale: { borderColor: c.border }, rightPriceScale: { borderColor: c.border },
  });
  candles.applyOptions({ upColor: c.up, downColor: c.down, wickUpColor: c.up, wickDownColor: c.down });
  $('themeBtn').textContent = t === 'dark' ? 'Tema: gelap' : 'Tema: terang';
  store.set('dl-theme', t);
}
$('themeBtn').onclick = () => applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
applyTheme(store.get('dl-theme') === 'light' ? 'light' : 'dark');

// Legenda OHLC mengikuti crosshair.
function showLegend(c) {
  const box = $('legend');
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
  renderBBMA(d); applyBBMA(); renderPlan(d); drawOrderLines();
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
  const ce = $('chg'); ce.textContent = `${chgPct >= 0 ? '+' : ''}${chgPct.toFixed(2)}% hari ini`; ce.className = 'num ' + pc(chgPct);
  if (!$('legend').childElementCount) showLegend(d.candles[d.candles.length - 1]);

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

// Jam sesi (WIB + status buka)
function minsIn(tz) {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false, weekday: 'short' }).formatToParts(new Date());
  const g = t => p.find(x => x.type === t).value;
  return { m: (+g('hour') % 24) * 60 + +g('minute'), wd: g('weekday') };
}
function sessions() {
  const def = [['Asia', 'Asia/Tokyo', 9 * 60, 15 * 60], ['London', 'Europe/London', 8 * 60, 16 * 60 + 30], ['New York', 'America/New_York', 9 * 60 + 30, 16 * 60]];
  const wib = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());
  const pill = (label, open, tip) => { const s = el('span', null, 'pill' + (open ? ' open' : '')); s.append(el('i'), document.createTextNode(label)); if (tip) s.title = tip; return s; };
  $('sessions').replaceChildren(pill('WIB ' + wib, false, 'Waktu Indonesia Barat'),
    ...def.map(([name, tz, o, c]) => { const { m, wd } = minsIn(tz); const open = wd !== 'Sat' && wd !== 'Sun' && m >= o && m < c; return pill(name + (open ? ' buka' : ' tutup'), open, 'Jam bursa lokal'); }));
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
  else if (k === 'p') $('panelBtn').click();
  else if (k === 'f') toggleFullscreen();
  else if (k === 't') $('themeBtn').click();
  else if (k === '/') { e.preventDefault(); $('search').focus(); $('search').select(); }
  else if (k === '[' || k === ']') go(SYMS[((idx < 0 ? 0 : idx) + (k === ']' ? 1 : SYMS.length - 1)) % SYMS.length][0]);
});

// ===== Mulai =====
$('search').value = SYMS.some(s => s[0] === state.symbol) ? '' : state.symbol;
markSymbols(); markTfs(); sessions(); load(true); refreshPaper();
setInterval(() => load(false), 10000); setInterval(sessions, 30000); setInterval(refreshPaper, 5000);

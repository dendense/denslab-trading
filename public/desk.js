'use strict';
// Meja analisa Denslab: chart + gambar agent (plan, zona, panah, alert) + chat agent + dock.
const $ = id => document.getElementById(id);
const store = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v == null ? d : v; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* abaikan */ } },
};
function el(tag, text, cls) { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; }
function toast(text, kind) {
  const t = el('div', text, 'toast ' + (kind || ''));
  $('toasts').append(t);
  setTimeout(() => t.remove(), kind === 'neg' || kind === 'w' ? 8000 : 4000);
}
const fmt = n => {
  if (n == null || !Number.isFinite(+n)) return '-';
  const mag = Math.floor(Math.log10(Math.abs(n) || 1)) + 1;
  return Number(n).toLocaleString('en-US', { maximumFractionDigits: Math.min(8, Math.max(2, 6 - mag)), minimumFractionDigits: Math.abs(n) >= 1000 ? 2 : 0 });
};
const pad2 = n => String(n).padStart(2, '0');
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const wibDate = t => new Date((t + 7 * 3600) * 1000);
const when = ms => { if (!ms) return '-'; const d = wibDate(Math.floor(ms / 1000)); return `${pad2(d.getUTCDate())} ${MON[d.getUTCMonth()]} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`; };
async function api(url, opts) {
  const res = await fetch(url, opts);
  const j = await res.json().catch(() => ({}));
  if (!res.ok || j.error) throw new Error(j.error || 'HTTP ' + res.status);
  return j;
}
const post = (url, body) => api(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

const TFS = [['1', 'M1'], ['3', 'M3'], ['5', 'M5'], ['15', 'M15'], ['30', 'M30'], ['60', 'H1'], ['240', 'H4'], ['D', 'D1']];
const TF_SEC = { 1: 60, 3: 180, 5: 300, 15: 900, 30: 1800, 60: 3600, 240: 14400, D: 86400, W: 604800 };
const TF_NAME = Object.fromEntries(TFS);
const srcOf = sym => (/^[A-Z0-9]{2,20}(USDT|USDC|PERP)$/.test(sym) ? 'bybit' : 'mt5');

// ===== State tab chart =====
let tabs = [], active = 0;
try { tabs = JSON.parse(store.get('desk-tabs', '[]')) || []; active = +store.get('desk-active', '0') || 0; } catch (e) { tabs = []; }
if (!tabs.length) tabs = [{ symbol: 'XAUUSDm', interval: '60' }, { symbol: 'USTECm', interval: '60' }, { symbol: 'BTCUSDT', interval: '60' }];
if (active >= tabs.length) active = 0;
const cur = () => tabs[active];
const saveTabs = () => { store.set('desk-tabs', JSON.stringify(tabs)); store.set('desk-active', String(active)); };

// ===== Chart =====
const THEME = {
  dark: { bg: '#14171d', text: '#8a93a3', grid: '#1b1f27', border: '#262b36', up: '#2ebd85', down: '#f6465d' },
  light: { bg: '#ffffff', text: '#667085', grid: '#eef0f4', border: '#e2e6ed', up: '#0e9f6e', down: '#e0314a' },
};
const COL = { sl: '#f6465d', tp: '#22d3ee', zone: '#f0a63b', inval: '#f0a63b', alert: '#f0b90b', prop: '#3b82f6', line: '#c9d1d9', buy: '#2ebd85', sell: '#ff8a4c' };
const chart = LightweightCharts.createChart($('chart'), {
  layout: { background: { color: THEME.dark.bg }, textColor: THEME.dark.text },
  grid: { vertLines: { color: THEME.dark.grid }, horzLines: { color: THEME.dark.grid } },
  timeScale: { timeVisible: true, secondsVisible: false, borderColor: THEME.dark.border, rightOffset: 12 },
  rightPriceScale: { borderColor: THEME.dark.border },
  crosshair: { mode: LightweightCharts.CrosshairMode.Normal },
  autoSize: true,
  localization: {
    locale: 'id-ID',
    timeFormatter: t => { const d = wibDate(t); return `${pad2(d.getUTCDate())} ${MON[d.getUTCMonth()]} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())} WIB`; },
  },
});
chart.applyOptions({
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
const volume = chart.addHistogramSeries({ priceFormat: { type: 'volume' }, priceScaleId: 'vol', lastValueVisible: false, priceLineVisible: false });
chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.85, bottom: 0 } });
const line = (color, w = 1) => chart.addLineSeries({ color, lineWidth: w, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
// EMA chart: hanya 50/100/200, masing-masing bisa dimatikan. Status disimpan per EMA.
const EMA = [['ema50', '50', '#e3b341', 1], ['ema100', '100', '#58a6ff', 1], ['ema200', '200', '#bc8cff', 2]];
const emas = EMA.map(([, , c, w]) => line(c, w));
// Bar kosong (whitespace) setelah candle terakhir supaya sumbu waktu juga menampilkan jam ke depan.
// Disimpan di seri terpisah: seri candle tetap berakhir di bar terakhir. Langkahnya sama dengan
// ekstrapolasi timeX/xTime (durasi TF), jadi posisi gambar di masa depan tidak bergeser.
const FUTURE_BARS = 120;
const future = chart.addLineSeries({ priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
function setFuture(last, tf) {
  if (!last) { future.setData([]); return; }
  future.setData(Array.from({ length: FUTURE_BARS }, (_, i) => ({ time: last.time + (i + 1) * tf })));
}
const emaOn = (() => {
  const all = store.get('desk-ema', '1') !== '0'; // nilai lama: satu tombol untuk semua EMA
  try { const j = JSON.parse(store.get('desk-ema2', 'null')); if (j) return EMA.map(([k]) => j[k] !== false); } catch (e) { /* abaikan */ }
  return EMA.map(() => all);
})();

let data = null, deskData = null, priceLines = [];
function applyTheme(t) {
  const c = THEME[t];
  document.documentElement.dataset.theme = t;
  chart.applyOptions({ layout: { background: { color: c.bg }, textColor: c.text }, grid: { vertLines: { color: c.grid }, horzLines: { color: c.grid } }, timeScale: { borderColor: c.border }, rightPriceScale: { borderColor: c.border } });
  candles.applyOptions({ upColor: c.up, downColor: c.down, wickUpColor: c.up, wickDownColor: c.down });
  store.set('dl-theme', t);
  drawOverlay();
}
$('themeBtn').onclick = () => applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');

function showLegend(c) {
  const lg = $('legend');
  if (!c) { lg.textContent = ''; return; }
  const chg = c.close - c.open;
  lg.innerHTML = '';
  lg.append(el('b', `${cur().symbol} · ${TF_NAME[cur().interval] || cur().interval}  `));
  for (const [k, v] of [['O', c.open], ['H', c.high], ['L', c.low], ['C', c.close]]) { lg.append(el('span', k + ' ', 'muted')); lg.append(el('span', fmt(v) + '  ')); }
  lg.append(el('span', `${chg >= 0 ? '+' : ''}${fmt(chg)} (${(chg / c.open * 100).toFixed(2)}%)`, chg >= 0 ? 'pos' : 'neg'));
}
chart.subscribeCrosshairMove(p => {
  if (!data) return;
  const c = p && p.time ? data.candles.find(x => x.time === p.time) : null;
  showLegend(c || data.candles[data.candles.length - 1]);
});

function chartMsg(text) { const m = $('chartMsg'); m.textContent = text || ''; m.classList.toggle('show', !!text); }

// ===== Data chart + history =====
// /api/analysis mengirim 500 candle terbaru. Saat chart digeser mendekati ujung kiri, 1000 candle sebelumnya
// dimuat lewat /api/candles. History disimpan di data.candles dan disambung setiap refresh (per simbol+TF).
// EMA dihitung di browser atas seluruh candle supaya garisnya menyambung sampai area history.
const HIST_MAX = 20000;
let hist = { key: '', done: false, busy: false };
const histKey = t => `${t.symbol}|${t.interval}`;
function emaLine(cs, period) {
  const out = [];
  if (cs.length < period) return out;
  const k = 2 / (period + 1);
  let prev = 0;
  for (let i = 0; i < period; i++) prev += cs[i].close;
  prev /= period; out.push({ time: cs[period - 1].time, value: prev });
  for (let i = period; i < cs.length; i++) { prev = cs[i].close * k + prev * (1 - k); out.push({ time: cs[i].time, value: prev }); }
  return out;
}
function setCandles(all) {
  candles.setData(all);
  volume.setData(all.map(c => ({ time: c.time, value: c.volume, color: c.close >= c.open ? 'rgba(46,189,133,.35)' : 'rgba(246,70,93,.35)' })));
  EMA.forEach(([, label], i) => { emas[i].setData(emaLine(all, Number(label))); emas[i].applyOptions({ visible: emaOn[i] }); });
}
async function loadOlder() {
  const t = cur(), key = histKey(t);
  if (!data || data.key !== key || hist.key !== key || hist.busy || hist.done || data.candles.length >= HIST_MAX) return;
  hist.busy = true;
  try {
    const isMt5 = srcOf(t.symbol) === 'mt5';
    const r = await api(`/api/candles?symbol=${encodeURIComponent(t.symbol)}&interval=${t.interval}&before=${data.candles[0].time}${isMt5 ? '&source=mt5' : ''}`);
    if (!data || data.key !== key) return;
    const older = r.candles.filter(c => c.time < data.candles[0].time);
    if (!older.length) { hist.done = true; toast('Tidak ada data candle yang lebih lama', 'w'); return; }
    data = { ...data, candles: older.concat(data.candles) };
    setCandles(data.candles); renderLines();
  } catch (e) { toast('Gagal memuat history: ' + e.message, 'w'); }
  finally { hist.busy = false; }
}
chart.timeScale().subscribeVisibleLogicalRangeChange(r => { if (r && r.from < 30) loadOlder(); });

let loadSeq = 0;
async function loadChart(fit) {
  const t = cur(), seq = ++loadSeq, isMt5 = srcOf(t.symbol) === 'mt5', key = histKey(t);
  if (fit) { paintFvgBtns(); loadFvg(); } // simbol/TF berganti: muat ulang FVG
  if (hist.key !== key) hist = { key, done: false, busy: false };
  if (isMt5 && !mt5State.connected) {
    data = null; candles.setData([]); volume.setData([]); emas.forEach(s => s.setData([])); setFuture(null);
    chartMsg(`${t.symbol} adalah simbol MT5. ${mt5State.error || 'MT5 tidak terhubung'}.`);
    renderLines(); return;
  }
  try {
    const d = await api(`/api/analysis?symbol=${encodeURIComponent(t.symbol)}&interval=${t.interval}${isMt5 ? '&source=mt5' : ''}`);
    if (seq !== loadSeq) return;
    // Sambung dengan candle lama yang sudah dimuat (termasuk bar yang bergeser keluar dari jendela 500).
    const prev = data && data.key === key ? data.candles.filter(c => c.time < d.candles[0].time) : [];
    data = { ...d, key, candles: prev.concat(d.candles) }; chartMsg('');
    const all = data.candles;
    setCandles(all);
    setFuture(all[all.length - 1], TF_SEC[t.interval] || 3600);
    if (fit) chart.timeScale().setVisibleLogicalRange({ from: all.length - 150, to: all.length + 30 });
    const last = all[all.length - 1];
    showLegend(last);
    const p = $('symPrice'); p.textContent = fmt(last.close);
    const dayStart = Math.floor(last.time / 86400) * 86400;
    const open = (all.find(c => c.time >= dayStart) || all[0]).open;
    const chg = (last.close - open) / open * 100;
    $('symChg').textContent = `${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%`; $('symChg').className = 'num ' + (chg >= 0 ? 'pos' : 'neg');
    if (!isMt5) $('stBybit').className = 'live ok';
    renderLines();
  } catch (e) {
    if (!isMt5) $('stBybit').className = 'live bad';
    if (seq === loadSeq) chartMsg('Gagal memuat data: ' + e.message);
  }
}

// ===== Gambar: garis harga (axis label) + overlay canvas (zona, panah, label) =====
const symItems = (arr, f) => (arr || []).filter(x => x.symbol === cur().symbol && (!f || f(x)));
function renderLines() {
  priceLines.forEach(l => candles.removePriceLine(l)); priceLines = [];
  if (!deskData || !data) { drawOverlay(); return; }
  const add = (price, color, title, style = 0, width = 1) => priceLines.push(candles.createPriceLine({ price, color, title, lineStyle: style, lineWidth: width, axisLabelVisible: true }));
  for (const p of symItems(deskData.plans, x => x.status === 'active' || x.status === 'triggered')) {
    const tag = `Plan #${p.id}`;
    add(p.entryFrom, COL.zone, `${tag} ${p.side} zone`, 2);
    if (p.entryTo !== p.entryFrom) add(p.entryTo, COL.zone, '', 2);
    add(p.sl, COL.sl, `${tag} SL`, 0, 2);
    add(p.tp1, COL.tp, `${tag} TP${p.tp2 ? '1' : ''}`, 0, 2);
    if (p.tp2) add(p.tp2, COL.tp, `${tag} TP2`, 2);
    if (p.invalidation) add(p.invalidation, COL.inval, `${tag} ${p.invalidationNote || 'invalid'}`.slice(0, 48), 0, 2);
  }
  if (!drawHidden) for (const d of symItems(deskData.drawings, x => x.kind === 'hline')) add(d.price, d.color || COL.line, d.text, d.dashed ? 2 : 0);
  for (const a of symItems(deskData.alerts, x => x.status === 'active')) add(a.price, COL.alert, `Alert ${a.cond === 'above' ? '↑' : '↓'} ${a.note || ''}`.slice(0, 48), 1);
  for (const p of symItems(deskData.proposals, x => x.status === 'pending')) {
    if (p.price) add(p.price, COL.prop, `Proposal #${p.id} ${p.side}`, 2);
  }
  for (const t of liveTrades()) {
    const col = t.buy ? COL.buy : COL.sell, style = t.pending ? 2 : 0, tag = `${t.pending ? 'Order' : ''} #${t.id}`.trim();
    const pl = t.profit == null ? '' : ` ${t.profit >= 0 ? '+' : ''}${fmt(t.profit)}`;
    if (t.entry) add(t.entry, col, `${tag} ${t.side} ${t.volume ?? ''}${pl}${!t.pending && !t.sl ? ' · tanpa SL' : ''}`.replace(/\s+/g, ' '), style, 2);
    if (t.sl) add(t.sl, COL.sl, `SL ${tag}`, style, 1);
    if (t.tp) add(t.tp, COL.tp, `TP ${tag}`, style, 1);
  }
  drawOverlay();
}

// Posisi terbuka + order pending MT5 di simbol chart aktif (dari poll /api/mt5/account).
// Nama field MCP MT5: position_id/order_id, action|type, price_open, stop_loss, take_profit, profit.
function liveTrades() {
  if (!acct || srcOf(cur().symbol) !== 'mt5') return [];
  const pick = (x, ks) => { for (const k of ks) if (x[k] != null && x[k] !== '') return x[k]; return null; };
  const num = v => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : null; };
  return [...(acct.positions || []).map(x => [false, x]), ...(acct.orders || []).map(x => [true, x])]
    .filter(([, x]) => x.symbol === cur().symbol)
    .map(([pending, x]) => {
      const side = String(pick(x, ['action', 'type']) || '').toUpperCase().replace(/^(POSITION|ORDER)_TYPE_/, '').replace(/_/g, ' ');
      return {
        pending, side, buy: /BUY/.test(side), id: pick(x, pending ? ['order_id', 'ticket'] : ['position_id', 'ticket']),
        volume: pick(x, ['volume', 'volume_current', 'volume_initial']), profit: pending ? null : (Number.isFinite(+x.profit) ? +x.profit : null),
        entry: num(pick(x, pending ? ['price_order', 'price_open', 'price'] : ['price_open', 'price'])),
        sl: num(pick(x, ['stop_loss', 'sl'])), tp: num(pick(x, ['take_profit', 'tp'])),
      };
    });
}

// Waktu bebas → koordinat x: interpolasi antar bar, dan ekstrapolasi ke masa depan memakai durasi timeframe.
function timeX(t) {
  if (!data || !data.candles.length) return null;
  const c = data.candles, ts = chart.timeScale(), n = c.length;
  let logical;
  if (t >= c[n - 1].time) logical = n - 1 + (t - c[n - 1].time) / (TF_SEC[cur().interval] || 3600);
  else if (t < c[0].time) return null;
  else {
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (c[mid].time <= t) lo = mid; else hi = mid; }
    logical = lo + (t - c[lo].time) / ((c[hi].time - c[lo].time) || 1);
  }
  // logicalToCoordinate v4.1 mengembalikan 0 untuk indeks pecahan: interpolasi dari dua indeks bulat.
  const f = Math.floor(logical), x0 = ts.logicalToCoordinate(f);
  if (x0 == null || logical === f) return x0;
  const x1 = ts.logicalToCoordinate(f + 1);
  return x1 == null ? x0 : x0 + (logical - f) * (x1 - x0);
}
const hexA = (hex, a) => { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; };

// ===== Gambar di overlay =====
const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.382, 1.618];
const FIB_KEY = new Set([0.5, 0.618, 1.618]); // level yang diwarnai merah
const DEF_COLOR = { zone: COL.zone, trend: '#58a6ff', rect: '#58a6ff', fib: '#f0a63b', vline: '#8a93a3', hline: COL.line, label: '#58a6ff', measure: '#58a6ff' };
const FONT = '11px -apple-system,BlinkMacSystemFont,sans-serif', FONT_B = '600 11px -apple-system,BlinkMacSystemFont,sans-serif';
let drawHidden = store.get('desk-hide-draw') === '1';

// x layar → waktu unix. Di dalam data dibulatkan ke bar terdekat; di luar data diekstrapolasi dengan durasi TF.
function xTime(x) {
  if (!data || !data.candles.length) return null;
  const lg = chart.timeScale().coordinateToLogical(x);
  if (lg == null) return null;
  const c = data.candles, n = c.length, tf = TF_SEC[cur().interval] || 3600, i = Math.round(lg);
  if (i < 0) return c[0].time + i * tf;
  if (i > n - 1) return c[n - 1].time + (i - (n - 1)) * tf;
  return c[i].time;
}
const roundPrice = p => Number(Number(p).toPrecision(7));

// Gambar satu bentuk. hl = disorot (hover penghapus / preview).
function drawShape(ctx, d, W, H, hl) {
  const y = p => candles.priceToCoordinate(p);
  const color = d.color || DEF_COLOR[d.kind] || '#58a6ff';
  ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = hl ? 2.5 : 1.5;
  ctx.setLineDash(d.dashed ? [5, 4] : []); ctx.font = FONT; ctx.textBaseline = 'bottom';
  const k = d.kind;
  if (k === 'hline') {
    // Garis tersimpan sudah digambar sebagai price line (ada label di sumbu); overlay hanya untuk preview/sorotan.
    if (!hl) return;
    const py = y(d.price); if (py == null) return;
    ctx.beginPath(); ctx.moveTo(0, py); ctx.lineTo(W, py); ctx.stroke();
  } else if (k === 'vline') {
    const x = timeX(d.time); if (x == null) return;
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
    if (d.text) { ctx.textBaseline = 'top'; ctx.fillText(d.text, x + 6, 8); }
  } else if (k === 'zone') {
    const a = y(d.price), b = y(d.price2); if (a == null || b == null) return;
    ctx.fillStyle = hexA(color, hl ? 0.2 : 0.1); ctx.fillRect(0, Math.min(a, b), W, Math.abs(a - b) || 1);
    if (d.text) { ctx.fillStyle = color; ctx.fillText(d.text, 8, Math.min(a, b) - 2); }
  } else if (k === 'trend') {
    const x1 = timeX(d.time), x2 = timeX(d.time2), y1 = y(d.price), y2 = y(d.price2);
    if ([x1, x2, y1, y2].some(v => v == null)) return;
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); ctx.setLineDash([]);
    if (d.arrow) {
      const ang = Math.atan2(y2 - y1, x2 - x1), L = 10;
      ctx.beginPath(); ctx.moveTo(x2, y2); ctx.lineTo(x2 - L * Math.cos(ang - 0.45), y2 - L * Math.sin(ang - 0.45));
      ctx.moveTo(x2, y2); ctx.lineTo(x2 - L * Math.cos(ang + 0.45), y2 - L * Math.sin(ang + 0.45)); ctx.stroke();
    }
    if (hl) for (const [px, py] of [[x1, y1], [x2, y2]]) { ctx.beginPath(); ctx.arc(px, py, 3.5, 0, 7); ctx.fill(); }
    if (d.text) { const tw = ctx.measureText(d.text).width; ctx.fillText(d.text, Math.max(4, Math.min(x1 + 6, W - tw - 4)), y1 - 6); }
  } else if (k === 'rect') {
    const x1 = timeX(d.time), x2 = timeX(d.time2), y1 = y(d.price), y2 = y(d.price2);
    if ([x1, x2, y1, y2].some(v => v == null)) return;
    const L = Math.min(x1, x2), T = Math.min(y1, y2), w = Math.abs(x2 - x1), h = Math.abs(y2 - y1);
    ctx.fillStyle = hexA(color, hl ? 0.22 : 0.12); ctx.fillRect(L, T, w, h);
    ctx.strokeRect(L, T, w, h);
    if (d.text) { ctx.fillStyle = color; ctx.textBaseline = 'top'; ctx.fillText(d.text, L + 6, T + 4); }
  } else if (k === 'fib') {
    // Gaya polos: garis tipis tanpa arsiran, label level di kanan garis. 0.5, 0.618 dan 1.618 merah.
    const x1 = timeX(d.time), x2 = timeX(d.time2); if (x1 == null || x2 == null) return;
    ctx.font = FONT; ctx.textBaseline = 'middle'; ctx.setLineDash([]); ctx.lineWidth = hl ? 2 : 1;
    const lw = ctx.measureText('1.618').width + 12;
    const L = Math.min(x1, x2), R = Math.min(Math.max(x1, x2, L + 120), W - lw);
    const neutral = document.documentElement.dataset.theme === 'light' ? '#3b4250' : '#d9dde3';
    let top = Infinity;
    for (const lv of FIB_LEVELS) {
      const py = y(d.price2 + (d.price - d.price2) * lv); if (py == null) continue;
      const ly = Math.round(py) + 0.5, col = FIB_KEY.has(lv) ? COL.sl : neutral;
      top = Math.min(top, ly);
      ctx.strokeStyle = col; ctx.beginPath(); ctx.moveTo(L, ly); ctx.lineTo(R, ly); ctx.stroke();
      ctx.fillStyle = col; ctx.fillText(String(lv), R + 8, ly);
    }
    if (d.text && top < Infinity) { ctx.fillStyle = neutral; ctx.textBaseline = 'bottom'; ctx.fillText(d.text, L + 4, top - 4); }
  } else if (k === 'label') {
    const x = timeX(d.time), py = y(d.price); if (x == null || py == null) return;
    ctx.font = FONT_B; const s = d.text || '•', tw = ctx.measureText(s).width;
    if (hl) { ctx.fillStyle = hexA(color, 0.18); ctx.fillRect(x - tw / 2 - 4, py - 18, tw + 8, 16); ctx.fillStyle = color; }
    ctx.fillText(s, x - tw / 2, py - 4);
  } else if (k === 'measure') {
    const x1 = timeX(d.time), x2 = timeX(d.time2), y1 = y(d.price), y2 = y(d.price2);
    if ([x1, x2, y1, y2].some(v => v == null)) return;
    const up = d.price2 >= d.price, col = up ? '#2ebd85' : '#f6465d';
    ctx.fillStyle = hexA(col, 0.16); ctx.fillRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
    ctx.strokeStyle = col; ctx.setLineDash([4, 3]); ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); ctx.setLineDash([]);
    const diff = d.price2 - d.price, pct = diff / d.price * 100, bars = Math.round((d.time2 - d.time) / (TF_SEC[cur().interval] || 3600));
    const s = `${diff >= 0 ? '+' : ''}${fmt(diff)} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%) · ${bars} bar`;
    ctx.font = FONT_B; const tw = ctx.measureText(s).width, bx = Math.min(Math.max(4, (x1 + x2) / 2 - tw / 2 - 6), W - tw - 16), by = Math.min(y1, y2) - 26;
    ctx.fillStyle = col; ctx.fillRect(bx, Math.max(2, by), tw + 12, 20);
    ctx.fillStyle = '#0d0f13'; ctx.textBaseline = 'middle'; ctx.fillText(s, bx + 6, Math.max(2, by) + 10);
  }
  ctx.setLineDash([]);
}

// ===== Box sesi pasar (WIB = UTC+7) =====
// Batas dalam detik sejak 00:00 UTC. NY melewati tengah malam WIB tetapi masih di hari UTC yang sama.
// Box membentang dari bar pertama sampai bar terakhir sesi, tinggi = high/low sesi itu. Hanya TF ≤ 1 jam.
const SESSIONS = [
  { name: 'Asia', from: 0, to: 7 * 3600, color: '#f472b6' },               // 07:00–13:59 WIB
  { name: 'London', from: 7 * 3600, to: 13.5 * 3600, color: '#38bdf8' },  // 14:00–20:29 WIB
  { name: 'NY', from: 13.5 * 3600, to: 20 * 3600, color: '#facc15' },     // 20:30–03:00 WIB
];
let sessOn = store.get('desk-sess', '1') !== '0';
function drawSessions(ctx, W) {
  const tf = TF_SEC[cur().interval] || 3600, c = data.candles, n = c.length, ts = chart.timeScale();
  const r = ts.getVisibleLogicalRange();
  if (!sessOn || tf > 3600 || !n || !r) return;
  const i0 = Math.max(0, Math.floor(r.from)), i1 = Math.min(n - 1, Math.ceil(r.to));
  if (i0 > i1) return;
  // logicalToCoordinate v4.1 mengembalikan 0 untuk indeks pecahan: hitung linear dari dua indeks bulat.
  const base = ts.logicalToCoordinate(i0), sp = ts.logicalToCoordinate(i0 + 1) - base;
  if (base == null || !(sp > 0)) return;
  const lx = l => base + (l - i0) * sp;
  let j = i0;
  const dayStart = Math.floor(c[i0].time / 86400) * 86400;
  while (j > 0 && c[j - 1].time >= dayStart) j--; // mulai dari awal hari UTC agar sesi yang terpotong tetap utuh
  ctx.font = FONT; ctx.textBaseline = 'bottom'; ctx.lineWidth = 1; ctx.setLineDash([]);
  for (let day = Math.floor(c[j].time / 86400) * 86400; day <= c[i1].time; day += 86400) {
    for (const s of SESSIONS) {
      const a = day + s.from, b = day + s.to;
      while (j < n && c[j].time < a) j++;
      let k = j, hi = -Infinity, lo = Infinity;
      for (; k < n && c[k].time < b; k++) { if (c[k].high > hi) hi = c[k].high; if (c[k].low < lo) lo = c[k].low; }
      if (k === j) continue; // tidak ada bar (akhir pekan / belum mulai)
      // Sesi yang masih berjalan dibentangkan sampai jam tutupnya.
      const endLg = k < n ? k - 1 : n - 1 + Math.ceil((b - c[n - 1].time) / tf) - 1;
      const x1 = lx(j - 0.5), x2 = lx(endLg + 0.5);
      const yt = candles.priceToCoordinate(hi), yb = candles.priceToCoordinate(lo);
      j = k;
      if ([x1, x2, yt, yb].some(v => v == null) || x2 < 0 || x1 > W) continue;
      const L = Math.round(x1) + 0.5, T = Math.round(yt) + 0.5, w = Math.round(x2 - x1), h = Math.max(1, Math.round(yb - yt));
      ctx.fillStyle = hexA(s.color, 0.05); ctx.fillRect(L, T, w, h);
      ctx.strokeStyle = hexA(s.color, 0.55); ctx.strokeRect(L, T, w, h);
      if (w > 30) { ctx.fillStyle = hexA(s.color, 0.9); ctx.fillText(s.name, L + 4, T - 3); }
    }
  }
}

// ===== Box FVG multi-timeframe =====
// Zona dihitung di server (/api/fvg, lib/fvg.js): hanya FVG yang belum terisi penuh, 10 terbaru per TF.
// Box mulai dari candle impuls dan memanjang ke kanan. TF yang lebih kecil dari TF chart tidak digambar.
const FVG_TF = [['15', '15M'], ['30', '30M'], ['60', '1H'], ['240', '4H']];
const FVG_COL = { bull: '#2ebd85', bear: '#f6465d' };
const fvgOn = (() => { try { return JSON.parse(store.get('desk-fvg', '{}')) || {}; } catch (e) { return {}; } })();
let fvgData = null, fvgSeq = 0;
const fvgVisible = () => FVG_TF.filter(([tf]) => fvgOn[tf] && TF_SEC[tf] >= (TF_SEC[cur().interval] || 3600)).map(([tf]) => tf);
async function loadFvg() {
  const t = cur(), tfs = FVG_TF.filter(([tf]) => fvgOn[tf]).map(([tf]) => tf), seq = ++fvgSeq, isMt5 = srcOf(t.symbol) === 'mt5';
  if (!tfs.length || (isMt5 && !mt5State.connected)) { fvgData = null; drawOverlay(); return; }
  try {
    const r = await api(`/api/fvg?symbol=${encodeURIComponent(t.symbol)}&tfs=${tfs.join(',')}${isMt5 ? '&source=mt5' : ''}`);
    if (seq === fvgSeq) { fvgData = { symbol: t.symbol, fvg: r.fvg }; drawOverlay(); }
  } catch (e) { if (seq === fvgSeq) fvgData = null; }
}
function drawFvgs(ctx, W) {
  if (!fvgData || fvgData.symbol !== cur().symbol) return;
  const c = data.candles;
  ctx.font = FONT; ctx.textBaseline = 'top'; ctx.lineWidth = 1; ctx.setLineDash([]);
  for (const tf of fvgVisible()) {
    const name = 'FVG ' + FVG_TF.find(x => x[0] === tf)[1], strong = TF_SEC[tf] >= 3600;
    for (const z of fvgData.fvg[tf] || []) {
      const x = z.time < c[0].time ? 0 : timeX(z.time), yt = candles.priceToCoordinate(z.top), yb = candles.priceToCoordinate(z.bottom);
      if ([x, yt, yb].some(v => v == null) || x > W) continue;
      const L = Math.round(x) + 0.5, T = Math.round(yt) + 0.5, w = W - L - 1, h = Math.max(1, Math.round(yb - yt)), col = FVG_COL[z.dir];
      ctx.fillStyle = hexA(col, strong ? 0.1 : 0.06); ctx.fillRect(L, T, w, h);
      ctx.strokeStyle = hexA(col, strong ? 0.6 : 0.4); ctx.strokeRect(L, T, w, h);
      if (h >= 12) { const tw = ctx.measureText(name).width; ctx.fillStyle = hexA(col, 0.9); ctx.fillText(name, L + w - tw - 4, T + 1); }
    }
  }
}

let ovRaf = 0;
function drawOverlay() { if (!ovRaf) ovRaf = requestAnimationFrame(paintOverlay); }
function paintOverlay() {
  ovRaf = 0;
  const cv = $('overlay'), ctx = cv.getContext('2d'), size = chart.paneSize(), dpr = window.devicePixelRatio || 1;
  cv.style.width = size.width + 'px'; cv.style.height = size.height + 'px';
  cv.width = size.width * dpr; cv.height = size.height * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, size.width, size.height);
  if (!data) return;
  const W = size.width, H = size.height;
  drawSessions(ctx, W);
  drawFvgs(ctx, W);
  if (deskData) {
    for (const p of symItems(deskData.plans, x => x.status === 'active' || x.status === 'triggered')) drawShape(ctx, { kind: 'zone', price: p.entryFrom, price2: p.entryTo, color: COL.zone }, W, H, false);
    if (!drawHidden) for (const d of symItems(deskData.drawings)) drawShape(ctx, d, W, H, draw.eraseHover === d.id);
  }
  // Preview gambar yang sedang dibuat, hasil ukur, dan titik pertama.
  const prev = previewShape();
  if (prev) drawShape(ctx, prev, W, H, true);
  if (draw.measure) drawShape(ctx, draw.measure, W, H, false);
  if (draw.pending) {
    const px = timeX(draw.pending.time), py = candles.priceToCoordinate(draw.pending.price);
    if (px != null && py != null) { ctx.fillStyle = draw.color; ctx.beginPath(); ctx.arc(px, py, 4, 0, 7); ctx.fill(); }
  }
}
chart.timeScale().subscribeVisibleLogicalRangeChange(drawOverlay);
new ResizeObserver(drawOverlay).observe($('chartWrap'));

// ===== Countdown close candle (di toolbar, sebelah toggle EMA) =====
// Sisa waktu bar berjalan = waktu buka bar terakhir + durasi TF - sekarang. Bila sudah lewat lebih dari
// satu menit (pasar tutup, akhir pekan, data tertunda), countdown disembunyikan.
function countdownText(sec) {
  const p = n => String(n).padStart(2, '0');
  const d = Math.floor(sec / 86400), h = Math.floor(sec % 86400 / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60;
  if (d) return `${d} hari ${p(h)}:${p(m)}`;
  return h ? `${p(h)}:${p(m)}:${p(s)}` : `${p(m)}:${p(s)}`;
}
function tickCountdown() {
  const box = $('countdown');
  const last = data && data.candles.length ? data.candles[data.candles.length - 1] : null;
  const tf = TF_SEC[cur().interval];
  const left = last && tf ? Math.round(last.time + tf - Date.now() / 1000) : null;
  if (left == null || left < -60) { box.hidden = true; return; }
  box.hidden = false;
  $('cdTf').textContent = `${TF_NAME[cur().interval] || cur().interval} close`;
  $('cdTxt').textContent = countdownText(Math.max(0, left));
  $('cdTxt').className = last.close >= last.open ? 'pos' : 'neg';
}
setInterval(tickCountdown, 250);
// Skala harga bisa berubah tanpa event range (auto-scale); cek ringan tiap 250 ms.
let lastScaleKey = '';
setInterval(() => { if (!data) return; const k = candles.priceToCoordinate(data.candles[data.candles.length - 1].close) + '|' + chart.paneSize().height; if (k !== lastScaleKey) { lastScaleKey = k; drawOverlay(); } }, 250);

// ===== Rail tools gambar =====
const PALETTE = ['#58a6ff', '#f0a63b', '#2ebd85', '#f6465d', '#bc8cff', '#22d3ee', '#f0b90b', '#e8ebf0'];
const TWO_POINT = new Set(['trend', 'arrow', 'rect', 'fib', 'measure']);
const HINTS = {
  trend: 'Trendline: klik titik awal, lalu titik akhir', arrow: 'Panah: klik titik awal, lalu ujung panah',
  hline: 'Garis horizontal: klik di level harga', vline: 'Garis vertikal: klik di waktu',
  rect: 'Rectangle: klik satu sudut, lalu sudut seberangnya', fib: 'Fibonacci: klik swing awal (level 1), lalu swing akhir (level 0)',
  text: 'Teks: klik posisi, ketik, lalu Enter', measure: 'Ukur: klik titik awal, lalu titik akhir',
  erase: 'Penghapus: klik gambar yang mau dihapus',
};
const draw = { tool: 'cursor', pending: null, hover: null, measure: null, eraseHover: null, color: store.get('desk-draw-color', PALETTE[0]) };
if (!PALETTE.includes(draw.color)) draw.color = PALETTE[0];

function setTool(t) {
  draw.tool = t; draw.pending = null; draw.hover = null; draw.eraseHover = null;
  if (t !== 'measure') draw.measure = null;
  document.querySelectorAll('#rail [data-tool]').forEach(b => b.classList.toggle('on', b.dataset.tool === t));
  const ov = $('overlay');
  ov.classList.toggle('drawing', t !== 'cursor' && t !== 'erase');
  ov.classList.toggle('erasing', t === 'erase');
  const h = $('hint'); h.textContent = HINTS[t] ? `${HINTS[t]} · Esc batal` : ''; h.classList.toggle('show', !!HINTS[t]);
  hideTextInput();
  drawOverlay();
}
function previewShape() {
  const { tool, pending, hover, color } = draw;
  if (!hover || hover.time == null) return null;
  if (tool === 'hline') return { kind: 'hline', price: hover.price, color };
  if (tool === 'vline') return { kind: 'vline', time: hover.time, color };
  if (!pending || !TWO_POINT.has(tool) || hover.time === pending.time && tool !== 'measure') return null;
  return { kind: tool === 'arrow' ? 'trend' : tool, arrow: tool === 'arrow', time: pending.time, price: pending.price, time2: hover.time, price2: hover.price, color };
}
function pointAt(e) {
  const r = $('overlay').getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
  const price = candles.coordinateToPrice(y);
  return { x, y, time: xTime(x), price: price == null ? null : roundPrice(price) };
}

// Hit-test untuk penghapus: gambar terdekat dalam 6 px.
function hitTest(px, py) {
  if (!deskData || drawHidden) return null;
  const y = p => candles.priceToCoordinate(p);
  const segDist = (x1, y1, x2, y2) => { const dx = x2 - x1, dy = y2 - y1, L = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / L)); return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy)); };
  let best = null, bestD = 7;
  for (const d of symItems(deskData.drawings)) {
    let dist = Infinity;
    const x1 = d.time != null ? timeX(d.time) : null, x2 = d.time2 != null ? timeX(d.time2) : null, y1 = d.price != null ? y(d.price) : null, y2 = d.price2 != null ? y(d.price2) : null;
    if (d.kind === 'hline' && y1 != null) dist = Math.abs(py - y1);
    else if (d.kind === 'vline' && x1 != null) dist = Math.abs(px - x1);
    else if (d.kind === 'zone' && y1 != null && y2 != null) dist = py >= Math.min(y1, y2) && py <= Math.max(y1, y2) ? 0 : Math.min(Math.abs(py - y1), Math.abs(py - y2));
    else if (d.kind === 'trend' && [x1, x2, y1, y2].every(v => v != null)) dist = segDist(x1, y1, x2, y2);
    else if (d.kind === 'rect' && [x1, x2, y1, y2].every(v => v != null)) dist = px >= Math.min(x1, x2) && px <= Math.max(x1, x2) && py >= Math.min(y1, y2) && py <= Math.max(y1, y2) ? 0 : Infinity;
    else if (d.kind === 'fib' && x1 != null && x2 != null) {
      const L = Math.min(x1, x2), R = Math.max(Math.max(x1, x2), L + 120);
      if (px >= L && px <= R + 45) for (const lv of FIB_LEVELS) { const ly = y(d.price2 + (d.price - d.price2) * lv); if (ly != null) dist = Math.min(dist, Math.abs(py - ly)); }
    } else if (d.kind === 'label' && x1 != null && y1 != null) dist = Math.abs(px - x1) < 40 && py <= y1 && py >= y1 - 18 ? 0 : Infinity;
    if (dist < bestD) { bestD = dist; best = d.id; }
  }
  return best;
}

async function saveDrawing(item) {
  try {
    await post('/api/desk/tool', { name: 'draw', args: { symbol: cur().symbol, items: [item] } });
    pollDesk();
  } catch (e) { toast('Gagal menyimpan gambar: ' + e.message, 'neg'); }
}
function hideTextInput() { const i = $('textInput'); i.style.display = 'none'; i.value = ''; delete i.dataset.time; }

const ov = $('overlay');
ov.addEventListener('mousemove', e => {
  if (draw.tool === 'cursor') return;
  const p = pointAt(e);
  if (draw.tool === 'erase') { const id = hitTest(p.x, p.y); if (id !== draw.eraseHover) { draw.eraseHover = id; drawOverlay(); } return; }
  draw.hover = p; drawOverlay();
});
ov.addEventListener('mouseleave', () => { draw.hover = null; draw.eraseHover = null; drawOverlay(); });
ov.addEventListener('contextmenu', e => { e.preventDefault(); setTool('cursor'); });
ov.addEventListener('click', async e => {
  const p = pointAt(e), t = draw.tool;
  if (t === 'erase') {
    const id = hitTest(p.x, p.y); if (!id) return;
    try { await post('/api/desk/tool', { name: 'clear_drawings', args: { symbol: cur().symbol, ids: [id] } }); draw.eraseHover = null; pollDesk(); } catch (err) { toast(err.message, 'neg'); }
    return;
  }
  if (p.time == null || p.price == null || !(p.price > 0)) return;
  if (t === 'hline') { setTool('cursor'); return saveDrawing({ kind: 'hline', price: p.price, color: draw.color }); }
  if (t === 'vline') { setTool('cursor'); return saveDrawing({ kind: 'vline', time: p.time, color: draw.color }); }
  if (t === 'text') {
    const i = $('textInput');
    i.style.display = 'block'; i.style.left = Math.min(p.x, ov.clientWidth - 230) + 'px'; i.style.top = Math.max(0, p.y - 15) + 'px';
    i.dataset.time = p.time; i.dataset.price = p.price; i.focus();
    return;
  }
  if (!TWO_POINT.has(t)) return;
  if (!draw.pending || t === 'measure' && draw.measure) { draw.measure = null; draw.pending = { time: p.time, price: p.price }; drawOverlay(); return; }
  const a = draw.pending;
  if (t === 'measure') { draw.measure = { kind: 'measure', time: a.time, price: a.price, time2: p.time, price2: p.price }; draw.pending = null; drawOverlay(); return; }
  if (p.time === a.time) { toast('Titik kedua harus di bar lain', 'w'); return; }
  if ((t === 'rect' || t === 'fib') && p.price === a.price) { toast('Titik kedua harus di harga lain', 'w'); return; }
  setTool('cursor');
  saveDrawing({ kind: t === 'arrow' ? 'trend' : t, arrow: t === 'arrow', time: a.time, price: a.price, time2: p.time, price2: p.price, color: draw.color });
});
$('textInput').addEventListener('keydown', e => {
  if (e.key === 'Escape') { e.preventDefault(); setTool('cursor'); return; }
  if (e.key !== 'Enter') return;
  const i = e.target, s = i.value.trim();
  if (s) saveDrawing({ kind: 'label', time: +i.dataset.time, price: +i.dataset.price, text: s, color: draw.color });
  setTool('cursor');
});
document.querySelectorAll('#rail [data-tool]').forEach(b => { b.onclick = () => setTool(draw.tool === b.dataset.tool ? 'cursor' : b.dataset.tool); });

// Warna gambar
function renderColor() { $('colorBtn').querySelector('i').style.background = draw.color; }
PALETTE.forEach(c => {
  const b = el('button'); b.style.background = c; b.title = c; b.setAttribute('aria-label', 'Warna ' + c);
  b.onclick = () => { draw.color = c; store.set('desk-draw-color', c); renderColor(); $('colorPop').classList.remove('show'); drawOverlay(); };
  $('colorPop').append(b);
});
$('colorBtn').onclick = e => {
  const pop = $('colorPop'), r = e.currentTarget.getBoundingClientRect();
  pop.style.left = (r.right + 8) + 'px'; pop.style.top = r.top + 'px';
  pop.classList.toggle('show');
};
document.addEventListener('click', e => { if (!e.target.closest('#colorPop, #colorBtn')) $('colorPop').classList.remove('show'); });
renderColor();

$('hideDraw').onclick = () => {
  drawHidden = !drawHidden; store.set('desk-hide-draw', drawHidden ? '1' : '0');
  $('hideDraw').classList.toggle('on', drawHidden); $('hideDraw').title = drawHidden ? 'Tampilkan gambar' : 'Sembunyikan gambar';
  renderLines();
};
$('hideDraw').classList.toggle('on', drawHidden);

// Pintasan keyboard (tidak aktif saat mengetik)
const KEYS = { v: 'cursor', t: 'trend', a: 'arrow', h: 'hline', l: 'vline', r: 'rect', f: 'fib', x: 'text', m: 'measure', e: 'erase' };
document.addEventListener('keydown', e => {
  if (e.target.closest('input, textarea, select') || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === 'Escape') { setTool('cursor'); draw.measure = null; drawOverlay(); return; }
  const t = KEYS[e.key.toLowerCase()];
  if (t) { e.preventDefault(); setTool(t); }
});

// ===== Tab chart & toolbar =====
// Urutan tab bisa diubah: seret tab ke kiri/kanan tab lain, atau Alt+←/→ saat tab difokus.
let dragFrom = null;
function moveTab(from, to) {
  if (from === to || to < 0 || to >= tabs.length) return false;
  const activeTab = tabs[active];
  const [t] = tabs.splice(from, 1); tabs.splice(to, 0, t);
  active = tabs.indexOf(activeTab); saveTabs(); renderTabs();
  return true;
}
const clearDrop = () => document.querySelectorAll('#ctabs .ctab').forEach(x => x.classList.remove('drop-before', 'drop-after', 'dragging'));
function tabDnD(b, i) {
  if (tabs.length < 2) return;
  b.draggable = true;
  b.title = 'Seret untuk memindah tab (Alt+←/→)';
  const after = e => { const r = b.getBoundingClientRect(); return e.clientX > r.left + r.width / 2; };
  b.ondragstart = e => { dragFrom = i; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(i)); b.classList.add('dragging'); };
  b.ondragend = () => { dragFrom = null; clearDrop(); };
  b.ondragover = e => {
    if (dragFrom == null) return;
    e.preventDefault(); e.dataTransfer.dropEffect = 'move';
    const a = after(e); b.classList.toggle('drop-after', a); b.classList.toggle('drop-before', !a);
  };
  b.ondragleave = () => b.classList.remove('drop-before', 'drop-after');
  b.ondrop = e => {
    e.preventDefault();
    if (dragFrom == null) return;
    let to = i + (after(e) ? 1 : 0);
    if (dragFrom < to) to--;
    const from = dragFrom; dragFrom = null; clearDrop();
    moveTab(from, to);
  };
  b.onkeydown = e => {
    if (!e.altKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    e.preventDefault();
    const to = i + (e.key === 'ArrowLeft' ? -1 : 1);
    if (moveTab(i, to)) $('ctabs').children[to].focus();
  };
}
function renderTabs() {
  const box = $('ctabs'); box.innerHTML = '';
  tabs.forEach((t, i) => {
    const b = el('button', null, 'ctab' + (i === active ? ' on' : ''));
    tabDnD(b, i);
    b.append(el('span', `${t.symbol} / ${TF_NAME[t.interval] || t.interval}`));
    if (tabs.length > 1) {
      const x = el('span', '×', 'x'); x.title = 'Tutup tab';
      x.onclick = e => { e.stopPropagation(); tabs.splice(i, 1); if (active >= tabs.length) active = tabs.length - 1; else if (i < active) active--; switchTab(active); };
      b.append(x);
    }
    b.onclick = () => switchTab(i);
    box.append(b);
  });
  const t = cur();
  $('symName').textContent = t.symbol;
  const src = srcOf(t.symbol);
  $('srcChip').textContent = src === 'mt5' ? 'MT5' : 'Bybit'; $('srcChip').className = 'chip ' + (src === 'mt5' ? 'w' : '');
  [...$('tfs').children].forEach(b => b.classList.toggle('on', b.dataset.v === t.interval));
  $('ctxChip').textContent = `${t.symbol} · ${TF_NAME[t.interval] || t.interval}`;
}
function switchTab(i) { active = i; saveTabs(); renderTabs(); $('symPrice').textContent = '-'; $('symChg').textContent = ''; loadChart(true); }
TFS.forEach(([v, label]) => { const b = el('button', label); b.dataset.v = v; b.onclick = () => { cur().interval = v; saveTabs(); renderTabs(); loadChart(true); }; $('tfs').append(b); });
$('addTab').onclick = () => { const s = $('tabSearch'); s.classList.toggle('show'); if (s.classList.contains('show')) s.focus(); };
$('tabSearch').onkeydown = e => {
  if (e.key === 'Escape') { e.target.classList.remove('show'); return; }
  if (e.key !== 'Enter') return;
  let s = e.target.value.trim();
  if (/^[a-z0-9]+$/.test(s)) s = s.toUpperCase();
  if (!/^[A-Za-z0-9._#-]{2,24}$/.test(s)) { toast('Simbol tidak valid', 'w'); return; }
  tabs.push({ symbol: s, interval: cur().interval }); e.target.value = ''; e.target.classList.remove('show');
  switchTab(tabs.length - 1);
};
EMA.forEach(([k, label, color], i) => {
  const b = el('button'); const sw = el('span', null, 'sw'); sw.style.background = color;
  b.append(sw, document.createTextNode('EMA ' + label));
  b.title = `Tampilkan/sembunyikan EMA ${label}`;
  const paint = () => { b.classList.toggle('on', emaOn[i]); b.setAttribute('aria-pressed', String(emaOn[i])); };
  b.onclick = () => {
    emaOn[i] = !emaOn[i]; emas[i].applyOptions({ visible: emaOn[i] }); paint();
    store.set('desk-ema2', JSON.stringify(Object.fromEntries(EMA.map(([kk], j) => [kk, emaOn[j]]))));
  };
  paint(); $('emaSeg').append(b);
});
{
  const b = el('button'); const sw = el('span', null, 'sw');
  sw.style.background = `linear-gradient(90deg, ${SESSIONS.map(s => s.color).join(',')})`;
  b.append(sw, document.createTextNode('Sesi'));
  b.title = 'Box sesi Asia 07:00–13:59, London 14:00–20:29, NY 20:30–03:00 WIB (TF ≤ 1 jam)';
  const paint = () => { b.classList.toggle('on', sessOn); b.setAttribute('aria-pressed', String(sessOn)); };
  b.onclick = () => { sessOn = !sessOn; store.set('desk-sess', sessOn ? '1' : '0'); paint(); drawOverlay(); };
  paint(); $('emaSeg').append(b);
}
const fvgBtns = FVG_TF.map(([tf, label]) => {
  const b = el('button', label); b.dataset.tf = tf;
  b.onclick = () => { fvgOn[tf] = !fvgOn[tf]; store.set('desk-fvg', JSON.stringify(fvgOn)); paintFvgBtns(); loadFvg(); };
  $('fvgSeg').append(b); return b;
});
function paintFvgBtns() {
  const chartSec = TF_SEC[cur().interval] || 3600;
  for (const b of fvgBtns) {
    const tf = b.dataset.tf, small = TF_SEC[tf] < chartSec, name = FVG_TF.find(x => x[0] === tf)[1];
    b.classList.toggle('on', !!fvgOn[tf]); b.setAttribute('aria-pressed', String(!!fvgOn[tf]));
    b.disabled = small;
    b.title = small ? `FVG ${name} tidak ditampilkan di chart ${TF_NAME[cur().interval] || cur().interval} (TF lebih kecil)` : `Tampilkan/sembunyikan box FVG ${name} yang belum terisi`;
  }
}
paintFvgBtns();
$('clearDraw').onclick = async () => {
  if (!confirm(`Hapus semua gambar (agent dan manual) di ${cur().symbol}? Plan dan alert tidak ikut terhapus.`)) return;
  try { const r = await post('/api/desk/tool', { name: 'clear_drawings', args: { symbol: cur().symbol } }); toast(r.text, 'pos'); pollDesk(); } catch (e) { toast(e.message, 'neg'); }
};

// ===== State meja (poll rev) =====
let seenTriggered = null;
async function pollDesk() {
  try {
    const r = await api(`/api/desk/state?rev=${deskData ? deskData.rev : ''}`, { headers: { 'X-Desk-UI': '1' } });
    if (r.same) return;
    deskData = r;
    const trig = r.alerts.filter(a => a.status === 'triggered');
    if (seenTriggered) for (const a of trig) if (!seenTriggered.has(a.id)) toast(`Alert #${a.id} ${a.symbol} ${a.cond === 'above' ? '↑' : '↓'} ${fmt(a.price)} tersentuh di ${fmt(a.triggeredPrice)}. ${a.note || ''}`, 'w');
    seenTriggered = new Set(trig.map(a => a.id));
    renderLines(); renderDock(); renderThreads();
  } catch (e) { /* server mati sesaat */ }
}

// ===== Dock =====
let dockTab = store.get('desk-dock', 'plans');
// Dock dan chat bisa diciutkan; status diingat browser. Klik tab dock saat ciut langsung membukanya lagi.
function setDockMin(min) {
  $('dock').classList.toggle('min', min); store.set('desk-dock-min', min ? '1' : '0');
  const b = $('dockMin'), t = min ? 'Buka panel' : 'Kecilkan panel'; b.title = t; b.setAttribute('aria-label', t); b.setAttribute('aria-expanded', String(!min));
}
let chatUnread = false;
function paintChatDot() {
  $('chatDot').className = 'live ' + (running ? 'w' : chatUnread ? '' : 'ok');
  if (chatUnread && !running) $('chatDot').style.background = 'var(--accent)'; else $('chatDot').style.background = '';
  $('chatRail').title = running ? 'Hana menganalisa… (klik untuk buka)' : chatUnread ? 'Jawaban baru dari Hana' : 'Buka chat Hana';
}
function setChatMin(min) {
  $('app').classList.toggle('chat-min', min); store.set('desk-chat-min', min ? '1' : '0');
  $('chatMin').setAttribute('aria-expanded', String(!min));
  if (!min) { chatUnread = false; $('input').focus(); }
  paintChatDot();
}
document.querySelectorAll('#dockTabs [data-t]').forEach(b => { b.onclick = () => { dockTab = b.dataset.t; store.set('desk-dock', dockTab); setDockMin(false); renderDock(); }; });
$('dockMin').onclick = () => setDockMin(!$('dock').classList.contains('min'));
$('chatMin').onclick = () => setChatMin(true);
$('chatRail').onclick = () => setChatMin(false);
setDockMin(store.get('desk-dock-min', '0') === '1');

function table(head, rows) {
  const t = el('table', null, 'log'), th = el('thead'), tr = el('tr');
  head.forEach(h => tr.append(el('th', h))); th.append(tr); t.append(th);
  const tb = el('tbody');
  for (const r of rows) {
    const row = el('tr');
    for (const c of r) {
      const td = el('td');
      if (c instanceof Node) td.append(c); else if (c && typeof c === 'object') { td.textContent = c.t; if (c.cls) td.className = c.cls; } else td.textContent = c == null ? '-' : c;
      row.append(td);
    }
    tb.append(row);
  }
  t.append(tb); return t;
}
const btn = (text, fn, cls) => { const b = el('button', text, cls); b.onclick = fn; return b; };
const tool = async (name, args) => { try { const r = await post('/api/desk/tool', { name, args }); toast(r.text, 'pos'); pollDesk(); } catch (e) { toast(e.message, 'neg'); } };
const statusChip = s => { const m = { active: '', pending: 'w', triggered: 'w', confirmed: 'pos', sent: 'pos', done: 'pos', failed: 'neg', invalid: 'neg', rejected: 'neg', expired: '', cancelled: '' }; return el('span', s, 'chip ' + (m[s] || '')); };

function renderDock() {
  document.querySelectorAll('#dockTabs [data-t]').forEach(b => b.classList.toggle('on', b.dataset.t === dockTab));
  const d = deskData; if (!d) return;
  const pend = d.proposals.filter(p => p.status === 'pending').length, plans = d.plans.filter(p => p.status === 'active').length, al = d.alerts.filter(a => a.status === 'active').length;
  for (const [id, n] of [['cntTrade', pend], ['cntPlans', plans], ['cntAlerts', al]]) { $(id).hidden = !n; $(id).textContent = n; }
  const body = $('dockBody'); body.innerHTML = '';
  if (dockTab === 'trade') {
    body.append(el('div', 'Proposal order dari agent. Order baru dikirim ke MT5 setelah kamu klik Konfirmasi; kedaluwarsa 15 menit.', 'muted formrow'));
    if (!d.proposals.length) body.append(el('div', 'Belum ada proposal order.', 'empty'));
    else body.append(table(['#', 'Waktu', 'Simbol', 'Arah', 'Tipe', 'Lot', 'Harga', 'SL', 'TP', 'Alasan', 'Status', ''], d.proposals.map(p => [
      p.id, when(p.createdAt), p.symbol, { t: p.side.toUpperCase(), cls: p.side === 'buy' ? 'pos' : 'neg' }, p.type, p.volume, p.price ? fmt(p.price) : 'market', fmt(p.sl), fmt(p.tp),
      { t: p.reason || p.execError || p.execResult || '', cls: 'wrap' }, statusChip(p.status),
      p.status === 'pending' ? (() => { const s = el('span'); s.append(btn('Konfirmasi', () => decide(p, 'confirm'), 'ok'), ' ', btn('Tolak', () => decide(p, 'reject'))); return s; })() : '',
    ])));
    body.append(el('h4', 'Posisi & order MT5', 'formrow'));
    if (!mt5State.connected) body.append(el('div', `MT5: ${mt5State.error || 'tidak terhubung'}`, 'muted'));
    else if (!acct) body.append(el('div', 'Memuat…', 'muted'));
    else if (!acct.positions.length && !acct.orders.length) body.append(el('div', 'Tidak ada posisi atau order terbuka.', 'empty'));
    else {
      const pick = (x, ks) => { for (const k of ks) if (x[k] != null && x[k] !== '') return x[k]; return null; };
      const rows = [...acct.positions.map(x => ['posisi', x]), ...acct.orders.map(x => ['order', x])].map(([kind, x]) => {
        const pl = pick(x, ['profit']);
        // Nama field MCP MT5: position_id/order_id, action|type, stop_loss, take_profit, price_last.
        return [kind, pick(x, kind === 'order' ? ['order_id', 'ticket'] : ['position_id', 'ticket']), pick(x, ['symbol']), pick(x, ['action', 'type']),
          pick(x, ['volume', 'volume_current', 'volume_initial']), fmt(pick(x, ['price_open', 'price_order', 'price'])),
          fmt(pick(x, ['stop_loss', 'sl'])), fmt(pick(x, ['take_profit', 'tp'])), fmt(pick(x, ['price_last', 'price_current'])),
          pl == null ? '-' : { t: fmt(pl), cls: pl >= 0 ? 'pos' : 'neg' }, kind === 'posisi' ? closeBtn(x) : ''];
      });
      body.append(table(['Jenis', 'Ticket', 'Simbol', 'Tipe', 'Lot', 'Open', 'SL', 'TP', 'Harga', 'Profit', ''], rows));
      if (store.get('desk-close-noconfirm') === '1') {
        const f = el('div', 'Close posisi tanpa peringatan sedang aktif. ', 'muted formrow');
        f.append(btn('Aktifkan lagi peringatan', () => { store.set('desk-close-noconfirm', '0'); renderDock(); toast('Peringatan close posisi aktif lagi', 'pos'); }));
        body.append(f);
      }
    }
  } else if (dockTab === 'plans') {
    const list = d.plans.slice().reverse();
    if (!list.length) body.append(el('div', 'Belum ada plan. Minta agent: "analisa BTC H1 dan buat plan".', 'empty'));
    else body.append(table(['#', 'Dibuat', 'Simbol', 'Arah', 'Zona entry', 'SL', 'TP1', 'TP2', 'RR', 'Invalid', 'Trigger / catatan', 'Auto demo', 'Status', ''], list.map(p => [
      p.id, when(p.createdAt), p.symbol, { t: p.side.toUpperCase(), cls: p.side === 'buy' ? 'pos' : 'neg' }, `${fmt(p.entryFrom)} – ${fmt(p.entryTo)}`, fmt(p.sl), fmt(p.tp1), fmt(p.tp2), p.rr.toFixed(2), fmt(p.invalidation),
      { t: [p.trigger, p.note, p.statusNote].filter(Boolean).join(' · '), cls: 'wrap' },
      p.source !== 'mt5' ? '-' : p.status !== 'active' ? (p.auto !== false ? 'ya' : 'tidak') : btn(p.auto !== false ? 'Ikut ✓' : 'Tidak', () => setPlanAuto(p, p.auto === false), p.auto !== false ? 'ok' : ''),
      statusChip(p.status),
      p.status === 'active' ? (() => { const s = el('span'); s.append(btn('Lihat', () => openSymbol(p.symbol)), ' ', btn('Selesai', () => tool('update_plan', { id: p.id, status: 'done' })), ' ', btn('Batal', () => tool('update_plan', { id: p.id, status: 'cancelled' }))); return s; })() : btn('Lihat', () => openSymbol(p.symbol)),
    ])));
  } else if (dockTab === 'alerts') {
    const f = el('div', null, 'formrow');
    const price = el('input'); price.type = 'number'; price.step = 'any'; price.placeholder = 'Harga'; price.style.width = '110px';
    const cond = el('select'); cond.append(new Option('naik ke ↑', 'above'), new Option('turun ke ↓', 'below'));
    const note = el('input'); note.placeholder = 'Catatan'; note.style.flex = '1'; note.maxLength = 200;
    f.append(el('b', cur().symbol), price, cond, note, btn('Pasang alert', () => tool('create_alert', { symbol: cur().symbol, source: srcOf(cur().symbol), price: +price.value, cond: cond.value, note: note.value }), 'primary'));
    body.append(f);
    const list = d.alerts.slice().reverse();
    if (!list.length) body.append(el('div', 'Belum ada alert.', 'empty'));
    else body.append(table(['#', 'Dibuat', 'Simbol', 'Kondisi', 'Harga', 'Catatan', 'Status', 'Terpicu', ''], list.map(a => [
      a.id, when(a.createdAt), a.symbol, a.cond === 'above' ? 'naik ke ↑' : 'turun ke ↓', fmt(a.price), { t: a.note, cls: 'wrap' }, statusChip(a.status),
      a.triggeredAt ? `${when(a.triggeredAt)} @ ${fmt(a.triggeredPrice)}` : '-', a.status === 'active' ? btn('Batal', () => tool('cancel_alert', { id: a.id })) : '',
    ])));
  } else if (dockTab === 'auto') {
    renderAuto(body);
  } else if (dockTab === 'journal') {
    const f = el('div', null, 'formrow');
    const txt = el('input'); txt.placeholder = `Catatan untuk ${cur().symbol}…`; txt.style.flex = '1'; txt.maxLength = 2000;
    f.append(txt, btn('Catat', () => { if (txt.value.trim()) tool('add_journal', { symbol: cur().symbol, text: txt.value }); }, 'primary'));
    body.append(f);
    if (!d.journal.length) body.append(el('div', 'Journal kosong.', 'empty'));
    else body.append(table(['Waktu', 'Oleh', 'Simbol', 'Catatan'], d.journal.map(j => [when(j.at), j.by, j.symbol, { t: j.text, cls: 'wrap' }])));
  } else if (dockTab === 'runs') {
    if (!d.runs.length) body.append(el('div', 'Belum ada run agent.', 'empty'));
    else body.append(table(['Waktu', 'Model', 'Simbol', 'Pertanyaan', 'Tools', 'Turn', 'Durasi', 'Token in/out', 'Biaya*', 'Status'], d.runs.map(r => [
      when(r.at), r.model, r.symbol, { t: r.prompt, cls: 'wrap' }, `${r.tools}${r.toolErrors ? ` (${r.toolErrors} gagal)` : ''}`, r.turns,
      r.durationMs ? (r.durationMs / 1000).toFixed(1) + ' dtk' : '-',
      r.usage ? `${((r.usage.input || 0) + (r.usage.cacheRead || 0) + (r.usage.cacheWrite || 0)).toLocaleString()} / ${(r.usage.output || 0).toLocaleString()}` : '-',
      r.costUsd != null ? '$' + r.costUsd.toFixed(3) : '-', r.error ? { t: r.error, cls: 'neg wrap' } : statusChip('done'),
    ])));
    body.append(el('div', '*Estimasi biaya setara API dari CLI Claude. Dengan langganan Claude atau ChatGPT, run memakai kuota langganan, bukan tagihan per token. Codex tidak melaporkan biaya.', 'muted formrow'));
  }
}
async function setPlanAuto(p, auto) {
  try { await post('/api/desk/plan/auto', { id: p.id, auto }); toast(`Plan #${p.id} ${auto ? 'ikut' : 'tidak ikut'} auto trading demo`, 'pos'); pollDesk(); } catch (e) { toast(e.message, 'neg'); }
}

// ===== Auto trading demo =====
let autoData = null;
async function pollAuto() {
  try { autoData = await api('/api/auto'); } catch (e) { return; }
  const s = autoData.status, on = autoData.config.enabled;
  const state = !on ? 'off' : s ? s.state : 'paused';
  $('stAuto').className = 'live ' + (state === 'running' ? 'ok' : state === 'off' ? '' : state === 'halted' ? 'bad' : 'w');
  $('stAutoTxt').textContent = !on ? 'Auto mati' : state === 'running' ? 'Auto aktif (demo)' : state === 'halted' ? 'Auto berhenti hari ini' : 'Auto jeda';
  $('stAutoTxt').title = s ? s.text : '';
  $('cntAuto').hidden = !on; $('cntAuto').textContent = 'ON'; $('cntAuto').className = 'cnt chip ' + (state === 'running' ? 'pos' : 'w');
  if (dockTab === 'auto') renderDock();
}
function renderAuto(body) {
  const a = autoData;
  if (!a) { body.append(el('div', 'Memuat…', 'empty')); return; }
  const c = a.config;
  const head = el('div', null, 'formrow');
  const tg = btn(c.enabled ? 'Matikan auto trading' : 'Nyalakan auto trading', () => saveAuto({ enabled: !c.enabled }), c.enabled ? 'bad' : 'ok');
  head.append(tg, el('span', a.status ? a.status.text : (c.enabled ? 'Menunggu tick pertama…' : 'Auto trading mati'), 'muted'));
  body.append(head);
  const f = el('div', null, 'formrow');
  const num = (label, key, step, w = 70) => { const i = el('input'); i.type = 'number'; i.step = step; i.value = c[key]; i.style.width = w + 'px'; i.dataset.k = key; const l = el('label', label + ' '); l.append(i); f.append(l); return i; };
  const inputs = [num('Risiko/trade %', 'riskPct', '0.1'), num('Maks posisi', 'maxPositions', '1', 56), num('Batas rugi harian %', 'maxDailyLossPct', '0.5')];
  f.append(btn('Simpan', () => saveAuto(Object.fromEntries(inputs.map(i => [i.dataset.k, +i.value])))));
  body.append(f);
  body.append(el('div', 'Hanya berjalan saat akun MT5 aktif bertipe DEMO (dicek tiap 10 detik dan tepat sebelum kirim order). Plan MT5 aktif yang ditandai "Ikut" dieksekusi market order saat harga masuk zona entry, SL dari plan, TP = TP1. Plan dibatalkan bila invalidasi/SL/TP1 tersentuh lebih dulu. Algo Trading di MT5 harus menyala.', 'muted formrow'));
  if (!a.log.length) body.append(el('div', 'Belum ada aktivitas auto trading.', 'empty'));
  else body.append(table(['Waktu', 'Plan', 'Simbol', 'Kejadian', 'Detail'], a.log.map(x => [
    when(x.at), x.planId ? '#' + x.planId : '-', x.symbol || '-',
    statusChip({ order: 'sent', invalid: 'invalid', skip: 'expired', error: 'failed' }[x.event] || x.event),
    { t: x.event === 'order' ? `${x.side.toUpperCase()} ${x.volume} lot @~${fmt(x.price)} SL ${fmt(x.sl)} TP ${fmt(x.tp)} · ${x.text || ''}` : x.text, cls: 'wrap' },
  ])));
}
async function saveAuto(patch) {
  if (patch.enabled === true && !confirm('Nyalakan auto trading?\n\nOrder akan dikirim otomatis TANPA konfirmasi, tapi hanya saat akun MT5 aktif bertipe DEMO. Di akun real, auto trading otomatis jeda.')) return;
  try { await post('/api/auto', patch); toast(patch.enabled === undefined ? 'Pengaturan auto disimpan' : patch.enabled ? 'Auto trading demo menyala' : 'Auto trading mati', 'pos'); pollAuto(); } catch (e) { toast(e.message, 'neg'); }
}

// ===== Pilih akun MT5 =====
let acctList = null;
const acctLabel = a => `${a.type === 'demo' ? 'DEMO' : a.type === 'real' ? 'REAL' : '?'} ${a.login} · ${a.server}`;
async function pollAccounts() {
  try { acctList = await api('/api/mt5/accounts'); } catch (e) { return; }
  const sel = $('acctSel'), act = acctList.active;
  sel.innerHTML = '';
  const groups = [['demo', 'Demo'], ['real', 'Real / Live'], ['unknown', 'Lainnya (prop / tidak diketahui)']];
  if (!act) sel.append(new Option(mt5State.connected ? 'Akun MT5: memuat…' : 'MT5 tidak terhubung', ''));
  for (const [type, label] of groups) {
    const list = acctList.accounts.filter(a => a.type === type);
    if (!list.length) continue;
    const g = document.createElement('optgroup'); g.label = label;
    for (const a of list) { const o = new Option(acctLabel(a), `${a.login}|${a.server}`); g.append(o); }
    sel.append(g);
  }
  sel.value = act ? `${act.login}|${act.server}` : '';
  const chip = $('acctType');
  chip.hidden = !act;
  if (act) { const demo = String(act.type).toLowerCase() === 'demo'; chip.textContent = demo ? 'DEMO' : String(act.type || '?').toUpperCase(); chip.className = 'chip ' + (demo ? 'pos' : 'neg'); }
}
$('acctSel').onchange = async e => {
  const [login, server] = e.target.value.split('|');
  const a = acctList && acctList.accounts.find(x => x.login === login && x.server === server);
  if (!a) return;
  const warn = a.type === 'demo' ? '' : `\n\n⚠ Akun ini ${a.type === 'real' ? 'REAL (uang asli)' : 'bukan demo yang dikenali'}. Auto trading akan jeda. Proposal order yang kamu konfirmasi memakai akun ini.`;
  if (!confirm(`Ganti akun MT5 ke ${acctLabel(a)}?\n\nMetaTrader 5 akan ditutup lalu dibuka lagi. EA di chart ikut restart. Bila password akun tidak tersimpan di MT5, isi di jendela login MT5.${warn}`)) { pollAccounts(); return; }
  try {
    await post('/api/mt5/switch', { login, server });
    toast(`MT5 dibuka ulang dengan ${acctLabel(a)}. Menunggu terhubung…`, 'w');
    for (let i = 0; i < 24; i++) {
      await new Promise(r => setTimeout(r, 5000));
      await pollMt5(); await pollAccounts();
      if (acctList && acctList.active && acctList.active.login === login) { toast(`Terhubung ke ${acctLabel(a)}`, 'pos'); loadChart(true); return; }
    }
    toast('Belum terhubung ke akun baru. Cek jendela MT5 (mungkin minta password).', 'neg');
  } catch (err) { toast(err.message, 'neg'); pollAccounts(); }
};

function openSymbol(sym) {
  const i = tabs.findIndex(t => t.symbol === sym);
  if (i >= 0) switchTab(i); else { tabs.push({ symbol: sym, interval: cur().interval }); switchTab(tabs.length - 1); }
}
async function decide(p, decision) {
  if (decision === 'confirm') {
    const msg = `Kirim order ke akun MT5?\n\n${p.side.toUpperCase()} ${p.volume} lot ${p.symbol} (${p.type}${p.price ? ' @ ' + fmt(p.price) : ''})\nSL ${fmt(p.sl)}  TP ${fmt(p.tp)}\n\nBila akunmu real, ini memakai uang asli.`;
    if (!confirm(msg)) return;
  }
  try {
    const r = await post('/api/desk/proposal', { id: p.id, token: p.token, decision });
    toast(r.status === 'sent' ? `Proposal #${p.id} terkirim ke MT5` : r.status === 'failed' ? `Proposal #${p.id} gagal: ${r.execError}` : `Proposal #${p.id} ${r.status}`, r.status === 'failed' ? 'neg' : 'pos');
  } catch (e) { toast(e.message, 'neg'); }
  pollDesk();
}

// ===== Chat agent =====
let threadId = +store.get('desk-thread', '0') || null, running = null;
if (store.get('desk-chat-min', '0') === '1') setChatMin(true);
function renderThreads() {
  const sel = $('threadSel'), list = deskData ? deskData.threads : [];
  const val = threadId ? String(threadId) : '';
  sel.innerHTML = '';
  sel.append(new Option('Thread baru', ''));
  for (const t of list) sel.append(new Option(t.title, String(t.id)));
  sel.value = list.some(t => String(t.id) === val) ? val : '';
}
$('threadSel').onchange = e => { threadId = +e.target.value || null; store.set('desk-thread', String(threadId || '')); loadThread(); };
$('newThread').onclick = () => { threadId = null; store.set('desk-thread', ''); renderThreads(); loadThread(); $('input').focus(); };
$('delThread').onclick = async () => {
  if (!threadId || !confirm('Hapus thread ini? Riwayat chat-nya hilang.')) return;
  try { await post('/api/agent/thread/delete', { id: threadId }); threadId = null; store.set('desk-thread', ''); loadThread(); pollDesk(); } catch (e) { toast(e.message, 'neg'); }
};

// Markdown minimal yang aman: escape dulu, lalu tebal/kode/tautan http(s)/heading/daftar/tabel.
const esc = s => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function inline(s) {
  return esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
}
function md(text) {
  const out = [], lines = String(text || '').split('\n');
  let list = null, para = [];
  const flushP = () => { if (para.length) { out.push('<p>' + para.map(inline).join('<br>') + '</p>'); para = []; } };
  const flushL = () => { if (list) { out.push(`<${list.tag}>${list.items.map(i => '<li>' + inline(i) + '</li>').join('')}</${list.tag}>`); list = null; } };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    let m;
    if (/^\s*\|.*\|\s*$/.test(l)) {
      flushP(); flushL();
      const rows = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) { if (!/^\s*\|[\s:|-]+\|\s*$/.test(lines[i])) rows.push(lines[i].trim().slice(1, -1).split('|').map(c => c.trim())); i++; }
      i--;
      out.push('<table>' + rows.map((r, ri) => '<tr>' + r.map(c => `<${ri ? 'td' : 'th'}>${inline(c)}</${ri ? 'td' : 'th'}>`).join('') + '</tr>').join('') + '</table>');
    } else if ((m = l.match(/^#{1,4}\s+(.*)/))) { flushP(); flushL(); out.push('<h4>' + inline(m[1]) + '</h4>'); }
    else if ((m = l.match(/^\s*[-*•]\s+(.*)/))) { flushP(); if (!list || list.tag !== 'ul') { flushL(); list = { tag: 'ul', items: [] }; } list.items.push(m[1]); }
    else if ((m = l.match(/^\s*\d+[.)]\s+(.*)/))) { flushP(); if (!list || list.tag !== 'ol') { flushL(); list = { tag: 'ol', items: [] }; } list.items.push(m[1]); }
    else if (!l.trim()) { flushP(); flushL(); }
    else { flushL(); para.push(l); }
  }
  flushP(); flushL();
  return out.join('');
}

function toolsBox(names, errors, open) {
  const d = el('details', null, 'tools'); if (open) d.open = true;
  const s = el('summary'); d.append(s);
  const ul = el('ul'); d.append(ul);
  const set = (list, err) => {
    s.textContent = `Memakai ${list.length} tool${err ? ` · ${err} gagal` : ''}`;
    if (err) s.append(' ', el('span', 'Failed', 'neg'));
    ul.innerHTML = ''; list.forEach(x => ul.append(el('li', typeof x === 'string' ? x : `${x.ok === false ? '✗' : x.ok ? '✓' : '…'} ${x.name} ${x.input || ''}`)));
  };
  set(names || [], errors || 0);
  d.update = set;
  return d;
}
function aiBlock(m) {
  const wrap = el('div', null, 'm-ai');
  if (m.tools && m.tools.length) wrap.append(toolsBox(m.tools, m.toolErrors));
  const body = el('div'); body.innerHTML = md(m.text); wrap.append(body);
  if (m.error) wrap.append(el('div', m.error, 'm-err'));
  const meta = ['Hana', m.model, m.costUsd != null ? '$' + m.costUsd.toFixed(3) : null, when(m.at)].filter(Boolean).join(' · ');
  wrap.append(el('div', meta, 'm-meta'));
  return wrap;
}
function userBlock(m) {
  const f = document.createDocumentFragment();
  f.append(el('div', m.text, 'm-user'));
  if (m.context && m.context.symbol) f.append(el('div', `${m.context.symbol} · ${TF_NAME[m.context.interval] || m.context.interval || ''}`, 'm-ctx'));
  return f;
}
async function loadThread() {
  const box = $('msgs'); box.innerHTML = '';
  if (!threadId) {
    box.append(el('div', 'Hana, trader profesional: fundamental, fisikal, dan teknikal. Tanya soal chart yang sedang dibuka. Sebelum memberi entry model, Hana membaca kalender ForexFactory dan berita bisnis, lalu membaca candle dan indikator sebagai angka. Hana bisa menggambar level, menyimpan plan, memasang alert, dan menyiapkan proposal order yang menunggu konfirmasimu. Hanya topik trading dan pasar yang diproses.', 'muted'));
    for (const q of ['Analisa chart ini: tren D1/H4/H1, level penting, dan skenario', 'Kenapa harga bergerak hari ini? Cari beritanya', 'Buat plan dari setup terbaik dan gambar di chart']) {
      const b = el('button', q); b.style.textAlign = 'left'; b.style.whiteSpace = 'normal'; b.onclick = () => { $('input').value = q; send(); }; box.append(b);
    }
    return;
  }
  try {
    const t = await api('/api/agent/thread?id=' + threadId);
    for (const m of t.messages) box.append(m.role === 'user' ? userBlock(m) : aiBlock(m));
    box.scrollTop = box.scrollHeight;
  } catch (e) { threadId = null; store.set('desk-thread', ''); loadThread(); }
}

function setRunning(on) {
  $('sendBtn').classList.toggle('stop', on); $('sendBtn').textContent = on ? '■' : '↑'; $('sendBtn').title = on ? 'Hentikan' : 'Kirim';
  $('stAgent').className = 'live ' + (on ? 'w' : 'ok'); $('stAgentTxt').textContent = on ? 'Hana menganalisa…' : 'Hana siap';
  if (!on && $('app').classList.contains('chat-min')) chatUnread = true;
  paintChatDot();
}
async function send() {
  if (running) { running.abort(); post('/api/agent/stop', {}).catch(() => {}); return; }
  const message = $('input').value.trim(); if (!message) return;
  const t = cur(), context = { symbol: t.symbol, interval: t.interval, source: srcOf(t.symbol) };
  $('input').value = '';
  const box = $('msgs');
  if (!threadId) box.innerHTML = '';
  box.append(userBlock({ text: message, context }));
  const wrap = el('div', null, 'm-ai'), tb = toolsBox([], 0, false), body = el('div', null, 'caret');
  tb.hidden = true; wrap.append(tb, body); box.append(wrap); box.scrollTop = box.scrollHeight;
  const toolList = []; let live = '', errs = 0;
  const ac = new AbortController(); running = ac; setRunning(true);
  try {
    const res = await fetch('/api/agent/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ threadId, message, model: $('modelSel').value, context }), signal: ac.signal });
    if (!res.ok) { const j = await res.json().catch(() => ({})); throw new Error(j.error || 'HTTP ' + res.status); }
    const reader = res.body.getReader(), dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read(); if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const chunk = buf.slice(0, i); buf = buf.slice(i + 2);
        if (!chunk.startsWith('data: ')) continue;
        const ev = JSON.parse(chunk.slice(6));
        if (ev.type === 'thread') { threadId = ev.threadId; store.set('desk-thread', String(threadId)); }
        else if (ev.type === 'init' && ev.mcpDown && ev.mcpDown.length) toast('MCP tidak terhubung: ' + ev.mcpDown.join(', '), 'neg');
        else if (ev.type === 'text') { live += ev.text; body.innerHTML = md(live); }
        else if (ev.type === 'turn') { if (live && !live.endsWith('\n\n')) live += '\n\n'; }
        else if (ev.type === 'tool') { toolList.push({ id: ev.id, name: ev.name, input: ev.input }); tb.hidden = false; tb.update(toolList, errs); }
        else if (ev.type === 'tool_result') { const x = toolList.find(t => t.id === ev.id); if (x) x.ok = ev.ok; if (!ev.ok) errs++; tb.update(toolList, errs); pollDesk(); }
        else if (ev.type === 'done') {
          body.classList.remove('caret');
          body.innerHTML = md(ev.text || live);
          if (ev.error) wrap.append(el('div', ev.error, 'm-err'));
          wrap.append(el('div', ['Hana', ev.durationMs ? (ev.durationMs / 1000).toFixed(1) + ' dtk' : null, ev.costUsd != null ? '$' + ev.costUsd.toFixed(3) : null].filter(Boolean).join(' · '), 'm-meta'));
        }
        box.scrollTop = box.scrollHeight;
      }
    }
  } catch (e) {
    body.classList.remove('caret');
    if (e.name !== 'AbortError') wrap.append(el('div', e.message, 'm-err')); else wrap.append(el('div', 'Dihentikan.', 'm-meta'));
  } finally {
    running = null; setRunning(false); pollDesk();
  }
}
$('sendBtn').onclick = send;
$('input').onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } };
// Model dari provider yang dipilih di `npm run setup` (Claude dan/atau ChatGPT).
async function loadModels() {
  const sel = $('modelSel');
  try {
    const r = await api('/api/agent/models');
    sel.innerHTML = '';
    for (const p of r.providers) {
      const list = r.models.filter(m => m.provider === p.id);
      const parent = r.providers.length > 1 ? sel.appendChild(Object.assign(document.createElement('optgroup'), { label: p.label })) : sel;
      for (const m of list) parent.append(Object.assign(document.createElement('option'), { value: m.key, textContent: r.providers.length > 1 ? m.label.replace(/^Claude /, '') : m.label }));
    }
    const saved = store.get('desk-model', '');
    sel.value = r.models.some(m => m.key === saved) ? saved : r.default;
  } catch (e) { /* server lama: biarkan server memilih default */ }
}
loadModels();
$('modelSel').onchange = e => store.set('desk-model', e.target.value);

// ===== Status MT5 + akun =====
let mt5State = { connected: false }, acct = null;
async function pollMt5() {
  const was = mt5State.connected;
  try {
    mt5State = await api('/api/mt5/status');
  } catch (e) { mt5State = { connected: false, error: e.message }; }
  $('stMt5').className = 'live ' + (mt5State.connected ? 'ok' : 'bad');
  $('stMt5Txt').textContent = mt5State.connected ? 'MT5 terhubung' : `MT5: ${mt5State.error || 'tidak terhubung'}`;
  if (mt5State.connected !== was && srcOf(cur().symbol) === 'mt5') loadChart(true);
  pollAccount();
}
async function pollAccount() {
  const box = $('acct');
  if (!mt5State.connected) { if (acct) { acct = null; renderLines(); } box.textContent = ''; return; }
  try {
    acct = await api('/api/mt5/account');
    renderLines(); // garis entry/SL/TP trade berjalan ikut diperbarui
    const a = acct.account, cur$ = a.currency || '';
    const fl = Number(a.profit) || 0;
    box.innerHTML = '';
    for (const [k, v] of [['Balance', a.balance], ['Equity', a.equity], ['Margin', a.margin], ['Free', a.margin_free]]) { box.append(el('span', k + ' ', 'muted'), el('span', `${fmt(v)} ${cur$}  `, 'num')); }
    box.append(el('span', 'Floating ', 'muted'), el('span', `${fl >= 0 ? '+' : ''}${fmt(fl)}  `, 'num ' + (fl >= 0 ? 'pos' : 'neg')));
    const demo = /demo|contest/i.test(String(a.type)) || /trial|demo/i.test(String(a.server));
    box.append(el('span', `${demo ? 'DEMO' : 'REAL'} · ${a.server || ''}`, 'chip ' + (demo ? '' : 'neg')));
    if (dockTab === 'trade') renderDock();
  } catch (e) { box.textContent = ''; }
}

// ===== Close posisi MT5 dari tab Trade =====
// Klik Close -> modal peringatan (bisa dimatikan dengan "Jangan tanya lagi", disimpan di browser) ->
// POST /api/mt5/close. Server mengecek ulang ticket dan simbol terhadap posisi yang masih terbuka.
const closing = new Set();
function closeBtn(x) {
  const id = String(x.position_id ?? x.ticket);
  const b = btn(closing.has(id) ? 'Menutup…' : 'Close', () => askClose(x), 'xclose');
  b.disabled = closing.has(id); b.title = `Close posisi #${id} di MT5`;
  return b;
}
function askClose(x) {
  if (store.get('desk-close-noconfirm') === '1') return doClose(x);
  const id = String(x.position_id ?? x.ticket), side = String(x.action || x.type || '').toUpperCase(), pl = Number(x.profit);
  const a = acct && acct.account, demo = a && (/demo|contest/i.test(String(a.type)) || /trial|demo/i.test(String(a.server)));
  $('closeWhat').textContent = `#${id} · ${side} ${x.volume} lot ${x.symbol} · profit saat ini ${Number.isFinite(pl) ? (pl >= 0 ? '+' : '') + fmt(pl) : '-'} ${(a && a.currency) || ''}`;
  $('closeWarn').textContent = `Posisi ditutup di harga pasar saat order sampai di MT5, jadi hasil akhirnya bisa berbeda dari angka di atas. Tindakan ini tidak bisa dibatalkan.${demo ? '' : ` Akun aktif ${a ? a.server : ''} adalah akun REAL (uang asli).`}`;
  $('closeWarn').className = demo ? '' : 'neg';
  $('closeSkip').checked = false;
  const dlg = $('closeDlg');
  $('closeOk').onclick = () => { if ($('closeSkip').checked) store.set('desk-close-noconfirm', '1'); dlg.close(); doClose(x); };
  dlg.showModal(); $('closeCancel').focus();
}
async function doClose(x) {
  const id = String(x.position_id ?? x.ticket);
  if (closing.has(id)) return;
  closing.add(id); if (dockTab === 'trade') renderDock();
  try {
    await post('/api/mt5/close', { ticket: id, symbol: x.symbol });
    toast(`Posisi #${id} ${x.symbol} ditutup`, 'pos');
  } catch (e) { toast(`Gagal close #${id}: ${e.message}`, 'neg'); }
  closing.delete(id);
  await pollAccount(); pollDesk();
}
$('closeCancel').onclick = () => $('closeDlg').close();

// ===== Modal statistik akun: balance, PnL harian, winrate =====
let statsDays = +store.get('desk-stats-days', '30') || 30, statsTimer = null;
const signed = v => `${v >= 0 ? '+' : ''}${fmt(v)}`;
function statCard(label, value, cls, sub, area) {
  const c = el('div', null, 'card' + (area ? ' ' + area : '')); c.append(el('div', label, 'k'), el('div', value, 'v ' + (cls || '')));
  if (sub) c.append(sub);
  return c;
}
function statLines(rows) {
  const d = el('div', null, 's');
  rows.forEach(([k, v, cls], i) => { if (i) d.append(el('br')); d.append(k + ' '); const b = el('b', v); if (cls) b.className = cls; d.append(b); });
  return d;
}
async function loadStats() {
  const body = $('statsBody');
  if (!mt5State.connected) { body.innerHTML = ''; body.append(el('div', 'MT5 tidak terhubung. Buka terminal MT5 untuk melihat statistik akun.', 'msg')); $('statsAcct').textContent = ''; return; }
  let r;
  try { r = await api(`/api/mt5/stats?days=${statsDays}${statsMonth ? '&month=' + statsMonth : ''}`); } catch (e) { body.innerHTML = ''; body.append(el('div', `Gagal memuat statistik: ${e.message}. Dicoba lagi tiap 10 detik selama modal terbuka.`, 'msg')); return; }
  const a = r.account, cy = a.currency || '';
  const demo = /demo|contest/i.test(String(a.type)) || /trial|demo/i.test(String(a.server));
  $('statsAcct').textContent = `${demo ? 'DEMO' : 'REAL'} · ${a.server || ''}`; $('statsAcct').className = 'chip ' + (demo ? '' : 'neg');
  const t = r.today, p = r.period;
  const dayTotal = t.pnl + r.floating, startBal = (Number(a.balance) || 0) - t.pnl;
  const dayPct = startBal > 0 ? dayTotal / startBal * 100 : null;
  body.innerHTML = '';
  body.append(statCard('Balance', `${fmt(a.balance)} ${cy}`, '', statLines([
    ['Equity', `${fmt(a.equity)} ${cy}`], ['Free margin', `${fmt(a.margin_free)} ${cy}`], ['Posisi terbuka', String(r.openPositions)],
  ]), 'a-bal'));
  body.append(statCard('PnL hari ini', `${signed(dayTotal)} ${cy}`, dayTotal > 0 ? 'pos' : dayTotal < 0 ? 'neg' : '', statLines([
    ['Realized', `${signed(t.pnl)}`, t.pnl > 0 ? 'pos' : t.pnl < 0 ? 'neg' : ''],
    ['Floating', `${signed(r.floating)}`, r.floating > 0 ? 'pos' : r.floating < 0 ? 'neg' : ''],
    ['Dari balance awal hari', dayPct == null ? '-' : `${dayPct >= 0 ? '+' : ''}${dayPct.toFixed(2)}%`],
    ['Ditutup hari ini', `${t.trades} posisi (${t.wins} W / ${t.losses} L)`],
  ]), 'a-pnl'));
  const seg = el('div', null, 'seg');
  for (const d of [7, 30, 90]) {
    const b = el('button', `${d} hari`); b.classList.toggle('on', d === statsDays);
    b.onclick = () => { statsDays = d; store.set('desk-stats-days', String(d)); loadStats(); };
    seg.append(b);
  }
  const wr = statCard('Winrate', p.winrate == null ? '-' : `${p.winrate.toFixed(1)}%`, p.winrate == null ? '' : p.winrate >= 50 ? 'pos' : 'neg', null, 'a-wr');
  if (p.trades) { const bar = el('div', null, 'bar'); const i = el('i'); i.style.width = (p.wins / p.trades * 100) + '%'; bar.append(i); wr.append(bar); }
  wr.append(statLines([
    ['Trade', p.trades ? `${p.trades} (${p.wins} W / ${p.losses} L)` : 'belum ada'],
    ['PnL periode', `${signed(p.pnl)} ${cy}`, p.pnl > 0 ? 'pos' : p.pnl < 0 ? 'neg' : ''],
    ['Profit factor', p.profitFactor == null ? '-' : String(p.profitFactor)],
  ]), seg);
  body.append(wr);
  body.append(sessionCard(p, cy), calendarCard(r.calendar, cy, r.at));
}

// Entry per sesi (jam buka posisi, WIB) pada periode yang dipilih.
function sessionCard(p, cy) {
  const c = el('div', null, 'card a-sess');
  c.append(el('div', `Entry per sesi · ${p.days} hari`, 'k'));
  const tb = el('table', null, 'sess'), hr = el('tr');
  for (const h of ['Sesi', 'Entry', 'W / L', 'Winrate', 'PnL']) hr.append(el('th', h));
  tb.append(hr);
  const total = p.sessions.reduce((a, s) => a + s.trades, 0);
  for (const s of p.sessions) {
    if (s.key === 'off' && !s.trades) continue; // baris "di luar sesi" hanya bila ada entry
    const tr = el('tr'), name = el('td', s.name); name.append(el('small', s.label));
    const cnt = el('td', String(s.trades), 'cnt');
    if (total && s.trades) cnt.append(el('small', `${Math.round(s.trades / total * 100)}%`));
    tr.append(name, cnt, el('td', s.trades ? `${s.wins} / ${s.losses}` : '-'),
      el('td', s.winrate == null ? '-' : `${s.winrate.toFixed(0)}%`, s.winrate == null ? '' : s.winrate >= 50 ? 'pos' : 'neg'),
      el('td', s.trades ? `${signed(s.pnl)} ${cy}` : '-', s.pnl > 0 ? 'pos' : s.pnl < 0 ? 'neg' : ''));
    tb.append(tr);
  }
  c.append(tb);
  return c;
}

// Kalender PnL harian (hari WIB saat posisi ditutup). Warna sel makin pekat untuk PnL makin besar.
let statsMonth = null; // null = bulan berjalan
const BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
function shiftMonth(m, k) { const [y, mo] = m.split('-').map(Number), d = new Date(Date.UTC(y, mo - 1 + k, 1)); return d.toISOString().slice(0, 7); }
function calendarCard(cal, cy, now) {
  const c = el('div', null, 'card a-cal'), hd = el('div', null, 'hd');
  const [y, mo] = cal.month.split('-').map(Number), today = new Date(now + 7 * 3600e3).toISOString().slice(0, 10);
  const prev = el('button', '‹', 'nav'), next = el('button', '›', 'nav');
  prev.title = 'Bulan sebelumnya'; next.title = 'Bulan berikutnya';
  next.disabled = cal.month >= today.slice(0, 7);
  prev.onclick = () => { statsMonth = shiftMonth(cal.month, -1); loadStats(); };
  next.onclick = () => { const m = shiftMonth(cal.month, 1); statsMonth = m >= today.slice(0, 7) ? null : m; loadStats(); };
  const tot = el('span', `${signed(cal.pnl)} ${cy}`, cal.pnl > 0 ? 'pos' : cal.pnl < 0 ? 'neg' : '');
  hd.append(el('div', `Kalender PnL · ${BULAN[mo - 1]} ${y}`, 'k'), tot, prev, next);
  c.append(hd);
  const grid = el('div', null, 'cal');
  for (const w of ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min']) grid.append(el('div', w, 'wd'));
  const first = new Date(Date.UTC(y, mo - 1, 1)), nDays = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  const lead = (first.getUTCDay() + 6) % 7; // Senin = kolom pertama
  const maxAbs = Math.max(1, ...Object.values(cal.days).map(d => Math.abs(d.pnl)));
  for (let i = 0; i < lead; i++) grid.append(el('div', null, 'd out'));
  for (let d = 1; d <= nDays; d++) {
    const key = `${cal.month}-${String(d).padStart(2, '0')}`, x = cal.days[key], cell = el('div', null, 'd');
    if (key === today) cell.classList.add('today');
    cell.append(el('span', String(d), 'n'));
    if (x) {
      const col = x.pnl > 0 ? COL.buy : x.pnl < 0 ? COL.sl : null;
      if (col) cell.style.background = hexA(col, 0.12 + 0.3 * Math.abs(x.pnl) / maxAbs);
      cell.append(el('span', Math.abs(x.pnl) >= 100 ? `${x.pnl > 0 ? '+' : '-'}${Math.round(Math.abs(x.pnl)).toLocaleString('en-US')}` : signed(x.pnl), 'p ' + (x.pnl > 0 ? 'pos' : x.pnl < 0 ? 'neg' : '')), el('span', `${x.trades} posisi`, 'c'));
      cell.title = `${key}: ${signed(x.pnl)} ${cy}, ${x.trades} posisi ditutup (${x.wins} profit)`;
    }
    grid.append(cell);
  }
  c.append(grid, statLines([['Hari hijau / merah', `${cal.green} / ${cal.red}`], ['Posisi ditutup', String(cal.trades)]]));
  return c;
}
function openStats() {
  const dlg = $('statsDlg');
  if (!$('statsBody').children.length) $('statsBody').append(el('div', 'Memuat…', 'msg'));
  dlg.showModal(); loadStats();
  clearInterval(statsTimer); statsTimer = setInterval(loadStats, 10000);
}
$('statsBtn').onclick = openStats;
$('statsClose').onclick = () => $('statsDlg').close();
$('statsDlg').addEventListener('close', () => clearInterval(statsTimer));
$('statsDlg').addEventListener('click', e => { if (e.target === $('statsDlg')) $('statsDlg').close(); }); // klik di luar kotak

// ===== Mulai =====
applyTheme(store.get('dl-theme') === 'light' ? 'light' : 'dark');
renderTabs();
pollMt5().then(() => loadChart(true));
pollDesk().then(loadThread);
setInterval(() => loadChart(false), 10000);
setInterval(loadFvg, 60000);
setInterval(pollDesk, 3000);
setInterval(pollMt5, 15000);
setInterval(() => { if (mt5State.connected) pollAccount(); pollAuto(); }, 5000);
setInterval(pollAccounts, 30000);
pollAuto(); setTimeout(pollAccounts, 1500);

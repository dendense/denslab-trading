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

const TFS = [['5', 'M5'], ['15', 'M15'], ['60', 'H1'], ['240', 'H4'], ['D', 'D1']];
const TF_SEC = { 1: 60, 5: 300, 15: 900, 30: 1800, 60: 3600, 240: 14400, D: 86400, W: 604800 };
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
const COL = { sl: '#f6465d', tp: '#22d3ee', zone: '#f0a63b', inval: '#f0a63b', alert: '#f0b90b', prop: '#3b82f6', line: '#c9d1d9' };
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
const emas = [line('#58a6ff'), line('#e3b341'), line('#bc8cff', 2)];
let emaOn = store.get('desk-ema', '1') === '1';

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

let loadSeq = 0;
async function loadChart(fit) {
  const t = cur(), seq = ++loadSeq, isMt5 = srcOf(t.symbol) === 'mt5';
  if (isMt5 && !mt5State.connected) {
    data = null; candles.setData([]); volume.setData([]); emas.forEach(s => s.setData([]));
    chartMsg(`${t.symbol} adalah simbol MT5. ${mt5State.error || 'MT5 tidak terhubung'}.`);
    renderLines(); return;
  }
  try {
    const d = await api(`/api/analysis?symbol=${encodeURIComponent(t.symbol)}&interval=${t.interval}${isMt5 ? '&source=mt5' : ''}`);
    if (seq !== loadSeq) return;
    data = d; chartMsg('');
    candles.setData(d.candles);
    volume.setData(d.candles.map(c => ({ time: c.time, value: c.volume, color: c.close >= c.open ? 'rgba(46,189,133,.35)' : 'rgba(246,70,93,.35)' })));
    const s = d.analysis.series;
    [s.ema20, s.ema50, s.ema200].forEach((x, i) => { emas[i].setData(x); emas[i].applyOptions({ visible: emaOn }); });
    if (fit) chart.timeScale().setVisibleLogicalRange({ from: d.candles.length - 150, to: d.candles.length + 12 });
    const last = d.candles[d.candles.length - 1];
    showLegend(last);
    const p = $('symPrice'); p.textContent = fmt(last.close);
    const dayStart = Math.floor(last.time / 86400) * 86400;
    const open = (d.candles.find(c => c.time >= dayStart) || d.candles[0]).open;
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
  for (const d of symItems(deskData.drawings, x => x.kind === 'hline')) add(d.price, d.color || COL.line, d.text, d.dashed ? 2 : 0);
  for (const a of symItems(deskData.alerts, x => x.status === 'active')) add(a.price, COL.alert, `Alert ${a.cond === 'above' ? '↑' : '↓'} ${a.note || ''}`.slice(0, 48), 1);
  for (const p of symItems(deskData.proposals, x => x.status === 'pending')) {
    if (p.price) add(p.price, COL.prop, `Proposal #${p.id} ${p.side}`, 2);
  }
  drawOverlay();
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
  return ts.logicalToCoordinate(logical);
}
const hexA = (hex, a) => { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; };

let ovRaf = 0;
function drawOverlay() { if (!ovRaf) ovRaf = requestAnimationFrame(paintOverlay); }
function paintOverlay() {
  ovRaf = 0;
  const cv = $('overlay'), ctx = cv.getContext('2d'), size = chart.paneSize(), dpr = window.devicePixelRatio || 1;
  cv.style.width = size.width + 'px'; cv.style.height = size.height + 'px';
  cv.width = size.width * dpr; cv.height = size.height * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, size.width, size.height);
  if (!deskData || !data) return;
  const y = p => candles.priceToCoordinate(p);
  const W = size.width;
  ctx.font = '11px -apple-system,BlinkMacSystemFont,sans-serif'; ctx.textBaseline = 'bottom';
  const band = (p1, p2, color, label) => {
    const a = y(p1), b = y(p2); if (a == null || b == null) return;
    ctx.fillStyle = hexA(color, 0.1); ctx.fillRect(0, Math.min(a, b), W, Math.abs(a - b) || 1);
    if (label) { ctx.fillStyle = color; ctx.fillText(label, 8, Math.min(a, b) - 2); }
  };
  for (const p of symItems(deskData.plans, x => x.status === 'active' || x.status === 'triggered')) band(p.entryFrom, p.entryTo, COL.zone, '');
  for (const d of symItems(deskData.drawings)) {
    const color = d.color || (d.kind === 'zone' ? COL.zone : '#58a6ff');
    if (d.kind === 'zone') band(d.price, d.price2, color, d.text);
    else if (d.kind === 'trend') {
      const x1 = timeX(d.time), x2 = timeX(d.time2), y1 = y(d.price), y2 = y(d.price2);
      if ([x1, x2, y1, y2].some(v => v == null)) continue;
      ctx.strokeStyle = color; ctx.lineWidth = 1.5; ctx.setLineDash(d.dashed ? [5, 4] : []);
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); ctx.setLineDash([]);
      if (d.arrow) {
        const ang = Math.atan2(y2 - y1, x2 - x1), L = 9;
        ctx.beginPath(); ctx.moveTo(x2, y2);
        ctx.lineTo(x2 - L * Math.cos(ang - 0.45), y2 - L * Math.sin(ang - 0.45));
        ctx.moveTo(x2, y2); ctx.lineTo(x2 - L * Math.cos(ang + 0.45), y2 - L * Math.sin(ang + 0.45)); ctx.stroke();
      }
      if (d.text) { ctx.fillStyle = color; const tw = ctx.measureText(d.text).width; ctx.fillText(d.text, Math.max(4, Math.min(x1 + 6, W - tw - 4)), y1 - 6); }
    } else if (d.kind === 'label') {
      const x = timeX(d.time), py = y(d.price); if (x == null || py == null) continue;
      ctx.fillStyle = color; ctx.font = '600 11px -apple-system,BlinkMacSystemFont,sans-serif';
      ctx.fillText(d.text || '•', x - ctx.measureText(d.text || '•').width / 2, py - 4);
      ctx.font = '11px -apple-system,BlinkMacSystemFont,sans-serif';
    }
  }
}
chart.timeScale().subscribeVisibleLogicalRangeChange(drawOverlay);
new ResizeObserver(drawOverlay).observe($('chartWrap'));
// Skala harga bisa berubah tanpa event range (auto-scale); cek ringan tiap 250 ms.
let lastScaleKey = '';
setInterval(() => { if (!data) return; const k = candles.priceToCoordinate(data.candles[data.candles.length - 1].close) + '|' + chart.paneSize().height; if (k !== lastScaleKey) { lastScaleKey = k; drawOverlay(); } }, 250);

// ===== Tab chart & toolbar =====
function renderTabs() {
  const box = $('ctabs'); box.innerHTML = '';
  tabs.forEach((t, i) => {
    const b = el('button', null, 'ctab' + (i === active ? ' on' : ''));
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
  $('toggleEma').classList.toggle('primary', emaOn);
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
$('toggleEma').onclick = () => { emaOn = !emaOn; store.set('desk-ema', emaOn ? '1' : '0'); emas.forEach(s => s.applyOptions({ visible: emaOn })); renderTabs(); };
$('clearDraw').onclick = async () => {
  if (!confirm(`Hapus semua gambar agent di ${cur().symbol}? Plan dan alert tidak ikut terhapus.`)) return;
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
document.querySelectorAll('#dockTabs [data-t]').forEach(b => { b.onclick = () => { dockTab = b.dataset.t; store.set('desk-dock', dockTab); $('dock').classList.remove('min'); renderDock(); }; });
$('dockMin').onclick = () => { $('dock').classList.toggle('min'); $('dockMin').textContent = $('dock').classList.contains('min') ? '▴' : '▾'; };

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
        return [kind, pick(x, ['ticket', 'position_ticket', 'order_ticket']), pick(x, ['symbol']), pick(x, ['type']), pick(x, ['volume', 'volume_current', 'volume_initial']),
          fmt(pick(x, ['price_open', 'price'])), fmt(pick(x, ['sl'])), fmt(pick(x, ['tp'])), fmt(pick(x, ['price_current'])), pl == null ? '-' : { t: fmt(pl), cls: pl >= 0 ? 'pos' : 'neg' }];
      });
      body.append(table(['Jenis', 'Ticket', 'Simbol', 'Tipe', 'Lot', 'Open', 'SL', 'TP', 'Harga', 'Profit'], rows));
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
    body.append(el('div', '*Estimasi biaya setara API dari CLI. Dengan langganan Claude, ini memakai kuota langganan, bukan tagihan per token.', 'muted formrow'));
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
  const meta = [m.model, m.costUsd != null ? '$' + m.costUsd.toFixed(3) : null, when(m.at)].filter(Boolean).join(' · ');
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
    box.append(el('div', 'Tanya soal chart yang sedang dibuka. Agent membaca data candle dan indikator sebagai angka (bukan screenshot), mencari berita, lalu bisa menggambar plan, memasang alert, dan menyiapkan proposal order yang menunggu konfirmasimu.', 'muted'));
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
  $('stAgent').className = 'live ' + (on ? 'w' : 'ok'); $('stAgentTxt').textContent = on ? 'Agent berjalan…' : 'Agent siap';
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
          wrap.append(el('div', [ev.durationMs ? (ev.durationMs / 1000).toFixed(1) + ' dtk' : null, ev.costUsd != null ? '$' + ev.costUsd.toFixed(3) : null].filter(Boolean).join(' · '), 'm-meta'));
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
$('modelSel').value = store.get('desk-model', 'opus');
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
  if (!mt5State.connected) { acct = null; box.textContent = ''; return; }
  try {
    acct = await api('/api/mt5/account');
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

// ===== Mulai =====
applyTheme(store.get('dl-theme') === 'light' ? 'light' : 'dark');
renderTabs();
pollMt5().then(() => loadChart(true));
pollDesk().then(loadThread);
setInterval(() => loadChart(false), 10000);
setInterval(pollDesk, 3000);
setInterval(pollMt5, 15000);
setInterval(() => { if (mt5State.connected) pollAccount(); pollAuto(); }, 5000);
setInterval(pollAccounts, 30000);
pollAuto(); setTimeout(pollAccounts, 1500);

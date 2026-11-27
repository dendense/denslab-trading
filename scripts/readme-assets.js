'use strict';
// Membuat aset README di docs/assets: header (terang/gelap) dan showcase halaman Desk.
// Semua angka di showcase FIKTIF dan deterministik (seed tetap); tidak ada data akun asli.
// Pakai: node scripts/readme-assets.js
const fs = require('fs');
const path = require('path');

const OUT = path.join(__dirname, '..', 'docs', 'assets');
fs.mkdirSync(OUT, { recursive: true });

const SANS = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif";
const MONO = "ui-monospace, 'SF Mono', Menlo, Consolas, monospace";
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const C = {
  bg: '#0d0f13', s1: '#14171d', s2: '#1b1f27', s3: '#262b36', text: '#e8ebf0', muted: '#8a93a3',
  up: '#2ebd85', down: '#f6465d', warn: '#f0b90b', accent: '#3b82f6', zone: '#f0a63b', tp: '#22d3ee',
  ema20: '#58a6ff', ema50: '#e3b341', ema200: '#bc8cff',
};

// ===== Header =====
function header(dark) {
  const ink = dark ? '#e8ebf0' : '#181c23', sub = dark ? '#58a6ff' : '#2563eb';
  const tileTop = dark ? '#1f2430' : '#1b1f27', tileBot = dark ? '#0d0f13' : '#14171d', stroke = dark ? '#2a303c' : '#262b36';
  // Tiga candle + garis tren di dalam tile (koordinat lokal 0..24, diskalakan).
  const candle = (x, o, c, h, l, col) => `<line x1="${x}" y1="${h}" x2="${x}" y2="${l}" stroke="${col}" stroke-width="0.9" stroke-linecap="round"/><rect x="${x - 1.6}" y="${Math.min(o, c)}" width="3.2" height="${Math.abs(o - c)}" rx="0.8" fill="${col}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1100" height="260" viewBox="0 0 1100 260" role="img" aria-label="Denslab Trading">
<title>Denslab Trading</title>
<defs>
<radialGradient id="glow" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#3b82f6" stop-opacity=".55"/><stop offset="1" stop-color="#3b82f6" stop-opacity="0"/></radialGradient>
<linearGradient id="tile" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${tileTop}"/><stop offset="1" stop-color="${tileBot}"/></linearGradient>
</defs>
<ellipse cx="204" cy="206" rx="110" ry="34" fill="url(#glow)"/>
<rect x="120" y="46" width="168" height="168" rx="44" fill="url(#tile)" stroke="${stroke}" stroke-width="2"/>
<g transform="translate(150 76) scale(4.5)">
${candle(4, 14, 9, 7, 17, C.up)}${candle(10, 9, 13, 7, 15.5, C.down)}${candle(16, 13, 6, 4, 14.5, C.up)}
<path d="M1 21 L7 17.5 L12 19 L18 13.5 L23 15" fill="none" stroke="#3b82f6" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
</g>
<text x="326" y="152" font-family="${SANS}" font-weight="700" font-size="96" letter-spacing="-3" fill="${ink}">denslab<tspan fill="${sub}">/trading</tspan></text>
<text x="330" y="196" font-family="${MONO}" font-size="20" letter-spacing="1" fill="${dark ? '#8a93a3' : '#667085'}">chart · agent · MetaTrader 5 · paper &amp; demo</text>
</svg>
`;
}

// ===== Data fiktif =====
let seed = 42;
const rnd = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
const N = 96, bars = [];
let p = 3712;
for (let i = 0; i < N; i++) {
  const drift = i < 58 ? -2.6 : i < 64 ? 3.5 : i < 80 ? 2.2 : -0.6;
  const o = p, c = o + drift + (rnd() - 0.5) * 16;
  bars.push({ o, c, h: Math.max(o, c) + rnd() * 8, l: Math.min(o, c) - rnd() * 8 });
  p = c;
}
const ema = n => { const k = 2 / (n + 1); let e = bars[0].c; return bars.map(b => (e = b.c * k + e * (1 - k))); };
const e20 = ema(20), e50 = ema(50), e200 = bars.map((b, i) => 3745 - i * 1.05);
const last = bars[N - 1].c;

// ===== Showcase Desk =====
function showcase() {
  const W = 1600, H = 1040, chatX = 1196;
  const cx0 = 16, cx1 = 1104, cy0 = 150, cy1 = 716; // area chart
  const pMax = 3730, pMin = 3470;
  const Y = v => cy0 + (pMax - v) / (pMax - pMin) * (cy1 - cy0);
  const step = (cx1 - cx0 - 70) / N, X = i => cx0 + 10 + i * step + step / 2;
  const o = [];
  const rect = (x, y, w, h, fill, rx = 0, extra = '') => o.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${fill}" ${extra}/>`);
  const text = (x, y, s, { size = 13, fill = C.text, weight = 400, font = SANS, anchor = 'start' } = {}) =>
    o.push(`<text x="${x}" y="${y}" font-family="${font}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}">${esc(s)}</text>`);
  const line = (x1, y1, x2, y2, stroke, w = 1, dash = '') => o.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${stroke}" stroke-width="${w}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`);
  const chip = (x, y, s, fg, bg, size = 11) => { const w = s.length * size * 0.62 + 14; rect(x, y - size - 4, w, size + 9, bg, 5); text(x + 7, y, s, { size, fill: fg, weight: 600 }); return w; };

  rect(0, 0, W, H, C.bg);
  // Tab chart
  text(24, 34, 'Desk', { size: 16, weight: 700 });
  rect(16, 14, 0, 0, C.bg);
  let tx = 92;
  for (const [t, on] of [['XAUUSD / H1', true], ['USTEC / H1', false], ['BTCUSDT / H4', false]]) {
    if (on) rect(tx, 10, 150, 40, C.s1, 10);
    text(tx + 16, 36, t, { size: 14, fill: on ? C.text : C.muted, weight: on ? 600 : 400 });
    tx += 160;
  }
  text(tx + 4, 36, '+', { size: 18, fill: C.muted });
  chip(chatX - 10, 36, 'DEMO', C.up, 'rgba(46,189,133,.18)', 12);
  rect(chatX + 60, 14, 300, 32, C.s2, 8);
  text(chatX + 74, 35, 'DEMO 10000001 · Broker-Demo', { size: 13 });
  text(chatX + 340, 35, '▾', { size: 13, fill: C.muted });
  // Toolbar
  rect(0, 56, chatX - 12, 52, C.s1);
  text(20, 89, 'XAUUSD', { size: 17, weight: 700 });
  chip(102, 88, 'MT5', C.warn, 'rgba(240,185,11,.18)');
  rect(150, 66, 220, 32, C.s2, 8);
  ['M5', 'M15', 'H1', 'H4', 'D1'].forEach((t, i) => { if (t === 'H1') rect(152 + i * 43, 69, 42, 26, '#2f3644', 6); text(173 + i * 43, 87, t, { size: 13, fill: t === 'H1' ? C.text : C.muted, weight: t === 'H1' ? 600 : 400, anchor: 'middle' }); });
  text(390, 89, last.toFixed(2), { size: 16, weight: 600, font: MONO });
  text(476, 89, '+0.84%', { size: 14, fill: C.up, font: MONO });
  rect(chatX - 210, 66, 110, 32, C.s2, 8); text(chatX - 155, 87, 'Hapus gambar', { size: 13, anchor: 'middle' });
  rect(chatX - 90, 66, 64, 32, C.accent, 8); text(chatX - 58, 87, 'EMA', { size: 13, weight: 600, anchor: 'middle' });
  // Area chart
  rect(0, 108, chatX - 12, cy1 - 108 + 30, C.s1);
  for (let v = 3480; v <= 3720; v += 40) { line(cx0, Y(v), cx1 - 70, Y(v), C.s2); text(cx1 - 60, Y(v) + 4, v.toFixed(2), { size: 11, fill: C.muted, font: MONO }); }
  for (let i = 8; i < N; i += 16) line(X(i), cy0 - 20, X(i), cy1, C.s2);
  ['21 Nov', '22 Nov', '24 Nov', '25 Nov', '26 Nov', '27 Nov'].forEach((d, k) => text(X(8 + k * 16), cy1 + 20, d, { size: 11, fill: C.muted, anchor: 'middle' }));
  text(24, 132, 'XAUUSD · H1', { size: 12, weight: 600 }); text(112, 132, `O ${bars[N - 1].o.toFixed(2)}  H ${bars[N - 1].h.toFixed(2)}  L ${bars[N - 1].l.toFixed(2)}  C ${last.toFixed(2)}`, { size: 12, fill: C.muted, font: MONO });
  // Volume
  bars.forEach((b, i) => { const v = 10 + rnd() * 40; rect(X(i) - step * 0.32, cy1 - v, step * 0.64, v, b.c >= b.o ? 'rgba(46,189,133,.3)' : 'rgba(246,70,93,.3)'); });
  // Zona plan + garis
  const zoneLo = 3640, zoneHi = 3660, sl = 3686, tp = 3560, alertP = 3640, inval = 3700;
  rect(cx0, Y(zoneHi), cx1 - 70 - cx0, Y(zoneLo) - Y(zoneHi), 'rgba(240,166,59,.12)');
  text(cx0 + 8, Y(zoneHi) - 5, 'HH sweep zone', { size: 12, fill: C.zone });
  // EMA
  const pl = (arr, col, w) => o.push(`<polyline fill="none" stroke="${col}" stroke-width="${w}" points="${arr.map((v, i) => `${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join(' ')}"/>`);
  pl(e200, C.ema200, 2); pl(e50, C.ema50, 1.4); pl(e20, C.ema20, 1.4);
  // Candle
  bars.forEach((b, i) => {
    const col = b.c >= b.o ? C.up : C.down;
    line(X(i), Y(b.h), X(i), Y(b.l), col, 1.2);
    rect(X(i) - step * 0.32, Y(Math.max(b.o, b.c)), step * 0.64, Math.max(1.5, Math.abs(Y(b.o) - Y(b.c))), col);
  });
  // Garis harga dengan label di sumbu
  const pline = (v, col, title, dash = '', w = 1.4) => {
    line(cx0, Y(v), cx1 - 70, Y(v), col, w, dash);
    if (title) { const tw = title.length * 7 + 14; rect(cx1 - 74 - tw, Y(v) - 10, tw, 20, col, 3); text(cx1 - 74 - tw / 2, Y(v) + 4, title, { size: 12, fill: '#0d0f13', weight: 600, anchor: 'middle' }); }
    rect(cx1 - 68, Y(v) - 10, 66, 20, col, 3); text(cx1 - 35, Y(v) + 4, v.toFixed(2), { size: 11, fill: '#0d0f13', weight: 600, font: MONO, anchor: 'middle' });
  };
  pline(inval, C.zone, 'Plan #12 batal bila H4 close di atas', '', 1.6);
  pline(sl, C.down, 'Plan #12 SL', '', 2);
  pline(zoneHi, C.zone, 'Plan #12 sell zone', '6 4');
  pline(zoneLo, C.zone, '', '6 4');
  pline(alertP, C.warn, 'Alert ↑ cek close H1 kembali di bawah', '2 3');
  pline(tp, C.tp, 'Plan #12 TP1', '', 2);
  rect(cx1 - 68, Y(last) - 10, 66, 20, C.up, 3); text(cx1 - 35, Y(last) + 4, last.toFixed(2), { size: 11, fill: '#0d0f13', weight: 600, font: MONO, anchor: 'middle' });
  line(cx0, Y(last), cx1 - 70, Y(last), C.up, 1, '2 3');
  // Label swing + panah skenario
  const lo = bars.reduce((m, b, i) => (b.l < bars[m].l ? i : m), 0);
  text(X(lo), Y(bars[lo].l) + 22, 'LL', { size: 13, fill: '#bc8cff', weight: 700, anchor: 'middle' });
  text(X(lo) + 30, Y(bars[lo].l) + 22, '2-week low', { size: 12, fill: C.up });
  const hi = 78 + bars.slice(78).reduce((m, b, i, a) => (b.h > a[m].h ? i : m), 0);
  text(X(hi), Y(bars[hi].h) - 10, 'HH', { size: 13, fill: '#bc8cff', weight: 700, anchor: 'middle' });
  const ax1 = X(N - 1) + 10, ay1 = Y(3650), ax2 = cx1 - 90, ay2 = Y(3570);
  line(ax1, ay1, ax2, ay2, C.ema20, 1.6, '6 4');
  o.push(`<path d="M${ax2} ${ay2} l-10 -2 M${ax2} ${ay2} l-3 -10" stroke="${C.ema20}" stroke-width="1.6" fill="none"/>`);
  text(ax2 - 14, ay2 + 4, 'lalu short ke LL H1', { size: 12, fill: C.ema20, anchor: 'end' });

  // Dock
  const dy = cy1 + 34;
  rect(0, dy, chatX - 12, H - 32 - dy, C.s1);
  line(0, dy, chatX - 12, dy, C.s2);
  let dx = 20;
  for (const [t, n, on] of [['Trade', '', false], ['Plans', '2', true], ['Alerts', '1', false], ['Auto', 'ON', false], ['Journal', '', false], ['Runs', '', false]]) {
    text(dx, dy + 30, t, { size: 14, fill: on ? C.text : C.muted, weight: on ? 600 : 400 });
    const tw = t.length * 8.2;
    if (n) chip(dx + tw + 6, dy + 30, n, n === 'ON' ? C.up : C.muted, n === 'ON' ? 'rgba(46,189,133,.18)' : C.s3);
    if (on) rect(dx - 6, dy + 40, tw + 38, 2, C.accent);
    dx += tw + (n ? 64 : 34);
  }
  const cols = [['#', 20], ['Simbol', 60], ['Arah', 150], ['Zona entry', 210], ['SL', 380], ['TP1', 470], ['RR', 560], ['Trigger', 620], ['Auto demo', 900], ['Status', 1010]];
  cols.forEach(([h, x]) => text(x, dy + 72, h, { size: 12, fill: C.muted }));
  const rows = [
    ['12', 'XAUUSD', 'SELL', '3,640.00 – 3,660.00', '3,686.00', '3,560.00', '2.67', 'sweep HH H1 lalu close kembali di bawah', 'Ikut ✓', 'active'],
    ['11', 'USTEC', 'BUY', '25,980.0 – 26,040.0', '25,880.0', '26,320.0', '2.70', 'retest breakout H4', 'Tidak', 'active'],
  ];
  rows.forEach((r, k) => {
    const y = dy + 104 + k * 34;
    line(16, y - 22, chatX - 28, y - 22, C.s2);
    r.forEach((v, j) => {
      const x = cols[j][1];
      if (j === 2) text(x, y, v, { size: 13, fill: v === 'SELL' ? C.down : C.up, weight: 600 });
      else if (j === 8) { rect(x - 4, y - 16, v.length * 7.4 + 14, 22, v.startsWith('Ikut') ? C.up : C.s2, 6); text(x + 3, y, v, { size: 12, fill: v.startsWith('Ikut') ? '#fff' : C.text, weight: 600 }); }
      else if (j === 9) chip(x, y, v, C.muted, C.s3);
      else text(x, y, v, { size: 13, font: j >= 3 && j <= 6 ? MONO : SANS, fill: j === 7 ? C.muted : C.text });
    });
  });

  // Panel chat
  rect(chatX, 56, W - chatX, H - 32 - 56, C.s1);
  line(chatX, 56, chatX, H - 32, C.s2);
  text(chatX + 20, 88, 'Analisa XAU H1', { size: 15, weight: 600 });
  text(W - 24, 88, '＋  🗑', { size: 14, fill: C.muted, anchor: 'end' });
  line(chatX, 104, W, 104, C.s2);
  const q = ['Analisa chart ini: tren D1/H4/H1,', 'level penting, dan skenario'];
  rect(W - 24 - 290, 124, 290, 58, C.s3, 12);
  q.forEach((s, i) => text(W - 24 - 276, 148 + i * 20, s, { size: 13 }));
  text(W - 24, 200, 'XAUUSD · H1', { size: 11, fill: C.muted, anchor: 'end' });
  let y = 232;
  text(chatX + 20, y, '›  Memakai 6 tool', { size: 12, fill: C.muted }); y += 30;
  const para = [
    [['XAUUSD: masih bearish. Kenaikan ini', 700]], [['baru pantulan, bukan pembalikan.', 700]], null,
    [['Harga sekarang: ', 700], [`${last.toFixed(2)} (bid), +0.84% hari ini.`, 400]], null,
    [['Arah tren', 700]],
    [['•  D1 turun. ', 700], ['Di bawah EMA 20/50/200, RSI 31.', 400]],
    [['•  H4 turun. ', 700], ['Struktur LH/LL, EMA50 > harga.', 400]],
    [['•  H1 campuran. ', 700], ['Pantulan dari LL ke HH.', 400]], null,
    [['Yang mendorong harga', 700]],
    [['Yield riil naik dan dolar menguat setelah', 400]], [['data inflasi AS (sumber + tanggal dari', 400]], [['WebSearch).', 400]], null,
    [['Skenario: ', 700], ['tunggu sweep HH 3640–3660,', 400]], [['sell bila H1 close kembali di bawah.', 400]], [['SL 3686 · TP1 3560 · RR 2.67. Batal bila', 400]], [['H4 close di atas 3700.', 400]], null,
    [['Plan #12 disimpan dan digambar di chart;', 400]], [['alert dipasang di 3640.', 400]],
  ];
  for (const ln of para) {
    if (!ln) { y += 10; continue; }
    let parts = '';
    for (const [s, w] of ln) parts += `<tspan font-weight="${w}">${esc(s)}</tspan>`;
    o.push(`<text x="${chatX + 20}" y="${y}" font-family="${SANS}" font-size="14" fill="${C.text}">${parts}</text>`);
    y += 22;
  }
  text(chatX + 20, y + 4, 'opus · $0.21 · 27 Nov 14:05', { size: 11, fill: C.muted });
  rect(chatX + 14, H - 32 - 110, W - chatX - 28, 92, C.s2, 14);
  text(chatX + 30, H - 32 - 76, 'Tanya soal chart…', { size: 13, fill: C.muted });
  text(chatX + 30, H - 32 - 34, 'Opus  ▾', { size: 12, fill: C.muted });
  chip(chatX + 92, H - 32 - 34, 'XAUUSD · H1', C.muted, C.s3);
  o.push(`<circle cx="${W - 46}" cy="${H - 32 - 38}" r="16" fill="${C.accent}"/>`);
  text(W - 46, H - 32 - 33, '↑', { size: 15, fill: '#fff', weight: 700, anchor: 'middle' });

  // Status bar
  let sx = 16;
  for (const [t, col] of [['Bybit', C.up], ['MT5 terhubung', C.up], ['Agent siap', C.up], ['Auto aktif (demo)', C.up]]) {
    o.push(`<circle cx="${sx + 4}" cy="${H - 16}" r="4" fill="${col}"/>`); text(sx + 14, H - 12, t, { size: 12, fill: C.muted }); sx += t.length * 7 + 36;
  }
  text(sx + 10, H - 12, 'Balance 10,000.00 USD   Equity 10,084.50 USD   Margin 72.60 USD   Floating +84.50', { size: 12, fill: C.muted, font: MONO });
  text(W - 16, H - 12, 'Bukan nasihat keuangan · order butuh Konfirmasi', { size: 12, fill: C.muted, anchor: 'end' });

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Halaman Desk Denslab Trading: chart XAUUSD H1 dengan plan sell, SL, TP, alert dan panah skenario, dock Plans, dan panel chat agent">
<title>Desk Denslab Trading (data fiktif)</title>
${o.join('\n')}
</svg>
`;
}

fs.writeFileSync(path.join(OUT, 'readme-header-dark.svg'), header(true));
fs.writeFileSync(path.join(OUT, 'readme-header-light.svg'), header(false));
fs.writeFileSync(path.join(OUT, 'showcase-desk.svg'), showcase());
console.log('docs/assets: readme-header-dark.svg, readme-header-light.svg, showcase-desk.svg');

'use strict';
// Kalender ekonomi ForexFactory untuk agent Hana (tool get_calendar).
// Halaman forexfactory.com/calendar menolak akses otomatis, jadi dipakai ekspor JSON resmi ForexFactory
// (nfs.faireconomy.media, minggu berjalan). Feed ini membatasi frekuensi request, jadi hasilnya di-cache
// 30 menit di memori dan di data/cache; bila gagal mengambil, cache lama dipakai dengan tanda "basi".
// Feed tidak memuat angka actual: hasil rilis dicari lewat berita.
const fs = require('fs');
const path = require('path');

const FEED = process.env.FF_CALENDAR_URL || 'https://nfs.faireconomy.media/ff_calendar_thisweek.json';
const CACHE_FILE = process.env.FF_CACHE_FILE || path.join(__dirname, '..', 'data', 'cache', 'ff-calendar.json');
const TTL = 30 * 60 * 1000;
const RANK = { holiday: 0, low: 1, medium: 2, high: 3 };
const CCY = ['USD', 'EUR', 'GBP', 'JPY', 'AUD', 'NZD', 'CAD', 'CHF', 'CNY'];

let mem = null; // { at, events }

function readDisk() {
  try { const j = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8')); return Array.isArray(j.events) ? j : null; } catch (e) { return null; }
}
function writeDisk(c) {
  try { fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true }); fs.writeFileSync(CACHE_FILE, JSON.stringify(c)); } catch (e) { /* cache opsional */ }
}

// -> { events, at, stale }
async function week({ fetchImpl = fetch, now = Date.now() } = {}) {
  if (!mem) mem = readDisk();
  if (mem && now - mem.at < TTL) return { ...mem, stale: false };
  try {
    const res = await fetchImpl(FEED, { headers: { 'User-Agent': 'denslab-trading', Accept: 'application/json' }, signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const events = await res.json();
    if (!Array.isArray(events)) throw new Error('format feed berubah');
    mem = { at: now, events };
    writeDisk(mem);
    return { ...mem, stale: false };
  } catch (e) {
    if (mem) return { ...mem, stale: true, error: e.message };
    throw new Error('kalender ForexFactory tidak bisa diambil: ' + e.message);
  }
}

// Mata uang yang menggerakkan simbol. Akhiran broker (XAUUSDm, EURUSDc) diabaikan.
function symbolCurrencies(symbol) {
  const s = String(symbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (/^(XAU|XAG|GOLD|SILVER)/.test(s)) return ['USD'];
  if (/^(USTEC|NAS|US100|NDX|US30|DJ|SPX|US500|SP500|USOIL|WTI|UKOIL|BRENT|DXY)/.test(s)) return ['USD'];
  if (/^(GER|DE40|DAX|EU50|STOXX|FRA40)/.test(s)) return ['EUR'];
  if (/^(UK100|FTSE)/.test(s)) return ['GBP'];
  if (/^(JP225|NIKKEI|JPN)/.test(s)) return ['JPY'];
  if (/^(AUS200)/.test(s)) return ['AUD'];
  const a = s.slice(0, 3), b = s.slice(3, 6);
  if (CCY.includes(a) && CCY.includes(b)) return [a, b];
  return ['USD']; // kripto dan lainnya: dolar yang paling berpengaruh
}

const pad = n => String(n).padStart(2, '0');
const HARI = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
const BLN = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
function wib(ms) {
  const d = new Date(ms + 7 * 3600e3);
  return `${HARI[d.getUTCDay()]} ${pad(d.getUTCDate())} ${BLN[d.getUTCMonth()]} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}
function rel(ms, now) {
  const m = Math.round((ms - now) / 60000), a = Math.abs(m);
  const txt = a < 60 ? `${a}m` : a < 1440 ? `${Math.floor(a / 60)}j ${a % 60}m` : `${Math.floor(a / 1440)} hari ${Math.floor((a % 1440) / 60)}j`;
  return m >= 0 ? `dalam ${txt}` : `${txt} lalu`;
}

function format(cal, { currencies, impact = 'medium', hoursAhead = 120, hoursBack = 12, now = Date.now() } = {}) {
  const want = new Set((currencies && currencies.length ? currencies : ['USD']).map(c => String(c).toUpperCase()));
  const min = RANK[String(impact).toLowerCase()] ?? RANK.medium;
  const from = now - hoursBack * 3600e3, to = now + hoursAhead * 3600e3;
  const rows = cal.events
    .map(e => ({ ...e, ms: Date.parse(e.date) }))
    .filter(e => Number.isFinite(e.ms) && e.ms >= from && e.ms <= to)
    .filter(e => want.has(String(e.country).toUpperCase()) || String(e.country) === 'All')
    .filter(e => (RANK[String(e.impact).toLowerCase()] ?? 0) >= min)
    .sort((a, b) => a.ms - b.ms);
  const head = [
    `Kalender ekonomi ForexFactory (forexfactory.com/calendar) · ${[...want].join(', ')} · dampak ≥ ${Object.keys(RANK).find(k => RANK[k] === min)} · ${hoursBack} jam ke belakang s/d ${hoursAhead} jam ke depan · waktu WIB`,
    `Diambil ${wib(cal.at)} WIB${cal.stale ? ` (BASI: gagal memperbarui, ${cal.error})` : ''}. Feed tidak memuat angka actual; cek berita untuk hasil rilis.`,
  ];
  if (!rows.length) return [...head, 'Tidak ada event yang cocok di rentang ini.'].join('\n');
  const soon = rows.filter(e => e.impact === 'High' && e.ms > now && e.ms - now < 2 * 3600e3);
  const lines = rows.map(e => {
    const fp = [e.forecast && `forecast ${e.forecast}`, e.previous && `previous ${e.previous}`].filter(Boolean).join(', ');
    return `${wib(e.ms)} · ${e.country} · ${e.impact} · ${e.title}${fp ? ' · ' + fp : ''} · ${rel(e.ms, now)}`;
  });
  if (soon.length) head.push(`PERHATIAN: ${soon.length} event High dalam 2 jam: ${soon.map(e => e.title).join('; ')}.`);
  return [...head, ...lines].join('\n');
}

const _reset = () => { mem = null; }; // untuk tes

module.exports = { week, format, symbolCurrencies, FEED, _reset };

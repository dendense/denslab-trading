'use strict';
// Client MCP (Streamable HTTP) untuk MCP bawaan terminal MetaTrader 5 (build 6275+).
// Endpoint dari config/assistant.ini MT5: [MCP.MetaTrader] Endpoint=http://127.0.0.1:22346/mcp.
// MT5 berjalan lewat Wine di macOS; socket-nya langsung terbuka di localhost host.
//
// Pengaman: hanya tool di READ_TOOLS yang boleh dipanggil lewat callRead(). Eksekusi order lewat
// callTrade() dan hanya dipanggil server setelah user mengklik Konfirmasi pada proposal.
// Nama tool MT5 baru diketahui setelah terminal berjalan (lihat GET /api/mt5/tools); isi MAP di bawah.
const URL_ = process.env.MT5_MCP_URL || 'http://127.0.0.1:22346/mcp';

// Pemetaan fungsi Denslab → nama tool MCP MT5. Diisi setelah daftar tool dicek.
const MAP = {
  candles: null,   // { tool, args: (symbol, tf, limit) => ({...}), parse: result => candles[] }
  ticker: null,
  symbols: null,
  account: null,
  positions: null,
  order: null,     // eksekusi order; hanya lewat callTrade()
};
const READ_TOOLS = new Set(); // nama tool MT5 yang read-only (whitelist)

let session = null, nextId = 1, lastStatus = { connected: false, error: 'belum dicek', at: 0 }, toolCache = null;

async function post(body, sid) {
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
  if (sid) headers['Mcp-Session-Id'] = sid;
  const res = await fetch(URL_, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  const newSid = res.headers.get('mcp-session-id');
  if (res.status === 202 || body.id === undefined) return { sid: newSid };
  if (!res.ok) throw new Error(`MT5 MCP HTTP ${res.status}`);
  const type = res.headers.get('content-type') || '';
  const raw = await res.text();
  let msg = null;
  if (type.includes('text/event-stream')) {
    // Ambil pesan JSON-RPC dengan id yang sama dari baris "data:".
    for (const block of raw.split(/\n\n/)) {
      const data = block.split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5).trim()).join('');
      if (!data) continue;
      try { const j = JSON.parse(data); if (j.id === body.id) { msg = j; break; } } catch (e) { /* lewati */ }
    }
  } else msg = JSON.parse(raw);
  if (!msg) throw new Error('MT5 MCP: respons kosong');
  if (msg.error) throw new Error(`MT5 MCP: ${msg.error.message}`);
  return { sid: newSid, result: msg.result };
}

async function connect() {
  const r = await post({ jsonrpc: '2.0', id: nextId++, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'denslab-trading', version: '0.1.0' } } });
  session = { sid: r.sid || null, info: r.result };
  await post({ jsonrpc: '2.0', method: 'notifications/initialized' }, session.sid).catch(() => {});
  return session;
}
async function rpc(method, params) {
  if (!session) await connect();
  try { return (await post({ jsonrpc: '2.0', id: nextId++, method, params }, session.sid)).result; } catch (e) {
    session = null; // sesi kedaluwarsa / terminal restart: coba sekali lagi
    await connect();
    return (await post({ jsonrpc: '2.0', id: nextId++, method, params }, session.sid)).result;
  }
}

async function status() {
  if (Date.now() - lastStatus.at < 5000) return lastStatus;
  try {
    if (!session) await connect();
    lastStatus = { connected: true, server: session.info && session.info.serverInfo, at: Date.now() };
  } catch (e) {
    session = null;
    lastStatus = { connected: false, error: e.cause && e.cause.code === 'ECONNREFUSED' ? 'MT5 tidak berjalan' : e.message, at: Date.now() };
  }
  return lastStatus;
}

async function listTools() {
  const r = await rpc('tools/list', {});
  toolCache = r.tools || [];
  return toolCache;
}

const textOf = r => (r && Array.isArray(r.content) ? r.content.filter(c => c.type === 'text').map(c => c.text).join('\n') : JSON.stringify(r));

async function callRead(name, args) {
  if (!READ_TOOLS.has(name)) throw new Error(`tool MT5 ${name} tidak ada di whitelist read-only`);
  const r = await rpc('tools/call', { name, arguments: args || {} });
  if (r && r.isError) throw new Error(textOf(r));
  return r;
}
async function callTrade(name, args) {
  if (!MAP.order || MAP.order.tool !== name) throw new Error('eksekusi order MT5 belum dipetakan');
  const r = await rpc('tools/call', { name, arguments: args });
  if (r && r.isError) throw new Error(textOf(r));
  return r;
}

const mapped = kind => !!MAP[kind];
function notMapped(kind) {
  return new Error(`fungsi MT5 "${kind}" belum dipetakan. Jalankan MT5 lalu cek GET /api/mt5/tools`);
}

module.exports = { URL: URL_, MAP, READ_TOOLS, status, listTools, callRead, callTrade, textOf, mapped, notMapped };

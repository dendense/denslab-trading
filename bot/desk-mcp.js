#!/usr/bin/env node
'use strict';
// MCP server stdio (tanpa dependensi) untuk agent di meja analisa Denslab.
// Daftar tool dari lib/desk-tools.js; eksekusi diteruskan ke server Denslab lewat HTTP lokal
// (POST /api/desk/tool) supaya state meja hanya dikelola satu proses.
// Tidak ada tool untuk mengonfirmasi order: konfirmasi hanya lewat klik user di panel.
const readline = require('readline');
const { TOOLS } = require('../lib/desk-tools');

const BASE = process.env.DESK_URL || 'http://127.0.0.1:4817';
let context = {};
try { context = JSON.parse(process.env.DESK_CONTEXT || '{}'); } catch (e) { /* abaikan */ }

const send = msg => process.stdout.write(JSON.stringify(msg) + '\n');

async function handle(m) {
  switch (m.method) {
    case 'initialize':
      return {
        protocolVersion: (m.params && m.params.protocolVersion) || '2025-06-18',
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'denslab', version: '0.1.0' },
      };
    case 'ping': return {};
    case 'tools/list': return { tools: TOOLS };
    case 'tools/call': {
      const p = m.params || {};
      let body;
      try {
        const res = await fetch(BASE + '/api/desk/tool', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: p.name, args: p.arguments || {}, context }),
          signal: AbortSignal.timeout(60000),
        });
        body = await res.json();
      } catch (e) {
        body = { error: `server Denslab tidak bisa dihubungi (${BASE}): ${e.message}` };
      }
      return { content: [{ type: 'text', text: body.error ? 'Error: ' + body.error : String(body.text || '') }], isError: !!body.error };
    }
    default: {
      const err = new Error(`method ${m.method} tidak didukung`); err.code = -32601; throw err;
    }
  }
}

const rl = readline.createInterface({ input: process.stdin });
rl.on('line', async line => {
  if (!line.trim()) return;
  let m;
  try { m = JSON.parse(line); } catch (e) { return send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } }); }
  if (m.id === undefined || m.id === null) return; // notifikasi, tidak dibalas
  try { send({ jsonrpc: '2.0', id: m.id, result: await handle(m) }); } catch (e) { send({ jsonrpc: '2.0', id: m.id, error: { code: e.code || -32603, message: e.message } }); }
});
rl.on('close', () => process.exit(0));

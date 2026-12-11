'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { StreamableHTTPServerTransport } = require('@modelcontextprotocol/sdk/server/streamableHttp.js');
const { MCP_DIR, loadMcpConfig, createMcpServer } = require('./mcp-core');

const SECRET_FILE = path.join(MCP_DIR, 'mcp-secret.json');
const SESSION_TTL_MS = 30 * 60 * 1000;
const sessions = new Map(); // sessionId -> { transport, server, lastSeen, ip }
const clients = new Map(); // ip -> { ip, firstSeen, lastSeen, requests, lastStatus } (hanya di memori, hilang saat restart)
const MAX_CLIENTS = 200;

let cachedToken = null;

// Token dari environment variable. ARCANOE_MCP_TOKEN adalah nama baru; AI_NOTE_MCP_TOKEN (nama sebelum rebranding) tetap diterima.
function envToken() {
  for (const name of ['ARCANOE_MCP_TOKEN', 'AI_NOTE_MCP_TOKEN']) {
    const v = process.env[name];
    if (v && v.trim()) return v.trim();
  }
  return '';
}

function ensureHttpToken() {
  const fromEnv = envToken();
  if (fromEnv) return fromEnv;
  if (cachedToken) return cachedToken;
  try {
    const data = JSON.parse(fs.readFileSync(SECRET_FILE, 'utf8').replace(/^\uFEFF/, ''));
    if (data && typeof data.token === 'string' && data.token.trim().length >= 16) {
      cachedToken = data.token.trim();
      return cachedToken;
    }
  } catch {}
  const token = crypto.randomBytes(24).toString('hex');
  try {
    fs.writeFileSync(SECRET_FILE, JSON.stringify({ token }, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
  } catch (err) {
    console.error('[arcanoe-mcp] Gagal menyimpan mcp-secret.json:', err.message);
  }
  cachedToken = token;
  return token;
}

function tokenFromEnv() {
  return !!envToken();
}

// Buat token baru, simpan ke mcp-secret.json, dan putuskan semua sesi MCP yang sedang tersambung.
function regenerateHttpToken() {
  if (tokenFromEnv()) {
    throw new Error('Token diatur lewat environment variable ARCANOE_MCP_TOKEN, tidak bisa diganti dari aplikasi.');
  }
  const token = crypto.randomBytes(24).toString('hex');
  const tmp = `${SECRET_FILE}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify({ token }, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, SECRET_FILE);
  cachedToken = token;
  closeAllSessions();
  return token;
}

function closeAllSessions() {
  for (const [sid, s] of sessions) {
    sessions.delete(sid);
    try { s.transport.close().catch(() => {}); } catch {}
    try { s.server.close().catch(() => {}); } catch {}
  }
}

function noteClient(ip, status) {
  if (!ip) return;
  const now = Date.now();
  let c = clients.get(ip);
  if (!c) {
    if (clients.size >= MAX_CLIENTS) {
      let oldest = null;
      for (const x of clients.values()) if (!oldest || x.lastSeen < oldest.lastSeen) oldest = x;
      if (oldest) clients.delete(oldest.ip);
    }
    c = { ip, firstSeen: now, lastSeen: now, requests: 0, lastStatus: status };
    clients.set(ip, c);
  }
  c.lastSeen = now;
  c.requests++;
  c.lastStatus = status;
}

// Ringkasan untuk menu Pengaturan MCP: daftar IP yang pernah mengakses /mcp sejak server dinyalakan.
function listClients() {
  const active = new Map();
  for (const s of sessions.values()) {
    if (s.ip) active.set(s.ip, (active.get(s.ip) || 0) + 1);
  }
  return [...clients.values()]
    .map((c) => ({ ...c, activeSessions: active.get(c.ip) || 0 }))
    .sort((a, b) => b.lastSeen - a.lastSeen);
}

function tokenMatches(req, expected) {
  const auth = String(req.headers.authorization || '');
  const m = /^Bearer\s+(.+)$/i.exec(auth.trim());
  if (!m) return false;
  const a = crypto.createHash('sha256').update(m[1].trim()).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

function remoteIpOf(req) {
  const ip = String((req.socket && req.socket.remoteAddress) || '');
  return ip.startsWith('::ffff:') ? ip.slice(7) : ip;
}

function ipAllowed(req, cfg) {
  const list = Array.isArray(cfg.httpAllowedIps) ? cfg.httpAllowedIps.map((x) => String(x || '').trim()).filter(Boolean) : [];
  if (!list.length) return true;
  const ip = remoteIpOf(req);
  return list.includes(ip);
}

function sendJsonErr(res, status, code, message, headers = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  res.end(JSON.stringify({ jsonrpc: '2.0', error: { code, message }, id: null }));
}

const cleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [sid, s] of sessions) {
    if (now - s.lastSeen > SESSION_TTL_MS) {
      sessions.delete(sid);
      try { s.transport.close().catch(() => {}); } catch {}
      try { s.server.close().catch(() => {}); } catch {}
    }
  }
}, 5 * 60 * 1000);
if (typeof cleanupTimer.unref === 'function') cleanupTimer.unref();

async function handleMcpHttp(req, res) {
  const cfg = loadMcpConfig();
  const ip = remoteIpOf(req);
  if (cfg.httpEnabled === false) {
    noteClient(ip, 'nonaktif');
    return sendJsonErr(res, 404, -32000, 'MCP HTTP dinonaktifkan di mcp-config.json.');
  }
  if (!ipAllowed(req, cfg)) {
    noteClient(ip, 'ip-ditolak');
    return sendJsonErr(res, 403, -32000, 'IP tidak diizinkan mengakses MCP.');
  }
  const expected = ensureHttpToken();
  if (!tokenMatches(req, expected)) {
    noteClient(ip, 'token-salah');
    return sendJsonErr(res, 401, -32000, 'Unauthorized: Bearer token valid diperlukan untuk /mcp.', {
      'WWW-Authenticate': 'Bearer',
    });
  }

  noteClient(ip, 'ok');
  const sidHeader = req.headers['mcp-session-id'];
  const sid = Array.isArray(sidHeader) ? sidHeader[0] : sidHeader;

  if (sid) {
    const existing = sessions.get(sid);
    if (!existing) {
      return sendJsonErr(res, 404, -32000, 'Session MCP tidak ditemukan atau sudah kedaluwarsa.');
    }
    existing.lastSeen = Date.now();
    try {
      await existing.transport.handleRequest(req, res);
    } catch (err) {
      console.error('[arcanoe-mcp] HTTP session error:', err);
      if (!res.headersSent) sendJsonErr(res, 500, -32603, 'Internal MCP error');
    }
    return;
  }

  if (req.method !== 'POST') {
    return sendJsonErr(res, 400, -32000, 'Header Mcp-Session-Id wajib ada untuk GET/DELETE.');
  }

  const server = createMcpServer();
  let transport;
  transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: () => crypto.randomUUID(),
    onsessioninitialized: (newSid) => {
      sessions.set(newSid, { transport, server, lastSeen: Date.now(), ip });
    },
    onsessionclosed: (closedSid) => {
      sessions.delete(closedSid);
    },
  });
  transport.onclose = () => {
    if (transport.sessionId) sessions.delete(transport.sessionId);
    server.close().catch(() => {});
  };
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res);
  } catch (err) {
    console.error('[arcanoe-mcp] HTTP init error:', err);
    if (!res.headersSent) sendJsonErr(res, 500, -32603, 'Internal MCP error');
    if (transport.sessionId) sessions.delete(transport.sessionId);
    server.close().catch(() => {});
  }
}

module.exports = {
  SECRET_FILE,
  ensureHttpToken,
  regenerateHttpToken,
  tokenFromEnv,
  closeAllSessions,
  listClients,
  handleMcpHttp,
};

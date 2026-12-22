'use strict';

// Koneksi Gmail (hanya baca) lewat Gmail API + OAuth 2.0 (client tipe "Desktop app", PKCE, redirect loopback).
// Rahasia (client secret, refresh token) disimpan di gmail.json (folder APP, masuk .gitignore) dan tidak pernah dikirim ke browser.
// Scope dikunci ke gmail.readonly: token ini tidak bisa mengirim, membalas, menghapus, atau mengubah label email.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const FILE = path.join(__dirname, 'gmail.json');
const SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const API = 'https://gmail.googleapis.com/gmail/v1/users/me';
const STATE_TTL = 10 * 60 * 1000;
const TIMEOUT = 20000;

const pending = new Map(); // state -> { verifier, redirectUri, returnTo, at }
let accessCache = { token: null, exp: 0 };

function load() {
  try {
    const d = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return d && typeof d === 'object' ? d : {};
  } catch {
    return {};
  }
}

function save(d) {
  const tmp = FILE + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(d, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, FILE);
}

function mask(s) {
  const t = String(s || '');
  return t.length > 16 ? `${t.slice(0, 8)}••••${t.slice(-20)}` : t ? '••••' : '';
}

function status() {
  const d = load();
  return {
    ok: true,
    clientConfigured: !!(d.clientId && d.clientSecret),
    clientIdMasked: mask(d.clientId),
    connected: !!d.refreshToken,
    email: d.email || null,
    connectedAt: d.connectedAt || null,
    lastTest: d.lastTest || null,
    scope: SCOPE,
  };
}

// Terima isi client_secret.json dari Google Cloud Console ({"installed": {...}} atau {"web": {...}}), atau client_id + client_secret langsung.
function saveClient(input) {
  let obj = input;
  if (typeof input === 'string') {
    try {
      obj = JSON.parse(input);
    } catch {
      throw new Error('Isi client_secret.json bukan JSON yang valid.');
    }
  }
  if (!obj || typeof obj !== 'object') throw new Error('Data client tidak valid.');
  const src = obj.installed || obj.web || obj;
  const clientId = String(src.client_id || src.clientId || '').trim();
  const clientSecret = String(src.client_secret || src.clientSecret || '').trim();
  if (!/^[\w.-]+\.apps\.googleusercontent\.com$/.test(clientId)) {
    throw new Error('client_id tidak dikenali. Pastikan memakai file client_secret.json dari OAuth Client ID tipe "Desktop app".');
  }
  if (!clientSecret || clientSecret.length > 200) throw new Error('client_secret kosong atau tidak valid.');
  const d = load();
  const changed = d.clientId && d.clientId !== clientId;
  const next = { clientId, clientSecret };
  // Ganti client = koneksi lama tidak berlaku lagi.
  if (!changed) for (const k of ['refreshToken', 'email', 'connectedAt', 'lastTest']) if (d[k]) next[k] = d[k];
  save(next);
  accessCache = { token: null, exp: 0 };
  return status();
}

function b64url(buf) {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function startAuth(redirectUri, returnTo) {
  const d = load();
  if (!d.clientId || !d.clientSecret) throw new Error('Client OAuth belum diisi. Tempel isi client_secret.json dulu.');
  const now = Date.now();
  for (const [k, v] of pending) if (now - v.at > STATE_TTL) pending.delete(k);
  const state = b64url(crypto.randomBytes(24));
  const verifier = b64url(crypto.randomBytes(48));
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  pending.set(state, { verifier, redirectUri, returnTo: returnTo || '/', at: now });
  const q = new URLSearchParams({
    client_id: d.clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: SCOPE,
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'false',
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  });
  return { url: `${AUTH_URL}?${q}`, redirectUri };
}

async function postForm(url, params) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params).toString(),
    signal: AbortSignal.timeout(TIMEOUT),
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

function googleError(data, fallback) {
  const e = data && (data.error_description || (data.error && data.error.message) || data.error);
  return typeof e === 'string' && e ? e : fallback;
}

async function apiGet(pathPart, token) {
  const res = await fetch(API + pathPart, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(TIMEOUT),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(googleError(data, `Gmail API menjawab HTTP ${res.status}`));
    err.status = res.status;
    throw err;
  }
  return data;
}

// Tukar code dari Google menjadi refresh token. Dipakai oleh callback loopback maupun "tempel URL" manual.
async function finishAuth(state, code) {
  const p = state && pending.get(state);
  if (!p) throw new Error('Sesi login Gmail tidak dikenal atau kedaluwarsa (lebih dari 10 menit). Ulangi dari tombol Hubungkan Gmail.');
  pending.delete(state);
  if (Date.now() - p.at > STATE_TTL) throw new Error('Sesi login Gmail kedaluwarsa. Ulangi dari tombol Hubungkan Gmail.');
  if (!code) throw new Error('Google tidak mengirim kode otorisasi.');
  const d = load();
  const r = await postForm(TOKEN_URL, {
    code,
    client_id: d.clientId,
    client_secret: d.clientSecret,
    redirect_uri: p.redirectUri,
    grant_type: 'authorization_code',
    code_verifier: p.verifier,
  });
  if (!r.ok) throw new Error('Gagal menukar kode: ' + googleError(r.data, `HTTP ${r.status}`));
  const granted = String(r.data.scope || '').split(/\s+/);
  if (!granted.includes(SCOPE)) throw new Error('Izin "Lihat email Gmail" tidak dicentang saat login. Ulangi dan centang izinnya.');
  if (!r.data.refresh_token) {
    throw new Error('Google tidak memberi refresh token. Cabut akses "ArcaNoe" di myaccount.google.com/permissions lalu hubungkan ulang.');
  }
  const profile = await apiGet('/profile', r.data.access_token);
  save({
    clientId: d.clientId,
    clientSecret: d.clientSecret,
    refreshToken: r.data.refresh_token,
    email: profile.emailAddress || null,
    connectedAt: new Date().toISOString(),
  });
  accessCache = { token: r.data.access_token, exp: Date.now() + (Number(r.data.expires_in) || 3000) * 1000 - 60000 };
  return { status: status(), returnTo: p.returnTo };
}

async function accessToken() {
  if (accessCache.token && Date.now() < accessCache.exp) return accessCache.token;
  const d = load();
  if (!d.refreshToken) throw new Error('Gmail belum terhubung.');
  const r = await postForm(TOKEN_URL, {
    client_id: d.clientId,
    client_secret: d.clientSecret,
    refresh_token: d.refreshToken,
    grant_type: 'refresh_token',
  });
  if (!r.ok) {
    const msg = googleError(r.data, `HTTP ${r.status}`);
    if (r.data && r.data.error === 'invalid_grant') {
      throw new Error(
        'Token Gmail sudah tidak berlaku (dicabut, password diganti, atau aplikasi OAuth masih berstatus "Testing" sehingga token mati tiap 7 hari). Hubungkan ulang.',
      );
    }
    throw new Error('Gagal memperbarui token: ' + msg);
  }
  accessCache = { token: r.data.access_token, exp: Date.now() + (Number(r.data.expires_in) || 3000) * 1000 - 60000 };
  return accessCache.token;
}

// Tes koneksi: perbarui token, baca profil, dan ambil 1 email terbaru (hanya header) sebagai bukti akses baca.
async function testConnection() {
  const started = Date.now();
  const steps = [];
  const result = { ok: false, steps };
  try {
    const token = await accessToken();
    steps.push({ ok: true, label: 'Token akses diperoleh' });
    const profile = await apiGet('/profile', token);
    steps.push({ ok: true, label: `Profil terbaca: ${profile.emailAddress}` });
    result.email = profile.emailAddress;
    result.messagesTotal = profile.messagesTotal;
    result.threadsTotal = profile.threadsTotal;
    const list = await apiGet('/messages?maxResults=1', token);
    const first = list.messages && list.messages[0];
    if (first) {
      const m = await apiGet(`/messages/${encodeURIComponent(first.id)}?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=Date`, token);
      const h = Object.fromEntries((m.payload && m.payload.headers ? m.payload.headers : []).map((x) => [x.name.toLowerCase(), x.value]));
      result.latest = { subject: h.subject || '(tanpa subjek)', from: h.from || '', date: h.date || '' };
      steps.push({ ok: true, label: 'Email terbaru bisa dibaca' });
    } else {
      steps.push({ ok: true, label: 'Kotak surat kosong (tidak ada email untuk dibaca)' });
    }
    result.ok = true;
  } catch (err) {
    steps.push({ ok: false, label: err.message });
    result.error = err.message;
  }
  result.ms = Date.now() - started;
  const d = load();
  if (d.clientId) {
    d.lastTest = { at: new Date().toISOString(), ok: result.ok, error: result.error || null };
    save(d);
  }
  return result;
}

// Putuskan: cabut token di Google (bila bisa) dan hapus dari gmail.json. Client OAuth tetap disimpan.
async function disconnect({ removeClient = false } = {}) {
  const d = load();
  let revoked = false;
  if (d.refreshToken) {
    try {
      const r = await postForm(REVOKE_URL, { token: d.refreshToken });
      revoked = r.ok;
    } catch {}
  }
  accessCache = { token: null, exp: 0 };
  if (removeClient) {
    try {
      fs.unlinkSync(FILE);
    } catch {}
  } else {
    save({ clientId: d.clientId, clientSecret: d.clientSecret });
  }
  return { ...status(), revoked };
}

module.exports = { status, saveClient, startAuth, finishAuth, testConnection, disconnect, accessToken, apiGet, SCOPE };

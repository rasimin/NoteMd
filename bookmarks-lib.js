'use strict';
// Penyimpanan daftar catatan bookmark (favorit).
// Disimpan di APP/bookmarks.json (diabaikan git), meniru pola publish-lib.js.
const fs = require('fs');
const path = require('path');
const { APP_DIR } = require('./config');

const BOOKMARKS_FILE = path.join(APP_DIR, 'bookmarks.json');
let cache = null; // { mtimeMs, data }

function normalizeItems(rawItems) {
  if (!Array.isArray(rawItems)) return [];
  const seen = new Set();
  const out = [];
  for (const it of rawItems) {
    if (!it || typeof it.path !== 'string' || !it.path || seen.has(it.path)) continue;
    seen.add(it.path);
    out.push({ path: it.path, createdAt: Number(it.createdAt) || 0 });
  }
  return out;
}

function readData() {
  let st = null;
  try {
    st = fs.statSync(BOOKMARKS_FILE);
  } catch {
    return { items: [] };
  }
  if (cache && cache.mtimeMs === st.mtimeMs) return cache.data;
  try {
    const raw = JSON.parse(fs.readFileSync(BOOKMARKS_FILE, 'utf8').replace(/^\uFEFF/, ''));
    const data = { items: normalizeItems(raw && raw.items) };
    cache = { mtimeMs: st.mtimeMs, data };
    return data;
  } catch {
    return { items: [] };
  }
}

function writeData(data) {
  const clean = { items: normalizeItems(data && data.items) };
  const tmp = `${BOOKMARKS_FILE}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(clean, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, BOOKMARKS_FILE);
  try {
    const st = fs.statSync(BOOKMARKS_FILE);
    cache = { mtimeMs: st.mtimeMs, data: clean };
  } catch {
    cache = null;
  }
  return clean;
}

function isBookmarked(rel) {
  if (typeof rel !== 'string' || !rel) return false;
  return readData().items.some((it) => it.path === rel);
}

function add(rel) {
  const data = readData();
  if (data.items.some((it) => it.path === rel)) return { bookmarked: true };
  data.items.push({ path: rel, createdAt: Date.now() });
  writeData(data);
  return { bookmarked: true };
}

function remove(rel) {
  const data = readData();
  const next = data.items.filter((it) => it.path !== rel);
  if (next.length !== data.items.length) writeData({ items: next });
  return { bookmarked: false };
}

function setStatus(rel, bookmarked) {
  return bookmarked ? add(rel) : remove(rel);
}

// Perbarui path bookmark ketika file atau folder di-rename / dipindahkan.
function remap(oldRel, newRel) {
  if (!oldRel || !newRel || oldRel === newRel) return false;
  const data = readData();
  const prefix = oldRel + '/';
  let changed = false;
  const next = data.items.map((it) => {
    if (it.path === oldRel) {
      changed = true;
      return { ...it, path: newRel };
    }
    if (it.path.startsWith(prefix)) {
      changed = true;
      return { ...it, path: newRel + it.path.slice(oldRel.length) };
    }
    return it;
  });
  if (changed) writeData({ items: next });
  return changed;
}

function listAll() {
  return [...readData().items].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

module.exports = { BOOKMARKS_FILE, isBookmarked, add, remove, setStatus, remap, listAll };

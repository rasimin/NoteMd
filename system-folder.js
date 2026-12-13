'use strict';
// Folder sistem ArcaNoe di folder catatan: berisi file operasional (aturan AI, standar catatan, panduan MCP).
// Folder ini dan isinya tidak bisa di-rename, dihapus, atau dipindah dari aplikasi; isinya tetap bisa diedit.
// AGENTS.md dan CLAUDE.md di akar ikut dikunci karena dibaca otomatis oleh Claude Code/Codex.

const SYSTEM_DIR = 'arcanoe';
const LOCKED_ROOT_FILES = ['AGENTS.md', 'CLAUDE.md'];

const norm = (rel) => String(rel || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');

// true untuk folder sistem itu sendiri dan semua isinya.
function isSystemPath(rel) {
  const r = norm(rel).toLowerCase();
  return r === SYSTEM_DIR || r.startsWith(SYSTEM_DIR + '/');
}

// true untuk item yang tidak boleh di-rename, dihapus, atau dipindah.
function isLockedPath(rel) {
  const r = norm(rel);
  if (isSystemPath(r)) return true;
  return !r.includes('/') && LOCKED_ROOT_FILES.some((f) => f.toLowerCase() === r.toLowerCase());
}

// true bila path catatan termasuk file aturan (di akar atau langsung di folder sistem), bukan catatan client.
// Subfolder folder sistem (mis. arcanoe/AutoCreateAI/) berisi catatan biasa, jadi ikut dicari.
function isRulePath(rel) {
  const r = norm(rel);
  const segs = r.split('/');
  return segs.length === 1 || (segs.length === 2 && segs[0].toLowerCase() === SYSTEM_DIR);
}

const LOCKED_MESSAGE = `Folder sistem "${SYSTEM_DIR}" dan file AGENTS.md/CLAUDE.md dikunci: tidak bisa di-rename, dihapus, atau dipindah.`;

module.exports = { SYSTEM_DIR, LOCKED_ROOT_FILES, isSystemPath, isLockedPath, isRulePath, LOCKED_MESSAGE };

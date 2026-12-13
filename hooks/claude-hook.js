#!/usr/bin/env node
'use strict';
// Hook Claude Code untuk ArcaNoe (dipasang di D:\Rasimin\ArcaNoe\.claude\settings.json).
//   node claude-hook.js pre    PreToolUse: tolak daftar/cari rekursif di folder Document dan akses _riwayat/_trash
//                              (keluaran besar & ganda). Pengecualian sadar: tambahkan komentar "# izinkan-arcanoe" di perintah.
//   node claude-hook.js post   PostToolUse (Write/Edit): catat versi catatan .md di Document ke riwayat otomatis.
// Masukan: JSON dari stdin. Kode keluar 2 = tolak (pesan stderr dikirim ke AI). Kegagalan lain diabaikan (keluar 0).
const fs = require('fs');
const path = require('path');

const mode = process.argv[2];
let input = {};
try {
  input = JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
} catch {
  process.exit(0);
}
let ROOT;
try {
  ROOT = require('../config').NOTES_DIR;
} catch {
  ROOT = path.resolve(__dirname, '..', '..', 'Document');
}
const low = (p) => path.resolve(String(p)).replace(/\\/g, '/').toLowerCase();
const rootL = low(ROOT);
const diDocument = (p) => {
  if (!p) return false;
  const a = low(path.isAbsolute(p) ? p : path.join(input.cwd || process.cwd(), p));
  return a === rootL || a.startsWith(rootL + '/');
};
const tolak = (pesan) => {
  process.stderr.write(`[ArcaNoe] ${pesan}\n`);
  process.exit(2);
};
const SARAN = 'Pakai: node APP/cari.js "kata" [--singkat] | --daftar-folder | --daftar --folder x (dari folder Document: node ../APP/cari.js ...).';

if (mode === 'pre') {
  const tool = input.tool_name;
  const ti = input.tool_input || {};
  if (tool === 'Read' || tool === 'Grep' || tool === 'Glob') {
    const p = ti.file_path || ti.path || '';
    const pat = String(ti.pattern || '') + ' ' + String(ti.glob || '');
    if (/(^|[\\/])_(riwayat|trash)([\\/]|$)/i.test(p) || (tool !== 'Read' && /_(riwayat|trash)/i.test(pat))) {
      tolak('Isi _riwayat/_trash tidak dibuka (salinan versi, hasil ganda). Riwayat: node APP/riwayat.js daftar "<path.md>".');
    }
    if (tool !== 'Read') {
      const target = p || input.cwd || '';
      let isDir = true;
      try {
        isDir = fs.statSync(path.isAbsolute(target) ? target : path.join(input.cwd || '', target)).isDirectory();
      } catch {}
      if (diDocument(target) && isDir) tolak(`${tool} rekursif di folder Document ditolak (ikut _riwayat/.git, lambat & ganda). ${SARAN}`);
    }
    process.exit(0);
  }
  if (tool === 'Bash' || tool === 'PowerShell') {
    const cmd = String(ti.command || '');
    if (/#\s*izinkan-arcanoe/i.test(cmd)) process.exit(0);
    // hanya bila dipakai sebagai path (menempel / atau \), bukan sekadar kata di filter seperti grep -v _riwayat
    if (/[\\/]_(riwayat|trash)\b|(^|[\s"'=])_(riwayat|trash)[\\/]/i.test(cmd)) {
      tolak('Perintah menyentuh _riwayat/_trash. Jangan dibuka; riwayat: node APP/riwayat.js daftar "<path.md>". (Bila memang perlu dan disetujui Rasimin, tambahkan komentar # izinkan-arcanoe.)');
    }
    const sentuhDoc = /(^|[\s"'\\/])Document([\\/\s"']|$)/i.test(cmd) || diDocument(input.cwd);
    const daftar = /(^|[;&|(]\s*|\s)(ls|dir|tree|find|Get-ChildItem|gci)(\s|$)|\bgrep\s+(-\w*[rR]\w*|--recursive)|\brg\s|Select-String\b[^|]*-Recurse|-Recurse\b/i;
    if (sentuhDoc && daftar.test(cmd)) {
      tolak(`Daftar/cari rekursif di folder Document ditolak (ikut _riwayat/.git, output besar). ${SARAN} Bila perintah ini tidak menyentuh Document, tambahkan komentar # izinkan-arcanoe.`);
    }
  }
  process.exit(0);
}

if (mode === 'post') {
  try {
    const p = (input.tool_input || {}).file_path || (input.tool_response || {}).filePath;
    if (!p || !/\.md$/i.test(p) || !diDocument(p)) process.exit(0);
    const rel = path.relative(ROOT, path.resolve(p)).replace(/\\/g, '/');
    if (rel.split('/').some((s) => !s || s === '..' || s.startsWith('.') || s.startsWith('_'))) process.exit(0);
    const H = require('../riwayat-lib');
    H.record(ROOT, rel, 'luar');
  } catch {}
  process.exit(0);
}

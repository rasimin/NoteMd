'use strict';
// Pembuka folder lokasi lampiran untuk link arcanoe-open://reveal?file=<path relatif>,
// dan untuk link file:/// di catatan ke file di luar ArcaNoe: arcanoe-open://reveal?path=<path absolut>.
// Dijalankan Windows di sesi user yang login (lewat open-helper.vbs), bukan oleh service,
// sehingga jendela Explorer benar-benar tampil di desktop.
// Didaftarkan oleh register-protocol.bat. Link bisa dipicu halaman web mana pun, jadi helper ini
// hanya membuka Explorer di lokasi file (file tidak pernah dijalankan atau dibuka). Path absolut hanya
// diterima di drive lokal (C:\, D:\, ...): alamat jaringan \\server\share ditolak agar Windows tidak
// mengirim kredensial login ke server yang ditentukan halaman web.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { NOTES_DIR } = require('./config');

function isHiddenName(name) {
  return name.startsWith('.') || name.startsWith('_') || name === 'node_modules';
}

// Aturan sama dengan resolveAttachmentFile di server.js: file di dalam folder _lampiran.
function parseUrl(rawUrl) {
  let u;
  try {
    u = new URL(rawUrl);
  } catch {
    return null;
  }
  if (u.protocol !== 'arcanoe-open:') return null;
  const action = (u.hostname || u.pathname.replace(/^\/+/, '')).replace(/\/+$/, '');
  if (action !== 'reveal') return null;
  return u.searchParams;
}

function parseRel(params) {
  const rel = params.get('file') || '';
  if (!rel || rel.length > 1024 || /[\0\\"<>|*?:]/.test(rel)) return null;
  const segs = rel.split('/');
  const ok =
    segs.every((x) => x && x !== '.' && x !== '..' && (x === '_lampiran' || !isHiddenName(x))) &&
    segs.filter((x) => x === '_lampiran').length <= 1 &&
    segs[0] !== '_lampiran' &&
    segs.length >= 3 &&
    segs.includes('_lampiran');
  return ok ? segs : null;
}

// Path absolut di drive lokal: "D:\a\b.zip" atau "D:/a/b.zip". Selain itu (UNC, \\?\, relatif) ditolak.
function parseAbs(params) {
  const raw = params.get('path') || '';
  if (!raw || raw.length > 1024 || /[\0"<>|*?]/.test(raw)) return null;
  const p = raw.replace(/\//g, '\\');
  if (!/^[A-Za-z]:\\/.test(p) || p.indexOf(':', 2) !== -1) return null;
  return path.win32.normalize(p);
}

const isLocal = (p) => /^[A-Za-z]:\\/.test(p);

function revealAbs(abs) {
  // File/folder ada: Explorer dengan file terpilih (folder dibuka langsung).
  try {
    const real = fs.realpathSync.native(abs);
    if (isLocal(real) && !real.includes('"')) {
      if (fs.statSync(real).isFile()) {
        spawn('explorer.exe', [`/select,"${real}"`], { detached: true, stdio: 'ignore', windowsVerbatimArguments: true }).unref();
      } else {
        spawn('explorer.exe', [real], { detached: true, stdio: 'ignore' }).unref();
      }
      return;
    }
  } catch {}
  // Tidak ada: buka folder induk terdekat yang masih ada.
  let dir = path.win32.dirname(abs);
  while (dir && dir !== path.win32.dirname(dir)) {
    try {
      const real = fs.realpathSync.native(dir);
      if (isLocal(real) && fs.statSync(real).isDirectory()) {
        spawn('explorer.exe', [real], { detached: true, stdio: 'ignore' }).unref();
        return;
      }
    } catch {}
    dir = path.win32.dirname(dir);
  }
}

function inside(root, p) {
  return p === root || p.startsWith(root + path.sep);
}

function main() {
  const params = parseUrl(process.argv[2] || '');
  if (!params) return;
  if (params.has('path')) {
    const abs = parseAbs(params);
    if (abs) revealAbs(abs);
    return;
  }
  const segs = parseRel(params);
  if (!segs) return;
  let root;
  try {
    root = fs.realpathSync(NOTES_DIR);
  } catch {
    return;
  }
  const full = path.resolve(root, ...segs);
  if (!inside(root, full) || full === root) return;

  // File ada: buka Explorer dengan file terpilih.
  try {
    const real = fs.realpathSync(full);
    if (inside(root, real) && real !== root && fs.statSync(real).isFile() && !real.includes('"')) {
      spawn('explorer.exe', [`/select,"${real}"`], { detached: true, stdio: 'ignore', windowsVerbatimArguments: true }).unref();
      return;
    }
  } catch {}

  // File sudah tidak ada: buka folder induk terdekat yang masih ada (tetap di dalam folder catatan).
  let dir = path.dirname(full);
  while (inside(root, dir) && dir !== root) {
    try {
      const real = fs.realpathSync(dir);
      if (inside(root, real) && fs.statSync(real).isDirectory()) {
        spawn('explorer.exe', [real], { detached: true, stdio: 'ignore' }).unref();
        return;
      }
    } catch {}
    dir = path.dirname(dir);
  }
}

main();

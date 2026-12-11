'use strict';
// Pembuka folder lokasi lampiran untuk link arcanoe-open://reveal?file=<path relatif>.
// Dijalankan Windows di sesi user yang login (lewat open-helper.vbs), bukan oleh service,
// sehingga jendela Explorer benar-benar tampil di desktop.
// Didaftarkan oleh register-protocol.bat. Link bisa dipicu halaman web mana pun, jadi helper ini
// hanya menerima file lampiran di dalam folder catatan dan hanya membuka Explorer di lokasinya;
// file tidak pernah dijalankan atau dibuka.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { NOTES_DIR } = require('./config');

function isHiddenName(name) {
  return name.startsWith('.') || name.startsWith('_') || name === 'node_modules';
}

// Aturan sama dengan resolveAttachmentFile di server.js: file di dalam folder _lampiran.
function parseRel(rawUrl) {
  let u;
  try {
    u = new URL(rawUrl);
  } catch {
    return null;
  }
  if (u.protocol !== 'arcanoe-open:') return null;
  const action = (u.hostname || u.pathname.replace(/^\/+/, '')).replace(/\/+$/, '');
  if (action !== 'reveal') return null;
  const rel = u.searchParams.get('file') || '';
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

function inside(root, p) {
  return p === root || p.startsWith(root + path.sep);
}

function main() {
  const segs = parseRel(process.argv[2] || '');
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

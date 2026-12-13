#!/usr/bin/env node
'use strict';
// Tulis catatan tanpa membaca seluruh isinya dulu (hemat token). Frontmatter `diubah` diperbarui dan versi
// otomatis dicatat ke riwayat, jadi tidak perlu lagi menjalankan riwayat.js catat.
// Isi diambil dari stdin (heredoc) atau --isi-file <berkas>.
//
//   node ../APP/tulis.js baru "<path.md>" --judul "Judul" --ringkasan "..." --tag a,b [--lingkungan uat] < isi.md
//       buat catatan baru (gagal bila sudah ada). Isi tanpa frontmatter dan tanpa "# Judul".
//   node ../APP/tulis.js tambah-bagian "<path.md>" --judul "## Judul bagian" [--setelah "judul bagian lain"] < isi.md
//       tambahkan bagian di akhir catatan, atau tepat setelah bagian lain (beserta sub-bagiannya)
//   node ../APP/tulis.js ganti-bagian "<path.md>" --bagian "judul" < isi.md
//       ganti isi satu bagian; judulnya dipertahankan bila isi baru tidak diawali baris judul
//   node ../APP/tulis.js meta "<path.md>" [--ringkasan "..."] [--tag a,b] [--tambah-tag c] [--lingkungan prod]
//       ubah frontmatter saja
const fs = require('fs');
const path = require('path');
const lib = require('./notes-lib');
const H = require('./riwayat-lib');
const Sys = require('./system-folder');

const [cmd, relRaw, ...rest] = process.argv.slice(2);
const opt = {};
for (let i = 0; i < rest.length; i++) {
  const a = rest[i];
  if (a.startsWith('--')) opt[a.slice(2)] = rest[i + 1] !== undefined && !rest[i + 1].startsWith('--') ? rest[++i] : true;
}

function usage(msg) {
  if (msg) console.error(msg);
  // bantuan = blok komentar di bagian atas file saja (setelah baris shebang dan 'use strict')
  const head = [];
  for (const l of fs.readFileSync(__filename, 'utf8').split(/\r?\n/).slice(2)) {
    if (!l.startsWith('//')) break;
    head.push(l.slice(3));
  }
  console.log(head.slice(2).join('\n'));
  process.exit(1);
}
if (!['baru', 'tambah-bagian', 'ganti-bagian', 'meta'].includes(cmd) || !relRaw) usage();

const rel = String(relRaw).replace(/\\/g, '/').replace(/^\.?\//, '');
const segs = rel.split('/');
if (!/\.md$/i.test(rel) || segs.some((s) => !s || s === '.' || s === '..' || lib.isHiddenName(s))) usage('Path tidak valid: ' + rel);
// File aturan = .md di akar folder catatan atau langsung di arcanoe/ (bukan arcanoe/AutoCreateAI/...).
const fileAturan = Sys.isRulePath(rel);
if (fileAturan && !opt['izinkan-aturan']) usage('File aturan (akar folder / arcanoe/) tidak diubah lewat skrip ini kecuali dengan --izinkan-aturan.');
const full = path.resolve(lib.ROOT, ...segs);
if (!full.startsWith(lib.ROOT + path.sep)) usage('Path di luar folder catatan');

function readInput() {
  if (opt['isi-file']) return fs.readFileSync(String(opt['isi-file']), 'utf8');
  if (process.stdin.isTTY) return '';
  try {
    return fs.readFileSync(0, 'utf8');
  } catch {
    return '';
  }
}
const now = () => lib.formatDate(Date.now());
const nl = (s) => String(s).replace(/\r\n/g, '\n');

function setMeta(text, changes) {
  const m = text.match(/^---\n([\s\S]*?)\n---[ \t]*\n?/);
  let lines = m ? m[1].split('\n') : [];
  const body = m ? text.slice(m[0].length) : text;
  for (const [k, v] of Object.entries(changes)) {
    if (v === undefined) continue;
    const i = lines.findIndex((l) => l.toLowerCase().startsWith(k + ':'));
    if (i >= 0) lines[i] = `${k}: ${v}`;
    else lines.push(`${k}: ${v}`);
  }
  return `---\n${lines.join('\n')}\n---\n${body.startsWith('\n') ? body : '\n' + body}`;
}

function simpan(text, pesan) {
  fs.writeFileSync(full, text.replace(/\n{3,}$/, '\n\n'), 'utf8');
  const r = H.record(lib.ROOT, rel, 'luar');
  console.log(`${pesan}: ${rel} (${text.length} karakter${r.changed ? ', riwayat dicatat' : ''})`);
}

const tagList = (s) => lib.parseTags(s).join(', ');

if (cmd === 'baru') {
  if (fs.existsSync(full)) usage('Catatan sudah ada; pakai tambah-bagian / ganti-bagian / meta.');
  if (!opt.judul || opt.judul === true) usage('--judul wajib diisi.');
  let isi = nl(readInput()).replace(/^\s+/, '');
  isi = isi.replace(/^---\n[\s\S]*?\n---\n/, '').replace(/^#\s+.+\n+/, '');
  const t = now();
  const fm = ['---', `dibuat: ${t}`, `diubah: ${t}`];
  if (opt.lingkungan) fm.push(`lingkungan: ${opt.lingkungan}`);
  if (opt.ringkasan) fm.push(`ringkasan: ${opt.ringkasan}`);
  if (opt.tag) fm.push(`tag: ${tagList(opt.tag)}`);
  fm.push('---');
  fs.mkdirSync(path.dirname(full), { recursive: true });
  simpan(`${fm.join('\n')}\n\n# ${opt.judul}\n\n${isi.replace(/\s+$/, '')}\n`, 'dibuat');
  if (!opt.ringkasan || !opt.tag) console.log('Saran: isi --ringkasan dan --tag (pakai: tulis.js meta) agar mudah dicari.');
  process.exit(0);
}

if (!fs.existsSync(full)) usage('Catatan tidak ditemukan: ' + rel);
let text = nl(fs.readFileSync(full, 'utf8'));
if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);

if (cmd === 'meta') {
  const ch = { diubah: now() };
  if (opt.ringkasan) ch.ringkasan = opt.ringkasan;
  if (opt.lingkungan) ch.lingkungan = opt.lingkungan;
  if (opt.tag) ch.tag = tagList(opt.tag);
  if (opt['tambah-tag']) {
    const cur = lib.parseTags(lib.parseFrontmatter(text).meta.tag || '');
    ch.tag = [...new Set([...cur, ...lib.parseTags(opt['tambah-tag'])])].join(', ');
  }
  simpan(setMeta(text, ch), 'meta diubah');
  process.exit(0);
}

// Posisi baris pada seluruh file (frontmatter dihitung) untuk sebuah bagian.
const fmMatch = text.match(/^---\n[\s\S]*?\n---[ \t]*\n?/);
const fmLen = fmMatch ? fmMatch[0] : '';
const body = text.slice(fmLen.length);
const { lines, heads } = lib.outline(body);
const cariBagian = (q) => {
  const s = String(q).toLowerCase().replace(/^#+\s*/, '');
  return heads.find((h) => h.text.toLowerCase() === s) || heads.find((h) => h.text.toLowerCase().includes(s));
};
let isi = nl(readInput()).replace(/^\n+/, '').replace(/\s+$/, '');
if (!isi) usage('Isi kosong. Kirim lewat stdin (heredoc) atau --isi-file.');

if (cmd === 'tambah-bagian') {
  if (!opt.judul || opt.judul === true) usage('--judul wajib, contoh: --judul "## Status terakhir"');
  const judul = /^#{1,6}\s/.test(opt.judul) ? opt.judul : '## ' + opt.judul;
  const blok = `${judul}\n\n${isi.replace(/^#{1,6}\s+.+\n+/, (m) => (m.trim() === judul.trim() ? '' : m))}`;
  let out;
  if (opt.setelah) {
    const h = cariBagian(opt.setelah);
    if (!h) usage(`Bagian "${opt.setelah}" tidak ada.`);
    const before = lines.slice(0, h.end).join('\n').replace(/\s+$/, '');
    const after = lines.slice(h.end).join('\n').replace(/^\n+/, '');
    out = `${before}\n\n${blok}\n${after ? '\n' + after : ''}`;
  } else out = `${body.replace(/\s+$/, '')}\n\n${blok}\n`;
  simpan(setMeta(fmLen + out, { diubah: now() }), 'bagian ditambahkan');
} else if (cmd === 'ganti-bagian') {
  if (!opt.bagian || opt.bagian === true) usage('--bagian wajib.');
  const h = cariBagian(opt.bagian);
  if (!h) usage(`Bagian "${opt.bagian}" tidak ada. Lihat: node ../APP/baca.js "${rel}" --outline`);
  const baru = /^#{1,6}\s/.test(isi) ? isi : `${lines[h.line]}\n\n${isi}`;
  const before = lines.slice(0, h.line).join('\n');
  const after = lines.slice(h.end).join('\n').replace(/^\n+/, '');
  const out = `${before}${before ? '\n' : ''}${baru}\n${after ? '\n' + after : ''}`;
  simpan(setMeta(fmLen + out, { diubah: now() }), `bagian "${h.text}" diganti`);
}

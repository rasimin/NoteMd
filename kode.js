#!/usr/bin/env node
'use strict';
// Bantu tracing source code: cari teks, daftar isi (outline) berkas, dan cetak satu blok (method/SP/kontrol) utuh.
// Berlaku untuk semua repository; hanya membaca berkas.
//
//   node ../APP/kode.js cari <folder> "kata" [--ext .cs,.aspx] [--regex] [--peka] [--maks 50]
//       Cari teks di folder (abaikan bin, obj, packages, .git, .vs, node_modules). Pakai ripgrep (rg) bila ada.
//       Catatan: Claude Code tidak perlu perintah ini; pakai alat Grep bawaannya (sudah memakai ripgrep).
//       Perintah ini untuk AI/agen lain yang mencari lewat shell.
//   node ../APP/kode.js outline <berkas> [--bahasa cs|js|php|java|sql|aspx]
//       Daftar namespace/class/method/property/region (C#, Java, JS/TS, PHP), SP/function/view/trigger (SQL),
//       atau kontrol runat=server, blok <script>, dan fungsi di dalamnya (ASPX/ASCX/Master), dengan baris awal-akhir.
//   node ../APP/kode.js blok <berkas> <nama> [--ke N] [--bahasa ...]
//       Cetak isi satu simbol dari outline secara utuh dengan nomor baris. <nama> boleh "Kelas.Method",
//       nama SP, atau ID kontrol ASPX. Bila ada beberapa yang cocok (overload), semua dicetak; --ke N memilih satu.
//   Tambah --keluar <berkas> pada perintah apa pun: hasil disimpan ke berkas (UTF-8), terminal hanya ringkasan.
// Keterbatasan: outline berbasis pola teks, bukan compiler. Method tanpa badan (abstract/interface/expression-bodied "=>")
// tidak tercantum, dan regex literal JS yang berisi kurung kurawal bisa menggeser hasil.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const NILAI = new Set(['ext', 'maks', 'bahasa', 'ke', 'keluar']);
const ABAIKAN_FOLDER = new Set(['bin', 'obj', 'packages', '.git', '.vs', '.svn', 'node_modules', '_riwayat', '_trash']);
const EXT_BINER = new Set(['.dll', '.exe', '.pdb', '.zip', '.7z', '.rar', '.png', '.jpg', '.jpeg', '.gif', '.ico', '.bmp', '.pdf',
  '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.mp4', '.mp3', '.woff', '.woff2', '.ttf', '.eot', '.cache', '.nupkg', '.snk', '.suo', '.db', '.mdf', '.ldf', '.bak']);

function bacaArgumen(argv) {
  const pos = [];
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { pos.push(a); continue; }
    const k = a.slice(2);
    if (NILAI.has(k)) o[k] = argv[++i];
    else o[k] = true;
  }
  return { pos, o };
}

function bantuan(kode = 0) {
  const t = fs.readFileSync(__filename, 'utf8').split('\n').filter((l) => l.startsWith('//')).map((l) => l.slice(3));
  console.log(t.join('\n'));
  process.exit(kode);
}

function gagal(pesan, kode = 1) {
  console.error(pesan);
  process.exit(kode);
}

function bacaTeks(file) {
  let buf;
  try {
    buf = fs.readFileSync(file);
  } catch (e) {
    gagal(`Berkas tidak bisa dibaca: ${file} (${e.code || e.message})`);
  }
  if (buf[0] === 0xff && buf[1] === 0xfe) return buf.slice(2).toString('utf16le');
  return buf.toString('utf8').replace(/^﻿/, '');
}

// ---------- cari ----------
function adaRg() {
  const r = spawnSync('rg', ['--version'], { encoding: 'utf8', windowsHide: true });
  return !r.error && r.status === 0;
}

function daftarExt(o) {
  if (!o.ext) return null;
  return String(o.ext).split(',').map((x) => x.trim().toLowerCase()).filter(Boolean).map((x) => (x.startsWith('.') ? x : '.' + x));
}

function cariRg(folder, kata, o, maks, ext) {
  const args = ['-n', '--no-heading', '--color', 'never', '--max-columns', '300', '--max-columns-preview', '--max-filesize', '5M'];
  args.push(o.peka ? '-s' : '-S');
  if (!o.regex) args.push('-F');
  for (const d of ABAIKAN_FOLDER) args.push('-g', `!**/${d}/**`);
  if (ext) for (const e of ext) args.push('-g', `*${e}`);
  args.push('-e', kata, folder);
  const r = spawnSync('rg', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true });
  if (r.status === 2 && !r.stdout) gagal('rg gagal: ' + (r.stderr || '').trim());
  const baris = (r.stdout || '').split(/\r?\n/).filter(Boolean);
  return { baris: baris.slice(0, maks), total: baris.length };
}

function* jelajah(dir) {
  let entri;
  try {
    entri = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entri) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (!ABAIKAN_FOLDER.has(e.name.toLowerCase())) yield* jelajah(full);
    } else if (e.isFile()) {
      yield full;
    }
  }
}

function cariNode(folder, kata, o, maks, ext) {
  const pekaHuruf = o.peka || (!o.regex && /[A-Z]/.test(kata));
  let re;
  try {
    re = new RegExp(o.regex ? kata : kata.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), pekaHuruf ? '' : 'i');
  } catch (e) {
    gagal('Regex tidak valid: ' + e.message);
  }
  const out = [];
  let total = 0;
  const stat = fs.statSync(folder);
  const berkas = stat.isFile() ? [folder] : jelajah(folder);
  for (const f of berkas) {
    const e = path.extname(f).toLowerCase();
    if (ext ? !ext.includes(e) : EXT_BINER.has(e)) continue;
    let st;
    try {
      st = fs.statSync(f);
    } catch {
      continue;
    }
    if (st.size > 5 * 1024 * 1024) continue;
    let teks;
    try {
      const buf = fs.readFileSync(f);
      if (buf.includes(0) && !(buf[0] === 0xff && buf[1] === 0xfe)) continue; // biner
      teks = buf[0] === 0xff && buf[1] === 0xfe ? buf.slice(2).toString('utf16le') : buf.toString('utf8').replace(/^﻿/, '');
    } catch {
      continue;
    }
    const ls = teks.split(/\r?\n/);
    for (let i = 0; i < ls.length; i++) {
      if (!re.test(ls[i])) continue;
      total++;
      if (out.length < maks) {
        const isi = ls[i].length > 300 ? ls[i].slice(0, 300) + '…' : ls[i];
        out.push(`${f}:${i + 1}:${isi}`);
      }
    }
  }
  return { baris: out, total };
}

function perintahCari(pos, o) {
  const folder = pos[1];
  const kata = pos.slice(2).join(' ');
  if (!folder || !kata) gagal('Pemakaian: node ../APP/kode.js cari <folder> "kata" [--ext .cs,.aspx] [--regex] [--peka] [--maks 50]');
  if (!fs.existsSync(folder)) gagal(`Folder tidak ditemukan: ${folder}`);
  const maks = Math.min(Math.max(parseInt(o.maks, 10) || 50, 1), 5000);
  const ext = daftarExt(o);
  const pakaiRg = adaRg();
  const { baris, total } = pakaiRg ? cariRg(folder, kata, o, maks, ext) : cariNode(folder, kata, o, maks, ext);
  console.log(`# cari "${kata}" di ${path.resolve(folder)}${ext ? ' (' + ext.join(',') + ')' : ''} [${pakaiRg ? 'rg' : 'node'}]`);
  if (!baris.length) return console.log('(tidak ada hasil)');
  console.log(baris.join('\n'));
  console.log(`(${total} baris cocok${total > baris.length ? `, ditampilkan ${baris.length}; tambah --maks atau persempit --ext/kata` : ''})`);
}

// ---------- penyamaran komentar & string ----------
// Hasil sama panjang dengan aslinya; komentar dan isi string diganti spasi (baris baru dipertahankan),
// sehingga posisi kurung kurawal dan nomor baris tetap sama dengan berkas asli.
function samarkan(teks, bahasa) {
  const n = teks.length;
  const out = teks.split('');
  const kosongkan = (a, b) => {
    for (let k = a; k < b && k < n; k++) if (out[k] !== '\n' && out[k] !== '\r') out[k] = ' ';
  };
  const cs = bahasa === 'cs';
  const php = bahasa === 'php';
  const js = bahasa === 'js';
  let i = 0;
  let awalBaris = true;
  while (i < n) {
    const c = teks[i];
    const d = teks[i + 1];
    if (c === '\n') { awalBaris = true; i++; continue; }
    if (awalBaris && cs && c === '#') { // direktif praproses C# (#region, #if)
      const e = teks.indexOf('\n', i);
      const akhir = e < 0 ? n : e;
      kosongkan(i, akhir);
      i = akhir;
      continue;
    }
    if (c !== ' ' && c !== '\t' && c !== '\r') awalBaris = false;
    if (php && c === '<' && teks.startsWith('<?php', i)) { kosongkan(i, i + 5); i += 5; continue; }
    if (php && c === '?' && d === '>') { kosongkan(i, i + 2); i += 2; continue; }
    if ((c === '/' && d === '/') || (php && c === '#')) {
      const e = teks.indexOf('\n', i);
      const akhir = e < 0 ? n : e;
      kosongkan(i, akhir);
      i = akhir;
      continue;
    }
    if (c === '/' && d === '*') {
      const e = teks.indexOf('*/', i + 2);
      const akhir = e < 0 ? n : e + 2;
      kosongkan(i, akhir);
      i = akhir;
      continue;
    }
    if (cs && c === '"' && d === '"' && teks[i + 2] === '"') { // raw string C# 11
      let q = i;
      while (teks[q] === '"') q++;
      const pagar = teks.slice(i, q);
      const e = teks.indexOf(pagar, q);
      const akhir = e < 0 ? n : e + pagar.length;
      kosongkan(i, akhir);
      i = akhir;
      continue;
    }
    if (cs && (c === '@' || c === '$') && (d === '"' || ((d === '@' || d === '$') && teks[i + 2] === '"'))) {
      const awalan = d === '"' ? c : c + d;
      const verbatim = awalan.includes('@');
      const interp = awalan.includes('$');
      let k = i + awalan.length + 1;
      let lubang = 0;
      while (k < n) {
        const ch = teks[k];
        if (interp && ch === '{') {
          if (teks[k + 1] === '{' && !lubang) { k += 2; continue; }
          lubang++;
        } else if (interp && ch === '}' && lubang) {
          lubang--;
        } else if (!lubang) {
          if (verbatim && ch === '"' && teks[k + 1] === '"') { k += 2; continue; }
          if (!verbatim && ch === '\\') { k += 2; continue; }
          if (ch === '"') break;
          if (!verbatim && ch === '\n') break;
        }
        k++;
      }
      kosongkan(i, k + 1);
      i = k + 1;
      continue;
    }
    if (c === '"' || c === "'" || (js && c === '`')) {
      let k = i + 1;
      while (k < n) {
        const ch = teks[k];
        if (ch === '\\') { k += 2; continue; }
        if (ch === c) break;
        if (ch === '\n' && c !== '`' && !php) break;
        k++;
      }
      kosongkan(i, k + 1);
      i = k + 1;
      continue;
    }
    i++;
  }
  return out.join('');
}

function samarkanSql(teks) {
  const n = teks.length;
  const out = teks.split('');
  const kosongkan = (a, b) => {
    for (let k = a; k < b && k < n; k++) if (out[k] !== '\n' && out[k] !== '\r') out[k] = ' ';
  };
  let i = 0;
  while (i < n) {
    const c = teks[i];
    const d = teks[i + 1];
    if (c === '-' && d === '-') {
      const e = teks.indexOf('\n', i);
      const akhir = e < 0 ? n : e;
      kosongkan(i, akhir);
      i = akhir;
      continue;
    }
    if (c === '/' && d === '*') {
      const e = teks.indexOf('*/', i + 2);
      const akhir = e < 0 ? n : e + 2;
      kosongkan(i, akhir);
      i = akhir;
      continue;
    }
    if (c === "'") {
      let k = i + 1;
      while (k < n) {
        if (teks[k] === "'") { if (teks[k + 1] === "'") { k += 2; continue; } break; }
        k++;
      }
      kosongkan(i, k + 1);
      i = k + 1;
      continue;
    }
    i++;
  }
  return out.join('');
}

// ---------- outline bahasa berkurung kurawal ----------
const KATA_KONTROL = new Set(['if', 'else', 'for', 'foreach', 'while', 'do', 'switch', 'case', 'default', 'try', 'catch', 'finally',
  'using', 'lock', 'fixed', 'checked', 'unchecked', 'unsafe', 'return', 'throw', 'new', 'typeof', 'nameof', 'sizeof', 'base', 'this',
  'when', 'function', 'get', 'set', 'init', 'add', 'remove', 'synchronized', 'static', 'await', 'yield', 'var', 'let', 'const', 'with', 'elseif', 'foreach']);

function kepalaRingkas(s) {
  s = s.replace(/\s+/g, ' ').trim();
  return s.length > 160 ? s.slice(0, 160) + '…' : s;
}

function seimbang(s) {
  let d = 0;
  for (const ch of s) {
    if (ch === '(') d++;
    else if (ch === ')') { d--; if (d < 0) return false; }
  }
  return d === 0;
}

function tanpaKurung(s) {
  let d = 0;
  let out = '';
  for (const ch of s) {
    if (ch === '(') d++;
    else if (ch === ')') d--;
    else if (!d) out += ch;
  }
  return out;
}

// Golongkan "kepala" sebelum '{'. Kembalikan { jenis, nama } atau null (blok kontrol, lambda, inisialisasi objek).
function golongkan(kepala, bahasa, induk) {
  let h = kepala.replace(/^\s*(\[[^\]]*\]\s*)+/, '').replace(/\s+/g, ' ').trim(); // buang atribut C# [WebMethod]
  if (bahasa === 'php') h = h.replace(/^<\?php\s*/i, '');
  if (!h) return null;
  const m = /(?:^|\s)(namespace|class|interface|struct|enum|record|trait)\s+([A-Za-z_][\w.]*)/.exec(h);
  if (m && !/\bnew\b/.test(h.slice(0, m.index))) return { jenis: m[1], nama: m[2] };
  if (/=>\s*$/.test(h) && bahasa !== 'js') return null;
  if (bahasa === 'js') {
    const f = /(?:^|[\s,;(])(?:(?:export|default|async|static)\s+)*(?:(?:const|let|var)\s+)?([A-Za-z_$][\w$.]*)\s*[:=]\s*(?:async\s+)?(?:function\b\s*\*?\s*[\w$]*\s*\([^)]*\)|\([^)]*\)\s*=>|[\w$]+\s*=>)\s*$/.exec(h);
    if (f) return { jenis: 'fungsi', nama: f[1] };
    if (/=>\s*$/.test(h)) return null;
  }
  if (!seimbang(h)) return null;
  const luar = tanpaKurung(h);
  const p = h.indexOf('(');
  if (p >= 0) {
    if (/=/.test(luar.replace(/=>/g, ''))) return null;
    if (/\bnew\s+[\w.<>,\s]*$/.test(h.slice(0, p))) return null;
    const sebelum = h.slice(0, p).replace(/<[^<>]*(<[^<>]*>[^<>]*)*>\s*$/, '').trim(); // buang parameter generik M<T>
    const nm = /([A-Za-z_$][\w$]*)$/.exec(sebelum);
    if (!nm || KATA_KONTROL.has(nm[1].toLowerCase())) return null;
    const dalamKelas = induk && /^(class|struct|interface|record|trait|enum)$/.test(induk.jenis);
    const jenis = induk && nm[1] === induk.nama ? 'konstruktor' : (bahasa === 'js' || bahasa === 'php') && !dalamKelas ? 'fungsi' : 'method';
    if (bahasa === 'js' && /[.]/.test(sebelum.slice(-nm[1].length - 1, -nm[1].length))) return null; // panggilan obj.metode(...) {
    return { jenis, nama: nm[1] };
  }
  if (bahasa === 'cs' && induk && /^(class|struct|interface|record)$/.test(induk.jenis)) {
    if (/[=:]/.test(luar)) return null;
    const pr = /^(?:[\w<>\[\],.?]+\s+)+([A-Za-z_]\w*)$/.exec(h);
    if (pr && !KATA_KONTROL.has(pr[1].toLowerCase())) return { jenis: h.includes('this[') ? 'indexer' : 'property', nama: pr[1] };
    if (/\bthis\s*\[[^\]]*\]$/.test(h)) return { jenis: 'indexer', nama: 'this' };
  }
  return null;
}

function nomorBaris(teks) {
  const awal = [0];
  for (let i = 0; i < teks.length; i++) if (teks[i] === '\n') awal.push(i + 1);
  return (idx) => {
    let lo = 0;
    let hi = awal.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (awal[mid] <= idx) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
}

function outlineKurawal(teks, bahasa, offsetBaris = 0) {
  const s = samarkan(teks, bahasa);
  const baris = nomorBaris(teks);
  const item = [];
  const tumpuk = []; // { item|null }
  let awalKepala = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === ';') { awalKepala = i + 1; continue; }
    if (c === '{') {
      const kepala = s.slice(awalKepala, i);
      const indukTercatat = [...tumpuk].reverse().find((x) => x);
      const g = golongkan(kepala, bahasa, indukTercatat || null);
      let it = null;
      if (g) {
        const lepas = kepala.search(/\S/);
        const mulaiIdx = lepas < 0 ? i : awalKepala + lepas;
        const kedalaman = tumpuk.filter(Boolean).length;
        it = {
          jenis: g.jenis,
          nama: g.nama,
          induk: indukTercatat ? indukTercatat.lengkap : '',
          lengkap: (indukTercatat ? indukTercatat.lengkap + '.' : '') + g.nama,
          tanda: kepalaRingkas(teks.slice(mulaiIdx, i).replace(/^\s*(\[[^\]]*\]\s*)+/, '')),
          mulai: baris(mulaiIdx) + offsetBaris,
          akhir: null,
          kedalaman,
        };
        item.push(it);
      }
      tumpuk.push(it);
      awalKepala = i + 1;
      continue;
    }
    if (c === '}') {
      const it = tumpuk.pop();
      if (it) it.akhir = baris(i) + offsetBaris;
      awalKepala = i + 1;
    }
  }
  for (const it of item) if (it.akhir == null) it.akhir = baris(teks.length - 1) + offsetBaris;
  if (bahasa === 'cs') item.push(...regionCs(teks, offsetBaris));
  return item;
}

function regionCs(teks, offsetBaris) {
  const ls = teks.split('\n');
  const out = [];
  const st = [];
  for (let i = 0; i < ls.length; i++) {
    const m = /^\s*#(region|endregion)\b\s*(.*)$/.exec(ls[i]);
    if (!m) continue;
    if (m[1] === 'region') st.push({ jenis: 'region', nama: m[2].trim() || '(tanpa nama)', mulai: i + 1 + offsetBaris, tanda: '#region ' + m[2].trim() });
    else if (st.length) {
      const r = st.pop();
      r.akhir = i + 1 + offsetBaris;
      r.kedalaman = st.length;
      r.lengkap = r.nama;
      r.induk = '';
      out.push(r);
    }
  }
  return out;
}

// ---------- outline SQL ----------
function outlineSql(teks) {
  const s = samarkanSql(teks);
  const baris = nomorBaris(teks);
  const totalBaris = baris(teks.length - 1);
  const goBaris = [];
  const reGo = /^[ \t]*GO[ \t]*(\d+)?[ \t]*\r?$/gim;
  let m;
  while ((m = reGo.exec(s))) goBaris.push(baris(m.index));
  const re = /\b(?:CREATE\s+OR\s+ALTER|CREATE|ALTER)\s+(PROCEDURE|PROC|FUNCTION|VIEW|TRIGGER|TABLE|TYPE|SYNONYM|SCHEMA)\s+((?:\[[^\]]+\]|"[^"]+"|[\w#@$]+)(?:\s*\.\s*(?:\[[^\]]+\]|"[^"]+"|[\w#@$]+))*)/gi;
  const item = [];
  while ((m = re.exec(s))) {
    const jenisPeta = { PROCEDURE: 'sp', PROC: 'sp', FUNCTION: 'fungsi', VIEW: 'view', TRIGGER: 'trigger', TABLE: 'tabel', TYPE: 'type', SYNONYM: 'synonym', SCHEMA: 'schema' };
    const nama = m[2].replace(/\s+/g, '').replace(/[[\]"]/g, '');
    item.push({ jenis: jenisPeta[m[1].toUpperCase()], nama: nama.split('.').pop(), lengkap: nama, induk: '', tanda: kepalaRingkas(m[0]), mulai: baris(m.index), akhir: null, kedalaman: 0 });
  }
  for (let k = 0; k < item.length; k++) {
    const it = item[k];
    const go = goBaris.find((g) => g > it.mulai);
    const berikut = item[k + 1] ? item[k + 1].mulai - 1 : totalBaris;
    it.akhir = Math.min(go ? go - 1 : totalBaris, berikut);
  }
  return item;
}

// ---------- outline ASPX/ASCX/Master ----------
function akhirTag(teks, namaTag, dari) {
  const re = new RegExp(`<(/?)${namaTag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b[^>]*?(/?)>`, 'gi');
  re.lastIndex = dari;
  let d = 0;
  let m;
  while ((m = re.exec(teks))) {
    if (m[1]) { d--; if (d === 0) return m.index + m[0].length; }
    else if (!m[2]) d++;
    else if (d === 0) return m.index + m[0].length;
  }
  return -1;
}

function outlineAspx(teks) {
  const baris = nomorBaris(teks);
  const item = [];
  const reDir = /<%@\s*(\w+)([^%]*)%>/g;
  let m;
  while ((m = reDir.exec(teks))) {
    item.push({ jenis: 'direktif', nama: m[1], lengkap: m[1], induk: '', tanda: kepalaRingkas(m[0]), mulai: baris(m.index), akhir: baris(m.index + m[0].length - 1), kedalaman: 0 });
  }
  const reScript = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  const rentangScript = [];
  while ((m = reScript.exec(teks))) {
    const server = /runat\s*=\s*["']?server/i.test(m[1]);
    const bahasa = server ? (/language\s*=\s*["']?vb/i.test(m[1]) ? 'vb' : 'cs') : 'js';
    const mulai = baris(m.index);
    const akhir = baris(m.index + m[0].length - 1);
    rentangScript.push([m.index, m.index + m[0].length]);
    const src = /\bsrc\s*=\s*["']([^"']+)/i.exec(m[1]);
    item.push({ jenis: server ? 'script-server' : 'script', nama: src ? src[1] : `script@${mulai}`, lengkap: src ? src[1] : `script@${mulai}`, induk: '', tanda: kepalaRingkas('<script' + m[1] + '>'), mulai, akhir, kedalaman: 0 });
    if (bahasa !== 'vb' && m[2].trim()) {
      const isiIdx = m.index + m[0].indexOf('>') + 1;
      for (const x of outlineKurawal(m[2], bahasa, baris(isiIdx) - 1)) {
        x.kedalaman += 1;
        item.push(x);
      }
    }
  }
  const diScript = (idx) => rentangScript.some(([a, b]) => idx >= a && idx < b);
  const reTag = /<([A-Za-z][\w]*(?::[\w]+)?)\b([^>]*?)\brunat\s*=\s*["']?server["']?([^>]*)>/gi;
  while ((m = reTag.exec(teks))) {
    if (diScript(m.index) || /^script$/i.test(m[1])) continue;
    const atr = m[2] + ' ' + m[3];
    const id = /\bID\s*=\s*["']([^"']+)["']/i.exec(atr);
    if (!id) continue;
    const ujung = /\/\s*>$/.test(m[0]) ? m.index + m[0].length : akhirTag(teks, m[1], m.index);
    const label = /\b(?:Text|HeaderText|Title)\s*=\s*["']([^"']*)["']/i.exec(atr);
    item.push({
      jenis: m[1], nama: id[1], lengkap: id[1], induk: '',
      tanda: `<${m[1]} ID="${id[1]}"${label ? ` "${label[1]}"` : ''}>`,
      mulai: baris(m.index), akhir: baris((ujung < 0 ? m.index + m[0].length : ujung) - 1), kedalaman: 0,
    });
  }
  return item;
}

// ---------- pilih bahasa ----------
function tebakBahasa(file, o) {
  if (o.bahasa) return String(o.bahasa).toLowerCase();
  const e = path.extname(file).toLowerCase();
  if (['.cs'].includes(e)) return 'cs';
  if (['.java', '.kt', '.go', '.c', '.cpp', '.h', '.hpp', '.swift', '.rs'].includes(e)) return 'java';
  if (['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx'].includes(e)) return 'js';
  if (['.php', '.phtml', '.inc'].includes(e)) return 'php';
  if (['.sql'].includes(e)) return 'sql';
  if (['.aspx', '.ascx', '.master', '.asmx', '.ashx', '.cshtml', '.html', '.htm'].includes(e)) return 'aspx';
  gagal(`Jenis berkas ${e || '(tanpa ekstensi)'} belum dikenali. Pakai --bahasa cs|java|js|php|sql|aspx.`);
}

function buatOutline(file, o) {
  const teks = bacaTeks(file);
  const bahasa = tebakBahasa(file, o);
  let item;
  if (bahasa === 'sql') item = outlineSql(teks);
  else if (bahasa === 'aspx') item = outlineAspx(teks);
  else if (['cs', 'java', 'js', 'php'].includes(bahasa)) item = outlineKurawal(teks, bahasa);
  else gagal(`Bahasa "${bahasa}" tidak didukung. Pilihan: cs, java, js, php, sql, aspx.`);
  item.sort((a, b) => a.mulai - b.mulai || b.akhir - a.akhir);
  if (bahasa === 'aspx') {
    // Kedalaman dari rentang baris: berapa kontrol/script lain yang membungkusnya.
    for (const it of item) {
      it.kedalaman = item.filter((x) => x !== it && x.jenis !== 'direktif' && x.mulai <= it.mulai && x.akhir >= it.akhir && (x.mulai < it.mulai || x.akhir > it.akhir)).length;
    }
  }
  return { teks, bahasa, item, totalBaris: teks.split('\n').length };
}

function perintahOutline(pos, o) {
  const file = pos[1];
  if (!file) gagal('Pemakaian: node ../APP/kode.js outline <berkas> [--bahasa cs|js|php|java|sql|aspx]');
  const { bahasa, item, totalBaris } = buatOutline(file, o);
  console.log(`# ${path.resolve(file)} (${totalBaris} baris, ${bahasa}, ${item.length} simbol)`);
  if (!item.length) return console.log('(tidak ada simbol yang dikenali)');
  const lebarNo = String(totalBaris).length;
  for (const it of item) {
    const rentang = `${String(it.mulai).padStart(lebarNo)}-${String(it.akhir).padEnd(lebarNo)}`;
    const label = new RegExp(`(^|[\\s<])${it.jenis.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(it.tanda) ? '' : it.jenis + ' ';
    console.log(`${rentang}  ${'  '.repeat(it.kedalaman || 0)}${label}${it.tanda}`);
  }
  console.log(`\nIsi satu simbol: node ../APP/kode.js blok "${file}" <nama>`);
}

function perintahBlok(pos, o) {
  const file = pos[1];
  const nama = pos.slice(2).join(' ').trim();
  if (!file || !nama) gagal('Pemakaian: node ../APP/kode.js blok <berkas> <nama> [--ke N]');
  const { teks, item } = buatOutline(file, o);
  const q = nama.toLowerCase();
  let cocok = item.filter((it) => it.nama.toLowerCase() === q || it.lengkap.toLowerCase() === q || it.lengkap.toLowerCase().endsWith('.' + q));
  if (!cocok.length) cocok = item.filter((it) => it.nama.toLowerCase().includes(q));
  if (!cocok.length) gagal(`Simbol "${nama}" tidak ditemukan. Lihat daftarnya: node ../APP/kode.js outline "${file}"`, 2);
  if (o.ke) {
    const k = parseInt(o.ke, 10);
    if (!(k >= 1 && k <= cocok.length)) gagal(`--ke harus 1..${cocok.length}`);
    cocok = [cocok[k - 1]];
  } else if (cocok.length > 5) {
    console.log(`${cocok.length} simbol cocok dengan "${nama}", persempit nama atau pakai --ke N:`);
    cocok.forEach((it, k) => console.log(`${k + 1}. ${it.mulai}-${it.akhir} ${it.jenis} ${it.lengkap}`));
    return;
  }
  const ls = teks.split('\n');
  const lebarNo = String(ls.length).length;
  cocok.forEach((it, k) => {
    if (k) console.log('');
    console.log(`# ${it.jenis} ${it.lengkap}  baris ${it.mulai}-${it.akhir}${cocok.length > 1 ? `  (${k + 1}/${cocok.length})` : ''}`);
    for (let b = it.mulai; b <= it.akhir; b++) console.log(`${String(b).padStart(lebarNo)}| ${(ls[b - 1] ?? '').replace(/\r$/, '')}`);
  });
}

// ---------- utama ----------
const asliLog = console.log;
const tampung = [];

function main() {
  const { pos, o } = bacaArgumen(process.argv.slice(2));
  const cmd = pos[0];
  if (!cmd || o.h || o.help || cmd === '-h') bantuan(cmd ? 0 : 1);
  if (o.keluar) console.log = (...a) => tampung.push(a.join(' '));
  if (cmd === 'cari') perintahCari(pos, o);
  else if (cmd === 'outline') perintahOutline(pos, o);
  else if (cmd === 'blok') perintahBlok(pos, o);
  else bantuan(1);
  if (o.keluar) {
    const f = path.resolve(o.keluar);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, tampung.join('\n') + '\n', 'utf8');
    asliLog(`Tersimpan: ${f} (${tampung.join('\n').length} karakter)`);
  }
}

main();

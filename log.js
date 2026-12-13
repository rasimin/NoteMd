#!/usr/bin/env node
'use strict';
// Saring file log besar tanpa membacanya utuh (hemat token). Hanya membaca; aman untuk file berukuran GB (dibaca per baris).
// Baris tanpa cap waktu di awal (stack trace, lanjutan) ikut entri sebelumnya.
//
//   node ../APP/log.js <berkas> [<berkas2> ...] [opsi]
//     --ringkas                 kelompokkan entri yang mirip (angka/GUID/waktu diabaikan): jumlah, waktu pertama-terakhir, contoh
//     --cari kata1,kata2        entri yang memuat salah satu kata (tidak peka huruf besar-kecil)
//     --regex "pola"            entri yang cocok dengan regex
//     --level error|warn|info   minimal level (error = ERROR/FATAL/Exception)
//     --dari "2026-12-14 10:00" --sampai "2026-12-14 11:00"   rentang waktu (format tanggal/jam umum dikenali)
//     --baris N                 baris maksimal per entri yang dicetak (bawaan 6; stack trace dipotong)
//     --maks N                  entri maksimal yang dicetak (bawaan 50; --ringkas: kelompok, bawaan 30)
//     --akhir N                 hanya N entri terakhir yang cocok (seperti tail)
//     --keluar <berkas>         simpan hasil ke berkas, terminal hanya ringkasan
// Entri berurutan yang identik (setelah dinormalisasi) digabung menjadi satu dengan keterangan "diulang N kali".
const fs = require('fs');
const readline = require('readline');

const args = process.argv.slice(2);
const files = [];
const opt = {};
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--ringkas') opt.ringkas = true;
  else if (a === '-h' || a === '--help') opt.help = true;
  else if (a.startsWith('--')) opt[a.slice(2)] = args[++i];
  else files.push(a);
}
if (opt.help || !files.length) {
  const head = [];
  for (const l of fs.readFileSync(__filename, 'utf8').split(/\r?\n/).slice(2)) {
    if (!l.startsWith('//')) break;
    head.push(l.slice(3));
  }
  console.log(head.slice(1).join('\n'));
  process.exit(opt.help ? 0 : 1);
}

// Cap waktu di awal baris (boleh diawali [ atau spasi). Mengenali yyyy-mm-dd, yyyy/mm/dd, dd/mm/yyyy, dd-mm-yyyy.
const TS = /^\s*\[?\s*(?:(\d{4})[-/.](\d{2})[-/.](\d{2})|(\d{2})[-/.](\d{2})[-/.](\d{4}))[ T]+(\d{1,2}):(\d{2})(?::(\d{2}))?/;
function waktu(line) {
  const m = TS.exec(line);
  if (!m) return null;
  const [y, mo, d] = m[1] ? [m[1], m[2], m[3]] : [m[6], m[5], m[4]];
  return new Date(+y, +mo - 1, +d, +m[7], +m[8], +(m[9] || 0)).getTime();
}
function parseArgTime(s) {
  if (!s) return null;
  const t = waktu(String(s).length <= 10 ? s + ' 00:00' : s);
  if (t == null) {
    console.error(`Waktu tidak dikenali: "${s}". Contoh: "2026-12-14 10:00"`);
    process.exit(1);
  }
  return t;
}
const dari = parseArgTime(opt.dari);
const sampai = opt.sampai ? parseArgTime(opt.sampai) + (String(opt.sampai).length <= 10 ? 86400000 : 59999) : null;
const LEVELS = { error: 3, warn: 2, info: 1 };
const levelMin = opt.level ? LEVELS[String(opt.level).toLowerCase()] : 0;
if (opt.level && !levelMin) {
  console.error('--level: error | warn | info');
  process.exit(1);
}
const levelOf = (s) => (/\b(error|fatal|critical|exception|err)\b|exception:/i.test(s) ? 3 : /\b(warn|warning)\b/i.test(s) ? 2 : 1);
const kata = opt.cari ? String(opt.cari).toLowerCase().split(',').map((x) => x.trim()).filter(Boolean) : [];
const re = opt.regex ? new RegExp(opt.regex, 'i') : null;
const maxBaris = Math.max(1, parseInt(opt.baris, 10) || 6);
const maks = Math.max(1, parseInt(opt.maks, 10) || (opt.ringkas ? 30 : 50));
const akhir = parseInt(opt.akhir, 10) || 0;

const norm = (s) =>
  s
    .replace(TS, '')
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<guid>')
    .replace(/\b0x[0-9a-f]+\b/gi, '<hex>')
    .replace(/\d+/g, '#')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);
const fmt = (t) => {
  if (t == null) return '-';
  const d = new Date(t);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};

const stat = { baris: 0, entri: 0, cocok: 0 };
const groups = new Map();
let printed = [];
let last = null;

function cocok(e) {
  const t = e.t;
  if (dari != null && (t == null || t < dari)) return false;
  if (sampai != null && (t == null || t > sampai)) return false;
  if (levelMin && levelOf(e.lines[0] + '\n' + e.lines.slice(1, 4).join('\n')) < levelMin) return false;
  if (kata.length || re) {
    const all = e.lines.join('\n');
    const low = all.toLowerCase();
    if (kata.length && !kata.some((k) => low.includes(k))) return false;
    if (re && !re.test(all)) return false;
  }
  return true;
}
function selesai(e) {
  if (!e) return;
  stat.entri++;
  if (!cocok(e)) return;
  stat.cocok++;
  const sig = norm(e.lines[0]) + '|' + norm(e.lines.find((l, i) => i > 0 && /exception|error/i.test(l)) || '');
  if (opt.ringkas) {
    const g = groups.get(sig);
    if (g) {
      g.n++;
      g.akhir = e.t ?? g.akhir;
    } else groups.set(sig, { n: 1, awal: e.t, akhir: e.t, contoh: e.lines.slice(0, Math.min(maxBaris, 3)), file: e.file, no: e.no });
    return;
  }
  if (last && last.sig === sig) {
    last.ulang++;
    last.tAkhir = e.t;
    return;
  }
  last = { sig, e, ulang: 0, tAkhir: e.t };
  printed.push(last);
  if (!akhir && printed.length > maks) printed.length = maks; // sisanya hanya dihitung
  if (akhir && printed.length > akhir) printed.shift();
}

async function baca(file) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
  } catch {
    console.error('Tidak bisa membuka: ' + file);
    return;
  }
  const bom = Buffer.alloc(2);
  fs.readSync(fd, bom, 0, 2, 0);
  fs.closeSync(fd);
  const enc = bom[0] === 0xff && bom[1] === 0xfe ? 'utf16le' : 'utf8';
  const rl = readline.createInterface({ input: fs.createReadStream(file, { encoding: enc }), crlfDelay: Infinity });
  let cur = null;
  let no = 0;
  for await (let line of rl) {
    no++;
    stat.baris++;
    if (no === 1) line = line.replace(/^﻿/, '');
    const t = waktu(line);
    if (t != null || !cur) {
      selesai(cur);
      cur = { t, lines: [line], file, no };
    } else if (cur.lines.length < 400) cur.lines.push(line);
  }
  selesai(cur);
  last = null;
}

(async () => {
  for (const f of files) await baca(f);
  const out = [];
  const ket = [kata.length && 'cari ' + kata.join(','), re && 'regex', opt.level && 'level>=' + opt.level, opt.dari && 'dari ' + opt.dari, opt.sampai && 'sampai ' + opt.sampai].filter(Boolean).join(', ');
  out.push(`${files.length} berkas, ${stat.baris} baris, ${stat.entri} entri, ${stat.cocok} cocok${ket ? ' (' + ket + ')' : ''}`);
  if (opt.ringkas) {
    const list = [...groups.values()].sort((a, b) => b.n - a.n);
    out.push(`${list.length} kelompok${list.length > maks ? `, ditampilkan ${maks} terbanyak` : ''}`);
    list.slice(0, maks).forEach((g, i) => {
      out.push(`\n${i + 1}. ${g.n}x  ${fmt(g.awal)} .. ${fmt(g.akhir)}  (pertama: ${files.length > 1 ? g.file + ':' : 'baris '}${g.no})`);
      for (const l of g.contoh) out.push('   ' + l.slice(0, 300));
    });
  } else {
    if (!akhir && stat.cocok && printed.length >= maks) out.push(`(ditampilkan ${maks} entri pertama; persempit dengan --dari/--cari/--level, pakai --ringkas, atau --akhir N)`);
    for (const p of printed) {
      const e = p.e;
      out.push(`\n[${files.length > 1 ? e.file + ':' : ''}${e.no}] ${e.lines[0].slice(0, 400)}`);
      for (const l of e.lines.slice(1, maxBaris)) out.push('  ' + l.slice(0, 300));
      if (e.lines.length > maxBaris) out.push(`  ... (+${e.lines.length - maxBaris} baris)`);
      if (p.ulang) out.push(`  (entri serupa diulang ${p.ulang} kali lagi, sampai ${fmt(p.tAkhir)})`);
    }
  }
  const text = out.join('\n');
  if (opt.keluar) {
    fs.writeFileSync(opt.keluar, text + '\n', 'utf8');
    console.log(`${out[0]}\nHasil disimpan ke ${opt.keluar} (${text.length} karakter)`);
  } else console.log(text);
})();

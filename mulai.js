#!/usr/bin/env node
'use strict';
// Paket konteks mulai kerja: dari nomor TSK atau keluhan/pesan error, cetak catatan terkait, kasus serupa,
// source + branch, koneksi DB, dan lokasi log dalam satu halaman ringkas. Hanya membaca: tidak menjalankan query,
// tidak membuka isi source code, tidak menulis apa pun.
//
//   node APP/mulai.js [opsi] <<'EOF'          teks dikirim lewat stdin (disarankan; aman untuk tanda kutip dan $)
//   ganesha: System.Exception: - saat Approval Settlement RBS
//   EOF
//   node APP/mulai.js "TSK-6765"              teks pendek boleh lewat argumen
//     --client x        tentukan client (bila tidak disebut di teks); "umum" untuk masalah di luar client
//     --aplikasi x      tentukan aplikasi (nama atau alias di blok peta)
//     --maks N          jumlah kasus serupa yang ditampilkan (bawaan 3)
//
// Data dibaca dari catatan:
//   blok ```gejala    pesan, aplikasi, menu, penyebab, solusi, terverifikasi (boleh beberapa blok per catatan)
//   blok ```peta      aplikasi (wajib), alias, source, solution, branch, bentuk, koneksi, log, deploy (satu blok per aplikasi)
//   blok ```koneksi   lihat db.js; hanya nama koneksi yang dicetak
//   tag tsk-NNNN      penghubung catatan dengan task Colony
// Pencocokan berdasarkan kata, bukan makna. Bila hasil kosong, coba kata lain.
const fs = require('fs');
const { spawnSync } = require('child_process');
const lib = require('./notes-lib');
const Sys = require('./system-folder');
const dbl = require('./db-lib');

const NILAI = new Set(['client', 'aplikasi', 'maks']);
const opt = {};
const pos = [];
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '-h' || a === '--help') opt.help = true;
  else if (a.startsWith('--') && NILAI.has(a.slice(2))) opt[a.slice(2)] = argv[++i];
  else pos.push(a);
}

function bantuan(kode) {
  const head = [];
  for (const l of fs.readFileSync(__filename, 'utf8').split(/\r?\n/).slice(2)) {
    if (!l.startsWith('//')) break;
    head.push(l.slice(3));
  }
  console.log(head.join('\n'));
  process.exit(kode);
}
if (opt.help) bantuan(0);

let teks = pos.join(' ');
if (!teks && !process.stdin.isTTY) {
  try {
    teks = fs.readFileSync(0, 'utf8');
  } catch {}
}
teks = teks.replace(/^\uFEFF/, '').trim().replace(/^mulai\b[\s:]*/i, '');
if (!teks) bantuan(1);

const BUKAN_CLIENT = new Set([Sys.SYSTEM_DIR.toLowerCase(), 'pribadi', 'umum', 'catatan cepat']);
const notes = lib.loadAllNotes().filter((n) => !Sys.isRulePath(n.path));
const clientOf = (n) => n.path.split('/')[0].toLowerCase();
const folderOf = (n) => (n.path.split('/')[1] || '').toLowerCase();
const satu = (s, n) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
};
const hari = (ms) => lib.formatDate(ms).slice(0, 10);
const samar = (s) => String(s).replace(/((?:password|passwd|pwd|sandi)`?\s*[:=]\s*)[^\s;|,]+/gi, '$1***');
const reAman = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const adaKata = (t, kata) => new RegExp(`(^|[^a-z0-9])${reAman(kata.toLowerCase())}(?![a-z0-9])`).test(t.toLowerCase());

// ---------- Blok data di catatan ----------
function blok(note, nama) {
  const out = [];
  const re = new RegExp('^```' + nama + '[ \\t]*\\r?\\n([\\s\\S]*?)\\r?\\n```[ \\t]*$', 'gm');
  let m;
  while ((m = re.exec(note.text))) {
    const o = {};
    for (const baris of m[1].split(/\r?\n/)) {
      const i = baris.indexOf(':');
      if (i > 0) o[baris.slice(0, i).trim().toLowerCase()] = baris.slice(i + 1).trim();
    }
    out.push(o);
  }
  return out;
}
const daftar = (s) => String(s || '').split(',').map((x) => x.trim()).filter(Boolean);

// ---------- Client ----------
const clients = [...new Set(notes.map(clientOf))].filter((c) => !BUKAN_CLIENT.has(c));

function kenaliClient(t) {
  const awal = /^\s*([a-z][a-z0-9 -]*?)\s*:/i.exec(t);
  if (awal && clients.includes(awal[1].toLowerCase())) return [awal[1].toLowerCase()];
  const utuh = clients.filter((c) => adaKata(t, c));
  if (utuh.length) return utuh;
  // potongan nama yang hanya dimiliki satu client, mis. "hibank" untuk hibank-mayora
  return clients.filter((c) => c.split('-').some((p) => p.length >= 4 && adaKata(t, p) && clients.filter((x) => x.split('-').includes(p)).length === 1));
}

// ---------- Jalur task ----------
const mTsk = /\bTSK[-\s]?(\d+)\b/i.exec(teks);
const tsk = mTsk ? 'tsk-' + mTsk[1] : '';
let catatanTask = [];
let disebut = [];
if (tsk) {
  const re = new RegExp(`\\b${tsk}\\b`, 'i');
  const kandidat = notes.filter((n) => clientOf(n) !== Sys.SYSTEM_DIR.toLowerCase());
  catatanTask = kandidat.filter((n) => n.tags.includes(tsk) || re.test(n.path) || re.test(n.title));
  const isIssue = (n) => (folderOf(n) === 'issue' ? 0 : 1);
  catatanTask.sort((a, b) => isIssue(a) - isIssue(b) || b.modified - a.modified);
  disebut = kandidat.filter((n) => !catatanTask.includes(n) && re.test(n.text));
}

let client = String(opt.client || '').toLowerCase();
if (client && client !== 'umum' && !clients.includes(client)) {
  console.error(`Client "${client}" tidak ada. Pilihan: ${clients.join(', ')}, umum`);
  process.exit(1);
}
if (!client) {
  const c = kenaliClient(teks);
  if (c.length > 1) {
    console.log(`CLIENT BELUM JELAS: teks menyebut ${c.join(', ')}. Tanyakan ke Rasimin, lalu ulangi dengan --client.`);
    process.exit(2);
  }
  client = c[0] || (catatanTask[0] && clients.includes(clientOf(catatanTask[0])) ? clientOf(catatanTask[0]) : '');
}
if (!client) {
  if (tsk) {
    console.log(`JALUR     task ${tsk.toUpperCase()}\nCATATAN   belum ada catatan bertag ${tsk}${disebut.length ? '; disebut di: ' + disebut.slice(0, 3).map((n) => n.path).join(' ; ') : ''}`);
    console.log(`LANGKAH   ambil isi task dari Colony, lalu ulangi: mulai.js --client <client> dengan teks "${tsk.toUpperCase()} <judul task>"`);
  } else console.log('CLIENT BELUM JELAS: tidak ada nama client di teks. Tanyakan ke Rasimin, lalu ulangi dengan --client.');
  process.exit(2);
}

// ---------- Aplikasi ----------
const petaClient = [];
for (const n of notes) if (clientOf(n) === client) for (const p of blok(n, 'peta')) if (p.aplikasi) petaClient.push({ ...p, path: n.path });
const namaApp = (p) => [p.aplikasi, ...daftar(p.alias)];
let apps;
if (opt.aplikasi) {
  apps = petaClient.filter((p) => namaApp(p).some((x) => x.toLowerCase() === opt.aplikasi.toLowerCase()));
  if (!apps.length) {
    console.error(`Aplikasi "${opt.aplikasi}" tidak ada di peta ${client}. Pilihan: ${petaClient.map((p) => p.aplikasi).join(', ') || '(peta belum diisi)'}`);
    process.exit(1);
  }
} else {
  const sumber = teks + (catatanTask[0] ? ` ${catatanTask[0].title} ${catatanTask[0].tags.join(' ')}` : '');
  apps = petaClient.filter((p) => namaApp(p).some((x) => adaKata(sumber, x)));
}

// ---------- Kasus serupa ----------
const UMUM = new Set(('yang dan atau di ke dari saat ketika waktu muncul ada tidak bisa gagal kena dapat dengan untuk pada ini itu sudah belum masih setelah sebelum ' +
  'karena jadi lagi mau tolong cek kenapa error exception system message msg failed the is at in on of to and or for by not found with inner line cs').split(' '));

// Buang bagian yang selalu berubah (GUID, hex, angka) supaya kasus yang sama tetap cocok.
const kataDari = (s) => [
  ...new Set(
    String(s)
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ' ')
      .replace(/\b0x[0-9a-f]+\b/gi, ' ')
      .replace(/\bTSK[-\s]?\d+\b/gi, ' ')
      .toLowerCase()
      .split(/[^a-z0-9_]+/)
      .filter((w) => w.length >= 2 && !/^\d/.test(w) && !/^[a-z]{1,4}\d{5,}$/.test(w))
  ),
];

const kataClient = new Set(client.split('-').concat(client));
const kataQ = kataDari(teks).filter((w) => !kataClient.has(w) && !UMUM.has(w));
const LEWATI = new Set(['akses', 'query']);
const kolam = notes.filter((n) => !catatanTask.includes(n) && !['pribadi', 'catatan cepat', Sys.SYSTEM_DIR.toLowerCase()].includes(clientOf(n)) && !LEWATI.has(folderOf(n)) && !blok(n, 'peta').length);
const data = kolam.map((n) => ({
  n,
  gejala: blok(n, 'gejala'),
  kepala: new Set(kataDari(`${n.title} ${n.tags.join(' ')} ${n.summary}`)),
  isi: new Set(kataDari(n.text)),
}));
// Kata yang jarang dipakai di catatan lebih menentukan daripada kata yang ada di mana-mana.
const bobot = new Map(kataQ.map((w) => [w, Math.log((data.length + 1) / (data.filter((d) => d.isi.has(w) || d.kepala.has(w)).length + 0.5))]));
const totalBobot = [...bobot.values()].reduce((a, b) => a + b, 0) || 1;
const rata = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const teksRata = ` ${rata(teks)} `;

// KUAT: pesan sama. Pesan yang terlalu umum (kurang dari 3 kata khas dan bukan kalimat utuh) harus didukung
// aplikasi dan menu yang sama.
function cocokGejala(g) {
  const khas = kataDari(g.pesan).filter((w) => !UMUM.has(w));
  const kena = khas.filter((w) => kataQ.includes(w));
  const menu = daftar(g.menu).some((m) => {
    const k = kataDari(m).filter((w) => !UMUM.has(w));
    return k.length > 0 && k.filter((w) => kataQ.includes(w)).length / k.length >= 0.6;
  });
  const app = daftar(g.aplikasi).some((a) => adaKata(teks, a) || apps.some((p) => namaApp(p).some((x) => x.toLowerCase() === a.toLowerCase())));
  const pesanSama = khas.length >= 3 && kena.length / khas.length >= 0.75;
  const inti = rata(g.pesan);
  const frasa = inti.length >= 8 && teksRata.includes(` ${inti} `);
  // Baris pertama sebelum stack trace, mis. "System.Exception: -"
  const awal = rata(String(g.pesan).split(/\s+at\s+/)[0]);
  const awalSama = awal.length >= 8 && teksRata.includes(` ${awal} `);
  return { g, app, menu, kuat: pesanSama || (frasa && (khas.length >= 3 || inti.split(' ').length >= 5)) || ((frasa || awalSama) && app && menu), nilai: kena.length + (menu ? 2 : 0) + (app ? 1 : 0) };
}

const kasus = [];
for (const d of kataQ.length ? data : []) {
  const g = d.gejala.map(cocokGejala).sort((a, b) => b.kuat - a.kuat || b.nilai - a.nilai)[0] || null;
  let skor = 0;
  let cakup = 0;
  let diKepala = 0;
  const kataG = g ? new Set(kataDari(Object.values(g.g).join(' '))) : new Set();
  for (const w of kataQ) {
    const b = bobot.get(w);
    const k = d.kepala.has(w) || kataG.has(w);
    if (!k && !d.isi.has(w)) continue;
    cakup += b;
    skor += b * (kataG.has(w) ? 5 : k ? 3 : 1);
    if (k) diKepala++;
  }
  const kuat = !!(g && g.kuat);
  if (!kuat && !(cakup / totalBobot >= 0.5 && diKepala >= Math.min(2, kataQ.length))) continue;
  if (g) skor += g.nilai * 2;
  if (clientOf(d.n) === client) skor *= 1.3;
  kasus.push({ n: d.n, g: g && (kuat || g.nilai >= 2) ? g.g : null, kuat, skor });
}
kasus.sort((a, b) => b.kuat - a.kuat || b.skor - a.skor || b.n.modified - a.n.modified);

// Aplikasi tidak disebut di teks: pinjam dari kasus KUAT di client yang sama.
let appDariKasus = false;
if (!apps.length && kasus[0] && kasus[0].kuat && kasus[0].g && clientOf(kasus[0].n) === client) {
  const nama = daftar(kasus[0].g.aplikasi).map((x) => x.toLowerCase());
  apps = petaClient.filter((p) => namaApp(p).some((x) => nama.includes(x.toLowerCase())));
  appDariKasus = apps.length > 0;
}

// ---------- Cetak ----------
const out = [];
const baris = (label, isi) => out.push(label.padEnd(10) + isi);
const kurang = [];
baris('JALUR', `${tsk ? 'task ' + tsk.toUpperCase() : 'error/keluhan'} | client: ${client} | aplikasi: ${apps.map((p) => p.aplikasi).join(', ') || 'belum dikenali'}${appDariKasus ? ' (dari kasus serupa)' : ''}`);

if (tsk) {
  if (catatanTask.length) {
    const n = catatanTask[0];
    baris('CATATAN', `${n.path} (diubah ${hari(n.modified)})`);
    if (n.summary) baris('', satu(samar(n.summary), 300));
    const st = lib.section(n.text, 'status terakhir');
    if (st) {
      const l = st.text.split('\n').slice(1).filter((x) => x.trim());
      baris('STATUS', satu(samar(l[0] || '(kosong)'), 300));
      l.slice(1, 10).forEach((x) => baris('', satu(samar(x), 200)));
      if (l.length > 10) baris('', `[... ${l.length - 10} baris lagi: baca.js --bagian "Status terakhir"]`);
    } else kurang.push('bagian "Status terakhir" di catatan task');
    catatanTask.slice(1, 4).forEach((x) => baris('', `juga: ${x.path}`));
  } else baris('CATATAN', `belum ada catatan bertag ${tsk}`);
  if (disebut.length) baris('DISEBUT', disebut.slice(0, 3).map((n) => n.path).join(' ; '));
}

const maks = Math.max(1, Math.min(10, parseInt(opt.maks, 10) || 3));
if (!kasus.length) {
  if (!tsk || !catatanTask.length) baris('KASUS', 'tidak ada kasus serupa di catatan');
} else {
  kasus.slice(0, maks).forEach((k, i) => {
    const c = clientOf(k.n);
    baris(i ? '' : 'KASUS', `[${k.kuat ? 'KUAT' : 'MIRIP'}${c !== client ? ', ' + c : ''}] ${satu(k.n.title, 110)} (${hari(k.n.modified)})`);
    baris('', `  ${k.n.path}`);
    if (k.g) {
      if (k.g.penyebab) baris('', `  penyebab: ${satu(samar(k.g.penyebab), 200)}`);
      if (k.g.solusi) baris('', `  solusi: ${satu(samar(k.g.solusi), 200)}`);
      baris('', `  terverifikasi: ${k.g.terverifikasi || 'tidak diketahui'}`);
    } else if (k.n.summary) baris('', `  ${satu(samar(k.n.summary), 180)}`);
  });
  if (kasus.length > maks) baris('', `${kasus.length - maks} kasus lain (tambah --maks)`);
}

function branchAktif(dir) {
  const r = spawnSync('git', ['-C', dir, 'branch', '--show-current'], { encoding: 'utf8', timeout: 5000, windowsHide: true });
  return r.status === 0 ? r.stdout.trim() : '';
}
const tampil = apps.length ? apps : petaClient;
tampil.forEach((p, i) => {
  const bits = [`${p.aplikasi}: ${p.source || '(belum ada)'}`];
  if (p.source && !fs.existsSync(p.source)) bits.push('FOLDER TIDAK ADA');
  else if (p.bentuk) bits.push(`hanya ${p.bentuk} (perlu decompile, minta izin dulu)`);
  else if (p.source) {
    const b = branchAktif(p.source);
    if (b && p.branch && b !== p.branch) bits.push(`branch aktif ${b} (BEDA dari catatan: ${p.branch})`);
    else if (b) bits.push(`branch ${b}${p.branch ? ' (sesuai catatan)' : ''}`);
    else bits.push(`branch ${p.branch || '?'} (menurut catatan, branch aktif tidak terbaca)`);
  }
  baris(i ? '' : 'SOURCE', bits.join(' | '));
});
if (!petaClient.length) kurang.push(`blok peta client ${client} (source, branch, log, deploy)`);
if (petaClient.length && !apps.length) kurang.push('aplikasi belum dikenali dari teks; semua aplikasi ditampilkan');

const punya = dbl.muatKoneksi(notes).koneksi.filter((k) => k.client === client);
const perlu = new Set(apps.flatMap((p) => daftar(p.koneksi).map((x) => x.toLowerCase())));
const kon = perlu.size ? punya.filter((k) => perlu.has(k.nama)) : punya;
if (kon.length) baris('DATABASE', kon.slice(0, 8).map((k) => `${k.nama} (${k.lingkungan || '?'})`).join(', ') + (kon.length > 8 ? `, +${kon.length - 8} lagi` : ''));
else kurang.push('koneksi DB');

if (apps.length) {
  for (const p of apps) {
    if (p.log) baris('LOG', `${p.aplikasi}: ${p.log}`);
    else kurang.push(`lokasi log ${p.aplikasi}`);
    if (p.deploy) baris('DEPLOY', `${p.aplikasi}: ${p.deploy}`);
    else kurang.push(`lokasi deploy ${p.aplikasi}`);
  }
}
if (kurang.length) baris('BELUM ADA', kurang.join('; '));

// Petunjuk untuk AI, hanya yang relevan dengan hasil ini, supaya tidak perlu dimuat di file aturan tiap sesi.
const teratas = kasus[0];
const langkah = [tsk ? 'ambil task + comment terbaru dari Colony' : 'cek task serupa di Colony (kata kunci umum, tanpa data nasabah)'];
if (!teratas) {
  if (!catatanTask.length) langkah.push('coba kata lain sebelum menyimpulkan belum pernah ada');
} else if (!teratas.kuat) langkah.push('MIRIP hanya dugaan awal');
else if (!teratas.g || !/^ya\b/i.test(teratas.g.terverifikasi || '') || clientOf(teratas.n) !== client) langkah.push('KUAT = pesan sama, penyebabnya belum tentu; pastikan dulu');
if (kurang.some((k) => /^(blok peta|lokasi)/.test(k))) langkah.push('lengkapi blok peta bila datanya ditemukan (format: ATURAN-AI-TELUSUR.md)');
baris('LANGKAH', langkah.join('; '));
console.log(out.join('\n'));

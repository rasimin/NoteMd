#!/usr/bin/env node
'use strict';
// Cari catatan tanpa membuka aplikasi. Hasilnya ringkas (hemat token) dan memakai mesin pencarian yang sama dengan aplikasi.
//
//   node ../APP/cari.js "kata kunci"                 cari di judul, tag, ringkasan, path, dan isi
//   node ../APP/cari.js "kata" --client victoria     batasi ke satu client
//   node ../APP/cari.js "kata" --folder victoria/akses   batasi ke satu folder (termasuk subfolder di bawahnya)
//   node ../APP/cari.js "kata" --env prod            batasi ke satu lingkungan
//   node ../APP/cari.js --diubah minggu-ini          catatan yang diubah pada rentang itu (boleh tanpa kata kunci)
//   node ../APP/cari.js --dibuat 2026-10-29          catatan yang dibuat pada tanggal itu
//       format tanggal: 2026-10-29 | 2026-10-25..2026-10-30 | 2026-10 | hari-ini | kemarin | minggu-ini | minggu-lalu | bulan-ini | 7-hari
//   node ../APP/cari.js --tag sre                    batasi ke satu tag (boleh tanpa kata kunci)
//   node ../APP/cari.js --daftar [--client x] [--folder x]   peta isi: folder dan catatan beserta ringkasannya
//   node ../APP/cari.js --daftar-folder [--client x] daftar nama folder saja beserta jumlah catatan
//   node ../APP/cari.js --ringkas-client victoria    ringkasan cepat 1 client (koneksi DB, pengetahuan, AutoCreateAI, issue)
//   node ../APP/cari.js "kata1 kata2" --any          cocokkan salah satu kata (OR) langsung sejak awal
//   node ../APP/cari.js "kata" --maks 5              jumlah hasil (bawaan 8)
//   node ../APP/cari.js "kata" --singkat             satu baris per hasil (path | judul | diubah), paling hemat
//   node ../APP/cari.js "kata" --baca                cari + langsung cetak bagian paling cocok dari hasil teratas
//   node ../APP/cari.js --lanjut "kata"              status terakhir sebuah issue (bagian "Status terakhir"), untuk melanjutkan kerja
const lib = require('./notes-lib');

const args = process.argv.slice(2);
const opt = {};
const words = [];
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--daftar') opt.daftar = true;
  else if (a === '--daftar-folder') opt.daftarFolder = true;
  else if (a === '--any') opt.any = true;
  else if (a === '--singkat') opt.singkat = true;
  else if (a === '--baca') opt.baca = true;
  else if (['--client', '--env', '--tag', '--maks', '--folder', '--diubah', '--dibuat', '--ringkas-client', '--lanjut'].includes(a)) opt[a.slice(2)] = args[++i];
  else if (a === '-h' || a === '--help') opt.help = true;
  else words.push(a);
}

if (opt.help) {
  console.log('Pemakaian: node ../APP/cari.js "kata kunci" [--any] [--client x] [--folder a/b] [--env prod|uat|local] [--tag x] [--diubah T] [--dibuat T] [--maks N] [--singkat] [--baca]\n           node ../APP/cari.js --lanjut "kata issue"\n           node ../APP/cari.js --daftar [--client x] [--folder a/b]\n           node ../APP/cari.js --daftar-folder [--client x]\n           node ../APP/cari.js --ringkas-client <client>\n  T = 2026-10-29 | 2026-10-25..2026-10-30 | 2026-10 | hari-ini | kemarin | minggu-ini | minggu-lalu | bulan-ini | 7-hari');
  process.exit(0);
}

// File aturan (di akar folder atau di folder sistem arcanoe/) bukan catatan; tidak ikut dicari.
const Sys = require('./system-folder');
const notes = lib.loadAllNotes().filter((n) => !Sys.isRulePath(n.path));
const day = (ms) => lib.formatDate(ms).slice(0, 10);
const one = (s, n = 160) => {
  s = String(s || '').replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
};

const bad = (name, v) => {
  console.error(`Nilai ${name} tidak dikenal: "${v}". Contoh: 2026-10-29 | 2026-10-25..2026-10-30 | 2026-10 | hari-ini | kemarin | minggu-ini | minggu-lalu | bulan-ini | 7-hari`);
  process.exit(1);
};
const diubah = opt.diubah ? lib.parseDateRange(opt.diubah) || bad('--diubah', opt.diubah) : null;
const dibuat = opt.dibuat ? lib.parseDateRange(opt.dibuat) || bad('--dibuat', opt.dibuat) : null;
const folder = opt.folder ? opt.folder.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '') : '';
const inScope = (n) =>
  (!opt.client || n.path.split('/')[0].toLowerCase() === opt.client.toLowerCase()) &&
  (!folder || n.path.toLowerCase().startsWith(folder.toLowerCase() + '/')) &&
  (!diubah || (n.modified >= diubah.from && n.modified < diubah.to)) &&
  (!dibuat || (n.created >= dibuat.from && n.created < dibuat.to));

if (opt.daftarFolder) {
  const pool = notes.filter(inScope);
  const counts = new Map();
  for (const n of pool) {
    const segs = n.path.split('/').slice(0, -1);
    for (let i = 1; i <= segs.length; i++) {
      const p = segs.slice(0, i).join('/');
      const c = counts.get(p) || { total: 0, direct: 0 };
      c.total++;
      if (i === segs.length) c.direct++;
      counts.set(p, c);
    }
  }
  if (!counts.size) {
    console.log('(tidak ada folder)');
    process.exit(0);
  }
  console.log(`${counts.size} folder`);
  [...counts.keys()].sort((a, b) => a.localeCompare(b, 'id')).forEach((p) => {
    const depth = p.split('/').length - 1;
    console.log(`${'  '.repeat(depth)}${p.split('/').pop()}/  (${counts.get(p).total} catatan)  ${p}`);
  });
  process.exit(0);
}

if (opt.daftar) {
  const pool = notes.filter(inScope);
  if (!pool.length) {
    console.log('(tidak ada catatan)');
    process.exit(0);
  }
  const groups = new Map();
  for (const n of pool) {
    const dir = n.path.split('/').slice(0, -1).join('/') || '(root)';
    if (!groups.has(dir)) groups.set(dir, []);
    groups.get(dir).push(n);
  }
  console.log(`${pool.length} catatan`);
  for (const [dir, list] of groups) {
    console.log(`\n${dir}/ (${list.length})`);
    for (const n of list) {
      const bits = [n.path.split('/').pop(), n.title];
      if (n.env) bits.push(n.env);
      if (n.tags.length) bits.push('tag: ' + n.tags.join(','));
      console.log('  - ' + bits.join(' | '));
      if (n.summary) console.log('      ' + one(n.summary, 140));
    }
  }
  process.exit(0);
}

if (opt['ringkas-client']) {
  const client = String(opt['ringkas-client']).trim().toLowerCase();
  const pool = notes.filter((n) => n.path.split('/')[0].toLowerCase() === client);
  if (!pool.length) {
    console.log(`Tidak ada catatan untuk client "${client}".`);
    process.exit(0);
  }
  const dbl = require('./db-lib');
  const kon = dbl.muatKoneksi(notes).koneksi.filter((k) => k.client === client);
  const byFolder = { pengetahuan: [], autocreate: [], issue: [], lainnya: [] };
  for (const n of pool) {
    const segs = n.path.split('/');
    const f = (segs[1] || '').toLowerCase();
    if (f === 'akses') continue;
    if (f === 'pengetahuan') byFolder.pengetahuan.push(n);
    else if (f === 'autocreateai') byFolder.autocreate.push(n);
    else if (f === 'issue') byFolder.issue.push(n);
    else byFolder.lainnya.push(n);
  }
  const cetakList = (judul, list, prefixCut) => {
    console.log(`\n## ${judul} (${list.length})`);
    if (!list.length) { console.log('(kosong)'); return; }
    for (const n of list) {
      const rel = n.path.split('/').slice(prefixCut).join('/');
      console.log(`- ${rel} | ${n.title} (diubah ${day(n.modified)})`);
      if (n.summary) console.log(`  ${one(n.summary, 140)}`);
    }
  };
  console.log(`# Ringkasan Client: ${client} (${pool.length} catatan)`);
  console.log(`\n## Koneksi DB (${kon.length})`);
  if (!kon.length) console.log('(tidak ada)');
  else {
    console.log(dbl.tabel(['nama', 'lingkungan', 'server', 'database', 'catatan'],
      kon.map((k) => [k.nama, k.lingkungan || '-', k.server + (k.port ? ':' + k.port : ''), k.database, k.path])));
  }
  cetakList('Pengetahuan', byFolder.pengetahuan, 2);
  cetakList('AutoCreateAI', byFolder.autocreate, 2);
  cetakList('Issue', byFolder.issue, 2);
  if (byFolder.lainnya.length) cetakList('Lainnya', byFolder.lainnya, 1);
  process.exit(0);
}

// Bagian dengan istilah pencarian terbanyak (judul dihitung dua kali). Catatan pendek dicetak utuh.
function bagianTerbaik(n, terms, lim = 3500) {
  const body = n.text.replace(/^\s*\n/, '');
  if (body.length <= lim) return { judul: '(seluruh catatan)', text: body };
  const { lines, heads } = lib.outline(body);
  let best = null;
  for (const h of heads) {
    // hanya isi langsung bagian itu (sampai judul berikutnya apa pun levelnya) agar bagian induk tidak selalu menang
    const k = heads.indexOf(h);
    const end = k + 1 < heads.length ? heads[k + 1].line : lines.length;
    const t = lines.slice(h.line, end).join('\n').toLowerCase();
    const score = terms.reduce((s, w) => s + (t.split(w).length - 1) + (h.text.toLowerCase().includes(w) ? 2 : 0), 0);
    if (score > 0 && (!best || score > best.score)) best = { score, h };
  }
  if (!best) return { judul: '(awal catatan)', text: body.slice(0, lim) + (body.length > lim ? '\n[... dipotong]' : '') };
  let text = lines.slice(best.h.line, best.h.end).join('\n').replace(/\s+$/, '');
  if (text.length > lim) text = text.slice(0, lim) + `\n[... dipotong; baca: node ../APP/baca.js "${n.path}" --bagian "${best.h.text}" --maks ${text.length}]`;
  return { judul: best.h.text, text };
}

if (opt.lanjut) {
  const kata = String(opt.lanjut).toLowerCase().split(/\s+/).filter(Boolean);
  const issues = notes
    .filter((n) => /(^|\/)issue\//i.test(n.path) && inScope(n))
    .map((n) => ({ n, s: kata.filter((w) => (n.path + ' ' + n.title + ' ' + n.tags.join(' ')).toLowerCase().includes(w)).length }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || b.n.modified - a.n.modified);
  if (!issues.length) {
    console.log(`Tidak ada catatan issue yang cocok dengan "${opt.lanjut}". Cari biasa: node ../APP/cari.js "${opt.lanjut}"`);
    process.exit(0);
  }
  const n = issues[0].n;
  const body = n.text.replace(/^\s*\n/, '');
  const st = lib.section(body, 'status terakhir') || lib.section(body, 'status');
  console.log(`# ${n.title}\npath: ${n.path}  (diubah ${day(n.modified)})`);
  if (n.summary) console.log(`ringkasan: ${one(n.summary, 300)}`);
  console.log('---');
  if (st) console.log(st.text.length > 4000 ? st.text.slice(0, 4000) + '\n[... dipotong]' : st.text);
  else {
    console.log('(belum ada bagian "## Status terakhir"; daftar judul:)');
    for (const h of lib.outline(body).heads) console.log(`${'  '.repeat(h.level - 1)}${'#'.repeat(h.level)} ${h.text}  (${h.chars} kar.)`);
  }
  const lain = issues.slice(1, 4).map((x) => x.n.path);
  if (lain.length) console.log(`\nIssue lain yang cocok: ${lain.join(' ; ')}`);
  process.exit(0);
}

const q = words.join(' ');
if (!q && !opt.tag && !diubah && !dibuat && !folder) {
  console.log('Isi kata kunci, atau pakai --tag / --folder / --diubah / --dibuat / --daftar / --ringkas-client. Bantuan: node ../APP/cari.js --help');
  process.exit(1);
}
const max = Math.max(1, Math.min(30, parseInt(opt.maks, 10) || 8));
const filters = { client: opt.client, env: opt.env, tag: opt.tag, folder, diubah, dibuat };
const all = lib.searchNotes(q, notes, { ...filters, limit: 1000, any: !!opt.any });
let results = all.slice(0, max);
let total = all.length;
let partial = false;
if (!opt.any && !results.length && q.split(/\s+/).length > 1) {
  const any = lib.searchNotes(q, notes, { ...filters, limit: 1000, any: true });
  results = any.slice(0, max);
  total = any.length;
  partial = results.length > 0;
}
if (!results.length) {
  const f = [opt.client && 'client ' + opt.client, folder && 'folder ' + folder, opt.diubah && 'diubah ' + opt.diubah, opt.dibuat && 'dibuat ' + opt.dibuat, opt.tag && 'tag ' + opt.tag, opt.env && 'lingkungan ' + opt.env].filter(Boolean).join(', ');
  console.log(`Tidak ada hasil${q ? ' untuk "' + q + '"' : ''}${f ? ' (' + f + ')' : ''}. Coba kata lain atau longgarkan filter, atau: node ../APP/cari.js --daftar`);
  process.exit(0);
}
if (opt.singkat) {
  console.log(`${results.length}${total > results.length ? ' dari ' + total : ''} hasil`);
  results.forEach((r) => console.log(`${r.path} | ${one(r.title, 90)} | ${day(r.modified)}${r.inAtt ? ' | di lampiran ' + r.inAtt : ''}`));
} else {
console.log(`${total > results.length ? `${results.length} dari ${total}` : results.length} hasil${total > results.length ? ' (tambah --maks N untuk lebih banyak, maks 30)' : ''}${partial ? ' (cocok sebagian: tidak ada catatan yang memuat semua kata)' : ''}`);
results.forEach((r, i) => {
  console.log(`\n${i + 1}. ${r.path}${r.env ? '  [' + r.env + ']' : ''}  (diubah ${day(r.modified)}${dibuat ? ', dibuat ' + day(r.created) : ''})`);
  console.log(`   ${r.title}`);
  if (r.summary) console.log(`   ringkasan: ${one(r.summary, 220)}`);
  if (r.tags.length) console.log(`   tag: ${r.tags.join(', ')}`);
  if (r.snippet && !r.snippet.includes(r.title.slice(0, 30))) console.log(`   ${r.inAtt ? '[di lampiran ' + r.inAtt + '] ' : ''}${one(r.snippet, 160)}`);
  const files = (r.att || []).filter((a) => lib.TEXT_EXT.has(a.name.slice(a.name.lastIndexOf('.')).toLowerCase()));
  if (files.length) console.log(`   file lampiran: ${files.slice(0, 6).map((a) => a.path).join(' ; ')}`);
});
}
if (opt.baca) {
  const top = notes.find((n) => n.path === results[0].path) || results[0];
  const terms = q.toLowerCase().split(/\s+/).filter((w) => w.length > 1);
  const b = bagianTerbaik(top, terms);
  console.log(`\n=== ${top.path} :: ${b.judul} ===\n${b.text}`);
} else if (!opt.singkat) console.log('\nBaca: node ../APP/baca.js "<path>" --outline   lalu   --bagian "<judul>"');

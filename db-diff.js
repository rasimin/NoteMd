'use strict';
// Perintah "diff" untuk db.js: bandingkan struktur (tabel, kolom, indeks), definisi kode (SP/view/fungsi),
// dan isi data satu tabel antara dua koneksi. Hanya membaca.
const dbl = require('./db-lib');

const JUDUL_KODE = { sp: 'Stored procedure', view: 'View', fungsi: 'Fungsi' };

function daftarRingkas(arr, maks) {
  const tampil = arr.slice(0, maks).map((x) => '  ' + x);
  if (arr.length > maks) tampil.push(`  ... ${arr.length - maks} lagi (tambah --maks atau --keluar <berkas>)`);
  return tampil.join('\n');
}

function kunciNama(n) {
  return String(n).toLowerCase();
}

function petakan(rows, kunci) {
  const m = new Map();
  for (const r of rows) {
    const k = kunciNama(r[kunci]);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(r);
  }
  return m;
}

// ---------- definisi kode ----------
function barisNormal(def) {
  const ls = String(def ?? '').replace(/\r\n?/g, '\n').split('\n').map((l) => l.replace(/\s+$/, ''));
  while (ls.length && !ls[0].trim()) ls.shift();
  while (ls.length && !ls[ls.length - 1].trim()) ls.pop();
  // CREATE/ALTER/CREATE OR ALTER dan PROC/PROCEDURE dianggap sama.
  for (let i = 0; i < ls.length; i++) {
    const r = ls[i].replace(/\b(?:CREATE\s+OR\s+ALTER|CREATE|ALTER)\s+(PROC(?:EDURE)?|FUNCTION|VIEW|TRIGGER)\b/i, (_, j) => 'CREATE ' + (/^proc/i.test(j) ? 'PROCEDURE' : j.toUpperCase()));
    if (r !== ls[i]) { ls[i] = r; break; }
  }
  return ls;
}

function kunciBaris(l, persis) {
  return persis ? l : l.replace(/\s+/g, ' ').trim().toLowerCase();
}

function statusKode(a, b) {
  if (a == null || b == null) return a == null && b == null ? 'sama' : 'tak-terbaca';
  const la = barisNormal(a);
  const lb = barisNormal(b);
  if (la.join('\n') === lb.join('\n')) return 'sama';
  const ka = la.map((l) => kunciBaris(l, false)).filter(Boolean).join('\n');
  const kb = lb.map((l) => kunciBaris(l, false)).filter(Boolean).join('\n');
  return ka === kb ? 'beda-spasi' : 'beda';
}

// Diff baris (algoritma Myers). Kembalikan daftar operasi { t: ' '|'-'|'+', a, b, teks }.
function diffBaris(A, B, kA, kB) {
  const n = A.length;
  const m = B.length;
  const maks = n + m;
  const off = maks;
  let v = new Int32Array(2 * maks + 2);
  const jejak = [];
  let selesai = false;
  for (let d = 0; d <= maks && !selesai; d++) {
    jejak.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? v[off + k + 1] : v[off + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && kA[x] === kB[y]) { x++; y++; }
      v[off + k] = x;
      if (x >= n && y >= m) { selesai = true; break; }
    }
    if (jejak.length > 20000) return null; // terlalu berbeda
  }
  const ops = [];
  let x = n;
  let y = m;
  for (let d = jejak.length - 1; d >= 0; d--) {
    const vv = jejak[d];
    const k = x - y;
    const kSeb = k === -d || (k !== d && vv[off + k - 1] < vv[off + k + 1]) ? k + 1 : k - 1;
    const xSeb = vv[off + kSeb];
    const ySeb = xSeb - kSeb;
    while (x > xSeb && y > ySeb) { ops.push({ t: ' ', a: x, b: y, teks: A[x - 1] }); x--; y--; }
    if (d > 0) {
      if (x === xSeb) ops.push({ t: '+', a: x, b: y, teks: B[y - 1] });
      else ops.push({ t: '-', a: x, b: y, teks: A[x - 1] });
    }
    x = xSeb;
    y = ySeb;
  }
  return ops.reverse();
}

function cetakDiff(ops, konteks = 3) {
  const ubah = ops.map((o, i) => (o.t !== ' ' ? i : -1)).filter((i) => i >= 0);
  if (!ubah.length) return '(tidak ada perbedaan)';
  const tampil = new Set();
  for (const i of ubah) for (let j = Math.max(0, i - konteks); j <= Math.min(ops.length - 1, i + konteks); j++) tampil.add(j);
  const out = [];
  let sebelumnya = -2;
  for (let i = 0; i < ops.length; i++) {
    if (!tampil.has(i)) continue;
    if (i !== sebelumnya + 1) out.push(`@@ baris A ${ops[i].a} / B ${ops[i].b} @@`);
    out.push(ops[i].t + ' ' + ops[i].teks);
    sebelumnya = i;
  }
  return out.join('\n');
}

async function bandingKodeSatu(A, B, jenis, nama, o) {
  const [ra, rb] = await Promise.all([A.driver.definisiKode(A.conn, jenis, nama), B.driver.definisiKode(B.conn, jenis, nama)]);
  const ja = JUDUL_KODE[jenis].toLowerCase();
  console.log(`\n## ${ja} ${nama}`);
  if (!ra.length && !rb.length) return console.log('Tidak ada di kedua database.');
  if (!ra.length) return console.log(`Hanya ada di B (${rb.map((x) => x.objek).join(', ')}).`);
  if (!rb.length) return console.log(`Hanya ada di A (${ra.map((x) => x.objek).join(', ')}).`);
  const a = ra[0].definisi;
  const b = rb[0].definisi;
  if (a == null || b == null) return console.log('Definisi terenkripsi atau tidak bisa dibaca di salah satu database.');
  const st = statusKode(a, b);
  if (st === 'sama') return console.log('Sama.');
  if (st === 'beda-spasi' && !o.persis) return console.log('Sama, hanya beda spasi/huruf besar-kecil (pakai --persis untuk melihatnya).');
  const la = barisNormal(a);
  const lb = barisNormal(b);
  const ops = diffBaris(la, lb, la.map((l) => kunciBaris(l, !!o.persis)), lb.map((l) => kunciBaris(l, !!o.persis)));
  if (!ops) return console.log('Definisi terlalu berbeda untuk ditampilkan sebagai diff. Ambil masing-masing dengan: db.js skema <nama> --' + jenis + ' ' + nama);
  const tambah = ops.filter((x) => x.t === '+').length;
  const hapus = ops.filter((x) => x.t === '-').length;
  console.log(`Beda: ${hapus} baris hanya di A (-), ${tambah} baris hanya di B (+)${o.persis ? '' : '; spasi & huruf besar-kecil diabaikan'}.`);
  console.log(cetakDiff(ops));
}

async function ringkasKode(A, B, jenis, maks) {
  const [ra, rb] = await Promise.all([A.driver.semuaKode(A.conn, jenis), B.driver.semuaKode(B.conn, jenis)]);
  const ma = petakan(ra, 'objek');
  const mb = petakan(rb, 'objek');
  const hanyaA = ra.filter((x) => !mb.has(kunciNama(x.objek))).map((x) => x.objek);
  const hanyaB = rb.filter((x) => !ma.has(kunciNama(x.objek))).map((x) => x.objek);
  const beda = [];
  const tak = [];
  let sama = 0;
  let spasi = 0;
  for (const x of ra) {
    const y = mb.get(kunciNama(x.objek));
    if (!y) continue;
    const st = statusKode(x.definisi, y[0].definisi);
    if (st === 'sama') sama++;
    else if (st === 'beda-spasi') spasi++;
    else if (st === 'tak-terbaca') tak.push(x.objek);
    else beda.push(x.objek);
  }
  console.log(`\n## ${JUDUL_KODE[jenis]}: A ${ra.length}, B ${rb.length}; sama ${sama}${spasi ? ` (+${spasi} beda spasi saja)` : ''}, beda ${beda.length}, hanya di A ${hanyaA.length}, hanya di B ${hanyaB.length}`);
  if (beda.length) console.log(`Beda isi (${beda.length}):\n` + daftarRingkas(beda, maks));
  if (hanyaA.length) console.log(`Hanya di A (${hanyaA.length}):\n` + daftarRingkas(hanyaA, maks));
  if (hanyaB.length) console.log(`Hanya di B (${hanyaB.length}):\n` + daftarRingkas(hanyaB, maks));
  if (tak.length) console.log(`Definisi tak terbaca/terenkripsi (${tak.length}):\n` + daftarRingkas(tak, maks));
  if (beda.length) console.log(`Detail satu objek: db.js diff A B --${jenis} <nama>`);
}

// ---------- struktur tabel ----------
function teksKolom(c) {
  return `${c.tipe} ${c.nullable}${c.ket ? ' ' + c.ket : ''}${c.bawaan ? ' = ' + c.bawaan : ''}`;
}

function bedaKolom(ka, kb) {
  const out = [];
  const mb = new Map(kb.map((c) => [kunciNama(c.nama), c]));
  const ma = new Map(ka.map((c) => [kunciNama(c.nama), c]));
  for (const c of ka) {
    const d = mb.get(kunciNama(c.nama));
    if (!d) out.push(`- ${c.nama} ${teksKolom(c)}  (hanya di A)`);
    else if (teksKolom(c).toLowerCase() !== teksKolom(d).toLowerCase()) out.push(`~ ${c.nama}: ${teksKolom(c)}  ->  ${teksKolom(d)}`);
  }
  for (const c of kb) if (!ma.has(kunciNama(c.nama))) out.push(`+ ${c.nama} ${teksKolom(c)}  (hanya di B)`);
  return out;
}

async function ringkasTabel(A, B, maks) {
  const [ra, rb] = await Promise.all([A.driver.semuaKolom(A.conn), B.driver.semuaKolom(B.conn)]);
  const ma = petakan(ra, 'objek');
  const mb = petakan(rb, 'objek');
  for (const jenis of ['tabel', 'view']) {
    const namaA = [...ma.values()].filter((v) => v[0].jenis === jenis).map((v) => v[0].objek);
    const namaB = [...mb.values()].filter((v) => v[0].jenis === jenis).map((v) => v[0].objek);
    const hanyaA = namaA.filter((n) => !mb.has(kunciNama(n)));
    const hanyaB = namaB.filter((n) => !ma.has(kunciNama(n)));
    const beda = [];
    for (const n of namaA) {
      const kb = mb.get(kunciNama(n));
      if (!kb) continue;
      const d = bedaKolom(ma.get(kunciNama(n)), kb);
      if (d.length) beda.push({ n, d });
    }
    console.log(`\n## ${jenis === 'tabel' ? 'Tabel' : 'Kolom view'}: A ${namaA.length}, B ${namaB.length}; kolom beda ${beda.length}, hanya di A ${hanyaA.length}, hanya di B ${hanyaB.length}`);
    if (hanyaA.length) console.log(`Hanya di A (${hanyaA.length}):\n` + daftarRingkas(hanyaA, maks));
    if (hanyaB.length) console.log(`Hanya di B (${hanyaB.length}):\n` + daftarRingkas(hanyaB, maks));
    if (beda.length) {
      console.log(`Kolom beda (${beda.length} ${jenis}; - hanya di A, + hanya di B, ~ beda definisi):`);
      for (const x of beda.slice(0, maks)) console.log(`  ${x.n}\n` + x.d.map((l) => '    ' + l).join('\n'));
      if (beda.length > maks) console.log(`  ... ${beda.length - maks} lagi`);
    }
  }
}

async function bandingTabelSatu(A, B, nama) {
  const [ra, rb] = await Promise.all([A.driver.detailObjek(A.conn, nama), B.driver.detailObjek(B.conn, nama)]);
  console.log(`\n## ${nama}`);
  if (!ra.length && !rb.length) return console.log('Tidak ada di kedua database.');
  if (!ra.length) return console.log(`Hanya ada di B (${rb[0].objek}, ±${rb[0].baris ?? '?'} baris).`);
  if (!rb.length) return console.log(`Hanya ada di A (${ra[0].objek}, ±${ra[0].baris ?? '?'} baris).`);
  const a = ra[0];
  const b = rb[0];
  console.log(`A: ${a.objek} ${a.jenis}, ${a.kolom.length} kolom, ±${a.baris ?? '?'} baris | B: ${b.objek} ${b.jenis}, ${b.kolom.length} kolom, ±${b.baris ?? '?'} baris`);
  const kol = bedaKolom(a.kolom.map((c) => ({ ...c, ket: [c.pk, c.ket].filter(Boolean).join(' ') })), b.kolom.map((c) => ({ ...c, ket: [c.pk, c.ket].filter(Boolean).join(' ') })));
  console.log(kol.length ? 'Kolom (- hanya di A, + hanya di B, ~ beda):\n' + kol.map((l) => '  ' + l).join('\n') : 'Kolom: sama.');
  const urutA = a.kolom.map((c) => kunciNama(c.nama)).filter((n) => b.kolom.some((c) => kunciNama(c.nama) === n));
  const urutB = b.kolom.map((c) => kunciNama(c.nama)).filter((n) => urutA.includes(n));
  if (!kol.length && urutA.join() !== urutB.join()) console.log('Catatan: urutan kolom berbeda.');
  const teksIdx = (i) => `${i.tipe}${i.uniq ? ' unique' : ''}${i.pk ? ' PK' : ''} (${i.kolom})`;
  const ia = new Map(a.indeks.map((i) => [kunciNama(i.indeks), i]));
  const ib = new Map(b.indeks.map((i) => [kunciNama(i.indeks), i]));
  const idx = [];
  for (const [k, i] of ia) {
    const j = ib.get(k);
    if (!j) idx.push(`- ${i.indeks}: ${teksIdx(i)}`);
    else if (teksIdx(i).toLowerCase() !== teksIdx(j).toLowerCase()) idx.push(`~ ${i.indeks}: ${teksIdx(i)}  ->  ${teksIdx(j)}`);
  }
  for (const [k, j] of ib) if (!ia.has(k)) idx.push(`+ ${j.indeks}: ${teksIdx(j)}`);
  console.log(idx.length ? 'Indeks:\n' + idx.map((l) => '  ' + l).join('\n') : 'Indeks: sama.');
  const teksFk = (f) => `(${f.kolomDari}) -> ${f.ke}(${f.kolomKe})`;
  const fa = new Map(a.fkKeluar.map((f) => [kunciNama(f.fk), f]));
  const fb = new Map(b.fkKeluar.map((f) => [kunciNama(f.fk), f]));
  const fk = [];
  for (const [k, f] of fa) {
    const g = fb.get(k);
    if (!g) fk.push(`- ${f.fk}: ${teksFk(f)}`);
    else if (teksFk(f).toLowerCase() !== teksFk(g).toLowerCase()) fk.push(`~ ${f.fk}: ${teksFk(f)}  ->  ${teksFk(g)}`);
  }
  for (const [k, g] of fb) if (!fa.has(k)) fk.push(`+ ${g.fk}: ${teksFk(g)}`);
  if (fk.length) console.log('FK keluar:\n' + fk.map((l) => '  ' + l).join('\n'));
}

// ---------- data ----------
const TIPE_LEWATI = /^(timestamp|rowversion|image|text|ntext|xml|geography|geometry|hierarchyid|sql_variant)/i;

async function bandingData(A, B, o, maks) {
  const nama = o.data;
  if (!o.kunci) throw new Error('--data butuh --kunci Kolom1,Kolom2 (kolom yang mengidentifikasi satu baris).');
  const [ra, rb] = await Promise.all([A.driver.detailObjek(A.conn, nama), B.driver.detailObjek(B.conn, nama)]);
  if (!ra.length) throw new Error(`Tabel "${nama}" tidak ada di A.`);
  if (!rb.length) throw new Error(`Tabel "${nama}" tidak ada di B.`);
  const ta = ra[0];
  const tb = rb[0];
  const kolA = new Map(ta.kolom.map((c) => [kunciNama(c.nama), c]));
  const kolB = new Map(tb.kolom.map((c) => [kunciNama(c.nama), c]));
  const pecah = (s) => String(s).split(',').map((x) => x.trim()).filter(Boolean);
  const kunci = pecah(o.kunci);
  for (const k of kunci) {
    if (!kolA.has(kunciNama(k)) || !kolB.has(kunciNama(k))) throw new Error(`Kolom kunci "${k}" tidak ada di ${!kolA.has(kunciNama(k)) ? 'A' : 'B'}.`);
  }
  let banding;
  if (o.kolom) {
    banding = pecah(o.kolom);
    for (const k of banding) {
      if (!kolA.has(kunciNama(k)) || !kolB.has(kunciNama(k))) throw new Error(`Kolom "${k}" tidak ada di ${!kolA.has(kunciNama(k)) ? 'A' : 'B'}.`);
    }
  } else {
    banding = ta.kolom
      .filter((c) => kolB.has(kunciNama(c.nama)) && !kunci.some((k) => kunciNama(k) === kunciNama(c.nama)) && !TIPE_LEWATI.test(c.tipe) && !/\(max\)/i.test(c.tipe))
      .map((c) => c.nama);
  }
  const lewat = ta.kolom.filter((c) => kolB.has(kunciNama(c.nama)) && !banding.some((b) => kunciNama(b) === kunciNama(c.nama)) && !kunci.some((k) => kunciNama(k) === kunciNama(c.nama))).map((c) => c.nama);
  const hanyaA = ta.kolom.filter((c) => !kolB.has(kunciNama(c.nama))).map((c) => c.nama);
  const hanyaB = tb.kolom.filter((c) => !kolA.has(kunciNama(c.nama))).map((c) => c.nama);

  const kolomSql = (d) => kunci.concat(banding).map((c) => d.kutip(c)).join(', ');
  const buatSql = (d, objek) => `SELECT ${kolomSql(d)} FROM ${d.kutip(objek)}${o.where ? ` WHERE (${o.where})` : ''}`;
  const sqlA = buatSql(A.driver, ta.objek);
  const sqlB = buatSql(B.driver, tb.objek);
  for (const s of [sqlA, sqlB]) {
    const alasan = dbl.periksaQuery(s);
    if (alasan) throw new Error('Query ditolak (periksa --where). ' + alasan);
  }
  const batas = Math.min(Math.max(parseInt(o.batas, 10) || 200000, 1), 2000000);
  const [sa, sb] = await Promise.all([A.driver.query(A.conn, sqlA, { maks: batas }), B.driver.query(B.conn, sqlB, { maks: batas })]);
  const da = sa[0] || { baris: [] };
  const db = sb[0] || { baris: [] };
  if (da.terpotong || db.terpotong) throw new Error(`Tabel lebih dari ${batas} baris. Persempit dengan --where "..." atau naikkan --batas.`);

  const nk = kunci.length;
  const teksKunci = (r) => r.slice(0, nk).map((v) => dbl.sel(v, 0)).join(' | ');
  const kunciPeta = (r) => r.slice(0, nk).map((v) => (typeof v === 'string' ? v.trim().toLowerCase() : dbl.sel(v, 0))).join('\u0001');
  const pa = new Map();
  const ganda = [];
  for (const r of da.baris) { const k = kunciPeta(r); if (pa.has(k)) ganda.push('A: ' + teksKunci(r)); else pa.set(k, r); }
  const pb = new Map();
  for (const r of db.baris) { const k = kunciPeta(r); if (pb.has(k)) ganda.push('B: ' + teksKunci(r)); else pb.set(k, r); }

  const hanyaDiA = [];
  const hanyaDiB = [];
  const beda = [];
  let sama = 0;
  for (const [k, r] of pa) {
    const s = pb.get(k);
    if (!s) { hanyaDiA.push(r); continue; }
    const kol = [];
    for (let i = 0; i < banding.length; i++) {
      const x = dbl.sel(r[nk + i], 0);
      const y = dbl.sel(s[nk + i], 0);
      if (x !== y) kol.push(`${banding[i]}: ${dbl.sel(r[nk + i], 120)} -> ${dbl.sel(s[nk + i], 120)}`);
    }
    if (kol.length) beda.push({ k: teksKunci(r), kol });
    else sama++;
  }
  for (const [k, r] of pb) if (!pa.has(k)) hanyaDiB.push(r);

  console.log(`\n## Data ${ta.objek}${o.where ? ` WHERE ${o.where}` : ''}`);
  console.log(`Kunci: ${kunci.join(', ')} | dibandingkan: ${banding.length ? banding.join(', ') : '(hanya kunci)'}`);
  if (lewat.length && !o.kolom) console.log(`Dilewati (tipe besar/biner/rowversion): ${lewat.join(', ')}`);
  if (hanyaA.length) console.log(`Kolom hanya di A: ${hanyaA.join(', ')}`);
  if (hanyaB.length) console.log(`Kolom hanya di B: ${hanyaB.join(', ')}`);
  console.log(`Baris A ${da.baris.length}, B ${db.baris.length}; sama ${sama}, beda ${beda.length}, hanya di A ${hanyaDiA.length}, hanya di B ${hanyaDiB.length}`);
  if (ganda.length) console.log(`PERINGATAN: kunci tidak unik (${ganda.length} baris ganda, hanya baris pertama dibandingkan), mis. ${ganda.slice(0, 3).join('; ')}`);
  const kepala = kunci.concat(banding);
  if (hanyaDiA.length) {
    console.log(`\nHanya di A (${hanyaDiA.length}):`);
    console.log(dbl.tabel(kepala, hanyaDiA.slice(0, maks), 80));
    if (hanyaDiA.length > maks) console.log(`... ${hanyaDiA.length - maks} lagi`);
  }
  if (hanyaDiB.length) {
    console.log(`\nHanya di B (${hanyaDiB.length}):`);
    console.log(dbl.tabel(kepala, hanyaDiB.slice(0, maks), 80));
    if (hanyaDiB.length > maks) console.log(`... ${hanyaDiB.length - maks} lagi`);
  }
  if (beda.length) {
    console.log(`\nBeda nilai (${beda.length}; nilai A -> nilai B):`);
    for (const x of beda.slice(0, maks)) console.log(`- [${x.k}] ${x.kol.join('; ')}`);
    if (beda.length > maks) console.log(`... ${beda.length - maks} lagi`);
  }
}

// A dan B: { k (koneksi), driver, conn }
async function jalankan(A, B, o, maks) {
  const kodeDiminta = ['sp', 'view', 'fungsi'].filter((j) => o[j]);
  const adaPilihan = o.tabel.length || o.data || kodeDiminta.length || o.struktur;
  if (!adaPilihan || o.struktur) {
    await ringkasTabel(A, B, maks);
    if (!adaPilihan) for (const j of ['sp', 'view', 'fungsi']) await ringkasKode(A, B, j, maks);
  }
  for (const nama of o.tabel) await bandingTabelSatu(A, B, nama);
  for (const j of kodeDiminta) {
    if (o[j] === true) await ringkasKode(A, B, j, maks);
    else for (const nm of String(o[j]).split(',').map((x) => x.trim()).filter(Boolean)) await bandingKodeSatu(A, B, j, nm, o);
  }
  if (o.data) await bandingData(A, B, o, maks);
}

module.exports = { jalankan, diffBaris, barisNormal, statusKode };

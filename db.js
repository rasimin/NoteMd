#!/usr/bin/env node
'use strict';
// Ambil skema atau jalankan SELECT ke database klien. Kredensial dibaca dari catatan (blok ```koneksi,
// lihat arcanoe/ATURAN-AI-TELUSUR.md bagian "Database klien"). Password tidak pernah dicetak.
//
//   node ../APP/db.js koneksi [kata] [--client x] [--env prod|uat|local]
//   node ../APP/db.js uji    <nama>
//   node ../APP/db.js skema  <nama>                          daftar tabel (kolom, perkiraan baris)
//   node ../APP/db.js skema  <nama> --tabel dbo.Nasabah      kolom, PK, FK, indeks (boleh diulang; juga view)
//   node ../APP/db.js skema  <nama> --cari kata1,kata2 [--isi]  cari nama tabel/kolom/sp/view (--isi: juga di isi kode)
//   node ../APP/db.js skema  <nama> --sp [nama,nama2]        daftar stored procedure / definisinya (boleh beberapa, pisah koma)
//   node ../APP/db.js skema  <nama> --view [nama]            daftar view / definisinya
//   node ../APP/db.js skema  <nama> --fungsi [nama]          daftar fungsi / definisinya
//   node ../APP/db.js query  <nama> "SELECT ..." [--batch] [--file x.sql] [--maks 100] [--lebar 200] [--json]
//   node ../APP/db.js query  <nama> "SELECT ..." --profil [--maks 5000]   ringkas per kolom (terisi, NULL, unik, min, max,
//                            3 nilai terbanyak) sebagai ganti dump baris; bawaan --maks 5000 baris dianalisis
//   node ../APP/db.js sso-menu <nama> [kata] [--maks 100]     cari menu SSO (dbo.Menu + dbo.Application)
//   node ../APP/db.js diff   <nama-A> <nama-B>                ringkasan beda tabel/kolom, SP, view, fungsi (A = acuan, B = pembanding)
//   node ../APP/db.js diff   <A> <B> --struktur               hanya tabel & kolom (tanpa SP/view/fungsi)
//   node ../APP/db.js diff   <A> <B> --tabel dbo.Nama         kolom, indeks, FK satu tabel (boleh diulang)
//   node ../APP/db.js diff   <A> <B> --sp [nama,nama2] [--persis]   daftar SP yang beda / diff baris definisinya
//                            (--view / --fungsi sama; spasi & huruf besar-kecil diabaikan kecuali --persis)
//   node ../APP/db.js diff   <A> <B> --data dbo.Nama --kunci Kol1,Kol2 [--kolom KolX,KolY] [--where "..."] [--batas 200000]
//                            baris yang hanya ada di A / di B / nilainya beda. Tanpa --kolom: semua kolom yang ada di keduanya
//                            (kecuali tipe besar/biner/rowversion). --where berlaku di A dan B.
//   Tambah --keluar <berkas> pada perintah apa pun: hasil disimpan ke berkas (UTF-8), terminal hanya menampilkan ringkasan.
// Koneksi ke lingkungan prod wajib memakai --izinkan-prod (hanya bila Rasimin memintanya).
const fs = require('fs');
const path = require('path');
const dbl = require('./db-lib');
const dbDiff = require('./db-diff');

const NILAI = new Set(['client', 'env', 'cari', 'file', 'maks', 'lebar', 'keluar', 'data', 'kunci', 'kolom', 'where', 'batas']);
const NILAI_OPSIONAL = new Set(['sp', 'view', 'fungsi']);
const ULANG = new Set(['tabel']);

function bacaArgumen(argv) {
  const pos = [];
  const o = { tabel: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { pos.push(a); continue; }
    const k = a.slice(2);
    if (NILAI.has(k)) o[k] = argv[++i];
    else if (ULANG.has(k)) o[k].push(argv[++i]);
    else if (NILAI_OPSIONAL.has(k)) o[k] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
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

function muatDriver(jenis) {
  if (!/^[a-z0-9]+$/.test(jenis)) gagal(`Jenis database tidak valid: ${jenis}`);
  const file = path.join(__dirname, 'db-driver', jenis + '.js');
  if (!fs.existsSync(file)) {
    const ada = fs.readdirSync(path.join(__dirname, 'db-driver')).map((f) => f.replace(/\.js$/, ''));
    gagal(`Belum ada driver untuk jenis "${jenis}". Driver tersedia: ${ada.join(', ')}. Tambah berkas APP/db-driver/${jenis}.js (lihat db-driver/sqlserver.js).`);
  }
  return require(file);
}

function pilih(nama, o, daftar) {
  if (!nama) gagal('Sebutkan nama koneksi. Lihat daftar: node ../APP/db.js koneksi', 1);
  const { hasil, tunggal } = dbl.pilihKoneksi(daftar, nama, { client: o.client, env: o.env });
  if (tunggal) return tunggal;
  if (!hasil.length) gagal(`Koneksi "${nama}" tidak ditemukan. Lihat daftar: node ../APP/db.js koneksi`);
  gagal(`Nama "${nama}" cocok dengan ${hasil.length} koneksi, pilih satu (nama lengkap):\n` + hasil.map((k) => `  ${k.nama}  [${k.lingkungan || '-'}]  ${k.path}`).join('\n'), 2);
}

function cetakKoneksi(daftar, galat, kata, o) {
  const { hasil } = dbl.pilihKoneksi(daftar, kata, { client: o.client, env: o.env });
  if (!hasil.length) console.log('Tidak ada koneksi yang cocok.');
  else {
    console.log(`${hasil.length} koneksi (password disembunyikan):`);
    console.log(dbl.tabel(['nama', 'jenis', 'lingkungan', 'server', 'database', 'user', 'catatan'],
      hasil.map((k) => [k.nama, k.jenis, k.lingkungan || '-', k.server + (k.port ? ':' + k.port : ''), k.database, k.user, k.path + (k.formatLama ? ' (format lama)' : '')])));
  }
  if (galat.length) console.log('\nPerlu diperbaiki:\n' + galat.map((g) => '- ' + g).join('\n'));
}

const asliLog = console.log;
const tampung = [];

async function main() {
  const { pos, o } = bacaArgumen(process.argv.slice(2));
  if (o.keluar) console.log = (...a) => tampung.push(a.join(' '));
  const cmd = pos[0];
  if (!cmd || o.h || o.help || cmd === '-h') bantuan(cmd ? 0 : 1);

  const { koneksi: daftar, galat } = dbl.muatKoneksi();
  if (cmd === 'koneksi') return cetakKoneksi(daftar, galat, pos[1], o);
  if (cmd === 'diff') return diff(pos, o, daftar);
  if (!['uji', 'skema', 'query', 'sso-menu'].includes(cmd)) bantuan(1);

  const k = pilih(pos[1], o, daftar);
  if (k.lingkungan === 'prod' && !o['izinkan-prod']) {
    gagal(`Koneksi "${k.nama}" adalah PROD. Jalankan hanya bila Rasimin memintanya, dengan menambah --izinkan-prod.`, 3);
  }
  const maks = Math.min(Math.max(parseInt(o.maks, 10) || (o.profil && cmd === 'query' ? 5000 : 100), 1), o.profil ? 50000 : 5000);
  const lebar = o.lebar === undefined ? 200 : Math.max(parseInt(o.lebar, 10) || 0, 0);

  let sqlQuery = '';
  let daftarSql = null;
  if (cmd === 'query') {
    sqlQuery = o.file ? fs.readFileSync(path.resolve(o.file), 'utf8') : pos.slice(2).join(' ');
    if (o.batch) {
      const b = dbl.pecahBatch(sqlQuery);
      if (b.galat) gagal('Query ditolak. ' + b.galat, 4);
      daftarSql = b.daftar;
    } else {
      const alasan = dbl.periksaQuery(sqlQuery);
      if (alasan) gagal('Query ditolak. ' + alasan, 4);
    }
  }

  const driver = muatDriver(k.jenis);
  let conn;
  try {
    conn = await driver.connect(k);
  } catch (e) {
    gagal(`Gagal konek ke ${k.nama} (${k.server}/${k.database}): ${dbl.samarkan(e.message, k)}`, 5);
  }
  try {
    const i = await driver.info(conn);
    const kepala = `# ${k.nama} [${k.lingkungan || '-'}] ${i.server} / ${i.db} sebagai ${i.login}`;
    if (cmd === 'uji') {
      console.log(kepala + '\nOK. ' + String(i.versi).split('\n')[0]);
    } else if (cmd === 'skema') {
      console.log(kepala);
      await skema(driver, conn, o, maks);
    } else if (cmd === 'sso-menu') {
      await ssoMenu(driver, conn, pos.slice(2).join(' ').trim(), maks, lebar, kepala);
    } else if (o.batch) {
      if (o.json) {
        const semua = [];
        for (let idx = 0; idx < daftarSql.length; idx++) {
          const sets = await driver.query(conn, daftarSql[idx], { maks });
          semua.push({ query: idx + 1, sets: sets.map((s) => ({ kolom: s.kolom, terpotong: s.terpotong, baris: s.baris })) });
        }
        console.log(JSON.stringify(semua, (_, v) => (typeof v === 'bigint' ? v.toString() : v)));
      } else {
        console.log(kepala);
        for (let idx = 0; idx < daftarSql.length; idx++) {
          console.log(`\n--- Query ${idx + 1} ---`);
          const sets = await driver.query(conn, daftarSql[idx], { maks });
          if (!sets.length) console.log('(tidak ada hasil)');
          for (const s of sets) {
            if (o.profil) console.log(dbl.profil(s, maks));
            else {
              console.log(dbl.tabel(s.kolom, s.baris, lebar));
              console.log(`(${s.baris.length} baris${s.terpotong ? `, dipotong di ${maks}; tambah --maks atau persempit query` : ''})`);
            }
          }
        }
      }
    } else {
      const sets = await driver.query(conn, sqlQuery, { maks });
      if (o.json) {
        console.log(JSON.stringify(sets.map((s) => ({ kolom: s.kolom, terpotong: s.terpotong, baris: s.baris })), (_, v) => (typeof v === 'bigint' ? v.toString() : v)));
      } else {
        console.log(kepala);
        if (!sets.length) console.log('(tidak ada hasil)');
        for (const s of sets) {
          if (o.profil) console.log(dbl.profil(s, maks));
          else {
            console.log(dbl.tabel(s.kolom, s.baris, lebar));
            console.log(`(${s.baris.length} baris${s.terpotong ? `, dipotong di ${maks}; tambah --maks atau persempit query` : ''})`);
          }
        }
      }
    }
  } catch (e) {
    gagal('Galat: ' + dbl.samarkan(e.message, k), 6);
  } finally {
    await driver.tutup(conn);
  }
}

async function diff(pos, o, daftar) {
  if (!pos[1] || !pos[2]) gagal('Pemakaian: node ../APP/db.js diff <nama-A> <nama-B> [--struktur] [--tabel x] [--sp [nama]] [--data x --kunci k]', 1);
  const ka = pilih(pos[1], o, daftar);
  const kb = pilih(pos[2], o, daftar);
  for (const k of [ka, kb]) {
    if (k.lingkungan === 'prod' && !o['izinkan-prod']) {
      gagal(`Koneksi "${k.nama}" adalah PROD. Jalankan hanya bila Rasimin memintanya, dengan menambah --izinkan-prod.`, 3);
    }
  }
  const maks = Math.min(Math.max(parseInt(o.maks, 10) || 100, 1), 5000);
  const sisi = [];
  try {
    for (const k of [ka, kb]) {
      const driver = muatDriver(k.jenis);
      if (!driver.semuaKolom || !driver.semuaKode || !driver.kutip) gagal(`Driver "${k.jenis}" belum mendukung diff.`);
      let conn;
      try {
        conn = await driver.connect(k);
      } catch (e) {
        gagal(`Gagal konek ke ${k.nama} (${k.server}/${k.database}): ${dbl.samarkan(e.message, k)}`, 5);
      }
      sisi.push({ k, driver, conn });
      const i = await driver.info(conn);
      console.log(`# ${sisi.length === 1 ? 'A' : 'B'}: ${k.nama} [${k.lingkungan || '-'}] ${i.server} / ${i.db} sebagai ${i.login}`);
    }
    await dbDiff.jalankan(sisi[0], sisi[1], o, maks);
  } catch (e) {
    gagal('Galat: ' + dbl.samarkan(dbl.samarkan(e.message, ka), kb), 6);
  } finally {
    for (const s of sisi) await s.driver.tutup(s.conn);
  }
}

async function skema(driver, conn, o, maks) {
  const judulKode = { sp: 'stored procedure', view: 'view', fungsi: 'fungsi' };
  for (const jenis of ['sp', 'view', 'fungsi']) {
    if (!o[jenis]) continue;
    if (o[jenis] === true) {
      const r = await driver.daftarKode(conn, jenis);
      console.log(`\n${r.length} ${judulKode[jenis]}:`);
      console.log(dbl.tabel(['objek', 'diubah'], r.slice(0, 500).map((x) => [x.objek, x.diubah])));
      if (r.length > 500) console.log(`... ${r.length - 500} lagi, pakai --cari`);
    } else {
      for (const nm of String(o[jenis]).split(',').map((x) => x.trim()).filter(Boolean)) {
        const r = await driver.definisiKode(conn, jenis, nm);
        if (!r.length) console.log(`\n${judulKode[jenis]} "${nm}" tidak ditemukan.`);
        for (const x of r) console.log(`\n## ${x.objek}\n${x.definisi ?? '(definisi terenkripsi atau tidak bisa dibaca)'}`);
      }
    }
  }
  if (o.cari) {
    const kataCari = String(o.cari).split(',').map((x) => x.trim()).filter(Boolean);
    for (const kata of kataCari) {
      const r = await driver.cari(conn, kata, { isi: !!o.isi });
      console.log(`\n${r.length} hasil untuk "${kata}":`);
      console.log(dbl.tabel(['jenis', 'objek', 'kolom'], r.slice(0, 300).map((x) => [x.jenis, x.objek, x.kolom])));
      if (r.length > 300) console.log(`... ${r.length - 300} lagi, persempit kata kunci`);
    }
  }
  for (const nama of o.tabel) {
    const r = await driver.detailObjek(conn, nama);
    if (!r.length) console.log(`\n"${nama}" tidak ditemukan. Coba: --cari ${String(nama).split('.').pop()}`);
    for (const x of r) {
      console.log(`\n## ${x.objek}  (${x.jenis}${x.baris != null ? `, ±${x.baris} baris` : ''})`);
      for (const c of x.kolom) {
        const tambah = [c.pk, c.ket].filter(Boolean).join(', ');
        console.log(`${c.no}. ${c.nama} ${c.tipe} ${c.nullable}${tambah ? ' [' + tambah + ']' : ''}${c.bawaan ? ' = ' + c.bawaan : ''}`);
      }
      if (x.fkKeluar.length) console.log('FK keluar:\n' + x.fkKeluar.map((f) => `- ${f.fk}: (${f.kolomDari}) -> ${f.ke}(${f.kolomKe})`).join('\n'));
      if (x.fkMasuk.length) console.log('FK masuk (dirujuk oleh):\n' + x.fkMasuk.map((f) => `- ${f.fk}: ${f.dari}(${f.kolomDari}) -> (${f.kolomKe})`).join('\n'));
      if (x.indeks.length) console.log('Indeks:\n' + x.indeks.map((i) => `- ${i.indeks}: ${i.tipe}${i.uniq ? ', unique' : ''}${i.pk ? ', PK' : ''} (${i.kolom})`).join('\n'));
    }
  }
  if (!o.tabel.length && !o.cari && !o.sp && !o.view && !o.fungsi) {
    const r = await driver.daftarTabel(conn);
    console.log(`\n${r.length} tabel:`);
    console.log(dbl.tabel(['tabel', 'kolom', '±baris'], r.slice(0, Math.max(maks, 300)).map((x) => [x.skema + '.' + x.tabel, x.kolom, x.baris ?? 0])));
    if (r.length > Math.max(maks, 300)) console.log(`... ${r.length - Math.max(maks, 300)} lagi. Pakai --cari kata atau --tabel nama.`);
    console.log('\nDetail satu tabel: --tabel skema.nama | cari: --cari kata | kode: --sp / --view / --fungsi');
  }
}

async function ssoMenu(driver, conn, kata, maks, lebar, kepala) {
  const menuObjs = await driver.detailObjek(conn, 'dbo.Menu');
  if (!menuObjs.length) gagal('Tabel dbo.Menu tidak ditemukan pada database ini.', 6);
  const appObjs = await driver.detailObjek(conn, 'dbo.Application');
  const menuCols = new Map(menuObjs[0].kolom.map((c) => [c.nama.toLowerCase(), c.nama]));
  const appCols = new Map((appObjs[0]?.kolom || []).map((c) => [c.nama.toLowerCase(), c.nama]));

  const menuIdCol = menuCols.get('menuid') || menuCols.get('idmenu');
  const menuAppFk = menuCols.get('applicationid') || menuCols.get('idapplication');
  const appPk = appCols.get('applicationid') || appCols.get('idapplication');
  const canJoin = !!(appObjs.length && menuAppFk && appPk);

  const pilihKol = [];
  if (menuIdCol) pilihKol.push(`m.[${menuIdCol}]`);
  for (const col of ['MenuName', 'MenuPage', 'URIReport', 'MenuRoleKey', 'IsActive']) {
    const asli = menuCols.get(col.toLowerCase());
    if (asli) pilihKol.push(`m.[${asli}]`);
  }
  if (canJoin) {
    for (const col of ['ApplicationName', 'URIMenuBase']) {
      const asli = appCols.get(col.toLowerCase());
      if (asli) pilihKol.push(`a.[${asli}]`);
    }
  }
  if (!pilihKol.length) gagal('Kolom standar pada dbo.Menu tidak dikenali.', 6);

  const esc = String(kata || '').replace(/'/g, "''");
  const filterKol = ['MenuName', 'URIReport', 'MenuPage', 'MenuRoleKey']
    .map((c) => menuCols.get(c.toLowerCase()))
    .filter(Boolean);
  let where = '';
  if (esc && filterKol.length) {
    where = ' WHERE ' + filterKol.map((c) => `m.[${c}] LIKE N'%${esc}%'`).join(' OR ');
  } else if (menuCols.has('isactive')) {
    where = ` WHERE m.[${menuCols.get('isactive')}] = 1`;
  }
  const orderCol = menuCols.get('menuname') || menuIdCol;
  const joinSql = canJoin ? ` LEFT JOIN dbo.Application a ON a.[${appPk}] = m.[${menuAppFk}]` : '';
  const sql = `SELECT TOP ${maks} ${pilihKol.join(', ')} FROM dbo.Menu m${joinSql}${where}${orderCol ? ` ORDER BY m.[${orderCol}]` : ''}`;

  const sets = await driver.query(conn, sql, { maks });
  console.log(kepala);
  if (!sets.length || !sets[0].baris.length) {
    console.log('(tidak ada menu yang cocok)');
    return;
  }
  console.log(dbl.tabel(sets[0].kolom, sets[0].baris, lebar));
  console.log(`(${sets[0].baris.length} baris${sets[0].terpotong ? `, dipotong di ${maks}` : ''})`);
}

function simpan() {
  const { o } = bacaArgumen(process.argv.slice(2));
  if (!o.keluar) return;
  const f = path.resolve(o.keluar);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, tampung.join('\n') + '\n', 'utf8');
  asliLog(`Tersimpan: ${f} (${tampung.join('\n').length} karakter)`);
}

main().then(() => { simpan(); process.exit(0); }, (e) => gagal('Galat: ' + e.message, 6));

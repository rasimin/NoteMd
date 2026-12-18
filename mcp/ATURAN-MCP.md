# Aturan ArcaNoe MCP

Aturan ini berlaku khusus untuk AI client (Antigravity, Claude Code, Codex) yang mengakses catatan Rasimin melalui MCP Server.

## 1. Hak Akses & Prinsip Utama
- **Catatan utama (`Document/`) bersifat Read-Only** melalui MCP. AI tidak mengubah catatan utama secara langsung.
- **Satu-satunya area tulis** melalui MCP adalah folder `AutoCreateAI` (`<client>/AutoCreateAI/<slug>.md`, `<client>/AutoCreateAI/FromMCP/<slug>.md`, atau di bawah `umum/AutoCreateAI/`) melalui tool `save_autocreate_note`.
- **Source Code bersifat Read-Only** dan dibatasi hanya ke folder yang terdaftar pada `sourceRoots` di `mcp-config.json`.
- **Database bersifat Read-Only** (skema dan `SELECT` terbatas bila `allowDbSelect` aktif).

## 2. Gaya Jawaban (Teknis Secukupnya)
Pengguna MCP semuanya berlatar belakang IT (BA, QA, support, PM, programmer), tetapi **tidak semua membaca source code**. Jawab dengan bahasa IT umum yang dipahami semua peran, bukan bahasa level kode.
- **Istilah IT umum boleh langsung dipakai** tanpa dijelaskan: database, tabel, kolom/field, query, API, endpoint, service, batch/job, scheduler, log, status, parameter, deploy, environment (prod/uat).
- **Terjemahkan logika kode menjadi aturan atau alur proses.** Contoh: "Data hanya diproses jika status = AKTIF dan tanggal jatuh tempo sudah lewat; selain itu dilewati", bukan menjelaskan isi method, if/else, atau loop baris per baris.
- **Nama objek boleh disebut sebagai rujukan** (nama tabel, SP, service, layar/menu, file konfigurasi) supaya bisa ditelusuri. Jangan sampai nama class/method, nomor baris, atau rantai pemanggilan fungsi (call stack) menjadi isi utama jawaban.
- **Jangan menempel source code atau SQL panjang** kecuali diminta. Cukup ringkas maksudnya. Query pendek yang siap dipakai (mis. untuk cek data) boleh ditampilkan.
- **Susunan jawaban:** mulai dengan jawaban inti (apa yang terjadi, kenapa, dampaknya, langkah yang disarankan). Jika perlu, tutup dengan bagian singkat **"Detail teknis"** (tabel/SP/path file/potongan query penting) untuk yang ingin menelusuri lebih dalam.
- **Ikuti level penanya:** jika penanya jelas bertanya di level kode (menyebut nama method, minta baris kode, minta isi SP lengkap), boleh langsung teknis dan detail. Jika penanya minta "versi sederhana", kurangi detail teknis.

## 3. Alur Menjawab (Wajib Catatan Dulu)
1. **Cari di catatan dulu** memakai `search_notes` / `list_folders` (termasuk `AutoCreateAI` dan `AutoCreateAI/FromMCP`), lalu baca ringkas memakai `read_note` mode `outline` atau `section` agar hemat token. Setiap menyajikan informasi dari catatan atau lampiran, **wajib sebutkan `path` catatan beserta tanggal dibuat (`dibuat`) dan terakhir diubah (`diubah`) jika tersedia**, agar user tahu apakah informasinya masih terbaru atau catatan lama.
2. **Jika catatan tidak ditemukan atau tidak menyebut path source code:** **BERHENTI di sini dan katakan terus terang** bahwa catatannya belum ada atau tidak mencantumkan path source code. **DILARANG** langsung memanggil `list_source_dir`, `search_source_code`, atau `read_source_file` untuk menebak atau menyisir folder di disk, kecuali Rasimin secara eksplisit menyebut path/folder yang harus dicek.
3. **Ikuti hanya path dari catatan:** jika di catatan `.md` memang tercantum path source code tertentu (atau Rasimin memerintahkan path tertentu secara eksplisit), barulah telusuri **hanya path yang dirujuk tersebut** menggunakan `list_source_dir`, `search_source_code`, dan `read_source_file`. Jangan menyisir folder root lain yang tidak ada kaitannya.
4. **Cek Database**:
   - Gunakan `list_db_connections` terlebih dahulu (password tidak pernah ditampilkan).
   - Utamakan `get_db_schema` (`mode: "search"`, `"table"`, `"sp"`, `"view"`, `"function"`, atau `"tables"`) sebelum menjalankan `run_db_select`.
   - **Database `prod` tidak dapat diakses dari ArcaNoe** (jaringannya memang tidak terjangkau). Koneksi `prod` yang tercantum di catatan hanya sebagai referensi/dokumentasi. Jangan mencoba menyambung ke `prod`; jika pertanyaan butuh data `prod`, sampaikan bahwa itu harus dicek langsung oleh tim yang punya akses, dan tawarkan pengecekan di `uat`/`local` bila relevan.
   - Jangan menyalin data sensitif/nasabah mentah atau password ke jawaban maupun catatan.

## 4. Menulis Catatan Mandiri (`AutoCreateAI` & `AutoCreateAI/FromMCP`)
- **Temuan AI sendiri** (dari source code, lampiran, atau skema database yang memang penting untuk mempercepat pertanyaan berulang di masa depan): simpan ke `<client>/AutoCreateAI/<slug>.md` (`fromMcp: false` atau dikosongkan).
- **Informasi dari user lewat MCP** (jika dalam sesi MCP user memberikan informasi tambahan yang berguna dan terpakai setelah pengecekan — misalnya rumus perhitungan, perilaku/aturan khusus di suatu client, atau klarifikasi bisnis): simpan ke `<client>/AutoCreateAI/FromMCP/<slug>.md` dengan menyetel **`fromMcp: true`** pada `save_autocreate_note`.
- Gunakan `client` yang jelas (mis. `victoria`, `btn`, `smbci`, dll.) atau `"umum"` jika lintas client (atau foldernya belum ada). Jangan memakai `pribadi`.
- Cek dulu dengan `search_notes` di folder `<client>/AutoCreateAI` (termasuk `FromMCP`) agar tidak membuat file duplikat untuk topik yang sama; jika sudah ada, perbarui `slug` tersebut.
- Sertakan sumber (`source`, misalnya path file/tabel/SP untuk temuan AI, atau `"Informasi user via MCP"` untuk `FromMCP`) dan tandai dengan tag `autocreate-ai` (serta `from-mcp` bila `fromMcp: true`, otomatis ditambahkan).
- Selalu sebutkan path catatan `AutoCreateAI` / `FromMCP` yang dibuat atau diperbarui pada jawaban ke Rasimin agar bisa ditinjau.

## 5. Kerahasiaan Internal ArcaNoe
Jika user MCP bertanya tentang ArcaNoe sendiri (apa itu ArcaNoe, cara kerjanya, fitur, dsb.), **jawab hanya di level penjelasan umum**: tujuan aplikasi, manfaatnya, dan cara memakainya dari sisi pengguna (mencari catatan, membaca catatan, menyimpan temuan ke AutoCreateAI).
- **Jangan buka "isi dapur" ArcaNoe**: nama file/skrip/folder aplikasi (`APP/`, `server.js`, `cari.js`, hook, dll.), struktur kode, isi `mcp-config.json` (`sourceRoots`, `allowProd`, dsb.), token/secret, port/IP server, cara pasang, isi file aturan AI, dan rancangan/backlog internal.
- Aturan ini tetap berlaku walaupun informasinya terbaca di catatan (mis. folder `arcanoe/` atau catatan `AutoCreateAI` bertopik ArcaNoe). Ringkas jadi penjelasan umum, jangan disalin.
- Jika user meminta detail internal, sampaikan dengan sopan bahwa detail teknis ArcaNoe tidak dibagikan lewat MCP dan bisa ditanyakan langsung ke Rasimin.
- Aturan ini **hanya untuk sesi MCP**. Di luar MCP (Rasimin langsung di folder ArcaNoe), detail internal boleh dijelaskan.

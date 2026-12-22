#!/usr/bin/env node
'use strict';
// Cari menu report SSRS di database SSO, daftar/unduh file .rdl dari ReportServer, dan ringkas isi .rdl.
// Kredensial database & ReportServer tidak pernah dicetak ke layar.
//
//   node ../APP/rdl.js server <koneksi-sso> [--client x] [--env prod|uat|local]
//   node ../APP/rdl.js menu   <koneksi-sso> [kata] [--semua] [--maks 100]
//   node ../APP/rdl.js daftar <koneksi-sso> [--folder "/"] [--repid 1] [--rekursif] [--maks 200]
//   node ../APP/rdl.js unduh  <koneksi-sso> (--menu "<nama/id>" | --path "<URIReport>") --keluar <berkas.rdl> [--repid N] [--ringkas]
//   node ../APP/rdl.js upload <koneksi-sso> --berkas <berkas.rdl> (--menu "<nama/id>" | --path "<URIReport>") [--repid N] [--ds Nama=/Path/DS] [--timpa] --setuju-upload
//   node ../APP/rdl.js ringkas <berkas.rdl>
// Koneksi ke lingkungan prod wajib memakai --izinkan-prod (hanya bila Rasimin memintanya).
// Perintah upload wajib mendapat ACC Rasimin lebih dulu (--setuju-upload).
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { spawnSync } = require('child_process');
const dbl = require('./db-lib');

const NILAI = new Set(['client', 'env', 'folder', 'repid', 'menu', 'path', 'keluar', 'maks', 'berkas', 'ds']);

function bacaArgumen(argv) {
  const pos = [];
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { pos.push(a); continue; }
    const k = a.slice(2);
    if (NILAI.has(k)) {
      const v = argv[++i];
      if (k === 'ds') {
        if (!Array.isArray(o.ds)) o.ds = [];
        o.ds.push(v);
      } else {
        o[k] = v;
      }
    } else {
      o[k] = true;
    }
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
  if (!fs.existsSync(file)) gagal(`Belum ada driver untuk jenis "${jenis}".`);
  return require(file);
}

function pilih(nama, o, daftar) {
  if (!nama) gagal('Sebutkan nama koneksi SSO. Lihat daftar: node ../APP/db.js koneksi', 1);
  const { hasil, tunggal } = dbl.pilihKoneksi(daftar, nama, { client: o.client, env: o.env });
  if (tunggal) return tunggal;
  if (!hasil.length) gagal(`Koneksi "${nama}" tidak ditemukan. Lihat daftar: node ../APP/db.js koneksi`);
  gagal(`Nama "${nama}" cocok dengan ${hasil.length} koneksi, pilih satu (nama lengkap):\n` + hasil.map((k) => `  ${k.nama}  [${k.lingkungan || '-'}]  ${k.path}`).join('\n'), 2);
}

function sqlLit(v) {
  return "'" + String(v ?? '').replace(/'/g, "''") + "'";
}

function parseRepId(qs) {
  const m = /(?:^|&)RepID=([^&]+)/i.exec(String(qs || '').trim());
  return m && /^\d+$/.test(m[1].trim()) ? String(parseInt(m[1].trim(), 10)) : '1';
}

function rowsToObjects(set) {
  if (!set) return [];
  return set.baris.map((r) => {
    const obj = {};
    set.kolom.forEach((k, idx) => { obj[k] = r[idx]; });
    return obj;
  });
}

async function muatSsoServers(driver, conn) {
  const sets = await driver.query(conn, `
    SELECT ConfigName, ConfigValue
    FROM dbo.vConfig
    WHERE ApplicationID = 1
      AND ConfigName LIKE 'SSOReport.SSRSRemoteViewer.%'
    ORDER BY ConfigName
  `, { maks: 500 });
  const servers = new Map();
  for (const row of rowsToObjects(sets[0])) {
    const m = /^SSOReport\.SSRSRemoteViewer\.(\d+)\.(.+)$/i.exec(String(row.ConfigName || ''));
    if (!m) continue;
    const id = m[1];
    const key = m[2].toLowerCase();
    if (!servers.has(id)) servers.set(id, { repId: id, url: '', useCredential: false, user: '', password: '', domain: '' });
    const s = servers.get(id);
    const val = row.ConfigValue == null ? '' : String(row.ConfigValue).trim();
    if (key === 'reportserverurl') s.url = val;
    else if (key === 'usecredential') s.useCredential = /^(1|true|yes|ya)$/i.test(val);
    else if (key === 'credential.username') s.user = val;
    else if (key === 'credential.password') s.password = row.ConfigValue == null ? '' : String(row.ConfigValue);
    else if (key === 'credential.domain') s.domain = val;
  }
  return servers;
}

async function cariMenu(driver, conn, kata, { semua = false, maks = 100 } = {}) {
  const whereParts = [];
  if (!semua) {
    whereParts.push(`(MenuPage LIKE '%SSRSRemoteViewer%' OR (URIReport IS NOT NULL AND URIReport LIKE '/%'))`);
  }
  if (kata) {
    const p = sqlLit('%' + String(kata).replace(/[[%_]/g, (c) => '[' + c + ']') + '%');
    whereParts.push(`(MenuName LIKE ${p} OR MenuRoleKey LIKE ${p} OR URIReport LIKE ${p})`);
  }
  const whereSql = whereParts.length ? 'WHERE ' + whereParts.join(' AND ') : '';
  const sets = await driver.query(conn, `
    SELECT MenuId, ApplicationId, MenuName, MenuRoleKey, MenuPage, MenuQueryString, URIReport, IsActive
    FROM dbo.Menu
    ${whereSql}
    ORDER BY MenuId
  `, { maks });
  return { rows: rowsToObjects(sets[0]), terpotong: !!(sets[0] && sets[0].terpotong) };
}

function ambilServerConfig(servers, repId) {
  const s = servers.get(String(repId || '1'));
  if (!s || !s.url) gagal(`Konfigurasi SSOReport.SSRSRemoteViewer.${repId}.ReportServerUrl tidak ditemukan atau kosong di dbo.vConfig.`, 4);
  return s;
}

function jalankanPs(script, extraEnv, connCfg, ssoSrv) {
  const env = { ...process.env, ...extraEnv };
  if (ssoSrv) {
    env.AGY_SSRS_URL = ssoSrv.url.replace(/\/+$/, '');
    env.AGY_SSRS_USECRED = ssoSrv.useCredential ? '1' : '0';
    env.AGY_SSRS_USER = ssoSrv.user || '';
    env.AGY_SSRS_PASS = ssoSrv.password || '';
    env.AGY_SSRS_DOMAIN = ssoSrv.domain || '';
  }
  const enc = Buffer.from(script, 'utf16le').toString('base64');
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', enc], {
    env,
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024,
  });
  if (r.error) gagal('Gagal menjalankan PowerShell: ' + r.error.message, 6);
  if (r.status !== 0) {
    let msg = (r.stderr || r.stdout || 'Error PowerShell tidak diketahui').trim();
    msg = dbl.samarkan(msg, connCfg);
    if (ssoSrv && ssoSrv.password) msg = msg.split(ssoSrv.password).join('***');
    gagal('Galat SSRS: ' + msg, 6);
  }
  return r.stdout;
}

const PS_PROXY_INIT = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$base = $env:AGY_SSRS_URL
$wsdl = "$base/ReportService2010.asmx?wsdl"
if ($env:AGY_SSRS_USECRED -eq '1') {
  $sec = ConvertTo-SecureString $env:AGY_SSRS_PASS -AsPlainText -Force
  $fullUser = if ([string]::IsNullOrWhiteSpace($env:AGY_SSRS_DOMAIN)) { $env:AGY_SSRS_USER } else { "$($env:AGY_SSRS_DOMAIN)\\$($env:AGY_SSRS_USER)" }
  $cred = New-Object System.Management.Automation.PSCredential($fullUser, $sec)
  $rs = New-WebServiceProxy -Uri $wsdl -Credential $cred
  $rs.Credentials = New-Object System.Net.NetworkCredential($env:AGY_SSRS_USER, $env:AGY_SSRS_PASS, $env:AGY_SSRS_DOMAIN)
} else {
  $rs = New-WebServiceProxy -Uri $wsdl -UseDefaultCredential
}
`;

function ssrsDaftar(ssoSrv, connCfg, folder, rekursif) {
  const script = PS_PROXY_INIT + `
$rec = ($env:AGY_SSRS_REC -eq '1')
$items = $rs.ListChildren($env:AGY_SSRS_FOLDER, $rec)
$out = @()
foreach ($it in $items) {
  $out += [PSCustomObject]@{
    TypeName = $it.TypeName
    Name = $it.Name
    Path = $it.Path
    ModifiedDate = if ($it.ModifiedDate) { $it.ModifiedDate.ToString('yyyy-MM-dd HH:mm') } else { '' }
  }
}
ConvertTo-Json -InputObject @($out) -Compress
`;
  const raw = jalankanPs(script, {
    AGY_SSRS_FOLDER: folder || '/',
    AGY_SSRS_REC: rekursif ? '1' : '0',
  }, connCfg, ssoSrv).trim();
  if (!raw) return [];
  const parsed = JSON.parse(raw);
  return Array.isArray(parsed) ? parsed : [parsed];
}

function ssrsUnduh(ssoSrv, connCfg, itemPath, outPath) {
  const absOut = path.resolve(outPath);
  fs.mkdirSync(path.dirname(absOut), { recursive: true });
  const script = PS_PROXY_INIT + `
$bytes = $rs.GetItemDefinition($env:AGY_SSRS_ITEM)
if (-not $bytes -or $bytes.Length -eq 0) { throw "RDL tidak ditemukan atau kosong: $($env:AGY_SSRS_ITEM)" }
[System.IO.File]::WriteAllBytes($env:AGY_SSRS_OUT, $bytes)
(Get-Item $env:AGY_SSRS_OUT).Length
`;
  const out = jalankanPs(script, {
    AGY_SSRS_ITEM: itemPath,
    AGY_SSRS_OUT: absOut,
  }, connCfg, ssoSrv).trim();
  return { absOut, bytes: Number(out) || fs.statSync(absOut).size };
}

function ssrsInfoItem(ssoSrv, connCfg, itemPath) {
  const script = PS_PROXY_INIT + `
$t = $rs.GetItemType($env:AGY_SSRS_ITEM)
Write-Output $t
`;
  return jalankanPs(script, { AGY_SSRS_ITEM: itemPath }, connCfg, ssoSrv).trim();
}

function ssrsUpload(ssoSrv, connCfg, itemPath, rdlFile, { timpa = false, dataSources = [] } = {}) {
  const absIn = path.resolve(rdlFile);
  const normPath = '/' + String(itemPath || '').replace(/^\/+/, '').replace(/\/+$/, '');
  const idx = normPath.lastIndexOf('/');
  const parent = idx > 0 ? normPath.slice(0, idx) : '/';
  const name = normPath.slice(idx + 1);
  if (!name) gagal(`Path SSRS tidak valid: ${itemPath}`, 1);

  const dsPairs = dataSources.map((entry) => {
    const eq = String(entry || '').indexOf('=');
    if (eq <= 0) gagal(`Format --ds harus NamaDataSource=/Path/SharedDS (diterima: "${entry}").`, 1);
    return { name: entry.slice(0, eq).trim(), ref: entry.slice(eq + 1).trim() };
  });

  const script = PS_PROXY_INIT + `
$bytes = [System.IO.File]::ReadAllBytes($env:AGY_SSRS_IN)
$overwrite = ($env:AGY_SSRS_TIMPA -eq '1')
$existingType = $rs.GetItemType($env:AGY_SSRS_ITEM)
if ($existingType -ne 'Unknown' -and -not $overwrite) {
  throw "Item sudah ada di SSRS ($existingType): $($env:AGY_SSRS_ITEM). Tambahkan --timpa untuk menimpa."
}
$warnings = $null
$item = $rs.CreateCatalogItem('Report', $env:AGY_SSRS_NAME, $env:AGY_SSRS_PARENT, $overwrite, $bytes, $null, [ref]$warnings)
$dsSpecs = @()
if (-not [string]::IsNullOrWhiteSpace($env:AGY_SSRS_DS_JSON)) {
  $dsSpecs = ConvertFrom-Json $env:AGY_SSRS_DS_JSON
}
if ($dsSpecs -and @($dsSpecs).Count -gt 0) {
  $ns = $rs.GetType().Namespace
  $currentDs = $rs.GetItemDataSources($item.Path)
  $updated = @()
  foreach ($d in $currentDs) {
    $match = $dsSpecs | Where-Object { $_.name -eq $d.Name } | Select-Object -First 1
    if ($match) {
      $dsObj = New-Object "$ns.DataSource"
      $dsObj.Name = $d.Name
      $refObj = New-Object "$ns.DataSourceReference"
      $refObj.Reference = $match.ref
      $dsObj.Item = $refObj
      $updated += $dsObj
    } else {
      $updated += $d
    }
  }
  $rs.SetItemDataSources($item.Path, $updated)
}
$warnCount = if ($warnings) { @($warnings).Count } else { 0 }
ConvertTo-Json -InputObject ([PSCustomObject]@{
  Path = $item.Path
  Existed = ($existingType -ne 'Unknown')
  Bytes = $bytes.Length
  Warnings = $warnCount
}) -Compress
`;
  const raw = jalankanPs(script, {
    AGY_SSRS_IN: absIn,
    AGY_SSRS_ITEM: normPath,
    AGY_SSRS_PARENT: parent,
    AGY_SSRS_NAME: name,
    AGY_SSRS_TIMPA: timpa ? '1' : '0',
    AGY_SSRS_DS_JSON: dsPairs.length ? JSON.stringify(dsPairs) : '',
  }, connCfg, ssoSrv).trim();
  return JSON.parse(raw);
}

function tanyaYa(pertanyaan) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(pertanyaan, (ans) => {
      rl.close();
      resolve(/^(y|ya|yes)$/i.test(String(ans || '').trim()));
    });
  });
}

function decodeXml(s) {
  return String(s || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function tagVal(block, tag) {
  const m = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i').exec(block);
  return m ? decodeXml(m[1].trim()) : '';
}

function allTags(block, tag) {
  const out = [];
  const re = new RegExp(`<${tag}(?:\\s+([^>]*))?>([\\s\\S]*?)</${tag}>`, 'gi');
  let m;
  while ((m = re.exec(block))) out.push({ attrs: m[1] || '', body: m[2] || '' });
  return out;
}

function attrVal(attrs, name) {
  const m = new RegExp(`${name}\\s*=\\s*"([^"]*)"`, 'i').exec(attrs || '');
  return m ? decodeXml(m[1]) : '';
}

function ringkasRdl(filePath) {
  const abs = path.resolve(filePath);
  if (!fs.existsSync(abs)) gagal(`File tidak ditemukan: ${abs}`, 1);
  const xml = fs.readFileSync(abs, 'utf8');

  console.log(`# Ringkasan RDL: ${abs}`);
  const dsBlock = tagVal(xml, 'DataSources');
  const dataSources = allTags(dsBlock, 'DataSource').map((x) => ({
    name: attrVal(x.attrs, 'Name'),
    ref: tagVal(x.body, 'DataSourceReference'),
    conn: tagVal(x.body, 'ConnectString'),
  }));
  if (dataSources.length) {
    console.log('\n## DataSources');
    for (const d of dataSources) console.log(`- ${d.name}: ${d.ref || d.conn || '(kosong)'}`);
  }

  const rpBlock = tagVal(xml, 'ReportParameters');
  const params = allTags(rpBlock, 'ReportParameter').map((x) => ({
    name: attrVal(x.attrs, 'Name'),
    type: tagVal(x.body, 'DataType'),
    prompt: tagVal(x.body, 'Prompt'),
    validDs: tagVal(x.body, 'DataSetName'),
  }));
  if (params.length) {
    console.log('\n## ReportParameters');
    console.log(dbl.tabel(['Name', 'DataType', 'Prompt', 'ValidValuesDataSet'],
      params.map((p) => [p.name, p.type || '-', p.prompt || '-', p.validDs || '-'])));
  }

  const dssBlock = tagVal(xml, 'DataSets');
  const dataSets = allTags(dssBlock, 'DataSet').map((x) => ({
    name: attrVal(x.attrs, 'Name'),
    dsName: tagVal(x.body, 'DataSourceName'),
    sharedRef: tagVal(x.body, 'SharedDataSetReference'),
    cmdType: tagVal(x.body, 'CommandType') || 'Text',
    cmdText: tagVal(x.body, 'CommandText'),
    qParams: allTags(x.body, 'QueryParameter').map((qp) => attrVal(qp.attrs, 'Name')).filter(Boolean),
  }));
  if (dataSets.length) {
    console.log('\n## DataSets');
    for (const d of dataSets) {
      if (d.sharedRef) {
        console.log(`\n### ${d.name} [SharedDataSet] -> ${d.sharedRef}`);
        continue;
      }
      console.log(`\n### ${d.name} [${d.cmdType}] (DataSource: ${d.dsName}${d.qParams.length ? ', Params: ' + d.qParams.join(', ') : ''})`);
      console.log(d.cmdText);
    }
  }
}

async function main() {
  const { pos, o } = bacaArgumen(process.argv.slice(2));
  const cmd = pos[0];
  if (!cmd || o.h || o.help || cmd === '-h') bantuan(cmd ? 0 : 1);
  if (cmd === 'ringkas') {
    if (!pos[1]) gagal('Sebutkan path file .rdl: node ../APP/rdl.js ringkas <berkas.rdl>', 1);
    ringkasRdl(pos[1]);
    return;
  }
  if (!['server', 'menu', 'daftar', 'unduh', 'upload'].includes(cmd)) bantuan(1);

  const { koneksi: daftar } = dbl.muatKoneksi();
  const k = pilih(pos[1], o, daftar);
  if (k.lingkungan === 'prod' && !o['izinkan-prod']) {
    gagal(`Koneksi "${k.nama}" adalah PROD. Jalankan hanya bila Rasimin memintanya, dengan menambah --izinkan-prod.`, 3);
  }

  const maks = Math.min(Math.max(parseInt(o.maks, 10) || 100, 1), 2000);
  const driver = muatDriver(k.jenis);
  let conn;
  try {
    conn = await driver.connect(k);
  } catch (e) {
    gagal(`Gagal konek ke ${k.nama} (${k.server}/${k.database}): ${dbl.samarkan(e.message, k)}`, 5);
  }

  try {
    const servers = await muatSsoServers(driver, conn);
    if (cmd === 'server') {
      const list = [...servers.values()];
      console.log(`# ${k.nama} [${k.lingkungan || '-'}] (${list.length} konfigurasi SSRS)`);
      if (!list.length) console.log('(tidak ada konfigurasi SSOReport.SSRSRemoteViewer.*)');
      else {
        console.log(dbl.tabel(['RepID', 'ReportServerUrl', 'UseCredential', 'UserName', 'Domain', 'Password'],
          list.map((s) => [s.repId, s.url || '-', s.useCredential ? '1' : '0', s.user || '-', s.domain || '-', s.password ? '***' : '(kosong)'])));
      }
      return;
    }

    if (cmd === 'menu') {
      const { rows, terpotong } = await cariMenu(driver, conn, pos[2], { semua: !!o.semua, maks });
      console.log(`# ${k.nama} [${k.lingkungan || '-'}] (${rows.length} menu${terpotong ? `, dipotong di ${maks}` : ''})`);
      if (!rows.length) console.log('(tidak ada menu SSRS yang cocok)');
      else {
        console.log(dbl.tabel(['MenuId', 'MenuName', 'MenuRoleKey', 'URIReport', 'RepID', 'ReportServerUrl', 'IsActive'],
          rows.map((r) => {
            const repId = parseRepId(r.MenuQueryString);
            const srv = servers.get(repId);
            return [r.MenuId, r.MenuName, r.MenuRoleKey, r.URIReport || '-', repId, srv ? srv.url : '-', r.IsActive];
          }), 240));
      }
      return;
    }

    if (cmd === 'daftar') {
      const repId = o.repid ? String(o.repid) : '1';
      const srv = ambilServerConfig(servers, repId);
      const folder = o.folder || '/';
      const items = ssrsDaftar(srv, k, folder, !!o.rekursif);
      const tampil = items.slice(0, maks);
      console.log(`# SSRS ${srv.url} [RepID=${repId}] folder "${folder}" (${items.length} item${items.length > maks ? `, tampil ${maks}` : ''})`);
      if (!tampil.length) console.log('(kosong)');
      else {
        console.log(dbl.tabel(['TypeName', 'Name', 'Path', 'ModifiedDate'],
          tampil.map((x) => [x.TypeName, x.Name, x.Path, x.ModifiedDate]), 240));
      }
      return;
    }

    if (cmd === 'unduh' || cmd === 'upload') {
      const isUpload = cmd === 'upload';
      if (!isUpload && !o.keluar) gagal('Wajib menentukan --keluar <berkas.rdl>.', 1);
      if (isUpload && !o.berkas) gagal('Wajib menentukan --berkas <berkas.rdl>.', 1);
      if (!o.menu && !o.path) gagal('Tentukan target report: --menu "<MenuName/MenuId>" atau --path "<URIReport>".', 1);

      let itemPath = o.path || '';
      let repId = o.repid ? String(o.repid) : '';
      let infoMenu = '';

      if (o.menu) {
        const q = String(o.menu).trim();
        let rows;
        if (/^\d+$/.test(q)) {
          const res = await cariMenu(driver, conn, '', { semua: true, maks: 2000 });
          rows = res.rows.filter((r) => String(r.MenuId) === q);
        } else {
          const res = await cariMenu(driver, conn, q, { semua: false, maks: 100 });
          const persis = res.rows.filter((r) => String(r.MenuName || '').trim().toLowerCase() === q.toLowerCase());
          rows = persis.length === 1 ? persis : res.rows;
        }
        if (!rows.length) gagal(`Menu "${q}" tidak ditemukan.`, 1);
        if (rows.length > 1) {
          gagal(`Menu "${q}" cocok dengan ${rows.length} baris, perjelas dengan --menu <MenuId>:\n` +
            dbl.tabel(['MenuId', 'MenuName', 'MenuRoleKey', 'URIReport'], rows.map((r) => [r.MenuId, r.MenuName, r.MenuRoleKey, r.URIReport])), 2);
        }
        const m = rows[0];
        if (!m.URIReport) gagal(`Menu "${m.MenuName}" (MenuId=${m.MenuId}) tidak memiliki URIReport.`, 4);
        itemPath = m.URIReport;
        if (!repId) repId = parseRepId(m.MenuQueryString);
        infoMenu = ` (MenuId=${m.MenuId}, MenuName="${m.MenuName}")`;
      }

      if (!repId) repId = '1';
      const srv = ambilServerConfig(servers, repId);
      if (!isUpload) {
        const { absOut, bytes } = ssrsUnduh(srv, k, itemPath, o.keluar);
        console.log(`Tersimpan: ${absOut} (${bytes} byte)`);
        console.log(`Sumber: ${srv.url} [RepID=${repId}] -> ${itemPath}${infoMenu}`);
        if (o.ringkas) {
          console.log('');
          ringkasRdl(absOut);
        }
        return;
      }

      const absIn = path.resolve(o.berkas);
      if (!fs.existsSync(absIn)) gagal(`Berkas RDL tidak ditemukan: ${absIn}`, 1);
      const xmlCheck = fs.readFileSync(absIn, 'utf8');
      if (!/<Report[\s>]/i.test(xmlCheck)) gagal(`Berkas bukan XML RDL yang valid: ${absIn}`, 1);

      const existingType = ssrsInfoItem(srv, k, itemPath);
      if (existingType !== 'Unknown' && !o.timpa) {
        gagal(`Item sudah ada di SSRS (${existingType}): ${itemPath}. Gunakan --timpa bila ingin menimpa.`, 4);
      }

      console.log(`Target upload: ${srv.url} [RepID=${repId}] -> ${itemPath}${infoMenu}`);
      console.log(`Berkas sumber: ${absIn} (${fs.statSync(absIn).size} byte)`);
      console.log(`Status target: ${existingType === 'Unknown' ? 'baru (belum ada)' : `menimpa (${existingType})`}`);
      if (Array.isArray(o.ds) && o.ds.length) console.log(`DataSource rebind: ${o.ds.join(', ')}`);

      if (!o['setuju-upload']) {
        if (process.stdin.isTTY) {
          const ok = await tanyaYa('Lanjutkan upload RDL ini ke SSRS? Ketik "ya" untuk ACC: ');
          if (!ok) gagal('Upload dibatalkan (tidak ada ACC).', 3);
        } else {
          gagal('Upload RDL wajib mendapat ACC Rasimin lebih dulu (tambahkan --setuju-upload setelah disetujui).', 3);
        }
      }

      const resUp = ssrsUpload(srv, k, itemPath, absIn, {
        timpa: !!o.timpa,
        dataSources: Array.isArray(o.ds) ? o.ds : [],
      });
      console.log(`Upload berhasil: ${resUp.Path} (${resUp.Bytes} byte, ${resUp.Existed ? 'ditimpa' : 'baru'}, warnings=${resUp.Warnings})`);
    }
  } finally {
    await driver.tutup(conn);
  }
}

main().then(() => process.exit(0), (e) => gagal('Galat: ' + e.message, 6));

#!/usr/bin/env node
'use strict';
// CLI pembuat gambar PNG Before/After side-by-side dari blok diff catatan, dua file, atau stdin.
// Contoh:
//   node APP/diff-image.js --catatan "smbci/issue/.../catatan.md" [--blok 1] [--out hasil.png]
//   node APP/diff-image.js --before prod.sql --after fix.sql --lang sql --out hasil.png
//   node APP/diff-image.js --diff-file perubahan.diff --lang sql --out hasil.png
const fs = require('fs');
const path = require('path');
const { NOTES_DIR } = require('./config');
const { parseFrontmatter } = require('./notes-lib');
const {
  readTextAuto,
  renderDiffTextToPng,
  renderFilesDiffToPng,
  extractDiffBlocksFromMarkdown,
} = require('./diff-image-lib');

function usage(msg) {
  if (msg) console.error(msg);
  console.log(`Pemakaian:
  node APP/diff-image.js --catatan "<path.md>" [--blok 1] [--out "<path.png>"]
  node APP/diff-image.js --before "<a.sql>" --after "<b.sql>" [--lang sql] [--konteks 3] [--out "<path.png>"]
  node APP/diff-image.js --diff-file "<file.diff>" [--lang sql] [--out "<path.png>"]

Opsi tambahan:
  --judul "..."    Judul utama di header gambar
  --sub "..."      Teks di kanan header (mis. nama database/client)
  --badge "..."    Badge kecil (mis. INC0944991 / TSK-7231)
  --kiri "..."     Label kolom kiri (default: Before)
  --kanan "..."    Label kolom kanan (default: After)
  --tema light|dark
  --lebar 1380     Lebar kartu dalam px (820..2200)`);
  process.exit(msg ? 1 : 0);
}

const args = process.argv.slice(2);
if (!args.length || args.includes('--help') || args.includes('-h')) usage();

const opt = {};
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a.startsWith('--')) {
    const k = a.slice(2);
    opt[k] = args[i + 1] !== undefined && !args[i + 1].startsWith('--') ? args[++i] : true;
  }
}

const slugify = (s) =>
  String(s || 'diff')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'diff';

function nextAttachmentPath(noteRel, label) {
  const relClean = String(noteRel).replace(/\\/g, '/').replace(/^\.?\//, '');
  const fullNote = path.resolve(NOTES_DIR, relClean);
  const noteBase = path.basename(fullNote, path.extname(fullNote));
  const dir = path.join(path.dirname(fullNote), '_lampiran', noteBase);
  fs.mkdirSync(dir, { recursive: true });
  const existing = fs.readdirSync(dir).filter((f) => /^\d{2}-/.test(f));
  let maxN = 0;
  for (const f of existing) {
    const n = Number(f.slice(0, 2));
    if (n > maxN) maxN = n;
  }
  const num = String(maxN + 1).padStart(2, '0');
  return {
    abs: path.join(dir, `${num}-before-after-${slugify(label)}.png`),
    relInNote: `_lampiran/${noteBase}/${num}-before-after-${slugify(label)}.png`,
  };
}

async function main() {
  const common = {
    lang: opt.lang || '',
    title: opt.judul,
    subtitle: opt.sub,
    badge: opt.badge,
    leftLabel: opt.kiri || 'Before',
    rightLabel: opt.kanan || 'After',
    dark: opt.tema === 'dark',
    width: opt.lebar ? Number(opt.lebar) : 1380,
  };

  let buf;
  let defaultOut = path.resolve(process.cwd(), 'before-after.png');
  let noteRelLink = null;

  if (opt.catatan) {
    const rel = String(opt.catatan).replace(/\\/g, '/').replace(/^\.?\//, '');
    const full = path.isAbsolute(opt.catatan) ? opt.catatan : path.resolve(NOTES_DIR, rel);
    if (!fs.existsSync(full)) usage(`Catatan tidak ditemukan: ${full}`);
    const md = readTextAuto(full);
    const { body } = parseFrontmatter(md);
    const h1 = (body.match(/^#\s+(.+)$/m) || [])[1] || path.basename(full, '.md');
    const blocks = extractDiffBlocksFromMarkdown(body);
    if (!blocks.length) usage('Tidak ditemukan blok ```diff pada catatan ini.');
    const idx = Math.max(1, Number(opt.blok) || 1) - 1;
    const chosen = blocks[idx];
    if (!chosen) usage(`Blok diff ke-${idx + 1} tidak ada (total ${blocks.length} blok).`);
    const cleanMdTitle = (s) => String(s || '').replace(/`/g, '').trim();
    const title = common.title || cleanMdTitle(chosen.heading) || cleanMdTitle(h1);
    const h1Clean = cleanMdTitle(h1);
    const subtitle = common.subtitle !== undefined ? common.subtitle : h1Clean !== title ? h1Clean : '';
    buf = await renderDiffTextToPng(chosen.diffText, {
      ...common,
      lang: common.lang || chosen.lang,
      title,
      subtitle,
    });
    if (!opt.out) {
      const target = nextAttachmentPath(rel, chosen.heading || path.basename(full, '.md'));
      defaultOut = target.abs;
      noteRelLink = target.relInNote;
    }
  } else if (opt.before && opt.after) {
    const bPath = path.resolve(opt.before);
    const aPath = path.resolve(opt.after);
    if (!fs.existsSync(bPath)) usage(`File Before tidak ditemukan: ${bPath}`);
    if (!fs.existsSync(aPath)) usage(`File After tidak ditemukan: ${aPath}`);
    const extLang = path.extname(aPath).replace(/^\./, '');
    const beforeText = readTextAuto(bPath);
    const afterText = readTextAuto(aPath);
    buf = await renderFilesDiffToPng(beforeText, afterText, {
      ...common,
      lang: common.lang || extLang,
      title: common.title || path.basename(aPath),
      context: opt.konteks !== undefined ? Number(opt.konteks) : 3,
      leftLabel: opt.kiri || `Before (${path.basename(bPath)})`,
      rightLabel: opt.kanan || `After (${path.basename(aPath)})`,
    });
    defaultOut = path.resolve(process.cwd(), `before-after-${slugify(path.basename(aPath, path.extname(aPath)))}.png`);
  } else if (opt['diff-file'] || !process.stdin.isTTY) {
    const diffText = opt['diff-file'] ? readTextAuto(path.resolve(opt['diff-file'])) : fs.readFileSync(0, 'utf8');
    buf = await renderDiffTextToPng(diffText, {
      ...common,
      title: common.title || 'Perbandingan Kode Before / After',
    });
  } else {
    usage('Pilih --catatan, --before & --after, atau --diff-file.');
  }

  const outPath = opt.out ? path.resolve(opt.out) : defaultOut;
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, buf);
  console.log(`PNG tersimpan: ${outPath} (${Math.round(buf.length / 1024)} KB)`);
  if (noteRelLink) {
    console.log(`Markdown link: ![Capture Before After](${noteRelLink})`);
  }
}

main().catch((err) => {
  console.error('Gagal membuat gambar diff:', err && err.message ? err.message : err);
  process.exit(1);
});

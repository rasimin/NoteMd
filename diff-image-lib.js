'use strict';
// Pustaka untuk merender diff kode (blok diff-* atau perbandingan dua file) menjadi gambar PNG side-by-side
// menggunakan highlight.js dan Edge/Chrome headless lewat Chrome DevTools Protocol (tanpa dependency baru).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { pathToFileURL } = require('url');
const hljs = require('highlight.js/lib/common');
const { findBrowsers } = require('./exporter');

for (const extra of ['powershell', 'dos', 'http']) {
  try {
    hljs.registerLanguage(extra, require(`highlight.js/lib/languages/${extra}`));
  } catch {}
}

const LANG_ALIAS = {
  cs: 'csharp',
  'c#': 'csharp',
  js: 'javascript',
  ts: 'typescript',
  ps: 'powershell',
  ps1: 'powershell',
  vb: 'vbnet',
  'vb.net': 'vbnet',
  sh: 'bash',
  yml: 'yaml',
};

const esc = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Baca berkas teks dengan deteksi BOM (UTF-16 LE/BE, UTF-8 BOM, UTF-8). */
function readTextAuto(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return buf.slice(2).toString('utf16le');
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    const swapped = Buffer.allocUnsafe(buf.length - 2);
    for (let i = 2; i + 1 < buf.length; i += 2) {
      swapped[i - 2] = buf[i + 1];
      swapped[i - 1] = buf[i];
    }
    return swapped.toString('utf16le');
  }
  const text = buf.toString('utf8');
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** Normalisasi nama bahasa dari infostring (mis. "diff-sql" -> "sql"). */
function normalizeLang(langRaw) {
  const clean = String(langRaw || '')
    .trim()
    .toLowerCase()
    .replace(/^diff-/, '');
  if (!clean || clean === 'diff' || clean === 'teks' || clean === 'text') return '';
  return LANG_ALIAS[clean] || clean;
}

/** Pecah HTML hasil highlight.js per baris dengan menutup/membuka ulang tag span lintas baris. */
function splitHighlightedLines(html) {
  const lines = [];
  const open = [];
  let cur = '';
  const re = /<span[^>]*>|<\/span>|\n|[^<\n]+|</g;
  let m;
  while ((m = re.exec(html))) {
    const t = m[0];
    if (t === '\n') {
      lines.push(cur + '</span>'.repeat(open.length));
      cur = open.join('');
    } else if (t.startsWith('<span')) {
      open.push(t);
      cur += t;
    } else if (t === '</span>') {
      open.pop();
      cur += t;
    } else {
      cur += t;
    }
  }
  lines.push(cur + '</span>'.repeat(open.length));
  return lines;
}

/** Highlight daftar baris kode agar sejajar satu per satu; ganti tab dengan 4 spasi. */
function highlightLines(rawLines, lang) {
  if (!rawLines.length) return [];
  const norm = rawLines.map((l) => String(l).replace(/\t/g, '    '));
  const resolved = normalizeLang(lang);
  if (resolved && hljs.getLanguage(resolved)) {
    const html = hljs.highlight(norm.join('\n'), { language: resolved, ignoreIllegals: true }).value;
    return splitHighlightedLines(html);
  }
  return norm.map(esc);
}

/** Pasangkan buffer baris hapus (-) dan tambah (+) menjadi baris kiri-kanan side-by-side. */
function flushSideBySide(rows, dels, adds) {
  const n = Math.max(dels.length, adds.length);
  for (let i = 0; i < n; i++) {
    const d = dels[i];
    const a = adds[i];
    rows.push({
      left: d ? { kind: 'del', ln: d.ln, code: d.code } : { kind: 'empty', ln: '', code: '' },
      right: a ? { kind: 'add', ln: a.ln, code: a.code } : { kind: 'empty', ln: '', code: '' },
    });
  }
  dels.length = 0;
  adds.length = 0;
}

/**
 * Parse teks unified/markdown diff (baris @@, -, +, spasi) menjadi daftar section side-by-side.
 * Mendukung header hunk standar `@@ -130,5 +134,7 @@ label` maupun `@@ label @@`.
 */
function parseDiffText(diffText) {
  const raw = String(diffText || '').replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n');
  const sections = [];
  let cur = null;
  let dels = [];
  let adds = [];
  let lnL = null;
  let lnR = null;

  const ensureSection = (title = '') => {
    if (!cur) {
      cur = { title, rows: [] };
      sections.push(cur);
    }
  };
  const flush = () => {
    if (cur && (dels.length || adds.length)) flushSideBySide(cur.rows, dels, adds);
  };

  for (const line of raw) {
    if (line.startsWith('--- ') || line.startsWith('+++ ')) continue;
    if (line.startsWith('@@')) {
      flush();
      const numMatch = line.match(/^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@(.*)$/);
      let title = '';
      if (numMatch) {
        lnL = Number(numMatch[1]);
        lnR = Number(numMatch[2]);
        title = numMatch[3].trim();
      } else {
        lnL = null;
        lnR = null;
        title = line.replace(/^@@\s*/, '').replace(/\s*@@$/, '').trim();
      }
      cur = { title, rows: [] };
      sections.push(cur);
      continue;
    }
    ensureSection('');
    const ch = line[0];
    if (ch === '-') {
      if (adds.length) flush();
      dels.push({ ln: lnL !== null ? String(lnL++) : '', code: line.slice(1) });
    } else if (ch === '+') {
      adds.push({ ln: lnR !== null ? String(lnR++) : '', code: line.slice(1) });
    } else {
      flush();
      const code = ch === ' ' ? line.slice(1) : line;
      cur.rows.push({
        left: { kind: 'ctx', ln: lnL !== null ? String(lnL++) : '', code },
        right: { kind: 'ctx', ln: lnR !== null ? String(lnR++) : '', code },
      });
    }
  }
  flush();
  return sections.filter((s) => s.title || s.rows.length);
}

/** Hitung LCS baris antara dua array string dan hasilkan operasi diff (ctx/del/add) dengan nomor baris 1-based. */
function computeLineOps(aLines, bLines) {
  const n = aLines.length;
  const m = bLines.length;
  // Pangkas prefix dan suffix yang identik agar DP hanya memproses bagian yang berubah.
  let pref = 0;
  while (pref < n && pref < m && aLines[pref] === bLines[pref]) pref++;
  let suf = 0;
  while (n - 1 - suf >= pref && m - 1 - suf >= pref && aLines[n - 1 - suf] === bLines[m - 1 - suf]) suf++;

  const ops = [];
  for (let i = 0; i < pref; i++) {
    ops.push({ type: 'ctx', lnL: i + 1, lnR: i + 1, code: aLines[i] });
  }

  const midA = aLines.slice(pref, n - suf);
  const midB = bLines.slice(pref, m - suf);
  const la = midA.length;
  const lb = midB.length;

  // Untuk file sangat besar di bagian tengah, fallback ke hash baris agar memori tetap ringan.
  const dp = Array.from({ length: la + 1 }, () => new Uint32Array(lb + 1));
  for (let i = la - 1; i >= 0; i--) {
    for (let j = lb - 1; j >= 0; j--) {
      dp[i][j] = midA[i] === midB[j] ? 1 + dp[i + 1][j + 1] : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  let i = 0;
  let j = 0;
  while (i < la && j < lb) {
    if (midA[i] === midB[j]) {
      ops.push({ type: 'ctx', lnL: pref + i + 1, lnR: pref + j + 1, code: midA[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ type: 'del', lnL: pref + i + 1, code: midA[i] });
      i++;
    } else {
      ops.push({ type: 'add', lnR: pref + j + 1, code: midB[j] });
      j++;
    }
  }
  while (i < la) {
    ops.push({ type: 'del', lnL: pref + i + 1, code: midA[i] });
    i++;
  }
  while (j < lb) {
    ops.push({ type: 'add', lnR: pref + j + 1, code: midB[j] });
    j++;
  }

  for (let k = 0; k < suf; k++) {
    const ai = n - suf + k;
    const bi = m - suf + k;
    ops.push({ type: 'ctx', lnL: ai + 1, lnR: bi + 1, code: aLines[ai] });
  }
  return ops;
}

/** Bandingkan dua teks file dan kembalikan sections side-by-side dengan konteks N baris di sekitar perubahan. */
function diffTexts(beforeText, afterText, opts = {}) {
  const ctxN = Number.isInteger(opts.context) && opts.context >= 0 ? opts.context : 3;
  const normLines = (t) => String(t || '').replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n');
  const aLines = normLines(beforeText);
  const bLines = normLines(afterText);
  const ops = computeLineOps(aLines, bLines);

  const changeIndices = [];
  ops.forEach((op, idx) => {
    if (op.type !== 'ctx') changeIndices.push(idx);
  });
  if (!changeIndices.length) return [];

  // Kelompokkan rentang perubahan yang berdekatan (jarak <= 2 * ctxN).
  const ranges = [];
  let start = Math.max(0, changeIndices[0] - ctxN);
  let end = Math.min(ops.length - 1, changeIndices[0] + ctxN);
  for (let k = 1; k < changeIndices.length; k++) {
    const s = Math.max(0, changeIndices[k] - ctxN);
    const e = Math.min(ops.length - 1, changeIndices[k] + ctxN);
    if (s <= end + 1) {
      end = Math.max(end, e);
    } else {
      ranges.push([start, end]);
      start = s;
      end = e;
    }
  }
  ranges.push([start, end]);

  return ranges.map(([s, e]) => {
    const slice = ops.slice(s, e + 1);
    const firstL = slice.find((o) => o.lnL !== undefined)?.lnL || 1;
    const lastL = [...slice].reverse().find((o) => o.lnL !== undefined)?.lnL || firstL;
    const firstR = slice.find((o) => o.lnR !== undefined)?.lnR || 1;
    const lastR = [...slice].reverse().find((o) => o.lnR !== undefined)?.lnR || firstR;
    const rows = [];
    const dels = [];
    const adds = [];
    for (const op of slice) {
      if (op.type === 'del') {
        if (adds.length) flushSideBySide(rows, dels, adds);
        dels.push({ ln: String(op.lnL), code: op.code });
      } else if (op.type === 'add') {
        adds.push({ ln: String(op.lnR), code: op.code });
      } else {
        flushSideBySide(rows, dels, adds);
        rows.push({
          left: { kind: 'ctx', ln: String(op.lnL), code: op.code },
          right: { kind: 'ctx', ln: String(op.lnR), code: op.code },
        });
      }
    }
    flushSideBySide(rows, dels, adds);
    return {
      title: `Baris ${firstL}–${lastL} (Before) → ${firstR}–${lastR} (After)`,
      rows,
    };
  });
}

function loadHljsCss(dark) {
  const name = dark ? 'github-dark.min.css' : 'github.min.css';
  const cssPath = path.join(path.dirname(require.resolve('highlight.js/package.json')), 'styles', name);
  try {
    return fs.readFileSync(cssPath, 'utf8');
  } catch {
    return '';
  }
}

/** Bangun dokumen HTML lengkap untuk tampilan kartu Before/After side-by-side. */
function buildDiffHtml({
  sections,
  lang = '',
  title = 'Perbandingan Kode',
  subtitle = '',
  badge = '',
  leftLabel = 'Before',
  rightLabel = 'After',
  footerLeft = '',
  footerRight = '',
  width = 1380,
  dark = false,
}) {
  const safeSections = Array.isArray(sections) ? sections : [];
  const hasLineNumbers = safeSections.some((s) =>
    s.rows.some((r) => (r.left && r.left.ln) || (r.right && r.right.ln)),
  );

  // Highlight seluruh baris kiri dan kanan per section agar blok komentar multi-baris tetap akurat.
  // Pangkas indentasi bersama (common leading spaces) per section agar kode ber-tab dalam tidak terlalu menjorok.
  const renderedSections = safeSections.map((sec) => {
    const expand = (s) => String(s || '').replace(/\t/g, '    ');
    const nonEmpty = [];
    for (const r of sec.rows) {
      if (r.left.kind !== 'empty' && expand(r.left.code).trim()) nonEmpty.push(expand(r.left.code));
      if (r.right.kind !== 'empty' && expand(r.right.code).trim()) nonEmpty.push(expand(r.right.code));
    }
    const minIndent = nonEmpty.length
      ? nonEmpty.reduce((m, s) => Math.min(m, s.match(/^ */)[0].length), Infinity)
      : 0;
    const dedent = (s) => (minIndent > 0 && Number.isFinite(minIndent) ? expand(s).slice(minIndent) : expand(s));

    const leftCodes = [];
    const rightCodes = [];
    for (const r of sec.rows) {
      if (r.left.kind !== 'empty') leftCodes.push(dedent(r.left.code));
      if (r.right.kind !== 'empty') rightCodes.push(dedent(r.right.code));
    }
    const leftHtml = highlightLines(leftCodes, lang);
    const rightHtml = highlightLines(rightCodes, lang);
    let li = 0;
    let ri = 0;
    const rows = sec.rows.map((r) => ({
      left: { ...r.left, html: r.left.kind === 'empty' ? '' : leftHtml[li++] || '' },
      right: { ...r.right, html: r.right.kind === 'empty' ? '' : rightHtml[ri++] || '' },
    }));
    return { title: sec.title || '', rows };
  });

  const colCount = hasLineNumbers ? 6 : 4;
  const colgroup = hasLineNumbers
    ? `<col class="ln"><col class="sign"><col class="code"><col class="ln"><col class="sign"><col class="code">`
    : `<col class="sign"><col class="code"><col class="sign"><col class="code">`;

  const tbody = renderedSections
    .map((sec) => {
      const hunkRow = sec.title
        ? `<tr class="hunk"><td colspan="${colCount}">${esc(sec.title)}</td></tr>`
        : '';
      const dataRows = sec.rows
        .map((r) => {
          const sl = r.left.kind === 'del' ? '-' : '';
          const sr = r.right.kind === 'add' ? '+' : '';
          const lnCellL = hasLineNumbers ? `<td class="ln ${r.left.kind}">${esc(r.left.ln || '')}</td>` : '';
          const lnCellR = hasLineNumbers
            ? `<td class="ln divider ${r.right.kind}">${esc(r.right.ln || '')}</td>`
            : '';
          const signRClass = hasLineNumbers ? r.right.kind : `divider ${r.right.kind}`;
          return (
            `<tr>` +
            lnCellL +
            `<td class="sign ${r.left.kind}">${sl}</td>` +
            `<td class="code ${r.left.kind}">${r.left.html}</td>` +
            lnCellR +
            `<td class="sign ${signRClass}">${sr}</td>` +
            `<td class="code ${r.right.kind}">${r.right.html}</td>` +
            `</tr>`
          );
        })
        .join('');
      return hunkRow + dataRows;
    })
    .join('');

  const hljsCss = loadHljsCss(dark);
  const resolvedLang = normalizeLang(lang);
  const langLabel = resolvedLang || (lang ? String(lang).replace(/^diff-/, '') : '');
  const cardWidth = Math.max(820, Math.min(2200, Number(width) || 1380));
  const codeWidthCalc = hasLineNumbers ? 'calc(50% - 66px)' : 'calc(50% - 22px)';

  const palette = dark
    ? {
        bg: '#0d1117',
        cardBg: '#161b22',
        headBg: '#1c2128',
        border: '#30363d',
        subBorder: '#21262d',
        text: '#e6edf3',
        muted: '#8b949e',
        pillBg: '#21262d',
        badgeBg: 'rgba(56, 139, 253, 0.15)',
        badgeText: '#58a6ff',
        badgeBorder: 'rgba(56, 139, 253, 0.4)',
        hunkBg: 'rgba(56, 139, 253, 0.12)',
        hunkText: '#79c0ff',
        rightHead: '#3fb950',
        leftHead: '#f85149',
        addBg: 'rgba(46, 160, 67, 0.18)',
        addLnBg: 'rgba(46, 160, 67, 0.28)',
        addText: '#3fb950',
        delBg: 'rgba(248, 81, 73, 0.18)',
        delLnBg: 'rgba(248, 81, 73, 0.28)',
        delText: '#f85149',
        emptyA: '#161b22',
        emptyB: '#1c2128',
      }
    : {
        bg: '#f3f5f8',
        cardBg: '#ffffff',
        headBg: '#f6f8fa',
        border: '#d0d7de',
        subBorder: '#eef1f4',
        text: '#1f2328',
        muted: '#57606a',
        pillBg: '#eaeef2',
        badgeBg: '#ddf4ff',
        badgeText: '#0969da',
        badgeBorder: '#b6e3ff',
        hunkBg: '#ddf4ff',
        hunkText: '#0969da',
        rightHead: '#1a7f37',
        leftHead: '#57606a',
        addBg: '#e6ffec',
        addLnBg: '#ccffd8',
        addText: '#1a7f37',
        delBg: '#ffebe9',
        delLnBg: '#ffd7d5',
        delText: '#cf222e',
        emptyA: '#f6f8fa',
        emptyB: '#eef1f4',
      };

  const footerHtml =
    footerLeft || footerRight
      ? `<div class="footer"><span>${esc(footerLeft)}</span><span>${esc(footerRight)}</span></div>`
      : '';

  return `<!doctype html>
<html lang="id">
<head>
<meta charset="utf-8">
<style>
${hljsCss}
* { box-sizing: border-box; }
body {
  margin: 0;
  padding: 20px;
  background: ${palette.bg};
  font-family: "Segoe UI", -apple-system, BlinkMacSystemFont, Roboto, sans-serif;
  color: ${palette.text};
}
.card {
  width: ${cardWidth}px;
  background: ${palette.cardBg};
  border: 1px solid ${palette.border};
  border-radius: 10px;
  overflow: hidden;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.08);
}
.header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 16px;
  padding: 13px 18px;
  background: ${palette.headBg};
  border-bottom: 1px solid ${palette.border};
}
.title {
  font-size: 15.5px;
  font-weight: 700;
  color: ${palette.text};
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.mono-title {
  font-family: "Cascadia Code", "Consolas", monospace;
  font-size: 14px;
  background: ${palette.pillBg};
  padding: 2px 8px;
  border-radius: 6px;
}
.meta {
  font-size: 12.5px;
  color: ${palette.muted};
  font-weight: 500;
  max-width: 55%;
  text-align: right;
}
.badge {
  display: inline-block;
  font-size: 11.5px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: 999px;
  background: ${palette.badgeBg};
  color: ${palette.badgeText};
  border: 1px solid ${palette.badgeBorder};
}
table.diff {
  width: 100%;
  border-collapse: collapse;
  table-layout: fixed;
  font-family: "Cascadia Code", "Consolas", "Courier New", monospace;
  font-variant-ligatures: none;
  font-feature-settings: "liga" 0, "calt" 0;
  font-size: 12.5px;
  line-height: 1.5;
}
col.ln { width: 44px; }
col.sign { width: 22px; }
col.code { width: ${codeWidthCalc}; }
thead th {
  background: ${palette.headBg};
  border-bottom: 1px solid ${palette.border};
  padding: 8px 12px;
  text-align: left;
  font-family: "Segoe UI", sans-serif;
  font-size: 12.5px;
  font-weight: 600;
}
thead th.left-head { color: ${palette.leftHead}; }
thead th.right-head { border-left: 1px solid ${palette.border}; color: ${palette.rightHead}; }
tr.hunk td {
  background: ${palette.hunkBg};
  color: ${palette.hunkText};
  font-family: "Segoe UI", sans-serif;
  font-size: 12px;
  font-weight: 600;
  padding: 5px 12px;
  border-top: 1px solid ${palette.border};
  border-bottom: 1px solid ${palette.border};
}
td.ln {
  text-align: right;
  padding: 2px 8px 2px 4px;
  color: ${palette.muted};
  user-select: none;
  font-size: 11.5px;
  vertical-align: top;
  border-right: 1px solid ${palette.subBorder};
}
td.sign {
  text-align: center;
  padding: 2px 0;
  font-weight: 700;
  user-select: none;
  vertical-align: top;
}
td.code {
  padding: 2px 10px 2px 4px;
  white-space: pre-wrap;
  word-break: break-word;
  vertical-align: top;
}
td.divider { border-left: 1px solid ${palette.border}; }
td.empty {
  background: repeating-linear-gradient(
    -45deg,
    ${palette.emptyA},
    ${palette.emptyA} 5px,
    ${palette.emptyB} 5px,
    ${palette.emptyB} 10px
  );
}
td.add { background: ${palette.addBg}; }
td.add.ln { background: ${palette.addLnBg}; color: ${palette.addText}; }
td.add.sign { background: ${palette.addBg}; color: ${palette.addText}; }
td.del { background: ${palette.delBg}; }
td.del.ln { background: ${palette.delLnBg}; color: ${palette.delText}; }
td.del.sign { background: ${palette.delBg}; color: ${palette.delText}; }
.footer {
  padding: 8px 18px;
  background: ${palette.headBg};
  border-top: 1px solid ${palette.border};
  font-size: 11.5px;
  color: ${palette.muted};
  display: flex;
  justify-content: space-between;
  gap: 12px;
}
</style>
</head>
<body>
<div class="card" id="capture-target">
  <div class="header">
    <div class="title">
      <span>${esc(title)}</span>
      ${langLabel ? `<span class="mono-title">${esc(langLabel)}</span>` : ''}
      ${badge ? `<span class="badge">${esc(badge)}</span>` : ''}
    </div>
    ${subtitle ? `<div class="meta">${esc(subtitle)}</div>` : ''}
  </div>
  <table class="diff">
    <colgroup>${colgroup}</colgroup>
    <thead>
      <tr>
        <th colspan="${hasLineNumbers ? 3 : 2}" class="left-head">${esc(leftLabel)}</th>
        <th colspan="${hasLineNumbers ? 3 : 2}" class="right-head">${esc(rightLabel)}</th>
      </tr>
    </thead>
    <tbody>${tbody}</tbody>
  </table>
  ${footerHtml}
</div>
</body>
</html>`;
}

/** Client CDP minimal di atas Node 24 built-in WebSocket. */
function createCdpClient(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let nextId = 1;
    const pending = new Map();
    const waiters = new Map();

    const failAll = (err) => {
      for (const p of pending.values()) p.reject(err);
      pending.clear();
      for (const list of waiters.values()) list.forEach((w) => w.reject(err));
      waiters.clear();
    };

    ws.addEventListener('open', () => {
      resolve({
        send(method, params = {}) {
          const id = nextId++;
          return new Promise((res, rej) => {
            pending.set(id, { res, rej });
            ws.send(JSON.stringify({ id, method, params }));
          });
        },
        waitFor(eventName, timeoutMs = 15000) {
          return new Promise((res, rej) => {
            const timer = setTimeout(() => rej(new Error(`Timeout menunggu event ${eventName}`)), timeoutMs);
            const list = waiters.get(eventName) || [];
            list.push({
              resolve: (v) => {
                clearTimeout(timer);
                res(v);
              },
              reject: (e) => {
                clearTimeout(timer);
                rej(e);
              },
            });
            waiters.set(eventName, list);
          });
        },
        close() {
          try {
            ws.close();
          } catch {}
        },
      });
    });

    ws.addEventListener('message', (ev) => {
      let msg;
      try {
        msg = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      if (msg.id && pending.has(msg.id)) {
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) p.rej(new Error(msg.error.message || 'CDP error'));
        else p.res(msg.result || {});
      } else if (msg.method && waiters.has(msg.method)) {
        const list = waiters.get(msg.method);
        waiters.delete(msg.method);
        list.forEach((w) => w.resolve(msg.params || {}));
      }
    });

    ws.addEventListener('error', (e) => {
      const err = new Error(e && e.message ? e.message : 'Gagal terhubung ke CDP WebSocket');
      failAll(err);
      reject(err);
    });
    ws.addEventListener('close', () => failAll(new Error('Koneksi CDP ditutup')));
  });
}

function launchBrowserForCapture(browser, htmlFile, dir, noSandbox) {
  return new Promise((resolve, reject) => {
    const args = [
      '--headless=new',
      '--disable-gpu',
      '--disable-background-networking',
      '--disable-component-update',
      '--disable-sync',
      '--disable-extensions',
      '--no-first-run',
      '--no-default-browser-check',
      '--remote-debugging-port=0',
      `--user-data-dir=${path.join(dir, 'profile')}`,
      'about:blank',
    ];
    if (noSandbox || (typeof process.getuid === 'function' && process.getuid() === 0)) args.push('--no-sandbox');
    const proc = spawn(browser, args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
    let stderr = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        proc.kill();
      } catch {}
      reject(new Error('Timeout menunggu browser headless siap'));
    }, 20000);

    proc.stderr.on('data', (chunk) => {
      if (settled) return;
      stderr += chunk.toString('utf8');
      const m = stderr.match(/DevTools listening on (ws:\/\/127\.0\.0\.1:(\d+)\/[^\s]+)/);
      if (m) {
        settled = true;
        clearTimeout(timer);
        resolve({ proc, port: Number(m[2]), wsBrowser: m[1] });
      }
    });
    proc.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
    proc.on('exit', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(Object.assign(new Error(`Browser keluar dengan kode ${code}`), { code }));
    });
  });
}

async function captureWithBrowser(browser, html, noSandbox, opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arcanoe-diffimg-'));
  const htmlFile = path.join(dir, 'diff.html');
  fs.writeFileSync(htmlFile, html, 'utf8');
  const scale = Number(opts.scale) > 0 ? Number(opts.scale) : 2;
  const viewWidth = Math.max(900, Math.min(2400, (Number(opts.width) || 1380) + 60));

  let proc = null;
  let cdp = null;
  try {
    const launched = await launchBrowserForCapture(browser, htmlFile, dir, noSandbox);
    proc = launched.proc;
    const targetsRes = await fetch(`http://127.0.0.1:${launched.port}/json/list`);
    const targets = await targetsRes.json();
    const pageTarget = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl) || targets[0];
    if (!pageTarget || !pageTarget.webSocketDebuggerUrl) {
      throw new Error('Target page CDP tidak ditemukan');
    }

    cdp = await createCdpClient(pageTarget.webSocketDebuggerUrl);
    await cdp.send('Page.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: viewWidth,
      height: 1200,
      deviceScaleFactor: scale,
      mobile: false,
    });
    const loadPromise = cdp.waitFor('Page.loadEventFired');
    await cdp.send('Page.navigate', { url: pathToFileURL(htmlFile).href });
    await loadPromise;

    const evalRes = await cdp.send('Runtime.evaluate', {
      expression:
        '(() => { const r = document.getElementById("capture-target").getBoundingClientRect(); return { x: r.left + window.scrollX, y: r.top + window.scrollY, width: r.width, height: r.height }; })()',
      returnByValue: true,
    });
    const box = evalRes && evalRes.result && evalRes.result.value;
    if (!box || box.width < 1 || box.height < 1) {
      throw new Error('Ukuran elemen capture tidak valid');
    }
    const needHeight = Math.ceil(box.y + box.height + 24);
    if (needHeight > 1200) {
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: viewWidth,
        height: needHeight,
        deviceScaleFactor: scale,
        mobile: false,
      });
    }
    const shot = await cdp.send('Page.captureScreenshot', {
      format: 'png',
      clip: { x: box.x, y: box.y, width: box.width, height: box.height, scale: 1 },
    });
    return Buffer.from(shot.data, 'base64');
  } finally {
    if (cdp) cdp.close();
    if (proc) {
      try {
        proc.kill();
      } catch {}
    }
    setTimeout(() => {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {}
    }, 300);
  }
}

let pngWorking = null;

/** Render dokumen HTML diff menjadi Buffer PNG menggunakan Edge/Chrome headless. */
async function renderDiffHtmlToPng(html, opts = {}) {
  const browsers = findBrowsers();
  if (!browsers.length) throw Object.assign(new Error('Edge atau Chrome tidak ditemukan'), { code: 'NO_BROWSER' });
  const attempts = [];
  if (pngWorking && browsers.includes(pngWorking.browser)) attempts.push(pngWorking);
  for (const browser of browsers) {
    for (const noSandbox of [false, true]) {
      if (!attempts.some((a) => a.browser === browser && a.noSandbox === noSandbox)) attempts.push({ browser, noSandbox });
    }
  }
  let firstErr = null;
  for (const a of attempts) {
    try {
      const buf = await captureWithBrowser(a.browser, html, a.noSandbox, opts);
      pngWorking = a;
      return buf;
    } catch (err) {
      if (!firstErr) firstErr = err;
      if (pngWorking === a) pngWorking = null;
    }
  }
  throw firstErr;
}

/** High-level helper: terima teks diff, hasilkan Buffer PNG side-by-side. */
async function renderDiffTextToPng(diffText, opts = {}) {
  const sections = parseDiffText(diffText);
  if (!sections.length) throw new Error('Blok diff kosong atau tidak valid');
  const html = buildDiffHtml({ ...opts, sections });
  return renderDiffHtmlToPng(html, opts);
}

/** High-level helper: bandingkan dua string Before/After, hasilkan Buffer PNG side-by-side. */
async function renderFilesDiffToPng(beforeText, afterText, opts = {}) {
  const sections = diffTexts(beforeText, afterText, { context: opts.context });
  if (!sections.length) throw new Error('Tidak ada perbedaan antara file Before dan After');
  const html = buildDiffHtml({ ...opts, sections });
  return renderDiffHtmlToPng(html, opts);
}

/** Ekstrak semua blok ```diff / ```diff-<lang> beserta heading terdekat di atasnya dari teks Markdown. */
function extractDiffBlocksFromMarkdown(mdText) {
  const lines = String(mdText || '').replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let lastHeading = '';
  let inFence = false;
  let fenceLang = '';
  let fenceLines = [];
  let fenceHeading = '';

  for (const line of lines) {
    if (!inFence) {
      const hm = line.match(/^#{1,6}\s+(.+)$/);
      if (hm) lastHeading = hm[1].trim();
      const fm = line.match(/^```(diff(?:-[a-z0-9_+#.-]+)?)\s*$/i);
      if (fm) {
        inFence = true;
        fenceLang = fm[1].toLowerCase();
        fenceLines = [];
        fenceHeading = lastHeading;
      }
    } else if (/^```\s*$/.test(line)) {
      blocks.push({ lang: fenceLang, heading: fenceHeading, diffText: fenceLines.join('\n') });
      inFence = false;
    } else {
      fenceLines.push(line);
    }
  }
  return blocks;
}

module.exports = {
  readTextAuto,
  normalizeLang,
  parseDiffText,
  diffTexts,
  buildDiffHtml,
  renderDiffHtmlToPng,
  renderDiffTextToPng,
  renderFilesDiffToPng,
  extractDiffBlocksFromMarkdown,
};

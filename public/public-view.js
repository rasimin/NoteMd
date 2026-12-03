(() => {
  'use strict';

  const root = document.documentElement;
  const themeBtn = document.getElementById('pub-theme-toggle');
  const SUN = '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/></svg>';
  const MOON = '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>';

  function syncThemeIcon() {
    if (!themeBtn) return;
    const dark = root.classList.contains('dark');
    themeBtn.innerHTML = dark ? SUN : MOON;
    themeBtn.title = dark ? 'Mode terang' : 'Mode gelap';
  }
  syncThemeIcon();

  if (themeBtn) {
    themeBtn.addEventListener('click', () => {
      const dark = !root.classList.contains('dark');
      root.classList.toggle('dark', dark);
      try {
        localStorage.setItem('theme', dark ? 'dark' : 'light');
      } catch {}
      syncThemeIcon();
    });
  }

  const token = document.body && document.body.dataset ? document.body.dataset.pubToken : '';
  const slug = document.body && document.body.dataset ? document.body.dataset.pubSlug || 'catatan' : 'catatan';
  const ICON_DOWNLOAD = '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/></svg>';
  const ICON_COPY = '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>';
  const ICON_CHECK = '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';
  const CODE_EXT_MAP = {
    teks: 'txt', text: 'txt', plaintext: 'txt', koneksi: 'txt',
    javascript: 'js', js: 'js', jsx: 'jsx',
    typescript: 'ts', ts: 'ts', tsx: 'tsx',
    python: 'py', py: 'py',
    csharp: 'cs', 'c#': 'cs', cs: 'cs',
    cplusplus: 'cpp', 'c++': 'cpp', cpp: 'cpp',
    powershell: 'ps1', ps1: 'ps1', pwsh: 'ps1',
    bash: 'sh', sh: 'sh', zsh: 'sh', shell: 'sh',
    markdown: 'md', md: 'md',
    yaml: 'yml', yml: 'yml',
    batch: 'bat', cmd: 'bat', bat: 'bat',
    ruby: 'rb', rb: 'rb',
    rust: 'rs', rs: 'rs',
    golang: 'go', go: 'go',
    kotlin: 'kt', kt: 'kt',
    mermaid: 'mmd',
  };
  function codeExt(lang) {
    const raw = String(lang || '').trim().toLowerCase();
    if (!raw) return 'txt';
    if (CODE_EXT_MAP[raw]) return CODE_EXT_MAP[raw];
    if (/^diff(-|$)/.test(raw)) return 'diff';
    if (/^[a-z0-9]{1,8}$/.test(raw)) return raw;
    return 'txt';
  }
  function escHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  const svgIcon = (d) => `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const ICON_COLUMNS = svgIcon('<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18M15 3v18"/>');
  const ICON_MAX = svgIcon('<path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/>');
  const ICON_RESTORE = svgIcon('<rect x="3" y="7" width="14" height="14" rx="2"/><path d="M7 7V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-2"/>');
  const ICON_CLOSE = svgIcon('<path d="M18 6 6 18"/><path d="m6 6 12 12"/>');

  // Popup "Side by side" untuk blok diff (versi halaman publik; logika sama dengan openDiffSideBySide di app.js).
  function diffSideBySideRows(code) {
    const rows = [];
    let dels = [];
    let adds = [];
    const body = (line) => {
      const c = line.cloneNode(true);
      const sign = c.querySelector('.diff-sign');
      if (sign) sign.remove();
      return c.innerHTML;
    };
    const flush = () => {
      const n = Math.max(dels.length, adds.length);
      for (let i = 0; i < n; i++) {
        rows.push({
          left: i < dels.length ? { kind: 'del', html: dels[i] } : { kind: 'empty', html: '' },
          right: i < adds.length ? { kind: 'add', html: adds[i] } : { kind: 'empty', html: '' },
        });
      }
      dels = [];
      adds = [];
    };
    code.querySelectorAll('.diff-line').forEach((line) => {
      if (line.classList.contains('diff-hunk')) {
        flush();
        rows.push({ hunk: line.textContent });
      } else if (line.classList.contains('diff-del')) {
        if (adds.length) flush();
        dels.push(body(line));
      } else if (line.classList.contains('diff-add')) {
        adds.push(body(line));
      } else {
        flush();
        const h = body(line);
        rows.push({ left: { kind: 'ctx', html: h }, right: { kind: 'ctx', html: h } });
      }
    });
    flush();
    return rows;
  }

  function openDiffSideBySide(block) {
    const code = block.querySelector('pre code');
    if (!code) return;
    let heading = '';
    for (let el = block.previousElementSibling; el; el = el.previousElementSibling) {
      if (/^H[1-6]$/.test(el.tagName)) {
        heading = el.textContent.trim();
        break;
      }
    }
    const cell = (c) => `<td class="sbs-cell sbs-${c.kind}">${c.html || ''}</td>`;
    const rowsHtml = diffSideBySideRows(code)
      .map((r) => (r.hunk !== undefined ? `<tr class="sbs-hunk"><td colspan="2">${escHtml(r.hunk)}</td></tr>` : `<tr>${cell(r.left)}${cell(r.right)}</tr>`))
      .join('');
    const wrap = document.createElement('div');
    wrap.className = 'dialog sbs-dialog';
    wrap.innerHTML =
      `<div class="dialog-overlay"></div><div class="dialog-content sbs" role="dialog" aria-modal="true" aria-label="Side by side">` +
      `<div class="hist-head"><div><h2>Side by side</h2><p class="muted">${escHtml(heading || block.dataset.lang || '')}</p></div>` +
      `<div class="hist-head-actions"><button type="button" class="btn btn-ghost btn-icon btn-sm" data-sbs-max></button>` +
      `<button type="button" class="btn btn-ghost btn-icon btn-sm" data-close aria-label="Tutup" title="Tutup (Esc)">${ICON_CLOSE}</button></div></div>` +
      `<div class="sbs-body"><table class="sbs-table hljs"><colgroup><col><col></colgroup>` +
      `<thead><tr><th>Sebelum</th><th>Sesudah</th></tr></thead><tbody>${rowsHtml}</tbody></table></div></div>`;
    document.body.appendChild(wrap);
    const maxBtn = wrap.querySelector('[data-sbs-max]');
    let isMax = false;
    try { isMax = localStorage.getItem('pubSbsMax') === '1'; } catch {}
    const applyMax = () => {
      wrap.classList.toggle('is-max', isMax);
      maxBtn.innerHTML = isMax ? ICON_RESTORE : ICON_MAX;
      maxBtn.title = isMax ? 'Restore (F11)' : 'Full screen (F11)';
      maxBtn.setAttribute('aria-label', isMax ? 'Restore' : 'Full screen');
    };
    const toggleMax = () => {
      isMax = !isMax;
      try { localStorage.setItem('pubSbsMax', isMax ? '1' : '0'); } catch {}
      applyMax();
    };
    applyMax();
    const onKey = (e) => {
      if (e.key === 'F11') {
        e.preventDefault();
        e.stopPropagation();
        toggleMax();
      } else if (e.key === 'Escape') {
        e.stopPropagation();
        close();
      }
    };
    const close = () => {
      document.removeEventListener('keydown', onKey, true);
      wrap.remove();
    };
    document.addEventListener('keydown', onKey, true);
    wrap.querySelector('.dialog-overlay').addEventListener('click', close);
    wrap.querySelector('[data-close]').addEventListener('click', close);
    maxBtn.addEventListener('click', toggleMax);
    wrap.querySelector('.hist-head').addEventListener('dblclick', (e) => {
      if (!e.target.closest('button')) toggleMax();
    });
  }

  // Blok kode: samakan header, tombol Download, dan tombol Salin seperti tampilan lokal
  document.querySelectorAll('.prose pre').forEach((pre) => {
    const code = pre.querySelector('code');
    if (code && code.classList.contains('language-mermaid')) return;
    if (pre.parentElement && pre.parentElement.classList.contains('code-block')) return;
    const cls = code && [...code.classList].find((c) => c.startsWith('language-'));
    const lang = cls ? cls.replace('language-', '') : 'teks';
    const wrap = document.createElement('div');
    wrap.className = 'code-block';
    wrap.dataset.lang = lang;
    wrap.innerHTML =
      `<div class="code-head"><span>${escHtml(lang)}</span>` +
      `<span class="code-actions">` +
      `<button type="button" class="btn btn-ghost btn-sm" data-pub-code-dl>${ICON_DOWNLOAD}<span>Download</span></button>` +
      `<button type="button" class="btn btn-ghost btn-sm" data-pub-code-copy>${ICON_COPY}<span>Salin</span></button>` +
      `</span></div>`;
    pre.parentNode.insertBefore(wrap, pre);
    wrap.appendChild(pre);

    // Blok diff yang berisi baris hapus (-) dan tambah (+): tombol "Side by side" (sama seperti tampilan lokal).
    if (code && code.classList.contains('diff-code') && code.querySelector('.diff-del') && code.querySelector('.diff-add')) {
      const sbsBtn = document.createElement('button');
      sbsBtn.type = 'button';
      sbsBtn.className = 'btn btn-ghost btn-sm';
      sbsBtn.title = 'Lihat sebelum dan sesudah berdampingan';
      sbsBtn.innerHTML = `${ICON_COLUMNS}<span>Side by side</span>`;
      sbsBtn.addEventListener('click', () => openDiffSideBySide(wrap));
      const actions = wrap.querySelector('.code-actions');
      actions.insertBefore(sbsBtn, actions.firstChild);
    }

    const dlBtn = wrap.querySelector('[data-pub-code-dl]');
    const copyBtn = wrap.querySelector('[data-pub-code-copy]');
    if (dlBtn) {
      dlBtn.addEventListener('click', () => {
        const txt = code ? code.textContent || '' : pre.textContent || '';
        const name = `${slug}.${codeExt(lang)}`;
        const blob = new Blob([txt], { type: 'text/plain;charset=utf-8' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 10000);
        showToast('File diunduh: ' + name);
      });
    }
    if (copyBtn) {
      copyBtn.addEventListener('click', async () => {
        const txt = code ? code.textContent || '' : pre.textContent || '';
        let ok = false;
        if (navigator.clipboard && window.isSecureContext) {
          try {
            await navigator.clipboard.writeText(txt);
            ok = true;
          } catch {}
        }
        if (!ok) {
          const ta = document.createElement('textarea');
          ta.value = txt;
          ta.setAttribute('readonly', '');
          ta.style.cssText = 'position:fixed;top:-9999px;left:-9999px;opacity:0;';
          document.body.appendChild(ta);
          ta.select();
          try { ok = document.execCommand('copy'); } catch {}
          ta.remove();
        }
        copyBtn.innerHTML = (ok ? ICON_CHECK : ICON_COPY) + `<span>${ok ? 'Tersalin' : 'Gagal'}</span>`;
        setTimeout(() => { copyBtn.innerHTML = ICON_COPY + '<span>Salin</span>'; }, 1500);
      });
    }
  });

  // Diagram Mermaid jika ada
  const mermaidBlocks = [...document.querySelectorAll('.prose pre code.language-mermaid')];
  if (mermaidBlocks.length && token) {
    const s = document.createElement('script');
    s.src = '/p/' + encodeURIComponent(token) + '/mermaid.min.js';
    s.onload = async () => {
      if (!window.mermaid) return;
      mermaidBlocks.forEach((code) => {
        const pre = code.closest('pre');
        const div = document.createElement('div');
        div.className = 'mermaid';
        div.dataset.mmSrc = code.textContent || '';
        div.textContent = code.textContent || '';
        pre.replaceWith(div);
      });
      try {
        window.mermaid.initialize({ startOnLoad: false, theme: root.classList.contains('dark') ? 'dark' : 'default' });
        await window.mermaid.run({ querySelector: '.mermaid' });
      } catch {}
    };
    document.head.appendChild(s);
  }

  // Toast ringkas untuk status ekspor
  let toastTimer = null;
  function showToast(msg) {
    let el = document.getElementById('pub-toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'pub-toast';
      el.className = 'pub-toast';
      el.setAttribute('role', 'status');
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 3200);
  }

  async function svgElementToPng(svg, dark) {
    const box = svg.getBoundingClientRect();
    const vb = svg.viewBox && svg.viewBox.baseVal;
    const w = Math.max(Math.round((vb && vb.width) || box.width || 400), 40);
    const h = Math.max(Math.round((vb && vb.height) || box.height || 200), 40);
    const clone = svg.cloneNode(true);
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.setAttribute('width', String(w));
    clone.setAttribute('height', String(h));
    const xml = new XMLSerializer().serializeToString(clone);
    const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(xml);
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = reject;
      i.src = url;
    });
    const scale = 2;
    const canvas = document.createElement('canvas');
    canvas.width = w * scale;
    canvas.height = h * scale;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = dark ? '#18181b' : '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return { png: canvas.toDataURL('image/png'), w, h };
  }

  async function collectPublicMermaid(dark) {
    const nodes = [...document.querySelectorAll('.prose .mermaid')];
    if (!nodes.length) return [];
    const out = [];
    for (const el of nodes) {
      const svg = el.querySelector('svg');
      if (!svg) { out.push(null); continue; }
      try {
        out.push(await svgElementToPng(svg, dark));
      } catch {
        out.push(null);
      }
    }
    return out;
  }

  // Menu Ekspor pada halaman publik
  const exportBtn = document.getElementById('pub-export-btn');
  const exportMenu = document.getElementById('pub-export-menu');
  function setExportOpen(open) {
    if (!exportBtn || !exportMenu) return;
    exportMenu.hidden = !open;
    exportBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
  }
  if (exportBtn && exportMenu) {
    exportBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      setExportOpen(exportMenu.hidden);
    });
    document.addEventListener('click', (e) => {
      if (!exportMenu.hidden && !exportMenu.contains(e.target) && !exportBtn.contains(e.target)) {
        setExportOpen(false);
      }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !exportMenu.hidden) setExportOpen(false);
    });
    exportMenu.addEventListener('click', async (e) => {
      const item = e.target instanceof Element ? e.target.closest('[data-pub-export]') : null;
      if (!item || !token) return;
      const format = item.dataset.pubExport;
      setExportOpen(false);
      const labels = { md: 'Markdown', html: 'HTML', pdf: 'PDF', docx: 'Word' };
      if (format === 'pdf' || format === 'docx') showToast(`Menyiapkan ${labels[format]}...`);
      const dark = format === 'pdf' && root.classList.contains('dark');
      try {
        const base = '/p/' + encodeURIComponent(token) + '/export';
        const res = (format === 'pdf' || format === 'docx')
          ? await fetch(base, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'ai-note' },
              body: JSON.stringify({
                format,
                theme: dark ? 'dark' : 'light',
                orientation: 'portrait',
                mermaid: await collectPublicMermaid(dark),
              }),
            })
          : await fetch(`${base}?format=${encodeURIComponent(format)}`);
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          if (err.fallback === 'print') {
            showToast('PDF otomatis tidak tersedia. Membuka halaman cetak...');
            window.open(`${base}?format=print`, '_blank');
            return;
          }
          throw new Error(err.error || `HTTP ${res.status}`);
        }
        const blob = await res.blob();
        const cd = res.headers.get('Content-Disposition') || '';
        const star = /filename\*=UTF-8''([^;]+)/i.exec(cd);
        const plain = /filename="([^"]+)"/i.exec(cd);
        let name = `${slug}.${format}`;
        try {
          name = star ? decodeURIComponent(star[1]) : plain ? plain[1] : name;
        } catch {}
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 10000);
        showToast(`${labels[format]} diunduh: ${name}`);
      } catch (err) {
        showToast('Gagal ekspor: ' + (err.message || err));
      }
    });
  }

  // Lightbox gambar
  document.addEventListener('click', (e) => {
    const img = e.target instanceof Element ? e.target.closest('.prose img') : null;
    if (!img || !img.src) return;
    const box = document.createElement('div');
    box.className = 'lightbox';
    const big = document.createElement('img');
    big.src = img.currentSrc || img.src;
    big.alt = img.alt || '';
    box.appendChild(big);
    const close = () => box.remove();
    box.addEventListener('click', close);
    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') close();
    }, { once: true });
    document.body.appendChild(box);
  });
})();

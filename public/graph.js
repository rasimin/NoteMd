// Graph view: peta hubungan antar catatan (link Markdown relatif dan [[wikilink]]).
// Data dari GET /api/graph. Digambar di <canvas> dengan simulasi gaya sederhana (tanpa library).
// Rute: #/_graph (semua catatan) atau #/_graph/<path catatan> (sekitar catatan itu).
(() => {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);
  const esc = (s) =>
    String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  const hashFor = (p) => (window.aiNoteHashFor ? window.aiNoteHashFor(p) : '#/' + p.split('/').map(encodeURIComponent).join('/'));
  const nf = new Intl.NumberFormat('id-ID');
  const PREF_KEY = 'arcanoe.graph.prefs';
  const PALETTE = ['#3b82f6', '#f97316', '#10b981', '#a855f7', '#ef4444', '#eab308', '#06b6d4', '#ec4899', '#84cc16', '#6366f1', '#14b8a6', '#f43f5e'];

  const loadPrefs = () => {
    try {
      return { orphans: true, depth: 1, labels: true, ...JSON.parse(localStorage.getItem(PREF_KEY) || '{}') };
    } catch {
      return { orphans: true, depth: 1, labels: true };
    }
  };
  const savePrefs = (p) => {
    try {
      localStorage.setItem(PREF_KEY, JSON.stringify(p));
    } catch {}
  };
  const cssColor = (name, alpha = 1) => {
    const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return v ? `hsl(${v} / ${alpha})` : `rgba(128,128,128,${alpha})`;
  };
  const ICON = (d) => `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;

  window.renderGraphPage = async function renderGraphPage(focusPath = '') {
    const contentEl = $('#content');
    if (!contentEl) return;
    document.title = 'Graph · ArcaNoe';
    const prefs = loadPrefs();
    contentEl.innerHTML = `<div class="graph-page">
      <header class="graph-head">
        <div>
          <h1 class="page-title">Graph Catatan</h1>
          <p class="page-desc" id="graph-desc">Memuat…</p>
        </div>
        <div class="graph-controls">
          <label class="graph-search">${ICON('<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>')}<input type="search" id="graph-q" placeholder="Cari catatan di graph…" autocomplete="off" spellcheck="false"></label>
          ${
            focusPath
              ? `<label class="graph-opt">Kedalaman <select id="graph-depth"><option value="1">1 langkah</option><option value="2">2 langkah</option><option value="3">3 langkah</option></select></label>
                 <a class="btn btn-outline btn-sm" href="#/_graph">Semua catatan</a>`
              : `<label class="graph-opt"><input type="checkbox" id="graph-orphans"> Catatan tanpa link</label>`
          }
          <label class="graph-opt"><input type="checkbox" id="graph-labels"> Label</label>
          <button type="button" class="btn btn-ghost btn-sm" id="graph-fit" title="Pas-kan ke layar">${ICON('<path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/>')}<span>Pas layar</span></button>
        </div>
      </header>
      <div class="graph-wrap" id="graph-wrap">
        <canvas id="graph-canvas"></canvas>
        <div class="graph-tip" id="graph-tip" hidden></div>
        <div class="graph-legend" id="graph-legend"></div>
        <div class="graph-hint">Klik node untuk membuka · seret untuk geser · scroll untuk zoom</div>
      </div>
    </div>`;

    let data;
    try {
      const res = await fetch('/api/graph', { credentials: 'same-origin' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      data = await res.json();
    } catch (err) {
      $('#graph-desc').textContent = 'Gagal memuat graph: ' + err.message;
      return;
    }
    const canvas = $('#graph-canvas');
    if (!canvas || !canvas.isConnected) return;

    const all = data.nodes.map((n, i) => ({ ...n, i, deg: 0, nb: new Set() }));
    const seen = new Set();
    const allEdges = [];
    for (const [a, b] of data.edges) {
      const k = a < b ? a + ',' + b : b + ',' + a;
      if (seen.has(k)) continue;
      seen.add(k);
      allEdges.push([a, b]);
      all[a].deg++;
      all[b].deg++;
      all[a].nb.add(b);
      all[b].nb.add(a);
    }
    const focusIdx = focusPath ? all.findIndex((n) => n.path === focusPath) : -1;
    if (focusPath && focusIdx < 0) {
      $('#graph-desc').textContent = 'Catatan tidak ditemukan di graph.';
      return;
    }

    // Warna per client (folder teratas).
    const clients = [...new Set(all.map((n) => n.client || '(utama)'))].sort((a, b) => a.localeCompare(b, 'id'));
    const colorOf = new Map(clients.map((c, i) => [c, PALETTE[i % PALETTE.length]]));

    const depthSel = $('#graph-depth');
    const orphansCb = $('#graph-orphans');
    const labelsCb = $('#graph-labels');
    if (depthSel) depthSel.value = String(prefs.depth || 1);
    if (orphansCb) orphansCb.checked = !!prefs.orphans;
    labelsCb.checked = prefs.labels !== false;

    let nodes = [];
    let edges = [];
    let byIdx = new Map();
    const view = { scale: 1, tx: 0, ty: 0 };
    let alpha = 1;
    let hover = null;
    let drag = null;
    let query = '';
    let matches = new Set();

    function pickSubset() {
      let keep;
      if (focusIdx >= 0) {
        const depth = Math.max(1, Math.min(3, +(depthSel ? depthSel.value : 1) || 1));
        keep = new Set([focusIdx]);
        let frontier = [focusIdx];
        for (let d = 0; d < depth; d++) {
          const next = [];
          for (const i of frontier) for (const j of all[i].nb) if (!keep.has(j)) (keep.add(j), next.push(j));
          frontier = next;
        }
      } else {
        keep = new Set(all.filter((n) => (orphansCb && orphansCb.checked) || n.deg > 0).map((n) => n.i));
      }
      const prev = byIdx;
      byIdx = new Map();
      nodes = [...keep].map((i) => {
        const old = prev.get(i);
        const n = all[i];
        const node = old || { ...n, x: (Math.random() - 0.5) * 400, y: (Math.random() - 0.5) * 400, vx: 0, vy: 0, fixed: false };
        node.r = 3.5 + Math.sqrt(n.deg) * 1.8 + (i === focusIdx ? 3 : 0);
        byIdx.set(i, node);
        return node;
      });
      if (focusIdx >= 0 && !prev.has(focusIdx)) {
        const f = byIdx.get(focusIdx);
        f.x = 0;
        f.y = 0;
      }
      edges = allEdges.filter(([a, b]) => byIdx.has(a) && byIdx.has(b)).map(([a, b]) => [byIdx.get(a), byIdx.get(b)]);
      const linked = nodes.filter((n) => n.deg > 0).length;
      $('#graph-desc').textContent =
        focusIdx >= 0
          ? `Sekitar "${all[focusIdx].title}": ${nf.format(nodes.length)} catatan · ${nf.format(edges.length)} link`
          : `${nf.format(nodes.length)} catatan · ${nf.format(edges.length)} link` + (orphansCb && !orphansCb.checked ? ` (catatan tanpa link disembunyikan)` : ` · ${nf.format(nodes.length - linked)} tanpa link`);
      renderLegend();
      alpha = 1;
      for (let k = 0; k < 220 && alpha > 0.02; k++) tick();
      fit();
    }

    function renderLegend() {
      const used = [...new Set(nodes.map((n) => n.client || '(utama)'))].sort((a, b) => a.localeCompare(b, 'id'));
      $('#graph-legend').innerHTML = used.map((c) => `<span class="gl-item"><span class="gl-dot" style="background:${colorOf.get(c)}"></span>${esc(c)}</span>`).join('');
    }

    // ---------- Simulasi gaya ----------
    function tick() {
      const n = nodes.length;
      const k = alpha;
      // Tolakan antar node.
      for (let a = 0; a < n; a++) {
        const p = nodes[a];
        for (let b = a + 1; b < n; b++) {
          const q = nodes[b];
          let dx = q.x - p.x;
          let dy = q.y - p.y;
          let d2 = dx * dx + dy * dy;
          if (d2 < 0.01) {
            dx = Math.random() - 0.5;
            dy = Math.random() - 0.5;
            d2 = 0.25;
          }
          if (d2 > 250000) continue;
          const f = (900 * k) / d2;
          const fx = dx * f;
          const fy = dy * f;
          p.vx -= fx;
          p.vy -= fy;
          q.vx += fx;
          q.vy += fy;
        }
      }
      // Tarikan link.
      for (const [p, q] of edges) {
        const dx = q.x - p.x;
        const dy = q.y - p.y;
        const d = Math.sqrt(dx * dx + dy * dy) || 1;
        const f = ((d - 70) / d) * 0.06 * k;
        p.vx += dx * f;
        p.vy += dy * f;
        q.vx -= dx * f;
        q.vy -= dy * f;
      }
      // Gravitasi ke tengah (catatan tanpa link ditarik lebih kuat supaya tidak tercecer).
      for (const p of nodes) {
        const g = (p.deg ? 0.012 : 0.03) * k;
        p.vx -= p.x * g;
        p.vy -= p.y * g;
        if (p.fixed) {
          p.vx = p.vy = 0;
          continue;
        }
        p.vx *= 0.6;
        p.vy *= 0.6;
        p.x += p.vx;
        p.y += p.vy;
      }
      alpha *= 0.985;
    }

    // ---------- Gambar ----------
    const ctx = canvas.getContext('2d');
    let cssW = 0;
    let cssH = 0;
    function resize() {
      const wrap = $('#graph-wrap');
      if (!wrap) return;
      const rect = wrap.getBoundingClientRect();
      cssW = Math.max(200, Math.round(rect.width));
      cssH = Math.max(360, Math.round(window.innerHeight - rect.top - 24));
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
      canvas.style.width = cssW + 'px';
      canvas.style.height = cssH + 'px';
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    function fit() {
      if (!nodes.length || !cssW) return;
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;
      for (const p of nodes) {
        x0 = Math.min(x0, p.x - p.r);
        y0 = Math.min(y0, p.y - p.r);
        x1 = Math.max(x1, p.x + p.r);
        y1 = Math.max(y1, p.y + p.r);
      }
      const pad = 60;
      const s = Math.min((cssW - pad * 2) / Math.max(1, x1 - x0), (cssH - pad * 2) / Math.max(1, y1 - y0), 2.2);
      view.scale = Math.max(0.15, s);
      view.tx = cssW / 2 - ((x0 + x1) / 2) * view.scale;
      view.ty = cssH / 2 - ((y0 + y1) / 2) * view.scale;
    }
    const toWorld = (sx, sy) => ({ x: (sx - view.tx) / view.scale, y: (sy - view.ty) / view.scale });

    function draw() {
      const fg = cssColor('--foreground');
      const muted = cssColor('--muted-foreground', 0.9);
      const edgeCol = cssColor('--muted-foreground', 0.28);
      const edgeHi = cssColor('--foreground', 0.75);
      const bg = cssColor('--background');
      ctx.save();
      ctx.clearRect(0, 0, cssW, cssH);
      ctx.translate(view.tx, view.ty);
      ctx.scale(view.scale, view.scale);
      const active = hover || (focusIdx >= 0 ? byIdx.get(focusIdx) : null);
      const hoverSet = hover ? new Set([hover.i, ...hover.nb]) : null;
      const dimmed = (p) => (hoverSet && !hoverSet.has(p.i)) || (query && !matches.has(p.i));

      ctx.lineWidth = 1 / view.scale;
      for (const [p, q] of edges) {
        const hi = hover && (p === hover || q === hover);
        ctx.strokeStyle = hi ? edgeHi : edgeCol;
        ctx.globalAlpha = hoverSet && !hi ? 0.25 : 1;
        ctx.lineWidth = (hi ? 1.6 : 1) / view.scale;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(q.x, q.y);
        ctx.stroke();
      }
      for (const p of nodes) {
        ctx.globalAlpha = dimmed(p) ? 0.18 : 1;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fillStyle = colorOf.get(p.client || '(utama)');
        ctx.fill();
        if (p.i === focusIdx || (query && matches.has(p.i)) || p === hover) {
          ctx.lineWidth = 2 / view.scale;
          ctx.strokeStyle = fg;
          ctx.stroke();
        }
      }
      // Label: saat zoom cukup besar, atau untuk node aktif dan tetangganya.
      const showAll = labelsCb.checked && view.scale >= 0.9;
      ctx.font = `${12 / view.scale}px ui-sans-serif, system-ui, "Segoe UI", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      for (const p of nodes) {
        const near = active && (p === active || active.nb.has(p.i));
        const hit = query && matches.has(p.i);
        if (!(showAll || near || hit || (labelsCb.checked && p.deg >= 6 && view.scale >= 0.5))) continue;
        if (dimmed(p) && !near) continue;
        const t = p.title.length > 40 ? p.title.slice(0, 39) + '…' : p.title;
        ctx.globalAlpha = 1;
        ctx.lineWidth = 3 / view.scale;
        ctx.strokeStyle = bg;
        ctx.strokeText(t, p.x, p.y + p.r + 3 / view.scale);
        ctx.fillStyle = near || hit ? fg : muted;
        ctx.fillText(t, p.x, p.y + p.r + 3 / view.scale);
      }
      ctx.restore();
    }

    let raf = 0;
    function loop() {
      raf = 0;
      if (!canvas.isConnected) return cleanup();
      if (alpha > 0.005 || drag) tick();
      draw();
      if (alpha > 0.005 || drag) raf = requestAnimationFrame(loop);
    }
    const kick = (a) => {
      if (a !== undefined) alpha = Math.max(alpha, a);
      if (!raf) raf = requestAnimationFrame(loop);
    };

    // ---------- Interaksi ----------
    const tip = $('#graph-tip');
    function nodeAt(sx, sy) {
      const w = toWorld(sx, sy);
      let best = null;
      let bestD = Infinity;
      for (const p of nodes) {
        const d = Math.hypot(p.x - w.x, p.y - w.y);
        const hitR = Math.max(p.r, 7 / view.scale);
        if (d <= hitR && d < bestD) {
          best = p;
          bestD = d;
        }
      }
      return best;
    }
    const pos = (e) => {
      const r = canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    function showTip(p, s) {
      if (!p) {
        tip.hidden = true;
        return;
      }
      tip.innerHTML = `<strong>${esc(p.title)}</strong><span>${esc(p.path)}</span><span>${nf.format(p.deg)} link</span>`;
      tip.hidden = false;
      const x = Math.min(s.x + 14, cssW - tip.offsetWidth - 8);
      const y = Math.min(s.y + 14, cssH - tip.offsetHeight - 8);
      tip.style.left = Math.max(8, x) + 'px';
      tip.style.top = Math.max(8, y) + 'px';
    }

    canvas.addEventListener('pointerdown', (e) => {
      const s = pos(e);
      const p = nodeAt(s.x, s.y);
      canvas.setPointerCapture(e.pointerId);
      drag = p ? { node: p, start: s, moved: false } : { pan: true, start: s, tx: view.tx, ty: view.ty, moved: false };
      if (p) p.fixed = true;
    });
    canvas.addEventListener('pointermove', (e) => {
      const s = pos(e);
      if (drag) {
        if (Math.hypot(s.x - drag.start.x, s.y - drag.start.y) > 3) drag.moved = true;
        if (drag.node && drag.moved) {
          const w = toWorld(s.x, s.y);
          drag.node.x = w.x;
          drag.node.y = w.y;
          kick(0.3);
        } else if (drag.pan) {
          view.tx = drag.tx + (s.x - drag.start.x);
          view.ty = drag.ty + (s.y - drag.start.y);
          kick();
        }
        showTip(null);
        return;
      }
      const p = nodeAt(s.x, s.y);
      if (p !== hover) {
        hover = p;
        canvas.style.cursor = p ? 'pointer' : 'grab';
        kick();
      }
      showTip(p, s);
    });
    const endDrag = (e) => {
      if (!drag) return;
      const d = drag;
      drag = null;
      if (d.node) {
        d.node.fixed = false;
        if (!d.moved && e.type === 'pointerup') {
          location.hash = hashFor(d.node.path);
          return;
        }
      }
      kick();
    };
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);
    canvas.addEventListener('pointerleave', () => {
      if (!drag && hover) {
        hover = null;
        showTip(null);
        kick();
      }
    });
    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const s = pos(e);
        const w = toWorld(s.x, s.y);
        const f = Math.exp(-e.deltaY * 0.0015);
        view.scale = Math.max(0.1, Math.min(6, view.scale * f));
        view.tx = s.x - w.x * view.scale;
        view.ty = s.y - w.y * view.scale;
        kick();
      },
      { passive: false },
    );

    const qInput = $('#graph-q');
    qInput.addEventListener('input', () => {
      query = qInput.value.trim().toLowerCase();
      const terms = query.split(/\s+/).filter(Boolean);
      matches = new Set(nodes.filter((n) => terms.every((t) => (n.title + ' ' + n.path).toLowerCase().includes(t))).map((n) => n.i));
      kick();
    });
    qInput.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || !matches.size) return;
      const p = byIdx.get([...matches][0]);
      if (!p) return;
      view.scale = Math.max(view.scale, 1.4);
      view.tx = cssW / 2 - p.x * view.scale;
      view.ty = cssH / 2 - p.y * view.scale;
      hover = p;
      kick();
    });
    $('#graph-fit').addEventListener('click', () => {
      fit();
      kick();
    });
    labelsCb.addEventListener('change', () => {
      prefs.labels = labelsCb.checked;
      savePrefs(prefs);
      kick();
    });
    if (orphansCb)
      orphansCb.addEventListener('change', () => {
        prefs.orphans = orphansCb.checked;
        savePrefs(prefs);
        pickSubset();
        kick(0.3);
      });
    if (depthSel)
      depthSel.addEventListener('change', () => {
        prefs.depth = +depthSel.value;
        savePrefs(prefs);
        pickSubset();
        kick(0.3);
      });

    let resizeTimer = 0;
    const onResize = () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        if (!canvas.isConnected) return cleanup();
        resize();
        kick();
      }, 120);
    };
    window.addEventListener('resize', onResize);
    function cleanup() {
      window.removeEventListener('resize', onResize);
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    }

    resize();
    pickSubset();
    kick(0.4);
  };
})();

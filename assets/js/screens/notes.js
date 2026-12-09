/* ============================================================
   notes.js — master/detail, [[backlinks]], @MM:SS jumps, note->card
   ============================================================ */

import { QUEUE } from '../data.js';
import { html, raw, icon, pagehead, btn, empty, on, qs } from '../ui.js';
import { toast, dialog } from '../chrome.js';
import { getNotes, saveNotes, getRevisionState, saveRevisionState, openVideoPlayer, extractCardsFromText } from '../store.js';
import { exportVaultZip } from '../modules/vault/vault-client.js';

const state = { sel: null, q: '', graph: false, kind: 'all', viewMode: 'read' };

function parseTimestampSec(ts) {
  const parts = ts.replace(/^@/, '').split(':').map(Number);
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return 0;
}

/* Minimal inline markdown + [[backlinks]] + @MM:SS timestamps */
function mdInline(s) {
  return String(s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/`(.+?)`/g, '<code>$1</code>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>')
    .replace(/\[\[([^\]]+)\]\]/g, (_, title) =>
      `<a href="#/notes" data-jump-note="${title}" style="color:var(--accent);text-decoration:underline">${title}</a>`)
    .replace(/@(\d{1,2}:\d{2}(?::\d{2})?)/g, (_, ts) => {
      const sec = parseTimestampSec(ts);
      return `<button type="button" class="pill pill-info" data-ts="${sec}" style="cursor:pointer;border:0">@${ts}</button>`;
    });
}

function listHTML() {
  const notes = getNotes();
  if (state.sel === null && notes.length) state.sel = notes[0].id;
  const items = notes.filter((n) => {
    if (state.kind === 'lessons' && !n.relPath && !(n.tags || []).includes('lesson')) return false;
    if (state.kind === 'daily' && !(n.tags || []).includes('daily') && !/^Daily\b/i.test(n.title || '')) return false;
    if (!state.q) return true;
    const hay = `${n.title} ${n.excerpt} ${n.tags.join(' ')}`.toLowerCase();
    return hay.includes(state.q.toLowerCase());
  });
  if (!items.length) {
    return String(html`
      <div style="padding:var(--s5) 0">
        <p style="font-size:var(--t-sm);color:var(--muted)">No notes match “${state.q}”.</p>
      </div>
    `);
  }
  return items.map((n) => html`
    <div class="note-item${n.id === state.sel ? ' sel' : ''}" data-note="${n.id}" role="button" tabindex="0">
      <h4>${n.title}</h4>
      <p>${n.excerpt}</p>
      <div class="tags">${n.tags.map((t) => html`<i>${t}</i>`)}</div>
      <div class="when">${n.when} · ${n.track}</div>
    </div>
  `).join('');
}

function findBacklinks(note) {
  const notes = getNotes();
  const needle = `[[${note.title.toLowerCase()}]]`;
  return notes.filter((other) => {
    if (other.id === note.id) return false;
    const text = (other.body || []).map((b) => (typeof b === 'string' ? b : b.callout || b.quote || '')).join(' ').toLowerCase();
    return text.includes(needle);
  });
}

function noteText(n) {
  return (n.body || []).map((b) => (typeof b === 'string' ? b : b.callout || b.quote || b.h || '')).join('\n\n');
}

function bodyHTML(n) {
  if (!n) {
    return String(empty('note', 'No note selected', 'Pick a note on the left, or start a new one.'));
  }
  const blocks = (n.body || []).map((b) => {
    if (typeof b === 'string') return `<p>${mdInline(b)}</p>`;
    if (b.h) return `<h3>${b.h}</h3>`;
    if (b.quote) return `<blockquote>${b.quote}</blockquote>`;
    if (b.callout) return `<div class="callout">${mdInline(b.callout)}</div>`;
    return '';
  }).join('');

  const backlinks = findBacklinks(n);
  const linkedVid = n.relPath ? QUEUE.find((v) => v.relPath === n.relPath) : null;
  const rawBody = noteText(n);

  return String(html`
    <div class="hd">
      <div class="meta">
        <span>${n.track}</span><span>·</span><span>${n.when}</span>
        <span>·</span><span>${n.tags.map((t) => `#${t}`).join(' ')}</span>
        ${linkedVid ? html`<span>·</span><span style="color:var(--accent)">Video: ${linkedVid.t}</span>` : ''}
      </div>
      <h2>${n.title}</h2>
      <div class="acts" style="flex-wrap:wrap">
        <div class="seg" role="group" aria-label="Editor mode">
          <button type="button" data-vmode="write" aria-pressed="${String(state.viewMode === 'write')}">Write</button>
          <button type="button" data-vmode="split" aria-pressed="${String(state.viewMode === 'split')}">Split</button>
          <button type="button" data-vmode="read" aria-pressed="${String(state.viewMode === 'read')}">Read</button>
        </div>
        ${btn('Recall card', { rank: 'ghost', sm: true, icon: 'cards', data: `data-to-card="${n.id}"` })}
        ${btn('Delete', { rank: 'quiet', sm: true, icon: 'trash', data: `data-del-note="${n.id}"` })}
      </div>
    </div>
    ${state.viewMode === 'write' ? html`
      <div class="formrow" style="margin-top:var(--s3)">
        <textarea id="noteInlineEdit" rows="16" style="width:100%;font-family:var(--f-mono);font-size:var(--t-sm);line-height:1.6">${rawBody}</textarea>
      </div>
    ` : state.viewMode === 'split' ? html`
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:var(--s4);margin-top:var(--s3)">
        <textarea id="noteInlineEdit" rows="16" style="width:100%;font-family:var(--f-mono);font-size:var(--t-sm);line-height:1.6">${rawBody}</textarea>
        <div class="prose" id="noteSplitPreview">${raw(blocks)}</div>
      </div>
    ` : html`
      <div class="prose">
        ${raw(blocks)}
        ${backlinks.length ? html`
          <div style="margin-top:var(--s6);padding-top:var(--s4);border-top:1px solid var(--hair)">
            <div style="font-size:var(--t-xs);color:var(--muted);text-transform:uppercase;letter-spacing:var(--tr-label);margin-bottom:var(--s2)">Linked from</div>
            <div style="display:flex;flex-wrap:wrap;gap:var(--s2)">
              ${backlinks.map((b) => html`
                <button class="btn btn-ghost btn-sm" type="button" data-note="${b.id}">${b.title}</button>
              `)}
            </div>
          </div>
        ` : ''}
      </div>
    `}
  `);
}

function buildGraphData() {
  const notes = getNotes();
  const nodes = notes.map((n, i) => {
    const angle = (i / Math.max(notes.length, 1)) * Math.PI * 2;
    const rad = 110 + (i % 3) * 45;
    return {
      id: n.id,
      title: n.title,
      track: n.track || '',
      x: Math.cos(angle) * rad,
      y: Math.sin(angle) * rad,
      vx: 0,
      vy: 0,
      deg: 0,
    };
  });

  const edges = [];
  const edgeSet = new Set();
  for (let i = 0; i < notes.length; i++) {
    const a = notes[i];
    const txt = (a.body || []).map((b) => (typeof b === 'string' ? b : b.callout || b.quote || '')).join(' ').toLowerCase();
    for (let j = i + 1; j < notes.length; j++) {
      const b = notes[j];
      const txtB = (b.body || []).map((x) => (typeof x === 'string' ? x : x.callout || x.quote || '')).join(' ').toLowerCase();
      const explicit = txt.includes(`[[${b.title.toLowerCase()}]]`) || txtB.includes(`[[${a.title.toLowerCase()}]]`);
      const sameTag = (a.tags || []).some((t) => t !== 'syllabus' && (b.tags || []).includes(t));
      const sameTrack = a.track && b.track && a.track.split(' · ')[0] === b.track.split(' · ')[0] && Math.abs(i - j) <= 2;
      if (explicit || sameTag || sameTrack) {
        const key = `${i}-${j}`;
        if (!edgeSet.has(key)) {
          edgeSet.add(key);
          edges.push({ a: i, b: j, strong: explicit });
          nodes[i].deg += 1;
          nodes[j].deg += 1;
        }
      }
    }
  }
  return { nodes, edges };
}

let graphAnimId = null;

function graphHTML() {
  const { nodes, edges } = buildGraphData();
  return String(html`
    <div class="hd">
      <div class="meta"><span>Knowledge graph</span><span>·</span><span>${nodes.length} notes · ${edges.length} links</span></div>
      <div style="display:flex;align-items:center;justify-content:space-between;gap:var(--s3);flex-wrap:wrap">
        <h2>Note graph</h2>
        <div style="display:flex;align-items:center;gap:var(--s2)">
          <div class="field" style="height:28px;width:160px">
            <input type="search" id="gSearch" placeholder="Highlight node…" aria-label="Filter graph nodes" style="font-size:var(--t-xs)">
          </div>
          <div class="seg" role="group" aria-label="Graph zoom">
            <button type="button" id="gZoomOut" aria-label="Zoom out">−</button>
            <button type="button" id="gZoomReset">Fit</button>
            <button type="button" id="gZoomIn" aria-label="Zoom in">+</button>
          </div>
        </div>
      </div>
      <div style="display:flex;align-items:center;gap:var(--s4);margin-top:6px;font-size:var(--t-xs);color:var(--muted)">
        <span style="display:inline-flex;align-items:center;gap:5px"><i style="width:8px;height:8px;border-radius:50%;background:var(--pos);display:inline-block"></i>ML</span>
        <span style="display:inline-flex;align-items:center;gap:5px"><i style="width:8px;height:8px;border-radius:50%;background:var(--info);display:inline-block"></i>DA</span>
        <span style="display:inline-flex;align-items:center;gap:5px"><i style="width:8px;height:8px;border-radius:50%;background:var(--accent);display:inline-block"></i>Selected</span>
        <span style="margin-left:auto" id="gHoverInfo">Drag nodes · scroll to zoom · click to open</span>
      </div>
    </div>
    <canvas id="notesGraphCanvas" style="width:100%;height:460px;display:block;border:1px solid var(--hair);border-radius:var(--r-sm);background:var(--surface);cursor:grab"></canvas>
  `);
}

function mountObsidianGraph(canvas, onOpenNote) {
  if (!canvas) return;
  if (graphAnimId) cancelAnimationFrame(graphAnimId);

  const { nodes, edges } = buildGraphData();
  const ctx = canvas.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  const W = canvas.clientWidth || 680;
  const H = canvas.clientHeight || 460;
  canvas.width = W * dpr;
  canvas.height = H * dpr;

  const cam = { x: W / 2, y: H / 2, zoom: 1 };
  let hoverIdx = -1;
  let dragIdx = -1;
  let panning = false;
  let moved = 0;
  let lastPtr = { x: 0, y: 0 };
  let filterQ = '';
  let energy = 1.0;

  const css = getComputedStyle(document.documentElement);
  const colAccent = css.getPropertyValue('--accent').trim() || '#C2410C';
  const colPos = css.getPropertyValue('--pos').trim() || '#4A6B52';
  const colInfo = css.getPropertyValue('--info').trim() || '#5A6B7B';
  const colInk = css.getPropertyValue('--ink').trim() || '#17181A';
  const colMuted = css.getPropertyValue('--muted').trim() || '#5C5D5F';
  const colHair = css.getPropertyValue('--hair-strong').trim() || '#D2CDC1';
  const colPaper = css.getPropertyValue('--paper').trim() || '#F6F4EF';
  const colSurf = css.getPropertyValue('--surface').trim() || '#FBFAF7';
  const hoverInfo = qs('#gHoverInfo');

  function nodeColor(n, isSel, isHover) {
    if (isSel || isHover) return colAccent;
    if ((n.track || '').startsWith('DA')) return colInfo;
    return colPos;
  }

  function screenToWorld(sx, sy) {
    return { x: (sx - cam.x) / cam.zoom, y: (sy - cam.y) / cam.zoom };
  }

  function findNodeAt(sx, sy) {
    const w = screenToWorld(sx, sy);
    for (let i = nodes.length - 1; i >= 0; i--) {
      const r = 7 + Math.min(nodes[i].deg, 6) * 0.9;
      const dx = w.x - nodes[i].x;
      const dy = w.y - nodes[i].y;
      if (dx * dx + dy * dy <= (r + 6) * (r + 6)) return i;
    }
    return -1;
  }

  function neighborsOf(idx) {
    const s = new Set([idx]);
    for (const e of edges) {
      if (e.a === idx) s.add(e.b);
      if (e.b === idx) s.add(e.a);
    }
    return s;
  }

  function stepPhysics() {
    if (energy < 0.01 && dragIdx < 0) return;
    energy = dragIdx >= 0 ? 0.6 : Math.max(0.008, energy * 0.985);
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const dx = nodes[j].x - nodes[i].x;
        const dy = nodes[j].y - nodes[i].y;
        const d2 = dx * dx + dy * dy + 1;
        if (d2 > 95000) continue;
        const f = (1600 / d2) * Math.min(1, energy + 0.25);
        const dist = Math.sqrt(d2);
        const fx = (dx / dist) * f;
        const fy = (dy / dist) * f;
        nodes[i].vx -= fx; nodes[i].vy -= fy;
        nodes[j].vx += fx; nodes[j].vy += fy;
      }
    }
    for (const e of edges) {
      const a = nodes[e.a], b = nodes[e.b];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.sqrt(dx * dx + dy * dy) || 1;
      const target = e.strong ? 78 : 112;
      const k = e.strong ? 0.045 : 0.018;
      const f = (dist - target) * k;
      const fx = (dx / dist) * f;
      const fy = (dy / dist) * f;
      a.vx += fx; a.vy += fy;
      b.vx -= fx; b.vy -= fy;
    }
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (i === dragIdx) { n.vx = 0; n.vy = 0; continue; }
      n.vx = (n.vx - n.x * 0.006) * 0.82;
      n.vy = (n.vy - n.y * 0.006) * 0.82;
      n.x += n.vx;
      n.y += n.vy;
    }
  }

  function drawPillLabel(text, x, y, bold, isActive) {
    const fs = (isActive ? 11.5 : 10.5) / Math.sqrt(cam.zoom);
    ctx.font = `${bold ? 600 : 450} ${fs}px Inter, sans-serif`;
    const padX = 5 / Math.sqrt(cam.zoom);
    const padY = 2.5 / Math.sqrt(cam.zoom);
    const w = ctx.measureText(text).width + padX * 2;
    const h = fs + padY * 2;
    ctx.fillStyle = colPaper;
    ctx.globalAlpha = isActive ? 0.96 : 0.84;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x - w / 2, y - padY, w, h, 4 / Math.sqrt(cam.zoom));
    else ctx.rect(x - w / 2, y - padY, w, h);
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.fillStyle = isActive ? colInk : colMuted;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(text, x, y);
  }

  function draw() {
    stepPhysics();
    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, W, H);
    ctx.translate(cam.x, cam.y);
    ctx.scale(cam.zoom, cam.zoom);

    const activeSet = hoverIdx >= 0 ? neighborsOf(hoverIdx) : null;

    for (const e of edges) {
      const a = nodes[e.a], b = nodes[e.b];
      const isHi = hoverIdx >= 0 && (e.a === hoverIdx || e.b === hoverIdx);
      const matchFilter = !filterQ || a.title.toLowerCase().includes(filterQ) || b.title.toLowerCase().includes(filterQ);
      ctx.globalAlpha = !matchFilter ? 0.07 : hoverIdx >= 0 ? (isHi ? 0.92 : 0.1) : (e.strong ? 0.6 : 0.28);
      ctx.strokeStyle = isHi ? colAccent : colHair;
      ctx.lineWidth = (isHi ? 1.8 : e.strong ? 1.3 : 0.9) / cam.zoom;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }

    const labelsToDraw = [];
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      const isSel = n.id === state.sel;
      const isHover = i === hoverIdx;
      const isNeighbor = activeSet ? activeSet.has(i) : true;
      const matches = !filterQ || n.title.toLowerCase().includes(filterQ);
      const r = (5.5 + Math.min(n.deg, 6) * 0.85) / Math.sqrt(cam.zoom);
      const fill = nodeColor(n, isSel, isHover);

      ctx.globalAlpha = !matches ? 0.14 : (isNeighbor ? 1 : 0.18);

      if (isSel || isHover) {
        ctx.beginPath();
        ctx.arc(n.x, n.y, r + 5 / Math.sqrt(cam.zoom), 0, Math.PI * 2);
        ctx.fillStyle = fill;
        ctx.globalAlpha = 0.22;
        ctx.fill();
        ctx.globalAlpha = 1;
      }

      ctx.fillStyle = fill;
      ctx.strokeStyle = colSurf;
      ctx.lineWidth = 1.8 / cam.zoom;
      ctx.beginPath();
      ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      if (isHover || isSel || (activeSet && isNeighbor) || (filterQ && matches) || cam.zoom >= 1.2) {
        const label = n.title.length > 28 ? n.title.slice(0, 27) + '…' : n.title;
        labelsToDraw.push({ label, x: n.x, y: n.y + r + 4 / Math.sqrt(cam.zoom), bold: isHover || isSel, active: isHover || isSel });
      }
    }

    for (const lb of labelsToDraw) {
      drawPillLabel(lb.label, lb.x, lb.y, lb.bold, lb.active);
    }

    ctx.restore();
    if (document.body.contains(canvas)) {
      graphAnimId = requestAnimationFrame(draw);
    }
  }

  function fitGraph() {
    if (!nodes.length) return;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const n of nodes) {
      minX = Math.min(minX, n.x); maxX = Math.max(maxX, n.x);
      minY = Math.min(minY, n.y); maxY = Math.max(maxY, n.y);
    }
    const gw = Math.max(80, maxX - minX + 90);
    const gh = Math.max(80, maxY - minY + 90);
    cam.zoom = Math.max(0.45, Math.min(1.6, Math.min(W / gw, H / gh)));
    cam.x = W / 2 - ((minX + maxX) / 2) * cam.zoom;
    cam.y = H / 2 - ((minY + maxY) / 2) * cam.zoom;
  }

  canvas.addEventListener('pointerdown', (e) => {
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
    moved = 0;
    lastPtr = { x: sx, y: sy };
    const hit = findNodeAt(sx, sy);
    if (hit >= 0) { dragIdx = hit; canvas.style.cursor = 'grabbing'; }
    else { panning = true; canvas.style.cursor = 'grabbing'; }
    canvas.setPointerCapture(e.pointerId);
  });

  canvas.addEventListener('pointermove', (e) => {
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
    const dx = sx - lastPtr.x, dy = sy - lastPtr.y;
    moved += Math.hypot(dx, dy);
    lastPtr = { x: sx, y: sy };

    if (dragIdx >= 0) {
      const w = screenToWorld(sx, sy);
      nodes[dragIdx].x = w.x;
      nodes[dragIdx].y = w.y;
    } else if (panning) {
      cam.x += dx;
      cam.y += dy;
    } else {
      hoverIdx = findNodeAt(sx, sy);
      canvas.style.cursor = hoverIdx >= 0 ? 'pointer' : 'grab';
      if (hoverInfo) {
        hoverInfo.textContent = hoverIdx >= 0
          ? `${nodes[hoverIdx].title} · ${nodes[hoverIdx].deg} links`
          : 'Drag nodes · scroll to zoom · click to open';
      }
    }
  });

  canvas.addEventListener('pointerup', (e) => {
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
    if (dragIdx >= 0 && moved < 5) {
      onOpenNote(nodes[dragIdx].id);
    }
    dragIdx = -1;
    panning = false;
    canvas.style.cursor = findNodeAt(sx, sy) >= 0 ? 'pointer' : 'grab';
  });

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    const nextZoom = Math.max(0.4, Math.min(2.8, cam.zoom * factor));
    cam.x = sx - (sx - cam.x) * (nextZoom / cam.zoom);
    cam.y = sy - (sy - cam.y) * (nextZoom / cam.zoom);
    cam.zoom = nextZoom;
  }, { passive: false });

  const zin = qs('#gZoomIn');
  const zout = qs('#gZoomOut');
  const zrst = qs('#gZoomReset');
  const gSearch = qs('#gSearch');
  if (zin) zin.addEventListener('click', () => { cam.zoom = Math.min(2.8, cam.zoom * 1.2); });
  if (zout) zout.addEventListener('click', () => { cam.zoom = Math.max(0.4, cam.zoom * 0.82); });
  if (zrst) zrst.addEventListener('click', fitGraph);
  if (gSearch) gSearch.addEventListener('input', () => { filterQ = gSearch.value.trim().toLowerCase(); });

  graphAnimId = requestAnimationFrame(draw);
}

export function render(root) {
  root.innerHTML = String(html`
    <div class="page">
      ${pagehead(
        'Notes',
        'Active-recall notes with [[backlinks]], @MM:SS video jumps, and 1-click card export.',
        html`
          ${btn('Today', { rank: 'ghost', icon: 'calendar', data: 'data-today-note' })}
          ${btn('Export .zip', { rank: 'ghost', icon: 'download', data: 'data-export-notes' })}
          ${btn('Graph', { rank: 'ghost', icon: 'tree', data: 'data-toggle-graph' })}
          ${btn('New note', { rank: 'primary', icon: 'plus', data: 'data-new' })}
        `
      )}

      <div class="notes-layout">
        <div class="notes-list">
          <div class="seg" role="group" aria-label="Filter notes" style="margin-bottom:var(--s2);width:100%">
            <button type="button" data-nkind="all" aria-pressed="${String(state.kind === 'all')}">All</button>
            <button type="button" data-nkind="lessons" aria-pressed="${String(state.kind === 'lessons')}">Lessons</button>
            <button type="button" data-nkind="daily" aria-pressed="${String(state.kind === 'daily')}">Daily</button>
          </div>
          <div class="searchbar">
            <div class="field" style="width:100%">
              ${icon('search', 13)}
              <input type="search" id="nSearch" placeholder="Search title, body or tag…" aria-label="Search notes">
            </div>
          </div>
          <div id="noteList">${raw(listHTML())}</div>
        </div>
        <div class="note-read" id="noteRead">${raw(bodyHTML(getNotes().find((n) => n.id === state.sel)))}</div>
      </div>
    </div>
  `);

  const list = qs('#noteList');
  const read = qs('#noteRead');

  function paint() {
    const notes = getNotes();
    list.innerHTML = listHTML();
    read.innerHTML = state.graph ? graphHTML() : bodyHTML(notes.find((n) => n.id === state.sel));
    if (state.graph) {
      mountObsidianGraph(qs('#notesGraphCanvas'), (id) => {
        state.sel = id;
        state.graph = false;
        paint();
      });
    }
  }

  on(root, 'click', '[data-nkind]', (e, b) => {
    state.kind = b.dataset.nkind;
    root.querySelectorAll('[data-nkind]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    list.innerHTML = listHTML();
  });

  on(root, 'click', '[data-vmode]', (e, b) => {
    state.viewMode = b.dataset.vmode;
    paint();
  });

  on(root, 'click', '[data-today-note]', () => {
    const today = new Date().toISOString().slice(0, 10);
    const title = `Daily · ${today}`;
    const notes = getNotes();
    let existing = notes.find((n) => n.title === title);
    if (!existing) {
      existing = {
        id: Date.now(),
        title,
        tags: ['daily'],
        when: today,
        track: 'Daily',
        excerpt: `Study log for ${today}`,
        body: [`# ${title}`, 'What did you study today?'],
      };
      notes.unshift(existing);
      saveNotes();
    }
    state.sel = existing.id;
    state.graph = false;
    state.viewMode = 'write';
    paint();
  });

  on(root, 'click', '[data-export-notes]', async () => {
    await exportVaultZip();
    toast('Notes exported as .zip', 'Export');
  });

  on(root, 'click', '[data-toggle-graph]', () => {
    state.graph = !state.graph;
    paint();
  });

  on(root, 'click', '[data-note]', (e, el) => {
    state.sel = Number(el.dataset.note);
    state.graph = false;
    paint();
  });

  on(root, 'click', '[data-jump-note]', (e, el) => {
    e.preventDefault();
    const targetTitle = (el.dataset.jumpNote || '').toLowerCase();
    const match = getNotes().find((n) => n.title.toLowerCase() === targetTitle);
    if (!match) return toast(`Note "<b>${el.dataset.jumpNote}</b>" not found`, 'Notes');
    state.sel = match.id;
    paint();
  });

  on(root, 'click', '[data-ts]', (e, el) => {
    const sec = Number(el.dataset.ts || 0);
    const curNote = getNotes().find((n) => n.id === state.sel);
    const vid = (curNote?.relPath && QUEUE.find((v) => v.relPath === curNote.relPath))
      || (curNote?.track?.startsWith('DA') && QUEUE.find((v) => v.track === 'DA'))
      || QUEUE[0];
    if (!vid) return toast('No video linked to this note', 'Notes');
    openVideoPlayer(vid, { seekSec: sec });
  });

  on(root, 'click', '[data-to-card]', (e, el) => {
    const n = getNotes().find((x) => String(x.id) === el.dataset.toCard);
    if (!n) return;
    const textLines = (n.body || []).filter((b) => typeof b === 'string');
    const rawBody = textLines[0] || n.excerpt || n.title;
    const hasCloze = /\{\{.+?\}\}/.test(rawBody);
    const question = hasCloze ? rawBody : `${n.title}: {{${rawBody.slice(0, 120)}}}`;

    const rev = getRevisionState();
    rev.cards.push({
      id: Date.now(),
      bucket: 'new',
      type: 'Cloze',
      source: `Notes · ${n.title}`,
      question,
      explain: `From note: ${n.title}`,
    });
    saveRevisionState();
    toast(`Created Cloze card from <b>${n.title}</b>`, 'Revision');
  });

  let tmr = null;
  root.addEventListener('input', (e) => {
    if (e.target.id === 'noteInlineEdit') {
      const n = getNotes().find((x) => x.id === state.sel);
      if (n) {
        const lines = e.target.value.split(/\n+/).filter(Boolean);
        n.body = lines;
        n.excerpt = (lines[0] || '').slice(0, 120);
        saveNotes();
        const prev = qs('#noteSplitPreview');
        if (prev) prev.innerHTML = lines.map((l) => `<p>${mdInline(l)}</p>`).join('');
      }
      return;
    }
    if (e.target.id !== 'nSearch') return;
    clearTimeout(tmr);
    tmr = setTimeout(() => { state.q = e.target.value.trim(); list.innerHTML = listHTML(); }, 120);
  });

  on(root, 'click', '[data-new]', () => {
    dialog({
      title: 'New note',
      sub: 'Use [[Note Title]] for backlinks, @MM:SS for video jumps, and {{term}} for Cloze.',
      body: String(html`
        <div class="formrow">
          <label for="ntitle">Title</label>
          <input id="ntitle" placeholder="What did you learn?" autofocus>
        </div>
        <div class="formrow">
          <label for="nvid">Link video (optional, for @MM:SS jumps)</label>
          <select id="nvid">
            <option value="">— No linked video —</option>
            ${html`${QUEUE.slice(0, 120).map((v) => html`<option value="${v.relPath}">[${v.track}] ${v.n} · ${v.t}</option>`)}`}
          </select>
        </div>
        <div class="formrow">
          <label for="nbody">Note</label>
          <textarea id="nbody" placeholder="Write in your own words. Example: At @12:30 we saw {{L1 regularisation}} zeroes weights. See [[Window functions: the frame is the whole point]]."></textarea>
        </div>
        <div class="formrow">
          <label for="ntags">Tags</label>
          <input id="ntags" placeholder="sql, patterns">
        </div>
      `),
      confirm: 'Save note',
      onConfirm: (s) => {
        const title = qs('#ntitle', s).value.trim() || 'Untitled note';
        const body = qs('#nbody', s).value.trim() || '—';
        const relPath = qs('#nvid', s).value || '';
        const tags = qs('#ntags', s).value.split(',').map((t) => t.trim()).filter(Boolean);
        const notes = getNotes();
        notes.unshift({
          id: Date.now(),
          title,
          tags: tags.length ? tags : ['untagged'],
          when: 'Just now',
          track: relPath ? (QUEUE.find((v) => v.relPath === relPath)?.track || 'Linked') : 'Study note',
          relPath: relPath || undefined,
          excerpt: body.slice(0, 120),
          body: body.split(/\n+/).filter(Boolean),
        });
        saveNotes();
        const extracted = extractCardsFromText(body, `Notes · ${title}`);
        state.sel = notes[0].id;
        state.graph = false;
        paint();
        toast(`Saved <b>${title}</b>${extracted ? ` + ${extracted} card` : ''}`, 'Notes');
      },
    });
  });

  on(root, 'click', '[data-del-note]', (e, b) => {
    const notes = getNotes();
    const id = Number(b.dataset.delNote);
    const idx = notes.findIndex((n) => n.id === id);
    if (idx === -1) return;
    notes.splice(idx, 1);
    saveNotes();
    state.sel = notes[0] ? notes[0].id : null;
    paint();
    toast('Deleted note', 'Notes');
  });
}

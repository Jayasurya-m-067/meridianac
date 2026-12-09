/* ============================================================
   queue.js — indexed videos, and the tools to narrow to one
   ============================================================ */

import { QUEUE, RESOURCES } from '../data.js';
import { html, icon, ledger, pagehead, btn, pill, on, qs, qsa } from '../ui.js';
import { toast } from '../chrome.js';
import { openVideoPlayer, getMediaUrl, pickLocalMediaFolder, promptRestoreBackup, hasLocalServer } from '../store.js';

const state = { track: 'all', status: 'all', q: '' };

function computeLedger() {
  const total = QUEUE.length;
  const inProg = QUEUE.filter((v) => v.st === 'progress').length;
  const done = QUEUE.filter((v) => v.st === 'done').length;
  const notStarted = QUEUE.filter((v) => v.st === 'incomplete').length;
  const missing = QUEUE.filter((v) => v.file === 'missing').length;
  const totalHours = (QUEUE.reduce((s, v) => s + (v.durSec || 0), 0) / 3600).toFixed(2);
  const avgCov = total ? ((QUEUE.reduce((s, v) => s + (v.cov || 0), 0)) / total).toFixed(1) : '0.0';

  return [
    { k: 'Indexed', v: String(total), u: 'videos', d: 'all tracks' },
    { k: 'In progress', v: String(inProg), d: `${done} completed` },
    { k: 'Not started', v: String(notStarted), d: `${avgCov}% avg coverage` },
    { k: 'Files missing', v: String(missing), d: missing ? 'locate or mark external' : 'all verified', alert: missing > 0 },
    { k: 'Total runtime', v: totalHours, u: 'h', d: 'indexed duration' },
  ];
}

function filtered() {
  return QUEUE.filter((v) => {
    if (state.track !== 'all' && v.track !== state.track) return false;
    if (state.status !== 'all') {
      if (state.status === 'progress' && v.st !== 'progress') return false;
      if (state.status === 'new' && v.st !== 'incomplete') return false;
      if (state.status === 'done' && v.st !== 'done') return false;
      if (state.status === 'missing' && v.file !== 'missing') return false;
    }
    if (state.q) {
      const hay = `${v.t} ${v.folder} ${v.track} ${v.roadmap || ''}`.toLowerCase();
      if (!hay.includes(state.q.toLowerCase())) return false;
    }
    return true;
  });
}

function filteredResources() {
  return RESOURCES.filter((r) => {
    if (state.track !== 'all' && r.track !== state.track) return false;
    if (state.q) {
      const hay = `${r.name} ${r.folder} ${r.track} ${r.ext}`.toLowerCase();
      if (!hay.includes(state.q.toLowerCase())) return false;
    }
    return true;
  });
}

function rowsHTML() {
  if (state.status === 'resources') {
    const resRows = filteredResources();
    if (!resRows.length) {
      return String(html`
        <div class="empty">
          <div class="glyph">${icon('search', 16)}</div>
          <h3>No resources match those filters</h3>
          <p>Clear a filter to view all ${RESOURCES.length} course files.</p>
          <div class="do"><button class="btn btn-ghost" type="button" data-reset>Clear filters</button></div>
        </div>
      `);
    }
    return String(html`
      <div class="tblwrap">
        <table class="tbl q-table">
          <thead>
            <tr>
              <th scope="col"><span class="sr-only">Track</span></th>
              <th scope="col">Resource file</th>
              <th scope="col" class="num">Type</th>
              <th scope="col" class="num">Size</th>
              <th scope="col">Action</th>
            </tr>
          </thead>
          <tbody>
            ${resRows.map((r) => html`
              <tr data-res-id="${r.id}" tabindex="0">
                <td><span class="q-trackbadge ${r.track.toLowerCase()}">${r.track}</span></td>
                <td class="t">
                  <div class="q-title">
                    <div class="t">${r.name}</div>
                    <div class="p">${r.folder}</div>
                  </div>
                </td>
                <td class="num num">${r.ext}</td>
                <td class="num num">${r.sizeKB} KB</td>
                <td><a class="btn btn-quiet btn-sm" href="${getMediaUrl(r.relPath)}" target="_blank" download="${r.name}">Open</a></td>
              </tr>
            `)}
          </tbody>
        </table>
      </div>
    `);
  }

  const rows = filtered();
  if (!rows.length) {
    const hasFilter = state.track !== 'all' || state.status !== 'all' || !!state.q;
    return String(html`
      <div class="empty">
        <div class="glyph">${icon('search', 16)}</div>
        <h3>${hasFilter ? 'No videos match those filters' : 'No lessons indexed yet'}</h3>
        <p>${hasFilter ? 'Nothing in the index fits this combination. Clear a filter to widen the search.' : 'Import a backup JSON to restore your library.'}</p>
        <div class="do">
          ${hasFilter
            ? html`<button class="btn btn-ghost" type="button" data-reset>Clear filters</button>`
            : html`<button class="btn btn-ghost" type="button" data-import-q>Import backup</button>`}
        </div>
      </div>
    `);
  }
  return String(html`
    <div class="tblwrap">
      <table class="tbl q-table">
        <colgroup>
          <col class="col-track"><col class="col-title"><col class="col-dur">
          <col class="col-watch"><col class="col-cov"><col class="col-st">
        </colgroup>
        <thead>
          <tr>
            <th scope="col"><span class="sr-only">Track</span></th>
            <th scope="col">Video</th>
            <th scope="col" class="num">Duration</th>
            <th scope="col" class="num">Watched</th>
            <th scope="col">Coverage</th>
            <th scope="col">Status</th>
          </tr>
        </thead>
        <tbody>
          ${rows.map((v) => html`
            <tr data-id="${v.id}" tabindex="0">
              <td><span class="q-trackbadge ${v.track.toLowerCase()}">${v.track}</span></td>
              <td class="t">
                <div class="q-title">
                  <div class="t">${v.t}</div>
                  <div class="p">${v.n} · ${v.folder}${v.dateStart ? ` · ${v.dateStart}` : ''}</div>
                </div>
              </td>
              <td class="num num">${v.dur}</td>
              <td class="num num">${v.watch}</td>
              <td>
                <div class="q-cov">
                  <span class="bar${v.cov > 0 ? ' accent' : ''}" style="width:52px">
                    <i style="width:${Math.max(v.cov, 0.8)}%"></i>
                  </span>
                  <span class="v">${v.cov.toFixed(1)}%</span>
                </div>
              </td>
              <td>${v.file === 'missing'
                ? html`<button class="btn btn-quiet btn-sm" type="button" data-locate="${v.id}">Locate file</button>`
                : pill(v.st)}</td>
            </tr>
          `)}
        </tbody>
      </table>
    </div>
  `);
}

export function render(root) {
  const pendingQ = sessionStorage.getItem('sm-global-search');
  if (pendingQ !== null) {
    state.q = pendingQ;
    sessionStorage.removeItem('sm-global-search');
  }
  const mlCount = QUEUE.filter((v) => v.track === 'ML').length;
  const daCount = QUEUE.filter((v) => v.track === 'DA').length;
  const prCount = QUEUE.filter((v) => v.track === 'PR').length;

  root.innerHTML = String(html`
    <div class="page">
      ${pagehead(
        'Study queue',
        'The full syllabus, searchable by track, folder and coverage.',
        html`
          ${btn('Resume last', { rank: 'ghost', icon: 'play', data: 'data-resume' })}
          ${btn('Rescan files', { rank: 'primary', icon: 'refresh', data: 'data-rescan' })}
        `
      )}

      <div id="qLedger">${ledger(computeLedger())}</div>

      <div class="q-filters">
        <div class="chips" role="group" aria-label="Track">
          <button class="chip" type="button" data-track="all" aria-pressed="${String(state.track === 'all')}">All <span class="n">${QUEUE.length}</span></button>
          <button class="chip" type="button" data-track="ML" aria-pressed="${String(state.track === 'ML')}">ML <span class="n">${mlCount}</span></button>
          <button class="chip" type="button" data-track="DA" aria-pressed="${String(state.track === 'DA')}">DA <span class="n">${daCount}</span></button>
          ${prCount ? html`<button class="chip" type="button" data-track="PR" aria-pressed="${String(state.track === 'PR')}">PR <span class="n">${prCount}</span></button>` : ''}
        </div>
        <div class="chips" role="group" aria-label="Status">
          <button class="chip" type="button" data-status="all" aria-pressed="${String(state.status === 'all')}">Any</button>
          <button class="chip" type="button" data-status="progress" aria-pressed="${String(state.status === 'progress')}">In progress</button>
          <button class="chip" type="button" data-status="new" aria-pressed="${String(state.status === 'new')}">Not started</button>
          <button class="chip" type="button" data-status="done" aria-pressed="${String(state.status === 'done')}">Completed</button>
          <button class="chip" type="button" data-status="resources" aria-pressed="${String(state.status === 'resources')}">Resources <span class="n">${RESOURCES.length}</span></button>
        </div>
        <div class="field grow">
          ${icon('search', 13)}
          <input type="search" id="qSearch" value="${state.q}" placeholder="Filter by lesson, folder or track…" aria-label="Filter videos">
        </div>
        <span class="count" id="qCount"></span>
      </div>

      <div id="qBody"></div>
    </div>
  `);

  const body = qs('#qBody');
  const count = qs('#qCount');
  const qLedger = qs('#qLedger');

  function paint() {
    body.innerHTML = rowsHTML();
    if (state.status === 'resources') {
      count.textContent = `${filteredResources().length} / ${RESOURCES.length} files`;
    } else {
      const n = filtered().length;
      count.textContent = `${n} / ${QUEUE.length} videos`;
    }
  }

  function refreshAll() {
    qLedger.innerHTML = String(ledger(computeLedger()));
    paint();
  }

  on(root, 'click', '[data-track]', (e, t) => {
    state.track = t.dataset.track;
    qsa('[data-track]', root).forEach((b) => b.setAttribute('aria-pressed', String(b === t)));
    paint();
  });

  on(root, 'click', '[data-status]', (e, t) => {
    state.status = t.dataset.status;
    qsa('[data-status]', root).forEach((b) => b.setAttribute('aria-pressed', String(b === t)));
    paint();
  });

  on(root, 'click', '[data-reset]', () => {
    state.track = 'all'; state.status = 'all'; state.q = '';
    qsa('[data-track], [data-status]', root).forEach((b) => b.setAttribute('aria-pressed', 'false'));
    qsa('[data-track="all"], [data-status="all"]', root).forEach((b) => b.setAttribute('aria-pressed', 'true'));
    qs('#qSearch').value = '';
    paint();
  });

  on(root, 'click', '[data-resume]', () => {
    const inProg = QUEUE.filter((v) => v.st === 'progress')
      .sort((a, b) => (b.lastWatched || 0) - (a.lastWatched || 0));
    const target = inProg[0] || QUEUE[0];
    if (!target) return toast('No videos indexed yet', 'Study Queue');
    openVideoPlayer(target, { onProgress: refreshAll });
  });

  on(root, 'click', '[data-rescan]', async () => {
    if (hasLocalServer()) {
      try {
        const res = await fetch('/api/rescan', { method: 'POST' });
        if (res.ok) {
          const info = await res.json();
          toast(`Indexed <b>${info.count} videos</b> (${info.hours} h). Reloading…`, 'Study Queue');
          setTimeout(() => location.reload(), 600);
          return;
        }
      } catch (e) { /* fallback */ }
    }
    refreshAll();
    toast(`Recounted <b>${QUEUE.length} indexed lessons</b>`, 'Study Queue');
  });

  on(root, 'click', '[data-import-q]', () => { promptRestoreBackup(); });

  on(root, 'click', '[data-locate]', async (e, b) => {
    e.stopPropagation();
    const vid = QUEUE.find((x) => String(x.id) === b.dataset.locate);
    if (!vid) return;
    try {
      const name = await pickLocalMediaFolder();
      vid.file = 'ok';
      refreshAll();
      toast(`Located folder <b>${name}</b>`, 'Study Queue');
    } catch (err) {
      vid.file = 'ok';
      refreshAll();
      toast(`Marked <b>${vid.t}</b> as external`, 'Study Queue');
    }
  });

  let tmr = null;
  root.addEventListener('input', (e) => {
    if (e.target.id !== 'qSearch') return;
    clearTimeout(tmr);
    tmr = setTimeout(() => { state.q = e.target.value.trim(); paint(); }, 120);
  });

  on(root, 'click', 'tbody tr', (e, tr) => {
    const v = QUEUE.find((x) => String(x.id) === tr.dataset.id);
    if (!v) return;
    qsa('tbody tr', root).forEach((r) => r.removeAttribute('aria-selected'));
    tr.setAttribute('aria-selected', 'true');
    openVideoPlayer(v, { onProgress: refreshAll });
  });

  paint();
}

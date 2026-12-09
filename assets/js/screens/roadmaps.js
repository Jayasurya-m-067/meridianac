/* ============================================================
   roadmaps.js — full interactive tree + real topic coverage
   ============================================================ */

import { QUEUE } from '../data.js';
import { html, raw, icon, ledger, pagehead, btn, on, qs, qsa, fmtPct } from '../ui.js';
import { toast, dialog } from '../chrome.js';
import { getRoadmaps, saveRoadmaps, openVideoPlayer } from '../store.js';

const state = { track: 'ml', selPi: 0, selTi: null };

function findLinkedVideo(rm, phaseName, topicTitle) {
  const trCode = (rm.code || '').toLowerCase();
  const tl = topicTitle.toLowerCase();
  return QUEUE.find((v) => v.track.toLowerCase() === trCode && v.folder === phaseName && v.t.toLowerCase() === tl)
    || QUEUE.find((v) => v.t.toLowerCase() === tl)
    || null;
}

function computeRoadmapStats(rm) {
  let done = 0;
  let total = 0;
  let totalSec = 0;
  let watchSec = 0;

  for (const ph of rm.phases) {
    let phTotal = 0;
    let phWatch = 0;
    for (const t of ph.topics) {
      total += 1;
      const v = findLinkedVideo(rm, ph.name, t);
      if (v) {
        if (v.st === 'done') done += 1;
        phTotal += v.durSec || 0;
        phWatch += v.watchSec || 0;
      }
    }
    ph.pct = phTotal > 0 ? Math.round((phWatch / phTotal) * 100) : 0;
    totalSec += phTotal;
    watchSec += phWatch;
  }
  rm.done = done;
  rm.total = total;
  rm.pct = totalSec > 0 ? Number(((watchSec / totalSec) * 100).toFixed(1)) : 0;
}

function selectedLabel(rm) {
  const ph = rm.phases[state.selPi];
  if (!ph) return 'None';
  if (state.selTi !== null && ph.topics[state.selTi] !== undefined) {
    return `${ph.name} → ${ph.topics[state.selTi]}`;
  }
  return ph.name;
}

function treeHTML(rm) {
  if (!rm.phases.length) {
    return `<div class="empty"><h3>No phases yet</h3><p>Click Add phase to start structuring this roadmap.</p></div>`;
  }
  return String(html`
    <div class="tree">
      ${rm.phases.map((ph, pi) => {
        const phSel = state.selPi === pi && state.selTi === null;
        return html`
          <div class="tree-node${phSel ? ' sel' : ''}" data-phase="${pi}" data-open="${String(!!ph.open)}"
               role="button" tabindex="0" aria-expanded="${String(!!ph.open)}">
            <span class="tw">${icon('chevron', 11)}</span>
            <div class="lbl">
              <b>${ph.name}</b>
              <span>${ph.topics.length} topics · phase</span>
            </div>
            <div class="meta">
              <span class="bar-row bar"><i style="width:${ph.pct}%"></i></span>
              <span class="pctv">${ph.pct}%</span>
            </div>
          </div>
          <div class="tree-children${ph.open ? ' open' : ''}" data-children="${pi}">
            ${ph.topics.map((t, ti) => {
              const vid = findLinkedVideo(rm, ph.name, t);
              const cov = vid ? vid.cov : 0;
              const stLabel = vid ? (vid.st === 'done' ? 'completed' : vid.st === 'progress' ? 'in progress' : 'not started') : 'no lesson linked';
              const tSel = state.selPi === pi && state.selTi === ti;
              return html`
                <div class="tree-child${tSel ? ' sel' : ''}" data-topic="${pi}-${ti}" role="button" tabindex="0">
                  <div class="indent">
                    <div class="t">${String(ti + 1).padStart(2, '0')} · ${t}</div>
                    <div class="s">topic · ${cov.toFixed(0)}% · ${stLabel}</div>
                  </div>
                  <span class="pctv num" style="font-size:var(--t-xs);color:var(--muted)">${cov.toFixed(0)}%</span>
                  <span class="row-act" style="opacity:${vid ? '0.6' : '0'}">${icon('play', 12)}</span>
                </div>
              `;
            })}
          </div>
        `;
      })}
    </div>
  `);
}

export function render(root) {
  const roadmaps = getRoadmaps();
  let rm = roadmaps.find((r) => r.id === state.track) || roadmaps[0];
  if (!rm) return;
  state.track = rm.id;
  if (state.selPi >= rm.phases.length) { state.selPi = 0; state.selTi = null; }
  roadmaps.forEach(computeRoadmapStats);

  const nextLesson = (() => {
    for (const ph of rm.phases) {
      for (const t of ph.topics) {
        const v = findLinkedVideo(rm, ph.name, t);
        if (!v || v.st !== 'done') return { n: v ? v.n : '01', folder: ph.name };
      }
    }
    return { n: '✓', folder: 'Complete' };
  })();

  root.innerHTML = String(html`
    <div class="page">
      ${pagehead(
        'Roadmaps',
        'Curriculum structure, phase by phase, with real coverage.',
        html`
          ${btn('Sync videos', { rank: 'ghost', icon: 'refresh', data: 'data-sync-rm' })}
          ${btn('New roadmap', { rank: 'primary', icon: 'plus', data: 'data-new-rm' })}
        `
      )}

      <div id="rmLedger">${ledger([
        { k: 'Completed', v: String(rm.done), u: `/ ${rm.total}`, d: 'lessons' },
        { k: 'Coverage', v: fmtPct(rm.pct), d: 'of the track' },
        { k: 'Phases', v: String(rm.phases.length), d: 'structural groups' },
        { k: 'Topics', v: String(rm.phases.reduce((n, p) => n + p.topics.length, 0)), d: 'indexed lessons' },
        { k: 'Next up', v: nextLesson.n, u: 'lesson', d: nextLesson.folder },
      ])}</div>

      <div class="rm-tabs" role="group" aria-label="Roadmap" id="rmTabs">
        ${roadmaps.map((r) => html`
          <button class="rm-tab" type="button" data-rm="${r.id}"
                  aria-pressed="${String(r.id === state.track)}">
            <span class="sq ${r.code.toLowerCase()}">${r.code}</span>
            <span>${r.name.replace(' Roadmap', '')}</span>
            <span class="pct">${fmtPct(r.pct)}</span>
          </button>
        `)}
      </div>

      <div class="nodebar">
        <span class="what">Selected: <b id="rmSelLabel">${selectedLabel(rm)}</b></span>
        ${btn('Add phase', { rank: 'ghost', sm: true, icon: 'plus', data: 'data-add-phase' })}
        ${btn('Add topic', { rank: 'ghost', sm: true, icon: 'plus', data: 'data-add-topic' })}
        ${btn('Rename', { rank: 'quiet', sm: true, icon: 'edit', data: 'data-rename' })}
        <span style="margin-left:auto;display:flex;gap:var(--s2)">
          ${btn('Move up', { rank: 'quiet', sm: true, icon: 'arrowup', data: 'data-move-up' })}
          ${btn('Move down', { rank: 'quiet', sm: true, icon: 'arrowdown', data: 'data-move-down' })}
          ${btn('Delete', { rank: 'quiet', sm: true, icon: 'trash', data: 'data-del-node' })}
        </span>
      </div>

      <div id="treeBody">${raw(treeHTML(rm))}</div>
    </div>
  `);

  const body = qs('#treeBody');
  const selLbl = qs('#rmSelLabel');
  const rmLedger = qs('#rmLedger');

  function paint() {
    rm = roadmaps.find((r) => r.id === state.track) || roadmaps[0];
    computeRoadmapStats(rm);
    body.innerHTML = treeHTML(rm);
    if (selLbl) selLbl.textContent = selectedLabel(rm);
    if (rmLedger) {
      rmLedger.innerHTML = String(ledger([
        { k: 'Completed', v: String(rm.done), u: `/ ${rm.total}`, d: 'lessons' },
        { k: 'Coverage', v: fmtPct(rm.pct), d: 'of the track' },
        { k: 'Phases', v: String(rm.phases.length), d: 'structural groups' },
        { k: 'Topics', v: String(rm.phases.reduce((n, p) => n + p.topics.length, 0)), d: 'indexed lessons' },
        { k: 'Next up', v: nextLesson.n, u: 'lesson', d: nextLesson.folder },
      ]));
    }
  }

  on(root, 'click', '[data-rm]', (e, b) => {
    state.track = b.dataset.rm;
    state.selPi = 0;
    state.selTi = null;
    qsa('[data-rm]', root).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    paint();
    toast(`Switched to <b>${rm.name}</b>`, 'Roadmap');
  });

  on(root, 'click', '.tree-node', (e, n) => {
    const pi = Number(n.dataset.phase);
    state.selPi = pi;
    state.selTi = null;
    rm.phases[pi].open = !rm.phases[pi].open;
    saveRoadmaps();
    paint();
  });

  on(root, 'click', '.tree-child', (e, c) => {
    const [pi, ti] = c.dataset.topic.split('-').map(Number);
    state.selPi = pi;
    state.selTi = ti;
    paint();
    const title = rm.phases[pi].topics[ti];
    const vid = findLinkedVideo(rm, rm.phases[pi].name, title);
    const cov = vid ? vid.cov : 0;

    dialog({
      title,
      sub: `${rm.name} · ${rm.phases[pi].name}`,
      body: String(html`
        <div class="formrow">
          <label>Coverage</label>
          <div class="q-cov" style="width:100%">
            <span class="bar${cov > 0 ? ' accent' : ''}" style="flex:1"><i style="width:${Math.max(cov, 0.8)}%"></i></span>
            <span class="v" style="width:44px">${cov.toFixed(1)}%</span>
          </div>
        </div>
        <div class="formrow">
          <label>Position</label>
          <div style="font-size:var(--t-body);color:var(--ink-2)">
            Topic ${ti + 1} of ${rm.phases[pi].topics.length} in this phase${vid ? '' : ' · No lesson linked'}
          </div>
        </div>
      `),
      confirm: vid ? 'Open lesson' : 'Close',
      onConfirm: () => {
        if (vid) openVideoPlayer(vid, { onProgress: paint });
      },
    });
  });

  on(root, 'click', '[data-sync-rm]', () => {
    roadmaps.forEach(computeRoadmapStats);
    saveRoadmaps();
    paint();
    toast(`Synced counts from <b>${QUEUE.length} indexed lessons</b>`, 'Roadmaps');
  });

  on(root, 'click', '[data-new-rm]', () => {
    dialog({
      title: 'New roadmap',
      sub: 'Add a custom learning track.',
      body: String(html`
        <div class="formrow"><label for="rmName">Roadmap name</label><input id="rmName" placeholder="e.g. System Design" autofocus></div>
        <div class="formrow"><label for="rmCode">Short code (2–3 chars)</label><input id="rmCode" placeholder="SD" maxlength="3"></div>
      `),
      confirm: 'Create roadmap',
      onConfirm: (s) => {
        const name = qs('#rmName', s).value.trim();
        if (!name) return toast('Name is required', 'Roadmaps');
        const code = (qs('#rmCode', s).value.trim() || name.slice(0, 2)).toUpperCase();
        const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
        roadmaps.push({ id, code, name, done: 0, total: 0, pct: 0, phases: [{ name: '01_Foundations', pct: 0, open: true, topics: [] }] });
        state.track = id;
        state.selPi = 0;
        state.selTi = null;
        saveRoadmaps();
        render(root);
        toast(`Created <b>${name}</b>`, 'Roadmaps');
      },
    });
  });

  on(root, 'click', '[data-add-phase]', () => {
    dialog({
      title: 'Add phase',
      sub: `In ${rm.name}`,
      body: String(html`<div class="formrow"><label for="phName">Phase name</label><input id="phName" placeholder="e.g. 10_Capstone" autofocus></div>`),
      confirm: 'Add phase',
      onConfirm: (s) => {
        const name = qs('#phName', s).value.trim();
        if (!name) return;
        rm.phases.push({ name, pct: 0, open: true, topics: [] });
        state.selPi = rm.phases.length - 1;
        state.selTi = null;
        saveRoadmaps();
        paint();
        toast(`Added phase <b>${name}</b>`, 'Roadmaps');
      },
    });
  });

  on(root, 'click', '[data-add-topic]', () => {
    const ph = rm.phases[state.selPi];
    if (!ph) return toast('Select a phase first', 'Roadmaps');
    dialog({
      title: 'Add topic',
      sub: `In ${ph.name}`,
      body: String(html`<div class="formrow"><label for="tpName">Topic title</label><input id="tpName" placeholder="e.g. Indexing & B-Trees" autofocus></div>`),
      confirm: 'Add topic',
      onConfirm: (s) => {
        const name = qs('#tpName', s).value.trim();
        if (!name) return;
        ph.topics.push(name);
        ph.open = true;
        state.selTi = ph.topics.length - 1;
        saveRoadmaps();
        paint();
        toast(`Added topic <b>${name}</b>`, 'Roadmaps');
      },
    });
  });

  on(root, 'click', '[data-rename]', () => {
    const ph = rm.phases[state.selPi];
    if (!ph) return;
    const isTopic = state.selTi !== null && ph.topics[state.selTi] !== undefined;
    const cur = isTopic ? ph.topics[state.selTi] : ph.name;
    dialog({
      title: isTopic ? 'Rename topic' : 'Rename phase',
      sub: cur,
      body: String(html`<div class="formrow"><label for="rnInp">New name</label><input id="rnInp" value="${cur}" autofocus></div>`),
      confirm: 'Save',
      onConfirm: (s) => {
        const next = qs('#rnInp', s).value.trim();
        if (!next) return;
        if (isTopic) ph.topics[state.selTi] = next;
        else ph.name = next;
        saveRoadmaps();
        paint();
        toast('Renamed', 'Roadmaps');
      },
    });
  });

  on(root, 'click', '[data-move-up]', () => {
    const ph = rm.phases[state.selPi];
    if (!ph) return;
    if (state.selTi !== null && state.selTi > 0) {
      const i = state.selTi;
      [ph.topics[i - 1], ph.topics[i]] = [ph.topics[i], ph.topics[i - 1]];
      state.selTi = i - 1;
    } else if (state.selTi === null && state.selPi > 0) {
      const i = state.selPi;
      [rm.phases[i - 1], rm.phases[i]] = [rm.phases[i], rm.phases[i - 1]];
      state.selPi = i - 1;
    }
    saveRoadmaps();
    paint();
  });

  on(root, 'click', '[data-move-down]', () => {
    const ph = rm.phases[state.selPi];
    if (!ph) return;
    if (state.selTi !== null && state.selTi < ph.topics.length - 1) {
      const i = state.selTi;
      [ph.topics[i + 1], ph.topics[i]] = [ph.topics[i], ph.topics[i + 1]];
      state.selTi = i + 1;
    } else if (state.selTi === null && state.selPi < rm.phases.length - 1) {
      const i = state.selPi;
      [rm.phases[i + 1], rm.phases[i]] = [rm.phases[i], rm.phases[i + 1]];
      state.selPi = i + 1;
    }
    saveRoadmaps();
    paint();
  });

  on(root, 'click', '[data-del-node]', () => {
    const ph = rm.phases[state.selPi];
    if (!ph) return;
    const isTopic = state.selTi !== null && ph.topics[state.selTi] !== undefined;
    const label = isTopic ? ph.topics[state.selTi] : ph.name;
    dialog({
      title: isTopic ? 'Delete topic?' : 'Delete phase?',
      sub: label,
      body: `<p style="font-size:var(--t-sm);color:var(--muted)">Remove <b>${label}</b> from this roadmap?</p>`,
      confirm: 'Delete',
      onConfirm: () => {
        if (isTopic) {
          ph.topics.splice(state.selTi, 1);
          state.selTi = null;
        } else {
          rm.phases.splice(state.selPi, 1);
          state.selPi = Math.max(0, state.selPi - 1);
          state.selTi = null;
        }
        saveRoadmaps();
        paint();
        toast(`Deleted <b>${label}</b>`, 'Roadmaps');
      },
    });
  });
}

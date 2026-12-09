/* ============================================================
   ask.js — ask-my-notes with citations.

   The only AI surface in the app. No general chat: every answer is
   grounded in the vault, and every claim carries a receipt that
   opens the exact lesson at the exact second.

   When the server has no key, or retrieval finds nothing, the screen
   says so plainly instead of guessing.
   ============================================================ */

import { html, raw, icon, pagehead, btn, empty, on, qs, qsa } from '../../ui.js';
import { toast, dialog } from '../../chrome.js';
import { QUEUE } from '../../data.js';
import { openVideoPlayer } from '../../store.js';
import { renderMarkdown } from '../vault/markdown.js';
import { listNotes, readNote, saveNote, currentMode, detectMode } from '../vault/vault-client.js';

const state = {
  q: '',
  busy: false,
  result: null,
  chat: [],           // [{ role: 'user'|'assistant', text, result?, error?, errorHint? }]
  error: null,
  status: null,
  mode: 'ask',        // ask | cards | guide
  lessons: [],
  picked: new Set(),
  cards: null,
  guide: null,
};

let _mermaidPromise = null;
function loadMermaid() {
  if (!_mermaidPromise) {
    _mermaidPromise = import('https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.esm.min.mjs')
      .then((m) => m.default || m)
      .catch(() => null);
  }
  return _mermaidPromise;
}

async function renderMermaidBlocks(container) {
  const blocks = qsa('pre.md-pre[data-lang="mermaid"]', container);
  if (!blocks.length) return;
  const mermaid = await loadMermaid();
  if (!mermaid) return;
  const dark = document.documentElement.dataset.theme === 'dark';
  mermaid.initialize({ startOnLoad: false, theme: dark ? 'dark' : 'neutral', securityLevel: 'strict' });
  for (let i = 0; i < blocks.length; i++) {
    const pre = blocks[i];
    const code = pre.textContent.trim();
    if (!code) continue;
    try {
      const id = `ask-mmd-${Date.now()}-${i}`;
      const { svg } = await mermaid.render(id, code);
      const wrap = document.createElement('div');
      wrap.className = 'ask-diagram';
      wrap.innerHTML = svg;
      pre.replaceWith(wrap);
    } catch (e) {
      /* keep readable code fallback if diagram syntax fails */
    }
  }
}

function slugify(s) {
  return String(s || '').toLowerCase().replace(/\.md$/i, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

async function openCitation(path, sec, label) {
  const cleanName = path.split('/').pop().replace(/\.md$/i, '');
  let note = null;
  try { note = await readNote(path); } catch (e) { /* ignore */ }

  const candidates = [cleanName, note && note.title, label].filter(Boolean).map(slugify);
  const vid = QUEUE.find((v) => {
    const vSlug = slugify(v.title || v.name || '');
    const fSlug = slugify((v.file || v.relPath || '').split(/[\\/]/).pop());
    return candidates.some((c) => c && (vSlug === c || fSlug === c || vSlug.includes(c) || c.includes(vSlug)));
  });

  if (vid) {
    openVideoPlayer(vid, { seekSec: sec || 0 });
    const mm = String(Math.floor((sec || 0) / 60)).padStart(2, '0');
    const ss = String((sec || 0) % 60).padStart(2, '0');
    toast(`Opened ${vid.title} at ${mm}:${ss}`, 'Citation');
    return;
  }

  if (note && note.body) {
    dialog({
      title: note.title || cleanName,
      sub: path,
      body: `<div class="prose" style="max-height:60vh;overflow:auto">${renderMarkdown(note.body)}</div>`,
      confirm: 'Close',
    });
    return;
  }

  toast(`Could not locate ${cleanName}`, 'Citation');
}

const SUGGESTIONS = [
  'What is the difference between a CTE and a subquery?',
  'How does XLOOKUP differ from VLOOKUP?',
  'What did I learn about window function frames?',
  'Where did I note the pivot table settings that matter?',
];

/* ---------------- citation chip ---------------- */

function citeChip(c, i) {
  const label = c.kind === 'lesson' ? `${c.lesson} · ${c.start}` : c.lesson;
  return html`
    <button type="button" class="cite" data-cite="${c.path}" data-sec="${c.start_sec}"
            title="${c.text.slice(0, 220)}">
      <span class="n">${i + 1}</span>
      <span class="l">${label}</span>
    </button>
  `;
}

/* ---------------- answer ---------------- */

function renderTurnResult(turn) {
  if (turn.error) {
    return String(html`
      <div class="ask-note neg">
        <b>${turn.error}</b>
        ${turn.errorHint ? html`<p>${turn.errorHint}</p>` : ''}
      </div>
    `);
  }
  const r = turn.result;
  if (!r) return '';

  if (!r.found) {
    return String(html`
      <div class="ask-note">
        <div class="an-h">${icon('search', 14)}<b>Not in your material</b></div>
        <p>${r.reason || 'No passage in your lessons or notes answers that.'}</p>
        ${r.sources && r.sources.length ? html`
          <div class="an-sub">Closest passages, for reference only — not used as an answer:</div>
          <div class="cite-row">
            ${r.sources.slice(0, 4).map((c, i) => citeChip(c, i))}
          </div>
        ` : ''}
      </div>
    `);
  }

  return String(html`
    <div class="ask-answer">
      <div class="aa-body prose">${raw(renderMarkdown(r.answer))}</div>
      ${r.citations && r.citations.length ? html`
        <div class="aa-cites">
          <div class="ac-h">Sources <span>${r.citations.length}</span></div>
          <div class="cite-row">${r.citations.map((c, i) => citeChip(c, i))}</div>
        </div>
      ` : html`
        ${r.sources && r.sources.length ? html`
          <div class="aa-cites">
            <div class="ac-h">Related in your material <span>${r.sources.length}</span></div>
            <div class="cite-row">${r.sources.slice(0, 3).map((c, i) => citeChip(c, i))}</div>
          </div>
        ` : ''}
      `}
      ${r.dropped && r.dropped.length ? html`
        <p class="aa-drop">${r.dropped.length} citation${r.dropped.length > 1 ? 's' : ''} removed — the model referenced a source that does not exist.</p>
      ` : ''}
    </div>
  `);
}

function answerHTML() {
  if (state.chat.length) {
    return String(html`
      <div class="ask-chat">
        ${state.chat.map((t) => t.role === 'user'
          ? html`<div class="ask-turn-q"><span class="tq-tag">You</span><span>${t.text}</span></div>`
          : html`<div class="ask-turn-a">${raw(renderTurnResult(t))}</div>`)}
      </div>
    `);
  }
  if (state.error) {
    return renderTurnResult({ error: state.error, errorHint: state.errorHint });
  }
  if (state.result) {
    return renderTurnResult({ result: state.result });
  }
  return '';
}

/* ---------------- flashcards ---------------- */

function cardsHTML() {
  if (!state.cards) return '';
  if (!state.cards.ok) {
    return String(html`<div class="ask-note neg"><b>${state.cards.error}</b>
      ${state.cards.hint ? html`<p>${state.cards.hint}</p>` : ''}</div>`);
  }
  return String(html`
    <div class="fc-head">
      <div>
        <b>${state.cards.cards.length} cards</b>
        <span class="muted">from ${state.cards.lesson}</span>
      </div>
      <button class="btn btn-primary btn-sm" type="button" data-save-cards>
        ${icon('cards', 12)}<span>Add to Revision</span>
      </button>
    </div>
    <div class="fc-list">
      ${state.cards.cards.map((c, i) => html`
        <div class="fc">
          <div class="fc-q"><span class="fc-n">${i + 1}</span>${c.q}</div>
          <div class="fc-a">${c.a}</div>
          <div class="fc-m">
            ${c.ts_valid
              ? html`<button type="button" class="md-ts" data-cite="${c.path}" data-sec="0">@${c.ts}</button>`
              : html`<span class="fc-bad">no timestamp</span>`}
          </div>
        </div>
      `)}
    </div>
  `);
}

/* ---------------- guide ---------------- */

function guideHTML() {
  if (!state.guide) return '';
  if (!state.guide.ok) {
    return String(html`<div class="ask-note neg"><b>${state.guide.error}</b></div>`);
  }
  return String(html`
    <div class="guide-head">
      <div><b>${state.guide.title}</b>
        <span class="muted">${state.guide.citations.length} citations · ${state.guide.sources.length} lessons</span></div>
      <button class="btn btn-ghost btn-sm" type="button" data-save-guide>
        ${icon('note', 12)}<span>Save as note</span>
      </button>
    </div>
    <div class="prose guide-body">${raw(renderMarkdown(state.guide.markdown))}</div>
    ${state.guide.citations && state.guide.citations.length ? html`
      <div class="aa-cites">
        <div class="ac-h">Sources <span>${state.guide.citations.length}</span></div>
        <div class="cite-row">${state.guide.citations.map((c, i) => citeChip(c, i))}</div>
      </div>
    ` : ''}
  `);
}

/* ---------------- screen ---------------- */

export async function render(root) {
  await detectMode();
  state.lessons = await listNotes('lessons');

  let status = { configured: false, chunks: 0, lessons: state.lessons.length };
  try {
    const res = await fetch('/api/ask/status');
    if (res.ok && (res.headers.get('content-type') || '').includes('json')) {
      status = await res.json();
    }
  } catch (e) { /* static host */ }
  state.status = status;

  const hasTranscripts = state.lessons.some((l) => /^@\d{1,2}:\d{2}/m.test(l.body || ''));

  root.innerHTML = String(html`
    <div class="page">
      ${pagehead(
        'Ask',
        'Answers drawn only from your lessons and notes. Every claim carries a lesson and a timestamp.',
        html`
          <div class="seg" role="group" aria-label="Mode">
            <button type="button" data-mode="ask" aria-pressed="${String(state.mode === 'ask')}">Ask</button>
            <button type="button" data-mode="cards" aria-pressed="${String(state.mode === 'cards')}">Flashcards</button>
            <button type="button" data-mode="guide" aria-pressed="${String(state.mode === 'guide')}">Study guide</button>
          </div>
        `
      )}

      ${!status.configured ? html`
        <div class="ask-note warn">
          <div class="an-h">${icon('gear', 14)}<b>No model key on the server</b></div>
          <p>Retrieval works and will show you the exact passages, but answers need a key.
             Set <code>MERIDIAN_LLM_KEY</code> in the server environment — it is read server-side only
             and never sent to the browser.</p>
        </div>
      ` : ''}

      ${!hasTranscripts ? html`
        <div class="ask-note">
          <div class="an-h">${icon('video', 14)}<b>No timestamped transcripts yet</b></div>
          <p>Citations point at a lesson and a second, so the agent needs transcripts.
             Run <code>python modules/ask/ingest.py --dir transcripts/</code> to add them.</p>
        </div>
      ` : ''}

      <div id="askStage"></div>
    </div>
  `);

  const stage = qs('#askStage');

  function paint() {
    if (state.mode === 'ask') {
      stage.innerHTML = String(html`
        <form class="ask-form" id="askForm">
          <div class="field grow">
            ${icon('search', 14)}
            <input type="search" id="askInput" value="${state.q}"
                   placeholder="Ask about DA, ML, your lessons, or request a diagram…"
                   aria-label="Your question" autocomplete="off">
          </div>
          <button class="btn btn-primary" type="submit" ${state.busy ? raw('disabled') : ''}>
            ${state.busy ? 'Thinking…' : 'Ask'}
          </button>
          ${state.chat.length ? html`
            <button class="btn btn-ghost" type="button" data-clear-chat>New chat</button>
          ` : ''}
        </form>

        ${!state.chat.length && !state.result && !state.busy ? html`
          <div class="ask-suggest">
            <div class="as-h">Try</div>
            ${SUGGESTIONS.map((s) => html`
              <button type="button" class="as-q" data-suggest="${s}">${s}</button>
            `)}
          </div>
        ` : ''}

        ${raw(answerHTML())}

        ${state.busy ? html`
          <div class="ask-busy">
            <span class="dot"></span><span class="dot"></span><span class="dot"></span>
            <em>Thinking and checking your study material…</em>
          </div>
        ` : ''}
      `);
    }

    if (state.mode === 'cards') {
      stage.innerHTML = String(html`
        <div class="pick-head">
          <div>
            <b>Generate flashcards from a lesson</b>
            <p class="muted">Cards are written from the transcript and every timestamp is checked against it.</p>
          </div>
        </div>
        ${state.lessons.length ? html`
          <div class="pick-list">
            ${state.lessons.slice(0, 40).map((l) => html`
              <button type="button" class="pick${state.picked.has(l.path) ? ' on' : ''}" data-pick="${l.path}">
                <span class="pt">${l.title}</span>
                <span class="pm">${/^@\d{1,2}:\d{2}/m.test(l.body || '') ? 'transcript' : 'no transcript'}</span>
              </button>
            `)}
          </div>
          <div class="pick-acts">
            <button class="btn btn-primary" type="button" data-gen-cards ${state.busy ? raw('disabled') : ''}>
              ${state.busy ? 'Writing…' : 'Generate cards'}
            </button>
          </div>
        ` : empty('video', 'No lessons in the vault', 'Run the lesson seeder to create one .md per indexed video.')}
        ${raw(cardsHTML())}
      `);
    }

    if (state.mode === 'guide') {
      stage.innerHTML = String(html`
        <div class="pick-head">
          <div>
            <b>Build a study guide from selected lessons</b>
            <p class="muted">Pick up to 12. The guide cites each lesson it draws from.</p>
          </div>
          <span class="pick-count">${state.picked.size} selected</span>
        </div>
        ${state.lessons.length ? html`
          <div class="pick-list">
            ${state.lessons.slice(0, 60).map((l) => html`
              <button type="button" class="pick${state.picked.has(l.path) ? ' on' : ''}" data-pick="${l.path}">
                <span class="pt">${l.title}</span>
                <span class="pm">${l.tags && l.tags[0] ? l.tags[0] : ''}</span>
              </button>
            `)}
          </div>
          <div class="pick-acts">
            <button class="btn btn-primary" type="button" data-gen-guide ${state.busy ? raw('disabled') : ''}>
              ${state.busy ? 'Writing…' : 'Generate guide'}
            </button>
          </div>
        ` : empty('video', 'No lessons in the vault', 'Run the lesson seeder first.')}
        ${raw(guideHTML())}
      `);
    }

    renderMermaidBlocks(stage);
  }

  async function runAsk(question) {
    const history = state.chat
      .filter((t) => t.role === 'user' || (t.result && t.result.found && t.result.answer))
      .slice(-6)
      .map((t) => ({ role: t.role, content: t.role === 'user' ? t.text : t.result.answer }));

    state.chat.push({ role: 'user', text: question });
    state.q = '';
    state.busy = true;
    state.result = null;
    state.error = null;
    paint();
    try {
      const res = await fetch('/api/ask/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question, history }),
      });
      const ct = res.headers.get('content-type') || '';
      if (!ct.includes('json')) throw new Error('The agent needs the Python server. Static hosting has no model access.');
      const data = await res.json();
      if (!data.ok) {
        state.chat.push({ role: 'assistant', error: data.error || 'The agent could not answer.', errorHint: data.hint || '' });
      } else {
        state.result = data;
        state.chat.push({ role: 'assistant', result: data });
      }
    } catch (err) {
      state.chat.push({ role: 'assistant', error: err.message });
    } finally {
      state.busy = false;
      paint();
      const inp = qs('#askInput');
      if (inp) inp.focus();
    }
  }

  /* ---- events ---- */

  on(root, 'click', '[data-mode]', (e, b) => {
    state.mode = b.dataset.mode;
    state.cards = null;
    state.guide = null;
    qsa('[data-mode]', root).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    paint();
  });

  on(root, 'submit', '#askForm', (e) => {
    e.preventDefault();
    const v = qs('#askInput').value.trim();
    if (v) runAsk(v);
  });

  on(root, 'click', '[data-suggest]', (e, b) => runAsk(b.dataset.suggest));

  on(root, 'click', '[data-clear-chat]', () => {
    state.chat = [];
    state.result = null;
    state.error = null;
    state.q = '';
    paint();
  });

  on(root, 'click', '[data-cite]', (e, b) => {
    const path = b.dataset.cite;
    const sec = Number(b.dataset.sec || 0);
    openCitation(path, sec, b.textContent.trim());
  });

  on(root, 'click', '[data-pick]', (e, b) => {
    const p = b.dataset.pick;
    if (state.picked.has(p)) state.picked.delete(p);
    else {
      if (state.mode === 'cards') state.picked.clear();
      if (state.picked.size >= 12) { toast('12 lessons is the limit for one guide', 'Guide'); return; }
      state.picked.add(p);
    }
    paint();
  });

  on(root, 'click', '[data-gen-cards]', async () => {
    const path = [...state.picked][0];
    if (!path) { toast('Pick a lesson first', 'Flashcards'); return; }
    state.busy = true; paint();
    try {
      const res = await fetch('/api/ask/flashcards', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path, count: 6 }),
      });
      state.cards = await res.json();
    } catch (err) {
      state.cards = { ok: false, error: 'The agent needs the Python server.' };
    } finally {
      state.busy = false; paint();
    }
  });

  on(root, 'click', '[data-save-cards]', async () => {
    if (!state.cards || !state.cards.ok) return;
    const lines = state.cards.cards.map((c) => `- **${c.q}** → ${c.a}${c.ts ? ` (@${c.ts})` : ''}`);
    const title = `Flashcards · ${state.cards.lesson}`;
    await saveNote({
      title,
      body: `# ${title}\n\n${lines.join('\n')}\n\nSource: [[${state.cards.lesson}]]\n`,
      tags: ['flashcards'],
      lesson: state.cards.path,
    });
    toast(`Saved <b>${title}</b> to the vault`, 'Flashcards');
  });

  on(root, 'click', '[data-gen-guide]', async () => {
    if (!state.picked.size) { toast('Pick at least one lesson', 'Guide'); return; }
    state.busy = true; paint();
    try {
      const res = await fetch('/api/ask/guide', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paths: [...state.picked], title: 'Study guide' }),
      });
      state.guide = await res.json();
    } catch (err) {
      state.guide = { ok: false, error: 'The agent needs the Python server.' };
    } finally {
      state.busy = false; paint();
    }
  });

  on(root, 'click', '[data-save-guide]', async () => {
    if (!state.guide || !state.guide.ok) return;
    const title = `Study guide · ${new Date().toISOString().slice(0, 10)}`;
    await saveNote({ title, body: state.guide.markdown, tags: ['guide'] });
    toast(`Saved <b>${title}</b> to the vault`, 'Guide');
  });

  paint();
}

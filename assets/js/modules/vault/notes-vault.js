/* ============================================================
   notes.js (vault edition) — drop-in replacement for
   assets/js/screens/notes.js

   What changed vs. the JSON version:
     · notes are .md files on disk, not objects in study-data.json
     · a real editor (write / preview / split) instead of a dialog
     · backlinks panel computed from the vault, not from a scan
     · [[wikilinks]] navigate between notes and lessons
     · today's daily note is one click away and is the session log
     · Export writes a .zip of real .md files

   Everything else — the ledger, the type, the hairlines — is the
   existing design system, untouched.
   ============================================================ */

import { html, raw, icon, pagehead, btn, empty, on, qs, qsa } from '../../ui.js';
import { toast, dialog } from '../../chrome.js';
import { renderMarkdown, stripMarkdown } from './markdown.js';
import {
  listNotes, readNote, saveNote, deleteNote, ensureDaily, appendDaily,
  exportVaultZip, vaultStats, currentMode, detectMode,
} from './vault-client.js';

const state = {
  kind: 'notes',      // notes | lessons | daily
  sel: null,          // vault-relative path
  q: '',
  view: 'split',      // write | preview | split
  dirty: false,
  note: null,
  backlinks: [],
  outgoing: [],
  stats: null,
};

/* ---------------- list ---------------- */

function listHTML(notes) {
  const q = state.q.toLowerCase();
  const items = notes.filter((n) => {
    if (!q) return true;
    return `${n.title} ${(n.tags || []).join(' ')} ${n.body || ''}`.toLowerCase().includes(q);
  });

  if (!items.length) {
    return String(html`
      <div class="vault-empty">
        <p>${state.q ? `No notes match “${state.q}”.` : 'No notes yet.'}</p>
        ${!state.q ? html`<button class="btn btn-ghost btn-sm" type="button" data-new>Write the first one</button>` : ''}
      </div>
    `);
  }

  return items.map((n) => html`
    <button class="vault-item${n.path === state.sel ? ' sel' : ''}" type="button" data-open="${n.path}">
      <span class="vt">${n.title}</span>
      <span class="vx">${n.excerpt || '—'}</span>
      <span class="vm">
        ${(n.tags || []).slice(0, 3).map((t) => html`<i>${t}</i>`)}
        <em>${n.words || 0}w</em>
      </span>
    </button>
  `).join('');
}

/* ---------------- reader ---------------- */

function readerHTML() {
  const n = state.note;
  if (!n) {
    return String(empty(
      'note',
      'No note open',
      'Notes are plain .md files in vault/notes. Pick one on the left, or start a new one — it lands on disk immediately.',
      html`<button class="btn btn-primary btn-sm" type="button" data-new>New note</button>`
    ));
  }

  const body = renderMarkdown(n.body || '');
  const bl = state.backlinks || [];
  const out = state.outgoing || [];

  return String(html`
    <div class="vault-head">
      <div class="vault-meta">
        <span class="path">${n.path}</span>
        <span>·</span><span>${n.words || 0} words</span>
        ${n.updated ? html`<span>·</span><span>${String(n.updated).slice(0, 10)}</span>` : ''}
        ${(n.tags || []).length ? html`<span>·</span><span>${n.tags.map((t) => `#${t}`).join(' ')}</span>` : ''}
      </div>
      <div class="vault-acts">
        <div class="seg" role="group" aria-label="View mode">
          <button type="button" data-view="write" aria-pressed="${String(state.view === 'write')}">Write</button>
          <button type="button" data-view="split" aria-pressed="${String(state.view === 'split')}">Split</button>
          <button type="button" data-view="preview" aria-pressed="${String(state.view === 'preview')}">Read</button>
        </div>
        ${btn('Delete', { rank: 'quiet', sm: true, icon: 'trash', data: `data-del="${n.path}"` })}
      </div>
    </div>

    <div class="vault-editor view-${state.view}">
      <textarea id="vaultBody" class="vault-src" spellcheck="true"
                aria-label="Note body, Markdown">${n.body || ''}</textarea>
      <div class="vault-preview prose" id="vaultPreview">${raw(body)}</div>
    </div>

    <div class="vault-foot">
      <div class="vault-links">
        <div class="lk-h">Links out <span>${out.length}</span></div>
        ${out.length ? html`
          <div class="lk-list">
            ${out.map((l) => html`
              <button type="button" class="lk${l.exists ? '' : ' missing'}"
                      ${l.exists ? raw(`data-open="${l.path}"`) : raw('disabled')}>
                ${l.target}${l.exists ? '' : ' · not created'}
              </button>
            `)}
          </div>
        ` : html`<p class="lk-none">No [[wikilinks]] yet. Type <code>[[Note title]]</code> to connect.</p>`}
      </div>

      <div class="vault-links">
        <div class="lk-h">Linked from <span>${bl.length}</span></div>
        ${bl.length ? html`
          <div class="lk-list">
            ${bl.map((b) => html`
              <button type="button" class="lk" data-open="${b.path}">${b.title}</button>
            `)}
          </div>
        ` : html`<p class="lk-none">Nothing references this note yet.</p>`}
      </div>
    </div>
  `);
}

/* ---------------- screen ---------------- */

export async function render(root) {
  root.innerHTML = String(html`
    <div class="page">
      ${pagehead(
        'Vault',
        'Plain Markdown files in a vault folder. [[Wikilinks]] between notes and lessons, backlinks computed live, exportable as a zip.',
        html`
          <button class="btn btn-ghost" type="button" data-daily>${icon('calendar', 14)}<span>Today</span></button>
          <button class="btn btn-ghost" type="button" data-export>${icon('download', 14)}<span>Export .zip</span></button>
          <button class="btn btn-primary" type="button" data-new>${icon('plus', 14)}<span>New note</span></button>
        `
      )}

      <div class="vault-bar">
        <div class="seg" role="group" aria-label="Note kind">
          <button type="button" data-kind="notes" aria-pressed="${String(state.kind === 'notes')}">Notes</button>
          <button type="button" data-kind="lessons" aria-pressed="${String(state.kind === 'lessons')}">Lessons</button>
          <button type="button" data-kind="daily" aria-pressed="${String(state.kind === 'daily')}">Daily</button>
        </div>
        <div class="field grow">
          ${icon('search', 13)}
          <input type="search" id="vaultSearch" placeholder="Search titles, tags and body…" aria-label="Search notes">
        </div>
        <span class="vault-mode" id="vaultModeLabel" title="Where notes are stored">loading…</span>
      </div>

      <div class="vault-layout">
        <div class="vault-list" id="vaultList"></div>
        <div class="vault-read" id="vaultRead"></div>
      </div>
    </div>
  `);

  detectMode().then(async () => {
    state.stats = await vaultStats();
    const lbl = qs('#vaultModeLabel');
    if (lbl) lbl.textContent = currentMode() === 'server' ? 'vault/ on disk' : 'browser storage';
  });

  const listEl = qs('#vaultList');
  const readEl = qs('#vaultRead');

  async function loadList() {
    const notes = await listNotes(state.kind);
    listEl.innerHTML = listHTML(notes);
    if (!state.sel && notes.length) {
      await open(notes[0].path);
    } else if (!notes.length) {
      state.note = null;
      readEl.innerHTML = readerHTML();
    }
  }

  async function open(path) {
    const res = await readNote(path);
    if (!res) { toast('That note could not be opened', 'Vault'); return; }
    state.sel = path;
    state.note = res.note;
    state.backlinks = res.backlinks || [];
    state.outgoing = res.outgoing || [];
    state.dirty = false;
    qsa('[data-open]', listEl).forEach((b) => b.classList.toggle('sel', b.dataset.open === path));
    readEl.innerHTML = readerHTML();
    wireEditor();
  }

  function wireEditor() {
    const ta = qs('#vaultBody');
    const pv = qs('#vaultPreview');
    if (!ta) return;

    let tmr = null;
    ta.addEventListener('input', () => {
      state.dirty = true;
      clearTimeout(tmr);
      tmr = setTimeout(() => {
        if (pv) pv.innerHTML = renderMarkdown(ta.value);
      }, 140);
    });

    // Cmd/Ctrl+S saves without leaving the field
    ta.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        persist();
      }
      // Tab inserts two spaces rather than leaving the field
      if (e.key === 'Tab') {
        e.preventDefault();
        const s = ta.selectionStart;
        ta.value = ta.value.slice(0, s) + '  ' + ta.value.slice(ta.selectionEnd);
        ta.selectionStart = ta.selectionEnd = s + 2;
      }
    });

    ta.addEventListener('blur', () => { if (state.dirty) persist(); });
  }

  async function persist() {
    const ta = qs('#vaultBody');
    if (!ta || !state.note) return;
    const body = ta.value;
    try {
      const saved = await saveNote({
        path: state.note.path,
        title: state.note.title,
        body,
        tags: state.note.tags || [],
        lesson: state.note.lesson || '',
        kind: state.kind,
      });
      state.note = saved;
      state.dirty = false;
      const res = await readNote(saved.path);
      if (res) { state.backlinks = res.backlinks || []; state.outgoing = res.outgoing || []; }
      toast(`Saved <b>${saved.path}</b>`, 'Vault');
    } catch (err) {
      toast(`Save failed: ${err.message}`, 'Vault');
    }
  }

  /* ---- events ---- */

  on(root, 'click', '[data-kind]', async (e, b) => {
    state.kind = b.dataset.kind;
    state.sel = null;
    state.note = null;
    qsa('[data-kind]', root).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    await loadList();
  });

  on(root, 'click', '[data-open]', async (e, b) => {
    if (state.dirty) await persist();
    await open(b.dataset.open);
  });

  on(root, 'click', '[data-view]', (e, b) => {
    state.view = b.dataset.view;
    qsa('[data-view]', root).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    const ed = qs('.vault-editor');
    if (ed) ed.className = `vault-editor view-${state.view}`;
  });

  on(root, 'click', '[data-wikilink]', async (e, a) => {
    e.preventDefault();
    const target = a.dataset.wikilink;
    const all = [...await listNotes('notes'), ...await listNotes('lessons')];
    const hit = all.find((n) => n.title.toLowerCase() === target.toLowerCase())
      || all.find((n) => n.slug === target.toLowerCase().replace(/\s+/g, '-'));
    if (hit) {
      if (state.dirty) await persist();
      state.kind = hit.path.startsWith('lessons/') ? 'lessons' : 'notes';
      qsa('[data-kind]', root).forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.kind === state.kind)));
      await loadList();
      await open(hit.path);
    } else {
      dialog({
        title: `Create “${target}”?`,
        sub: 'That note does not exist yet. Creating it now makes the link resolve.',
        body: String(html`<div class="formrow"><label>Title</label><input id="wlTitle" value="${target}"></div>`),
        confirm: 'Create note',
        onConfirm: async (s) => {
          const title = qs('#wlTitle', s).value.trim() || target;
          const created = await saveNote({ title, body: `# ${title}\n\n`, tags: [] });
          state.kind = 'notes';
          await loadList();
          await open(created.path);
          toast(`Created <b>${created.path}</b>`, 'Vault');
        },
      });
    }
  });

  on(root, 'click', '[data-ts]', (e, b) => {
    const sec = Number(b.dataset.ts || 0);
    toast(`Timestamp @${b.textContent.replace('@', '')} — open the lesson to seek`, 'Notes');
    window.dispatchEvent(new CustomEvent('meridian:seek', { detail: { sec, path: state.note?.lesson } }));
  });

  on(root, 'click', '[data-new]', () => {
    dialog({
      title: 'New note',
      sub: 'Saved as a .md file in vault/notes. Use [[Title]] to link, @MM:SS for timestamps.',
      body: String(html`
        <div class="formrow"><label for="vTitle">Title</label>
          <input id="vTitle" placeholder="What did you learn?" autofocus></div>
        <div class="formrow"><label for="vTags">Tags</label>
          <input id="vTags" placeholder="sql, patterns"></div>
        <div class="formrow"><label for="vBody">Body</label>
          <textarea id="vBody" placeholder="Write in your own words. Link with [[Window functions]]."></textarea></div>
      `),
      confirm: 'Create',
      onConfirm: async (s) => {
        const title = qs('#vTitle', s).value.trim() || 'Untitled note';
        const tags = qs('#vTags', s).value.split(',').map((t) => t.trim()).filter(Boolean);
        const body = qs('#vBody', s).value.trim() || `# ${title}\n\n`;
        const created = await saveNote({ title, body, tags });
        state.kind = 'notes';
        qsa('[data-kind]', root).forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.kind === 'notes')));
        await loadList();
        await open(created.path);
        toast(`Created <b>${created.path}</b>`, 'Vault');
      },
    });
  });

  on(root, 'click', '[data-del]', (e, b) => {
    const path = b.dataset.del;
    dialog({
      title: 'Delete this note?',
      sub: `${path} will be removed from the vault. This cannot be undone.`,
      body: '',
      confirm: 'Delete',
      onConfirm: async () => {
        await deleteNote(path);
        state.sel = null;
        state.note = null;
        await loadList();
        toast('Note deleted', 'Vault');
      },
    });
  });

  on(root, 'click', '[data-daily]', async () => {
    const note = await ensureDaily();
    state.kind = 'daily';
    qsa('[data-kind]', root).forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.kind === 'daily')));
    await loadList();
    await open(note.path);
  });

  on(root, 'click', '[data-export]', async () => {
    await exportVaultZip();
    toast('Vault exported as .md files', 'Export');
  });

  let tmr = null;
  root.addEventListener('input', (e) => {
    if (e.target.id !== 'vaultSearch') return;
    clearTimeout(tmr);
    tmr = setTimeout(async () => {
      state.q = e.target.value.trim();
      const notes = await listNotes(state.kind);
      listEl.innerHTML = listHTML(notes);
    }, 120);
  });

  await loadList();
}

/* Exposed so the Focus screen can write the session log without
   importing the whole Notes module. */
export async function logSessionToDaily(text) {
  return appendDaily(text, { section: 'What I got through' });
}

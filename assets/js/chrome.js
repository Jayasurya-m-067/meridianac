/* ============================================================
   chrome.js — sidebar, topbar, theme, focus indicator, toast
   ============================================================ */

import { NAV, USER, FOCUS, QUEUE, ROADMAPS } from './data.js';
import { html, raw, icon, esc, mount, qs, on, fmtClock } from './ui.js';
import { getCloudUser, isCloudConfigured } from './cloud.js';

const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent || '');

export function updateNavCounts(counts = {}) {
  for (const [id, val] of Object.entries(counts)) {
    const link = qs(`[data-nav="${id}"] .cnt`);
    if (link) link.textContent = String(val);
  }
}

export function updateFocusPill(stateName, elapsedSec = 0) {
  const pillEl = qs('#focusPill');
  if (!pillEl) return;
  pillEl.className = `focuspill ${stateName}`;
  pillEl.setAttribute('aria-label', `Focus timer, ${stateName}`);
  const label = stateName === 'idle' ? 'Focus idle' : stateName === 'running' ? 'Focusing' : 'Paused (Resume)';
  pillEl.innerHTML = String(html`
    <span class="led" aria-hidden="true"></span>
    <span>${label}</span>
    ${stateName !== 'idle' ? html`<span class="tm">${fmtClock(elapsedSec)}</span>` : ''}
  `);
}

/* ---------------- SIDEBAR ---------------- */
export function renderRail() {
  const rail = qs('#rail');
  const cloudUser = getCloudUser();
  const accountName = cloudUser?.email || USER.name;
  const initials = cloudUser?.email
    ? cloudUser.email.split('@')[0].slice(0, 2).toUpperCase()
    : USER.initials;
  const accountPlan = cloudUser ? 'Private workspace' : isCloudConfigured() ? 'Sign in to sync' : USER.plan;
  try { if (localStorage.getItem('sm-rail') === 'mini') rail.classList.add('mini'); } catch (e) { /* noop */ }
  mount(rail, html`
    <div class="brand">
      <div class="mark" aria-hidden="true">M</div>
      <div class="nm">Meridian<small>${cloudUser ? 'Private workspace' : isCloudConfigured() ? 'Cloud ready' : 'Local study'}</small></div>
    </div>

    <nav aria-label="Main">
      ${NAV.map((g) => html`
        ${g.group ? html`<div class="grp">${g.group}</div>` : ''}
        ${g.items.map((it) => html`
          <button type="button" class="navi" data-nav="${it.id}" aria-current="false">
            ${icon(it.icon, 15)}<span class="lbl">${it.label}</span>
            ${it.count ? html`<span class="cnt">${it.count}</span>` : ''}
          </button>
        `)}
      `)}
    </nav>

    <div class="foot">
      <div class="usermenu" role="button" tabindex="0" aria-label="Account menu">
        <div class="av" aria-hidden="true">${initials}</div>
        <div class="who"><b>${accountName}</b><span>${accountPlan}</span></div>
      </div>
    </div>
  `);

  let tip = qs('#railTip');
  if (!tip) {
    tip = document.createElement('div');
    tip.id = 'railTip';
    tip.className = 'rail-tip';
    tip.setAttribute('role', 'tooltip');
    tip.hidden = true;
    document.body.appendChild(tip);
  }
  const showTip = (el) => {
    const isMini = rail.classList.contains('mini') || (window.innerWidth <= 1080 && window.innerWidth > 760);
    if (!isMini) { tip.hidden = true; return; }
    const lbl = el.querySelector('.lbl');
    if (!lbl) return;
    const r = el.getBoundingClientRect();
    tip.textContent = lbl.textContent.trim();
    tip.style.left = `${Math.round(r.right + 10)}px`;
    tip.style.top = `${Math.round(r.top + r.height / 2)}px`;
    tip.hidden = false;
  };
  const hideTip = () => { tip.hidden = true; };
  on(rail, 'mouseover', '.navi', (e, el) => showTip(el));
  on(rail, 'focusin', '.navi', (e, el) => showTip(el));
  on(rail, 'mouseout', '.navi', (e, el) => {
    if (!el.contains(e.relatedTarget)) hideTip();
  });
  on(rail, 'focusout', '.navi', hideTip);
  on(rail, 'click', '.navi', (e, el) => {
    hideTip();
    const id = el.dataset.nav;
    if (id && location.hash !== `#/${id}`) location.hash = `#/${id}`;
  });
}

/* ---------------- TOPBAR ---------------- */
export function renderTopbar(crumb = []) {
  const bar = qs('#topbar');
  const focusState = FOCUS.state;
  mount(bar, html`
    <button class="btn btn-quiet btn-icon rail-toggle" type="button" id="railToggle" aria-label="Menu">
      ${icon('menu', 16)}
    </button>

    <div class="crumb">
      <span>Workspace</span><span class="sep">/</span><b>${crumb.join(' / ')}</b>
    </div>

    <div class="tsearch">
      ${icon('search', 13)}
      <input type="search" id="globalSearchInput" placeholder="Search lessons and notes" aria-label="Search lessons and notes" autocomplete="off">
      <span class="kbd">${IS_MAC ? '⌘K' : 'Ctrl K'}</span>
      <div class="tsearch-drop" id="globalSearchDrop" hidden></div>
    </div>

    <button class="focuspill ${focusState}" type="button" id="focusPill" aria-live="polite"
            aria-label="Focus timer, ${focusState}">
      <span class="led" aria-hidden="true"></span>
      <span>${focusState === 'idle' ? 'Focus idle' : focusState === 'running' ? 'Focusing' : 'Paused'}</span>
      ${focusState !== 'idle' ? html`<span class="tm">${fmtClock(FOCUS.elapsed)}</span>` : ''}
    </button>

    <button class="toggle-theme" type="button" id="themeToggle" aria-label="Switch theme">
      <span class="i-sun">${icon('sun', 14)}</span>
      <span class="i-moon" style="display:none">${icon('moon', 14)}</span>
    </button>
  `);
  syncThemeIcon();
}

/* ---------------- THEME ---------------- */
const KEY = 'sm-theme';

export function currentTheme() {
  return document.documentElement.getAttribute('data-theme') || 'light';
}

export function applyTheme(t) {
  document.documentElement.setAttribute('data-theme', t);
  try { localStorage.setItem(KEY, t); } catch (e) { /* private mode */ }
  syncThemeIcon();
}

function syncThemeIcon() {
  const b = qs('#themeToggle');
  if (!b) return;
  const dark = currentTheme() === 'dark';
  b.querySelector('.i-sun').style.display = dark ? 'none' : 'block';
  b.querySelector('.i-moon').style.display = dark ? 'block' : 'none';
  b.setAttribute('aria-label', dark ? 'Switch to light' : 'Switch to dark');
}

export function initTheme() {
  let t = 'light';
  try { t = localStorage.getItem(KEY) || 'light'; } catch (e) { /* noop */ }
  if (!localStorage) t = 'light';
  document.documentElement.setAttribute('data-theme', t);
}

/* ---------------- ACTIVE NAV ---------------- */
export function setActive(id) {
  document.querySelectorAll('[data-nav]').forEach((a) => {
    const on_ = a.dataset.nav === id;
    a.classList.toggle('on', on_);
    a.setAttribute('aria-current', on_ ? 'page' : 'false');
  });
}

/* ---------------- TOAST ---------------- */
let toastTimer = null;
export function toast(msg, tag = 'Saved') {
  const old = qs('#toast');
  if (old) old.remove();
  clearTimeout(toastTimer);

  const el = document.createElement('div');
  el.id = 'toast';
  el.className = 'toast';
  el.setAttribute('role', 'status');
  el.innerHTML = String(html`
    <span class="tag">${tag}</span>
    <span class="msg">${msg}</span>
    <button class="x" type="button" aria-label="Dismiss">${icon('x', 12)}</button>
  `);
  document.body.appendChild(el);
  el.querySelector('.x').addEventListener('click', () => el.remove());
  toastTimer = setTimeout(() => el.remove(), 5200);
}

/* ---------------- DIALOG ---------------- */
export function dialog({ title, sub = '', body = '', confirm = 'Confirm', onConfirm = null }) {
  const scrim = document.createElement('div');
  scrim.className = 'scrim';
  scrim.innerHTML = String(html`
    <div class="dialog" role="dialog" aria-modal="true" aria-label="${title}">
      <div class="hd">
        <h3>${title}</h3>
        ${sub ? html`<p>${sub}</p>` : ''}
      </div>
      <div class="bd">${raw(body)}</div>
      <div class="ft">
        <button class="btn btn-ghost" type="button" data-close>Cancel</button>
        <button class="btn btn-primary" type="button" data-go>${confirm}</button>
      </div>
    </div>
  `);
  document.body.appendChild(scrim);

  const close = () => { scrim.remove(); document.removeEventListener('keydown', esc_); };
  const esc_ = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', esc_);

  scrim.addEventListener('click', (e) => { if (e.target === scrim) close(); });
  scrim.querySelector('[data-close]').addEventListener('click', close);
  scrim.querySelector('[data-go]').addEventListener('click', () => {
    if (onConfirm) onConfirm(scrim);
    close();
  });
  const first = scrim.querySelector('input, select, textarea, [data-go]');
  if (first) first.focus();
  return { close, el: scrim };
}

/* ---------------- WIRE CHROME ---------------- */
export function wireChrome() {
  on(document.body, 'click', '#themeToggle', () => {
    applyTheme(currentTheme() === 'dark' ? 'light' : 'dark');
  });

  on(document.body, 'click', '#focusPill', () => { location.hash = '#/focus'; });

  on(document.body, 'click', '#railToggle', () => {
    const rail = qs('#rail');
    if (window.innerWidth <= 760) {
      rail.classList.toggle('open');
    } else {
      const mini = rail.classList.toggle('mini');
      try { localStorage.setItem('sm-rail', mini ? 'mini' : 'full'); } catch (e) { /* noop */ }
    }
  });

  /* Account chip menu */
  on(document.body, 'click', '.usermenu', async () => {
    const store = await import('./store.js');
    const { getCloudUser, signOut } = await import('./cloud.js');
    const user = getCloudUser();
    const isDark = currentTheme() === 'dark';
    const dlg = dialog({
      title: user?.email || 'This browser',
      sub: user ? 'Private account · cloud-synced workspace' : 'Local study profile · stored in this browser',
      body: String(html`
        <div style="display:grid;gap:var(--s2)">
          <button class="btn btn-ghost" type="button" id="acctTheme">Switch to ${isDark ? 'light' : 'dark'} theme</button>
          <button class="btn btn-ghost" type="button" id="acctBackup">Export backup (JSON)</button>
          <button class="btn btn-ghost" type="button" id="acctSettings">Open settings</button>
          ${user ? html`<button class="btn btn-quiet" type="button" id="acctSignOut">Sign out</button>` : html`<button class="btn btn-quiet" type="button" id="acctLibrary">Account and library</button>`}
        </div>
      `),
      confirm: 'Done',
    });
    requestAnimationFrame(() => {
      const el = dlg.el;
      const bTheme = qs('#acctTheme', el);
      const bBack = qs('#acctBackup', el);
      const bSet = qs('#acctSettings', el);
      const bLibrary = qs('#acctLibrary', el);
      const bSignOut = qs('#acctSignOut', el);
      if (bTheme) bTheme.addEventListener('click', () => {
        applyTheme(currentTheme() === 'dark' ? 'light' : 'dark');
        dlg.close();
      });
      if (bBack) bBack.addEventListener('click', () => {
        store.downloadBackupJSON();
        dlg.close();
      });
      if (bSet) bSet.addEventListener('click', () => {
        location.hash = '#/settings';
        dlg.close();
      });
      if (bLibrary) bLibrary.addEventListener('click', () => {
        location.hash = '#/library';
        dlg.close();
      });
      if (bSignOut) bSignOut.addEventListener('click', async () => {
        bSignOut.disabled = true;
        try {
          await signOut();
          dlg.close();
        } catch (error) {
          bSignOut.disabled = false;
          toast(error.message || 'Could not sign out', 'Account');
        }
      });
    });
  });

  /* Live topbar search + Command palette */
  let activeIdx = -1;
  let currentMatches = [];

  async function runLiveSearch(q) {
    const drop = qs('#globalSearchDrop');
    if (!drop) return;
    if (!q) {
      drop.hidden = true;
      drop.innerHTML = '';
      currentMatches = [];
      activeIdx = -1;
      return;
    }
    const store = await import('./store.js');
    const ql = q.toLowerCase();
    const lessons = QUEUE.filter((v) => `${v.t} ${v.folder} ${v.track}`.toLowerCase().includes(ql)).slice(0, 5);
    const notes = store.getNotes().filter((n) => `${n.title} ${(n.tags || []).join(' ')}`.toLowerCase().includes(ql)).slice(0, 4);
    const topics = [];
    for (const rm of store.getRoadmaps()) {
      for (const ph of rm.phases) {
        for (const t of ph.topics) {
          if (t.toLowerCase().includes(ql)) topics.push({ title: t, rmId: rm.id, phase: ph.name });
          if (topics.length >= 4) break;
        }
        if (topics.length >= 4) break;
      }
      if (topics.length >= 4) break;
    }

    currentMatches = [
      ...lessons.map((v) => ({ kind: 'lesson', label: v.t, sub: `${v.track} · ${v.dur}`, item: v })),
      ...notes.map((n) => ({ kind: 'note', label: n.title, sub: n.track || 'Note', item: n })),
      ...topics.map((t) => ({ kind: 'topic', label: t.title, sub: t.phase, item: t })),
    ];
    activeIdx = currentMatches.length ? 0 : -1;

    if (!currentMatches.length) {
      drop.innerHTML = `<div style="padding:10px 8px;font-size:var(--t-sm);color:var(--muted)">No matches.</div>`;
      drop.hidden = false;
      return;
    }

    const renderGroup = (title, kind) => {
      const list = currentMatches.map((m, idx) => ({ ...m, idx })).filter((m) => m.kind === kind);
      if (!list.length) return '';
      return `<div class="tsearch-grp">${title}</div>` + list.map((m) =>
        `<button type="button" class="tsearch-item${m.idx === activeIdx ? ' on' : ''}" data-sidx="${m.idx}"><span>${esc(m.label)}</span><small>${esc(m.sub)}</small></button>`
      ).join('');
    };

    drop.innerHTML = renderGroup('Lessons', 'lesson') + renderGroup('Notes', 'note') + renderGroup('Roadmap topics', 'topic');
    drop.hidden = false;
  }

  async function activateMatch(m) {
    const drop = qs('#globalSearchDrop');
    const inp = qs('#globalSearchInput');
    if (drop) drop.hidden = true;
    if (inp) inp.blur();
    if (!m) return;
    const store = await import('./store.js');
    if (m.kind === 'lesson') {
      store.openVideoPlayer(m.item);
    } else if (m.kind === 'note') {
      sessionStorage.setItem('sm-open-note-id', String(m.item.id));
      location.hash = '#/notes';
    } else if (m.kind === 'topic') {
      location.hash = '#/roadmaps';
    }
  }

  function openCommandPalette() {
    const allScreens = NAV.flatMap((g) => g.items);
    const dlg = dialog({
      title: 'Command palette',
      sub: 'Jump to any screen.',
      body: String(html`
        <div class="formrow">
          <input id="cpInput" placeholder="Type a screen name…" autofocus>
        </div>
        <div id="cpList" style="display:grid;gap:4px;max-height:260px;overflow:auto">
          ${allScreens.map((s) => html`
            <button type="button" class="tsearch-item" data-cp-go="${s.id}">
              <span>${s.label}</span><small>#/${s.id}</small>
            </button>
          `)}
        </div>
      `),
      confirm: 'Close',
    });
    requestAnimationFrame(() => {
      const inp = qs('#cpInput', dlg.el);
      const list = qs('#cpList', dlg.el);
      if (inp && list) {
        inp.addEventListener('input', () => {
          const q = inp.value.trim().toLowerCase();
          const filtered = allScreens.filter((s) => s.label.toLowerCase().includes(q) || s.id.includes(q));
          list.innerHTML = filtered.length
            ? filtered.map((s) => `<button type="button" class="tsearch-item" data-cp-go="${s.id}"><span>${esc(s.label)}</span><small>#/${s.id}</small></button>`).join('')
            : `<div style="padding:8px;font-size:var(--t-sm);color:var(--muted)">No matches.</div>`;
        });
      }
      dlg.el.addEventListener('click', (e) => {
        const b = e.target.closest('[data-cp-go]');
        if (!b) return;
        location.hash = `#/${b.dataset.cpGo}`;
        dlg.close();
      });
    });
  }

  document.body.addEventListener('input', (e) => {
    if (e.target.id === 'globalSearchInput') {
      runLiveSearch(e.target.value.trim());
    }
  });

  document.body.addEventListener('click', (e) => {
    const item = e.target.closest('[data-sidx]');
    if (item) {
      activateMatch(currentMatches[Number(item.dataset.sidx)]);
      return;
    }
    if (!e.target.closest('.tsearch')) {
      const drop = qs('#globalSearchDrop');
      if (drop) drop.hidden = true;
    }
  });

  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      const inp = qs('#globalSearchInput');
      if (document.activeElement === inp) {
        openCommandPalette();
      } else if (inp) {
        inp.focus();
        inp.select();
      }
    } else if (e.shiftKey && e.key.toLowerCase() === 'k' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) {
      e.preventDefault();
      openCommandPalette();
    } else if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 't' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName) && !document.activeElement?.isContentEditable) {
      const todayBtn = Array.from(document.querySelectorAll('#view button')).find((b) => b.textContent.trim() === 'Today');
      if (todayBtn) {
        e.preventDefault();
        todayBtn.click();
      }
    } else if (e.key === 'Escape') {
      const drop = qs('#globalSearchDrop');
      if (drop) drop.hidden = true;
      const acct = qs('#accountMenu');
      if (acct) acct.remove();
      const vm = qs('#videoModal.open');
      if (vm) {
        const closeBtn = vm.querySelector('[data-close], .vm-x, button');
        if (closeBtn) closeBtn.click();
      }
    }
    if (document.activeElement?.id === 'globalSearchInput') {
      const drop = qs('#globalSearchDrop');
      if (e.key === 'ArrowDown' && currentMatches.length) {
        e.preventDefault();
        activeIdx = (activeIdx + 1) % currentMatches.length;
        drop?.querySelectorAll('.tsearch-item').forEach((el, i) => el.classList.toggle('on', i === activeIdx));
      } else if (e.key === 'ArrowUp' && currentMatches.length) {
        e.preventDefault();
        activeIdx = (activeIdx - 1 + currentMatches.length) % currentMatches.length;
        drop?.querySelectorAll('.tsearch-item').forEach((el, i) => el.classList.toggle('on', i === activeIdx));
      } else if (e.key === 'Enter' && currentMatches.length && activeIdx >= 0) {
        e.preventDefault();
        activateMatch(currentMatches[activeIdx]);
      } else if (e.key === 'Escape') {
        const inp = qs('#globalSearchInput');
        if (inp) { inp.value = ''; inp.blur(); }
        if (drop) drop.hidden = true;
      }
    }
  });
}

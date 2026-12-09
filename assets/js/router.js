/* ============================================================
   router.js — hash router. One route table, lazy modules.
   ============================================================ */

import { setActive, renderTopbar } from './chrome.js';
import { qs } from './ui.js';

const ROUTES = {
  overview:  { mod: () => import('./screens/overview.js'),  crumb: ['Overview'],   title: 'Overview' },
  queue:     { mod: () => import('./screens/queue.js'),     crumb: ['Study queue'], title: 'Study queue' },
  roadmaps:  { mod: () => import('./screens/roadmaps.js'),  crumb: ['Roadmaps'],   title: 'Roadmaps' },
  planner:   { mod: () => import('./screens/planner.js'),   crumb: ['Planner'],    title: 'Planner' },
  focus:     { mod: () => import('./screens/focus.js'),     crumb: ['Focus center'], title: 'Focus center' },
  notes:     { mod: () => import('./screens/notes.js'),     crumb: ['Notes'],      title: 'Notes' },
  revision:  { mod: () => import('./screens/revision.js'),  crumb: ['Revision'],   title: 'Revision' },
  analytics: { mod: () => import('./screens/analytics.js'), crumb: ['Analytics'],  title: 'Analytics' },
  calendar:  { mod: () => import('./screens/calendar.js'),  crumb: ['Calendar'],   title: 'Calendar' },
  reports:   { mod: () => import('./screens/reports.js'),   crumb: ['Reports'],    title: 'Reports' },
  settings:  { mod: () => import('./screens/settings.js'),  crumb: ['Settings'],   title: 'Settings' },

  /* --- Meridian modules --- */
  board:     { mod: () => import('./modules/board/board.js'),      crumb: ['Board'], title: 'Board' },
  ask:       { mod: () => import('./modules/ask/ask-screen.js'),   crumb: ['Ask'],   title: 'Ask' },
  library:   { mod: () => import('./screens/library.js'),           crumb: ['My Library'], title: 'My Library' },
};

const DEFAULT = 'overview';
let current = null;

function parse() {
  const raw = (location.hash || '').replace(/^#\/?/, '').split('?')[0];
  if (raw === 'vault') return 'notes';
  return ROUTES[raw] ? raw : DEFAULT;
}

export async function navigate() {
  const id = parse();
  const route = ROUTES[id];
  const view = qs('#view');

  setActive(id);
  renderTopbar(route.crumb);
  document.title = `${route.title} · Meridian`;

  // Reset scroll on route change, keep it on re-render of the same route
  if (current !== id) view.scrollTop = 0;
  current = id;

  try {
    const mod = await route.mod();
    const fresh = view.cloneNode(false);
    view.replaceWith(fresh);
    mod.render(fresh);
  } catch (err) {
    console.error('[router] failed to render', id, err);
    view.innerHTML = `
      <div class="page">
        <div class="empty">
          <div class="glyph">!</div>
          <h3>This screen failed to load</h3>
          <p>${String(err && err.message ? err.message : err)}</p>
        </div>
      </div>`;
  }
}

export function startRouter() {
  window.addEventListener('hashchange', navigate);
  if (!location.hash) location.replace(`#/${DEFAULT}`);
  navigate();
}

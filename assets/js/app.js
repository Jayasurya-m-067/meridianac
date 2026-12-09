/* ============================================================
   app.js — boot sequence
   ============================================================ */

import { initTheme, renderRail, renderTopbar, wireChrome } from './chrome.js';
import { startRouter } from './router.js';
import { initStore } from './store.js';

async function boot() {
  initTheme();
  renderRail();
  renderTopbar(['Overview']);
  wireChrome();
  await initStore();
  startRouter();
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}

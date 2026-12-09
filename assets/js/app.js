/* ============================================================
   app.js — boot sequence
   ============================================================ */

import { initTheme, renderRail, renderTopbar, wireChrome } from './chrome.js';
import { startRouter } from './router.js';
import { initStore } from './store.js';

function boot() {
  initTheme();
  renderRail();
  renderTopbar(['Overview']);
  wireChrome();
  const syncPromise = initStore();
  startRouter();
  syncPromise.then((changed) => {
    if (changed) window.dispatchEvent(new HashChangeEvent('hashchange'));
  }).catch(() => {});
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}

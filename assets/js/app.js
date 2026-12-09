/* ============================================================
   app.js — boot sequence
   ============================================================ */

import { initTheme, renderRail, renderTopbar, wireChrome } from './chrome.js';
import { startRouter } from './router.js';
import { initStore } from './store.js';
import { getCloudUser, initializeCloud } from './cloud.js';

async function boot() {
  initTheme();
  try {
    await initializeCloud();
  } catch (error) {
    console.error('Cloud initialization failed:', error);
  }
  renderRail();
  renderTopbar(['Overview']);
  wireChrome();
  const changed = await initStore();
  if (getCloudUser() && !location.hash) location.replace('#/library');
  startRouter();
  if (changed) window.dispatchEvent(new HashChangeEvent('hashchange'));
  window.addEventListener('meridian:auth-change', () => location.reload());
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}

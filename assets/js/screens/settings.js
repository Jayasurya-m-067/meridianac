/* ============================================================
   settings.js — grouped rows, browser-truthful storage & backup
   ============================================================ */

import { SETTINGS, QUEUE } from '../data.js';
import { html, pagehead, btn, on } from '../ui.js';
import { toast } from '../chrome.js';
import {
  getSettingsState,
  saveSettingsState,
  pickLocalMediaFolder,
  hasLocalServer,
  downloadBackupJSON,
  promptRestoreBackup,
  getAskKeyStatus,
  verifyAndSaveAskKey,
  clearAskKey,
  hasCloudWorkspace,
  getCloudSyncError,
} from '../store.js';

function rowHTML(row, gi, ri, saved) {
  const id = `s-${gi}-${ri}`;
  const key = `${gi}-${ri}`;
  let ctl = '';

  if (row.type === 'path') {
    ctl = html`
      <div class="pathfield">
        <div class="inp${row.set ? '' : ' empty'}">${row.set ? row.value : row.hint}</div>
        <button class="btn btn-ghost btn-sm" type="button" data-browse="${id}">Browse…</button>
      </div>
    `;
  } else if (row.type === 'switch') {
    const isOn = saved.switches && key in saved.switches ? saved.switches[key] : !!row.on;
    ctl = html`
      <button class="switch" type="button" role="switch" aria-checked="${String(isOn)}"
              aria-labelledby="${id}-l" data-switch="${key}"></button>
    `;
  } else if (row.type === 'number') {
    const val = row.label === 'Completion threshold'
      ? (saved.threshold || row.value)
      : (saved.numbers && key in saved.numbers ? saved.numbers[key] : row.value);
    ctl = html`
      <div class="numfield">
        <input type="number" value="${val}" min="10" max="100" aria-labelledby="${id}-l" data-num="${key}">
        <span>${row.unit}</span>
      </div>
    `;
  }

  return html`
    <div class="setrow">
      <div class="lab">
        <b id="${id}-l">${row.label}</b>
        <span>${row.hint}</span>
      </div>
      <div class="ctl">${ctl}</div>
    </div>
  `;
}

export function render(root) {
  const saved = getSettingsState();
  const isLocal = hasLocalServer();
  const isCloud = hasCloudWorkspace();
  const askKey = getAskKeyStatus();
  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent || '');
  const groups = SETTINGS.map((group, index) => ({ group, index }))
    .filter(({ group }) => !isCloud || group.id === 'prefs');

  root.innerHTML = String(html`
    <div class="page">
      ${pagehead(
        'Settings',
        isCloud ? 'Account preferences and study rules. Changes sync to your private workspace.' : 'Directories, thresholds and rules. Changes save automatically.',
        html`${btn('Save all', { rank: 'primary', data: 'data-save-all' })}`
      )}

      <div class="settings">
        ${groups.map(({ group: g, index: gi }) => html`
          <section class="setgroup">
            <div class="gh">
              <h2>${g.title}</h2>
              ${g.badge ? html`<span class="badge">${g.badge}</span>` : ''}
            </div>
            <p class="gd">${g.desc}</p>
            ${g.rows.map((row, ri) => rowHTML(row, gi, ri, saved))}
            ${g.actions.length ? html`
              <div class="flex" style="margin-top:var(--s4);gap:var(--s2)">
                ${g.actions.map((a) => btn(a.label, { rank: a.primary ? 'primary' : 'ghost', data: a.label === 'Scan now' ? 'data-scan-now' : 'data-save-all' }))}
              </div>
            ` : ''}
          </section>
        `)}

        <section class="setgroup">
          <div class="gh"><h2>Data &amp; Backup</h2></div>
          <p class="gd">${isCloud
            ? `Study progress syncs to your private Supabase workspace. Videos and documents remain in private cloud storage.${getCloudSyncError() ? ` Sync issue: ${getCloudSyncError()}` : ''}`
            : `Meridian 2.0 · local-first. ${isLocal ? 'Synced to study-data.json on this machine.' : 'All study data lives in this browser (localStorage); nothing is uploaded.'}`}</p>
          <div class="setrow">
            <div class="lab">
              <b>Data location</b>
              <span>${isCloud ? 'Your account-owned study state and private media library.' : 'Where progress, tasks, notes, and revision cards live.'}</span>
            </div>
            <div class="ctl">
              <div class="pathfield" style="max-width:360px">
                <div class="inp">${isCloud ? 'Private Supabase workspace' : isLocal ? 'study-data.json (local)' : 'This browser (localStorage)'}</div>
                <button class="btn btn-ghost btn-sm" type="button" data-backup-now>Backup now</button>
                <button class="btn btn-ghost btn-sm" type="button" data-restore-backup>Restore backup</button>
              </div>
            </div>
          </div>
          <div class="setrow">
            <div class="lab">
              <b>Ask AI API key</b>
              <span>Stored masked in this browser only — never visible to others. Ask unlocks only after verification.</span>
            </div>
            <div class="ctl">
              ${askKey.valid ? html`
                <div class="pathfield" style="max-width:360px">
                  <div class="inp">${askKey.masked} · Verified</div>
                  <button class="btn btn-ghost btn-sm" type="button" data-clear-ask-key>Remove key</button>
                </div>
              ` : html`
                <div class="pathfield" style="max-width:360px">
                  <input type="password" id="askKeyInput" class="inp" placeholder="Paste Gemini API key…" autocomplete="off" style="min-width:190px">
                  <button class="btn btn-primary btn-sm" type="button" data-verify-ask-key>Verify &amp; Save</button>
                </div>
              `}
            </div>
          </div>
          <div class="setrow">
            <div class="lab">
              <b>Keyboard shortcuts</b>
              <span><kbd>${isMac ? '⌘K' : 'Ctrl+K'}</kbd> search · <kbd>Shift+K</kbd> command palette · <kbd>Esc</kbd> close · <kbd>T</kbd> jump to today (Planner &amp; Calendar)</span>
            </div>
            <div class="ctl"></div>
          </div>
        </section>
      </div>
    </div>
  `);

  on(root, 'click', '[data-switch]', (e, b) => {
    const next = b.getAttribute('aria-checked') !== 'true';
    b.setAttribute('aria-checked', String(next));
    const key = b.dataset.switch;
    const [gi, ri] = key.split('-').map(Number);
    if (!saved.switches) saved.switches = {};
    saved.switches[key] = next;
    saveSettingsState();
    toast(`${SETTINGS[gi].rows[ri].label} <b>${next ? 'on' : 'off'}</b>`, 'Settings');
  });

  root.addEventListener('change', (e) => {
    const numInp = e.target.closest('[data-num]');
    if (!numInp) return;
    const key = numInp.dataset.num;
    const [gi, ri] = key.split('-').map(Number);
    const val = Number(numInp.value);
    if (SETTINGS[gi].rows[ri].label === 'Completion threshold') {
      saved.threshold = Math.max(10, Math.min(100, val || 90));
      numInp.value = String(saved.threshold);
    } else {
      if (!saved.numbers) saved.numbers = {};
      saved.numbers[key] = val;
    }
    saveSettingsState();
    toast(`${SETTINGS[gi].rows[ri].label} saved`, 'Settings');
  });

  on(root, 'click', '[data-save-all]', () => {
    saveSettingsState();
    toast('All settings saved', 'Settings');
  });

  on(root, 'click', '[data-scan-now]', async () => {
    if (isLocal) {
      try {
        const res = await fetch('/api/rescan', { method: 'POST' });
        if (res.ok) {
          const info = await res.json();
          toast(`Scanned <b>${info.count} videos</b> (${info.hours} h)`, 'Settings');
          return;
        }
      } catch (e) { /* fallback */ }
    }
    toast(`Recounted <b>${QUEUE.length} indexed lessons</b> in library`, 'Settings');
  });

  on(root, 'click', '[data-browse]', async () => {
    try {
      const name = await pickLocalMediaFolder();
      toast(`Connected local folder <b>${name}</b>`, 'Settings');
    } catch (err) {
      toast(err.name === 'AbortError' ? 'Folder selection cancelled' : 'Folder access needs Chrome or Edge.', 'Settings');
    }
  });

  on(root, 'click', '[data-backup-now]', () => {
    downloadBackupJSON();
  });

  on(root, 'click', '[data-restore-backup]', () => {
    promptRestoreBackup();
  });

  on(root, 'click', '[data-verify-ask-key]', async (e, b) => {
    const inp = root.querySelector('#askKeyInput');
    const rawKey = inp ? inp.value.trim() : '';
    if (!rawKey) { toast('Paste your Gemini API key first', 'Security'); return; }
    b.disabled = true;
    b.textContent = 'Verifying…';
    const res = await verifyAndSaveAskKey(rawKey);
    if (res.ok) {
      if (inp) inp.value = '';
      toast('API key verified and saved securely (hidden)', 'Security');
      render(root);
    } else {
      b.disabled = false;
      b.textContent = 'Verify & Save';
      toast(res.error || 'Invalid API key', 'Security');
    }
  });

  on(root, 'click', '[data-clear-ask-key]', () => {
    clearAskKey();
    toast('API key removed from this browser', 'Security');
    render(root);
  });
}

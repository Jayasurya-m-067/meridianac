import { html, pagehead, on } from '../ui.js';
import { toast } from '../chrome.js';
import {
  deleteUserMedia,
  getCloudInitError,
  getCloudUser,
  isCloudConfigured,
  listUserMedia,
  signIn,
  signOut,
  signUp,
  uploadUserMedia,
} from '../cloud.js';
import {
  getCloudMediaItems,
  getCloudSyncError,
  hasCloudWorkspace,
  openVideoPlayer,
} from '../store.js';

const VIDEO_EXTENSIONS = new Set(['mp4', 'm4v', 'mov', 'webm', 'mkv', 'avi']);
const DOCUMENT_EXTENSIONS = new Set(['pdf', 'doc', 'docx', 'ppt', 'pptx', 'xls', 'xlsx', 'csv', 'txt', 'md', 'rtf', 'zip']);
const STORAGE_LIMIT = 12 * 1024 * 1024 * 1024;
let items = [];
let filter = '';
let uploadBusy = false;

function bytesLabel(bytes) {
  const size = Number(bytes) || 0;
  if (size >= 1024 ** 3) return `${(size / 1024 ** 3).toFixed(2)} GB`;
  if (size >= 1024 ** 2) return `${(size / 1024 ** 2).toFixed(1)} MB`;
  if (size >= 1024) return `${(size / 1024).toFixed(0)} KB`;
  return `${size} B`;
}

function itemKind(file) {
  const ext = file.name.split('.').pop().toLowerCase();
  return VIDEO_EXTENSIONS.has(ext) ? 'video' : DOCUMENT_EXTENSIONS.has(ext) ? 'document' : '';
}

function acceptedMime(file, kind) {
  if (file.type) return file.type;
  const ext = file.name.split('.').pop().toLowerCase();
  if (kind === 'video') {
    return ({ mkv: 'video/x-matroska', avi: 'video/x-msvideo' })[ext] || 'video/mp4';
  }
  return ({ pdf: 'application/pdf', csv: 'text/csv', txt: 'text/plain', md: 'text/markdown' })[ext]
    || 'application/octet-stream';
}

function getFolderPath(file) {
  return (file.webkitRelativePath || file.name).split('/').slice(0, -1).join('/');
}

function probeDuration(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.onloadedmetadata = () => {
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(video.duration) ? video.duration : null);
    };
    video.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    video.src = url;
  });
}

function renderAuth(root, message = '') {
  const configured = isCloudConfigured();
  const initError = getCloudInitError();
  root.innerHTML = String(html`
    <div class="page library-page">
      ${pagehead('My Library', 'Keep your study videos and documents private to your account.')}
      ${!configured ? html`
        <section class="library-panel">
          <h2>Cloud storage needs setup</h2>
          <p>Set the public Supabase URL and publishable key in <code>assets/js/cloud-config.js</code>, apply the workspace migration, and create the private <code>meridian-media</code> bucket.</p>
        </section>
      ` : initError ? html`
        <section class="library-panel">
          <h2>Could not connect to Supabase</h2>
          <p>${initError.message || 'Check the Supabase URL, public key, and network connection.'}</p>
        </section>
      ` : html`
        <section class="library-panel library-auth">
          <div class="library-intro">
            <span class="library-eyebrow">PRIVATE WORKSPACE</span>
            <h2>Your materials, under your account</h2>
            <p>Sign in or create an account to upload and organize your own folders. Each account has a 12 GiB storage allowance.</p>
          </div>
          <form id="libraryAuthForm">
            <label for="libraryEmail">Email</label>
            <input id="libraryEmail" name="email" type="email" autocomplete="email" required>
            <label for="libraryPassword">Password</label>
            <input id="libraryPassword" name="password" type="password" minlength="8" autocomplete="current-password" required>
            <div class="library-auth-actions">
              <button class="btn btn-primary" type="submit" data-auth-mode="signin">Sign in</button>
              <button class="btn btn-ghost" type="submit" data-auth-mode="signup">Create account</button>
            </div>
            <p class="library-feedback" id="libraryAuthMessage" role="status">${message}</p>
          </form>
        </section>
      `}
    </div>
  `);
  const form = root.querySelector('#libraryAuthForm');
  if (!form) return;
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const submitter = event.submitter;
    const mode = submitter?.dataset.authMode || 'signin';
    const email = String(new FormData(form).get('email') || '').trim();
    const password = String(new FormData(form).get('password') || '');
    const feedback = root.querySelector('#libraryAuthMessage');
    form.querySelectorAll('button').forEach((button) => { button.disabled = true; });
    if (feedback) feedback.textContent = '';
    try {
      if (mode === 'signup') {
        const result = await signUp(email, password);
        if (!result.session) {
          if (feedback) feedback.textContent = 'Check your email to confirm the new account, then sign in.';
        } else {
          location.reload();
        }
      } else {
        await signIn(email, password);
        location.reload();
      }
    } catch (error) {
      if (feedback) feedback.textContent = error.message || 'Authentication failed.';
      form.querySelectorAll('button').forEach((button) => { button.disabled = false; });
    }
  });
}

function renderLibrary(root, error = '') {
  const user = getCloudUser();
  const used = items.reduce((sum, item) => sum + Number(item.size_bytes || 0), 0);
  const shown = items.filter((item) => `${item.name} ${item.folder_path}`.toLowerCase().includes(filter));
  const percent = Math.min(100, (used / STORAGE_LIMIT) * 100);
  root.innerHTML = String(html`
    <div class="page library-page">
      ${pagehead(
        'My Library',
        'Your private videos and documents, organized by folders.',
        html`<button class="btn btn-quiet btn-sm" type="button" data-sign-out>Sign out</button>`
      )}
      <section class="library-summary">
        <div>
          <span class="library-eyebrow">SIGNED IN</span>
          <strong>${user?.email || 'Account'}</strong>
        </div>
        <div>
          <span class="library-eyebrow">STORAGE</span>
          <strong>${bytesLabel(used)} <small>of 12 GiB</small></strong>
          <div class="library-meter" role="progressbar" aria-valuenow="${Math.round(percent)}" aria-valuemin="0" aria-valuemax="100">
            <i style="width:${percent}%"></i>
          </div>
        </div>
        <div>
          <span class="library-eyebrow">YOUR FILES</span>
          <strong>${items.length}</strong>
        </div>
      </section>
      <section class="library-panel">
        <div class="library-panel-head">
          <div><h2>Add materials</h2><p>Choose a folder to preserve its structure, or select individual files.</p></div>
          <div class="library-picker">
            <label class="btn btn-ghost btn-sm" for="libraryFolder">Choose folder</label>
            <input id="libraryFolder" type="file" webkitdirectory directory multiple hidden>
            <label class="btn btn-quiet btn-sm" for="libraryFiles">Choose files</label>
            <input id="libraryFiles" type="file" multiple hidden>
          </div>
        </div>
        <p class="library-formats">Videos: MP4, M4V, MOV, WebM, MKV, AVI · Documents: PDF, Office, CSV, text, ZIP</p>
        <div id="libraryUploads" class="library-uploads" aria-live="polite"></div>
      </section>
      <section class="library-list-panel">
        <div class="library-panel-head">
          <div><h2>Your files</h2><p>${items.length} private ${items.length === 1 ? 'file' : 'files'}</p></div>
          <input class="library-search" id="librarySearch" type="search" placeholder="Search files and folders" value="${filter}">
        </div>
        ${error ? html`<p class="library-error" role="alert">${error}</p>` : ''}
        ${getCloudSyncError() ? html`<p class="library-error" role="alert">Workspace sync issue: ${getCloudSyncError()}</p>` : ''}
        ${shown.length ? html`
          <div class="library-items">
            ${shown.map((item) => {
              const originalIndex = items.indexOf(item);
              return html`
                <article class="library-item">
                  <div class="library-file-icon">${item.kind === 'video' ? 'VIDEO' : item.name.split('.').pop().toUpperCase()}</div>
                  <div class="library-file-main">
                    <strong title="${item.name}">${item.name}</strong>
                    <span>${item.folder_path || 'My Library'} · ${bytesLabel(item.size_bytes)}</span>
                  </div>
                  <span class="library-kind">${item.kind}</span>
                  <button class="btn btn-quiet btn-sm" type="button" data-open-item="${originalIndex}">${item.kind === 'video' ? 'Play' : 'Open'}</button>
                  <button class="btn btn-quiet btn-sm" type="button" data-delete-item="${originalIndex}" aria-label="Delete ${item.name}">Delete</button>
                </article>
              `;
            })}
          </div>
        ` : html`<div class="library-empty"><strong>${filter ? 'No matching files' : 'Your library is empty'}</strong><span>Upload a folder or choose files to get started.</span></div>`}
      </section>
    </div>
  `);
  wireLibrary(root);
}

function wireLibrary(root) {
  if (root.dataset.libraryWired) return;
  root.dataset.libraryWired = 'true';
  on(root, 'input', '#librarySearch', (event) => {
    filter = event.target.value.trim().toLowerCase();
    renderLibrary(root);
    const search = root.querySelector('#librarySearch');
    search?.focus();
    search?.setSelectionRange(filter.length, filter.length);
  });
  on(root, 'change', '#libraryFiles, #libraryFolder', (event, input) => {
    handleFiles(root, [...(input.files || [])]);
  });
  on(root, 'click', '[data-sign-out]', async () => {
    try { await signOut(); location.reload(); }
    catch (error) { toast(error.message || 'Could not sign out', 'Account'); }
  });
  on(root, 'click', '[data-open-item]', async (event, button) => {
    const item = items[Number(button.dataset.openItem)];
    if (!item) return;
    if (item.kind === 'video') {
      const { QUEUE } = await import('../data.js');
      const video = QUEUE.find((entry) => entry.relPath === item.storage_path);
      if (video) openVideoPlayer(video);
      return;
    }
    try {
      const { createMediaUrl } = await import('../cloud.js');
      const popup = window.open('about:blank', '_blank');
      if (!popup) throw new Error('Allow pop-ups to open this document.');
      popup.opener = null;
      popup.location.replace(await createMediaUrl(item.storage_path));
    } catch (error) { toast(error.message || 'Could not open this file', 'Library'); }
  });
  on(root, 'click', '[data-delete-item]', async (event, button) => {
    const item = items[Number(button.dataset.deleteItem)];
    if (!item || !window.confirm(`Permanently delete "${item.name}"?`)) return;
    button.disabled = true;
    try {
      await deleteUserMedia(item);
      const { forgetUserMediaState } = await import('../store.js');
      forgetUserMediaState(item.storage_path);
      items = await listUserMedia();
      await refreshStoreLibrary();
      toast('File deleted', 'Library');
      renderLibrary(root);
    } catch (error) {
      button.disabled = false;
      toast(error.message || 'Could not delete this file', 'Library');
    }
  });
}

async function refreshStoreLibrary() {
  const { replaceUserMedia } = await import('../store.js');
  replaceUserMedia(items);
}

async function handleFiles(root, files) {
  if (uploadBusy || !files.length) return;
  const accepted = files.filter((file) => itemKind(file));
  const rejected = files.length - accepted.length;
  if (!accepted.length) {
    toast('Select supported video or document files.', 'Library');
    return;
  }
  if (rejected) toast(`${rejected} unsupported ${rejected === 1 ? 'file was' : 'files were'} skipped.`, 'Library');
  uploadBusy = true;
  const status = root.querySelector('#libraryUploads');
  const buttons = root.querySelectorAll('.library-picker label');
  buttons.forEach((button) => { button.setAttribute('aria-disabled', 'true'); });
  const outcomes = [];
  for (const [index, file] of accepted.entries()) {
    const kind = itemKind(file);
    if (status) {
      status.innerHTML = String(html`
        <div class="library-upload-row">
          <div><strong>${file.name}</strong><span>${bytesLabel(file.size)} · ${kind}</span></div>
          <div class="library-meter"><i id="libraryProgress" style="width:0%"></i></div>
          <span id="libraryProgressText">Preparing…</span>
        </div>
      `);
    }
    try {
      const duration = kind === 'video' ? await probeDuration(file) : null;
      await uploadUserMedia(file, getFolderPath(file), duration, (fraction) => {
        const bar = root.querySelector('#libraryProgress');
        const label = root.querySelector('#libraryProgressText');
        if (bar) bar.style.width = `${Math.round(fraction * 100)}%`;
        if (label) label.textContent = `${Math.round(fraction * 100)}%`;
      }, acceptedMime(file, kind));
      outcomes.push({ name: file.name, success: true });
    } catch (error) {
      outcomes.push({ name: file.name, success: false, error: error.message || 'Upload failed' });
    }
    if (index < accepted.length - 1 && status) {
      const failed = outcomes.filter((entry) => !entry.success);
      status.innerHTML = String(html`
        <div class="library-upload-result">${outcomes.length} of ${accepted.length} processed${failed.length ? ` · ${failed.length} failed` : ''}</div>
      `);
    }
  }
  uploadBusy = false;
  buttons.forEach((button) => { button.removeAttribute('aria-disabled'); });
  const failures = outcomes.filter((entry) => !entry.success);
  if (status) {
    status.innerHTML = String(html`
      <div class="library-upload-result">${outcomes.length - failures.length} uploaded${failures.length ? ` · ${failures.length} failed: ${failures.map((entry) => `${entry.name}: ${entry.error}`).join('; ')}` : ''}</div>
    `);
  }
  try {
    items = await listUserMedia();
    await refreshStoreLibrary();
    renderLibrary(root);
  } catch (error) {
    toast(error.message || 'Upload completed, but the library could not refresh.', 'Library');
  }
}

export function render(root) {
  filter = '';
  uploadBusy = false;
  if (!isCloudConfigured() || !getCloudUser()) {
    renderAuth(root);
    return;
  }
  items = hasCloudWorkspace() ? getCloudMediaItems() : [];
  renderLibrary(root);
}

/* ============================================================
   store.js — local-first persistence + media playback helpers
   ============================================================ */

import { QUEUE, ROADMAPS, REVISION, NOTES, START_DATE } from './data.js';
import { html, pill, qs } from './ui.js';
import { dialog, toast } from './chrome.js';

const LS_KEY = 'sm-state-v1';
let localDirHandle = null;
const blobUrlCache = new Map();
let serverAvailable = false;

export function hasLocalServer() {
  return serverAvailable;
}

export function hasGrantedFolder() {
  return !!localDirHandle;
}

export async function pickLocalMediaFolder() {
  if (!window.showDirectoryPicker) {
    throw new Error('Browser does not support File System Access API (use Chrome or Edge).');
  }
  localDirHandle = await window.showDirectoryPicker({ mode: 'read' });
  blobUrlCache.clear();
  return localDirHandle.name;
}

export async function resolveMediaUrl(relPath) {
  if (!relPath) return '';
  if (localDirHandle) {
    if (blobUrlCache.has(relPath)) return blobUrlCache.get(relPath);
    try {
      const parts = relPath.split('/').filter(Boolean);
      let dir = localDirHandle;
      for (let i = 0; i < parts.length - 1; i++) {
        dir = await dir.getDirectoryHandle(parts[i]);
      }
      const fh = await dir.getFileHandle(parts[parts.length - 1]);
      const file = await fh.getFile();
      const url = URL.createObjectURL(file);
      blobUrlCache.set(relPath, url);
      return url;
    } catch (e) { /* fall back to default */ }
  }
  const base = (state.settings?.mediaBaseUrl || '').replace(/\/+$/, '');
  const encoded = relPath.split('/').map((p) => encodeURIComponent(p)).join('/');
  return base ? `${base}/${encoded}` : `/media/${encoded}`;
}

const state = {
  progress: {},   // { [relPath]: { watchSec, cov, st, lastWatched } }
  tasks: {},      // { [YYYY-MM-DD]: [{ id, title, meta, dur, durMin, videoId, relPath, done }] }
  dailyLog: {},   // { [YYYY-MM-DD]: seconds }
  focusLog: {},   // { [YYYY-MM-DD]: seconds }
  focusSessions: [], // [{ start, end, phase, dur, st, track, task, note }]
  revision: { cards: null, history: [], right: 0, total: 0 },
  notes: null,
  settings: { threshold: 90, switches: {} },
  clips: {},
};

let saveTimer = null;

export function todayISO() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function fmtHMS(sec) {
  const total = Math.max(0, Math.round(sec || 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function getMediaUrl(relPath) {
  if (!relPath) return '';
  return '/media/' + relPath.split('/').map((p) => encodeURIComponent(p)).join('/');
}

function addDaysISO(iso, delta) {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + delta);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

function shiftScheduleToStartDate() {
  let earliest = null;
  for (const v of QUEUE) {
    if (v.dateStart && (!earliest || v.dateStart < earliest)) {
      earliest = v.dateStart;
    }
  }
  if (!earliest || earliest >= START_DATE) return;
  const [y1, m1, d1] = earliest.split('-').map(Number);
  const [y2, m2, d2] = START_DATE.split('-').map(Number);
  const diffDays = Math.round((new Date(y2, m2 - 1, d2) - new Date(y1, m1 - 1, d1)) / 86400000);
  if (diffDays <= 0) return;
  for (const v of QUEUE) {
    if (v.dateStart) v.dateStart = addDaysISO(v.dateStart, diffDays);
    if (v.dateEnd) v.dateEnd = addDaysISO(v.dateEnd, diffDays);
  }
}

function hydrateVideos() {
  shiftScheduleToStartDate();
  const thresh = getCompletionThreshold();
  for (const v of QUEUE) {
    const saved = v.relPath ? state.progress[v.relPath] : null;
    if (saved) {
      v.watchSec = saved.watchSec || 0;
      v.watch = fmtHMS(v.watchSec);
      v.cov = typeof saved.cov === 'number' ? saved.cov : (v.durSec > 0 ? Math.min(100, (v.watchSec / v.durSec) * 100) : 0);
      v.st = saved.st || (v.cov >= thresh ? 'done' : v.watchSec > 0 ? 'progress' : 'incomplete');
      v.lastWatched = saved.lastWatched || 0;
    }
  }
  syncRoadmaps();
}

function syncRoadmaps() {
  for (const rm of ROADMAPS) {
    const vids = QUEUE.filter((v) => v.track.toLowerCase() === rm.id);
    if (!vids.length) continue;
    rm.total = vids.length;
    rm.done = vids.filter((v) => v.st === 'done').length;
    const totalSec = vids.reduce((s, v) => s + (v.durSec || 0), 0);
    const watchSec = vids.reduce((s, v) => s + (v.watchSec || 0), 0);
    rm.pct = totalSec > 0 ? Number(((watchSec / totalSec) * 100).toFixed(1)) : 0;

    for (const ph of rm.phases) {
      const pv = vids.filter((v) => v.folder === ph.name);
      if (!pv.length) continue;
      const pTotal = pv.reduce((s, v) => s + (v.durSec || 0), 0);
      const pWatch = pv.reduce((s, v) => s + (v.watchSec || 0), 0);
      ph.pct = pTotal > 0 ? Math.round((pWatch / pTotal) * 100) : 0;
    }
  }
}

function persistLocal() {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(state));
  } catch (e) { /* ignore quota */ }
}

function scheduleServerSave() {
  persistLocal();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    fetch('/api/state', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(state),
    }).catch(() => { /* static mode fallback */ });
  }, 300);
}

export async function initStore() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed.progress) state.progress = parsed.progress;
      if (parsed.tasks) state.tasks = parsed.tasks;
      if (parsed.dailyLog) state.dailyLog = parsed.dailyLog;
      if (parsed.focusLog) state.focusLog = parsed.focusLog;
      if (Array.isArray(parsed.focusSessions)) state.focusSessions = parsed.focusSessions;
      if (parsed.revision) state.revision = parsed.revision;
      if (Array.isArray(parsed.notes)) state.notes = parsed.notes;
      if (parsed.settings) state.settings = parsed.settings;
      if (parsed.clips) state.clips = parsed.clips;
    }
  } catch (e) { /* ignore */ }

  try {
    const ctrl = new AbortController();
    const tid = setTimeout(() => ctrl.abort(), 1200);
    const res = await fetch('/api/state', { signal: ctrl.signal });
    clearTimeout(tid);
    if (res.ok && (res.headers.get('content-type') || '').includes('json')) {
      serverAvailable = true;
      const srv = await res.json();
      if (srv.progress && Object.keys(srv.progress).length) state.progress = srv.progress;
      if (srv.tasks && Object.keys(srv.tasks).length) state.tasks = srv.tasks;
      if (srv.dailyLog && Object.keys(srv.dailyLog).length) state.dailyLog = srv.dailyLog;
      if (srv.focusLog && Object.keys(srv.focusLog).length) state.focusLog = srv.focusLog;
      if (Array.isArray(srv.focusSessions) && srv.focusSessions.length) state.focusSessions = srv.focusSessions;
      if (srv.revision && (srv.revision.total || srv.revision.cards)) state.revision = srv.revision;
      if (Array.isArray(srv.notes) && srv.notes.length) state.notes = srv.notes;
      if (srv.settings && Object.keys(srv.settings).length) state.settings = srv.settings;
      if (srv.clips && Object.keys(srv.clips).length) state.clips = srv.clips;
      persistLocal();
      hydrateVideos();
      return true;
    }
  } catch (e) { /* static mode */ }

  hydrateVideos();
  const nc = document.querySelector('[data-nav="notes"] .cnt');
  if (nc) nc.textContent = String((state.notes || []).length);
  return false;
}

const ASK_KEY_LS = 'meridian_ask_key_v1';

export function getAskKeyStatus() {
  try {
    const raw = localStorage.getItem(ASK_KEY_LS);
    if (!raw) return { hasKey: false, valid: false, model: '', masked: '' };
    const parsed = JSON.parse(raw);
    const k = String(parsed.key || '').trim();
    if (!k) return { hasKey: false, valid: false, model: '', masked: '' };
    return {
      hasKey: true,
      valid: !!parsed.valid,
      model: parsed.model || 'gemini-2.5-flash',
      masked: '••••••••••••',
    };
  } catch (e) {
    return { hasKey: false, valid: false, model: '', masked: '' };
  }
}

export function getAskKeySecret() {
  try {
    const parsed = JSON.parse(localStorage.getItem(ASK_KEY_LS) || '{}');
    return parsed.valid && parsed.key ? String(parsed.key).trim() : '';
  } catch (e) {
    return '';
  }
}

export async function verifyAndSaveAskKey(rawKey) {
  const key = String(rawKey || '').trim();
  if (!key || key.length < 12) {
    return { ok: false, error: 'Please paste a valid Gemini API key.' };
  }
  const models = ['gemini-2.5-flash', 'gemini-3.5-flash-lite', 'gemini-2.0-flash'];
  let lastErr = 'API key was rejected by Gemini.';
  for (const model of models) {
    try {
      const ctrl = new AbortController();
      const tid = setTimeout(() => ctrl.abort(), 8000);
      const res = await fetch('https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`,
        },
        body: JSON.stringify({
          model,
          messages: [{ role: 'user', content: 'ok' }],
          max_tokens: 4,
        }),
        signal: ctrl.signal,
      });
      clearTimeout(tid);
      if (res.ok) {
        localStorage.setItem(ASK_KEY_LS, JSON.stringify({
          key,
          valid: true,
          model,
          verifiedAt: Date.now(),
        }));
        return { ok: true, model };
      }
      if (res.status === 401 || res.status === 403) {
        lastErr = 'Invalid API key (unauthorized).';
        break;
      }
      lastErr = `Verification failed (HTTP ${res.status}).`;
    } catch (e) {
      lastErr = e.name === 'AbortError' ? 'Verification timed out.' : 'Network error verifying key.';
    }
  }
  return { ok: false, error: lastErr };
}

export function clearAskKey() {
  try { localStorage.removeItem(ASK_KEY_LS); } catch (e) { /* ignore */ }
}

export function getTasksForDate(dateStr) {
  if (!state.tasks[dateStr]) state.tasks[dateStr] = [];
  return state.tasks[dateStr];
}

export function getAllTasksMap() {
  return state.tasks;
}

export function addTaskToDate(dateStr, task) {
  const list = getTasksForDate(dateStr);
  list.push({
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    done: false,
    ...task,
  });
  scheduleServerSave();
  return list;
}

export function saveTasks() {
  scheduleServerSave();
}

export function getDailyWatchedSec(dateStr) {
  return state.dailyLog[dateStr] || 0;
}

export function addDailyWatchedSec(dateStr, deltaSec) {
  const cur = state.dailyLog[dateStr] || 0;
  state.dailyLog[dateStr] = Math.max(0, cur + deltaSec);
  scheduleServerSave();
}

export function getAllDailyLog() {
  return state.dailyLog;
}

export function getAllFocusLog() {
  return state.focusLog;
}

export function getFocusSessions() {
  return state.focusSessions;
}

export function recordFocusSession(session, sec = 0) {
  if (session) {
    state.focusSessions.unshift(session);
  }
  if (sec > 0) {
    const today = todayISO();
    state.focusLog[today] = (state.focusLog[today] || 0) + sec;
  }
  scheduleServerSave();
}

export function getWeeklyTrend() {
  const [y, m, d] = START_DATE.split('-').map(Number);
  const base = new Date(y, m - 1, d);
  const points = [];
  for (let w = 0; w < 6; w++) {
    const start = new Date(base);
    start.setDate(base.getDate() + w * 7);
    const label = start.toLocaleDateString('en-US', { month: 'short', day: '2-digit' });
    let studySec = 0;
    let focusSec = 0;
    for (let i = 0; i < 7; i++) {
      const dt = new Date(start);
      dt.setDate(start.getDate() + i);
      const iso = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
      studySec += state.dailyLog[iso] || 0;
      focusSec += state.focusLog[iso] || 0;
    }
    points.push({
      label,
      study: Number((studySec / 3600).toFixed(2)),
      focus: Number((focusSec / 3600).toFixed(2)),
    });
  }
  return points;
}

export function getHeatmap84() {
  const today = new Date();
  const levels = [];
  for (let i = 83; i >= 0; i--) {
    const dt = new Date(today);
    dt.setDate(today.getDate() - i);
    const iso = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
    const sec = (state.dailyLog[iso] || 0) + (state.focusLog[iso] || 0);
    const totalMin = sec / 60;
    const lvl = totalMin >= 120 ? 4 : totalMin >= 60 ? 3 : totalMin >= 30 ? 2 : totalMin > 0 ? 1 : 0;
    levels.push({ date: iso, level: lvl, hours: (sec / 3600).toFixed(2) });
  }
  return levels;
}

export function getRoadmaps() {
  if (!Array.isArray(state.roadmaps)) {
    state.roadmaps = ROADMAPS.map((r) => ({
      ...r,
      phases: r.phases.map((p) => ({ ...p, topics: [...p.topics] })),
    }));
  }
  return state.roadmaps;
}

export function saveRoadmaps() {
  scheduleServerSave();
}

export function downloadBackupJSON() {
  const payload = JSON.stringify({ ...state, askKeyPresent: getAskKeyStatus().valid }, null, 2);
  const blob = new Blob([payload], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `meridian-backup-${todayISO()}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
  if (serverAvailable) {
    fetch('/api/backup', { method: 'POST' }).catch(() => {});
  }
  toast('Backup downloaded', 'Backup');
}

export function promptRestoreBackup() {
  const inp = document.createElement('input');
  inp.type = 'file';
  inp.accept = 'application/json,.json';
  inp.addEventListener('change', async () => {
    const file = inp.files && inp.files[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (typeof parsed !== 'object' || !parsed) throw new Error('Invalid backup');
      dialog({
        title: 'Restore backup?',
        sub: `Replace current study data with ${file.name}?`,
        body: '<p style="font-size:var(--t-sm);color:var(--muted)">Your current progress, tasks, notes, and revision history will be replaced.</p>',
        confirm: 'Restore backup',
        onConfirm: () => {
          for (const k of ['progress', 'tasks', 'dailyLog', 'focusLog', 'focusSessions', 'revision', 'notes', 'settings', 'clips', 'roadmaps']) {
            if (k in parsed) state[k] = parsed[k];
          }
          persistLocal();
          if (serverAvailable) {
            fetch('/api/state', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(state) }).catch(() => {});
          }
          toast('Backup restored — reloading…', 'Backup');
          setTimeout(() => location.reload(), 400);
        },
      });
    } catch (e) {
      toast('Invalid JSON backup file', 'Backup');
    }
  });
  inp.click();
}

export function getRevisionState() {
  if (!Array.isArray(state.revision.cards)) {
    state.revision.cards = REVISION.cards.map((c) => ({ ...c }));
  } else {
    const existingIds = new Set(state.revision.cards.map((c) => c.id));
    for (const c of REVISION.cards) {
      if (!existingIds.has(c.id)) {
        state.revision.cards.push({ ...c });
      }
    }
  }
  return state.revision;
}

export function saveRevisionState() {
  scheduleServerSave();
}

export function getNotes() {
  if (!Array.isArray(state.notes)) {
    state.notes = NOTES.map((n) => ({ ...n }));
  } else {
    const existingIds = new Set(state.notes.map((n) => n.id));
    for (const n of NOTES) {
      if (!existingIds.has(n.id)) {
        state.notes.push({ ...n });
      }
    }
  }
  return state.notes;
}

export function saveNotes() {
  const nc = document.querySelector('[data-nav="notes"] .cnt');
  if (nc) nc.textContent = String((state.notes || []).length);
  scheduleServerSave();
}

export function getSettingsState() {
  if (!state.settings) state.settings = { threshold: 90, switches: {} };
  return state.settings;
}

export function getCompletionThreshold() {
  return Number(state.settings?.threshold) || 90;
}

export function getPlaybackRate() {
  return Number(state.settings?.playbackRate) || 1;
}

export function setPlaybackRate(rate) {
  if (!state.settings) state.settings = { threshold: 90, switches: {} };
  state.settings.playbackRate = Number(rate) || 1;
  scheduleServerSave();
}

export function saveSettingsState() {
  scheduleServerSave();
}

export function saveVideoProgress(video, newWatchSec, deltaSec = 0) {
  if (!video || !video.relPath) return;
  const clamped = video.durSec > 0 ? Math.min(video.durSec, Math.max(0, newWatchSec)) : Math.max(0, newWatchSec);
  const cov = video.durSec > 0 ? Number(((clamped / video.durSec) * 100).toFixed(1)) : 0;
  const st = cov >= getCompletionThreshold() ? 'done' : clamped > 0 ? 'progress' : 'incomplete';

  video.watchSec = clamped;
  video.watch = fmtHMS(clamped);
  video.cov = cov;
  video.st = st;
  video.lastWatched = Date.now();

  state.progress[video.relPath] = {
    watchSec: clamped,
    cov,
    st,
    lastWatched: video.lastWatched,
  };

  if (deltaSec > 0) {
    const today = todayISO();
    state.dailyLog[today] = (state.dailyLog[today] || 0) + deltaSec;
  }

  syncRoadmaps();
  scheduleServerSave();
}

export function getVideoClips(relPath) {
  if (!state.clips) state.clips = {};
  if (!state.clips[relPath]) state.clips[relPath] = [];
  return state.clips[relPath];
}

export function addVideoClip(relPath, clip) {
  const list = getVideoClips(relPath);
  list.push({ id: Date.now(), ...clip });
  scheduleServerSave();
  return list;
}

export function extractCardsFromText(text, source) {
  const rev = getRevisionState();
  let added = 0;
  if (/\{\{.+?\}\}/.test(text)) {
    rev.cards.push({ id: Date.now() + added, bucket: 'new', type: 'Cloze', source, question: text, explain: `From ${source}` });
    added += 1;
  }
  const qa = text.match(/^(.+?)::(.+)$/);
  if (qa && !/\{\{/.test(text)) {
    rev.cards.push({
      id: Date.now() + added + 1,
      bucket: 'new',
      type: 'Cloze',
      source,
      question: `${qa[1].trim()} → {{${qa[2].trim()}}}`,
      explain: `Extracted from ${source}`,
    });
    added += 1;
  }
  if (added) saveRevisionState();
  return added;
}

export function openVideoPlayer(video, { onProgress, onAddToPlan, seekSec } = {}) {
  if (!video) return;
  const mediaUrl = getMediaUrl(video.relPath);
  let lastSavedTime = video.watchSec || 0;
  const clips = getVideoClips(video.relPath);

  dialog({
    title: video.t,
    sub: `${video.track} · ${video.folder} · ${video.dur}`,
    body: String(html`
      <div class="formrow">
        <video id="smPlayer" controls preload="metadata"
               style="width:100%;max-height:340px;border-radius:var(--r-sm);background:#000"
               src="${mediaUrl}">
          Your browser does not support HTML5 video.
        </video>
      </div>
      <div class="formrow" style="display:flex;align-items:center;justify-content:space-between;gap:var(--s3)">
        <div>
          <label>Coverage</label>
          <div class="q-cov" style="width:180px">
            <span class="bar accent" style="flex:1"><i id="smCovBar" style="width:${Math.max(video.cov || 0, 0.8)}%"></i></span>
            <span class="v" id="smCovVal" style="width:44px">${(video.cov || 0).toFixed(1)}%</span>
          </div>
        </div>
        <div>
          <label>Watched</label>
          <div class="num" id="smWatchVal" style="font-size:var(--t-body)">${video.watch} / ${video.dur}</div>
        </div>
        <div id="smStatusPill">${video.file === 'ok' ? pill(video.st) : html`<span class="pill pill-neg">Missing</span>`}</div>
      </div>
      <div class="formrow" style="display:flex;gap:var(--s2);align-items:center">
        <input id="smTsNote" placeholder="Jot timestamp note (supports {{cloze}} or Q::A)…" style="flex:1">
        <button class="btn btn-ghost btn-sm" type="button" id="smTsSave">Save note</button>
        <button class="btn btn-quiet btn-sm" type="button" id="smClipBtn">Clip</button>
      </div>
      <div id="smClipsRow" style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:var(--s2)">
        ${clips.map((c) => html`
          <button type="button" class="pill pill-info" data-jump-clip="${c.sec}" style="cursor:pointer;border:0">@${c.hms} · ${c.label}</button>
        `)}
      </div>
      <div style="display:flex;align-items:center;gap:var(--s2);margin-top:var(--s2)">
        <button class="btn btn-ghost btn-sm" type="button" id="smAddPlan">Add to today's plan</button>
        <button class="btn btn-quiet btn-sm" type="button" id="smMarkDone">Mark complete</button>
        <button class="btn btn-quiet btn-sm" type="button" id="smTranscribeBtn">Transcribe</button>
        <select id="smSpeed" class="select" aria-label="Playback speed" style="margin-left:auto;height:28px;width:76px;font-size:var(--t-xs)">
          ${[1, 1.25, 1.5, 1.75, 2].map((r) => html`
            <option value="${r}" ${getPlaybackRate() === r ? 'selected' : ''}>${r}×</option>
          `)}
        </select>
      </div>
    `),
    confirm: 'Close player',
    cancel: 'Reset progress',
    onConfirm: () => {
      const vidEl = qs('#smPlayer');
      if (vidEl && !Number.isNaN(vidEl.currentTime)) {
        const cur = vidEl.currentTime;
        const delta = cur > lastSavedTime ? Math.min(10, cur - lastSavedTime) : 0;
        saveVideoProgress(video, Math.max(video.watchSec || 0, cur), delta);
        if (onProgress) onProgress(video);
      }
    },
  });

  // Wire video element events after dialog mounts
  requestAnimationFrame(async () => {
    const vidEl = qs('#smPlayer');
    if (vidEl && (localDirHandle || state.settings?.mediaBaseUrl)) {
      const resolved = await resolveMediaUrl(video.relPath);
      if (resolved && vidEl.getAttribute('src') !== resolved) vidEl.src = resolved;
    }
    const covBar = qs('#smCovBar');
    const covVal = qs('#smCovVal');
    const watchVal = qs('#smWatchVal');
    const addBtn = qs('#smAddPlan');
    const doneBtn = qs('#smMarkDone');
    const tsNoteInp = qs('#smTsNote');
    const tsSaveBtn = qs('#smTsSave');
    const clipBtn = qs('#smClipBtn');
    const clipsRow = qs('#smClipsRow');
    const transBtn = qs('#smTranscribeBtn');

    const attachSubtitleTrack = () => {
      if (!vidEl || vidEl.querySelector('track')) return;
      const trk = document.createElement('track');
      trk.kind = 'subtitles';
      trk.label = 'English';
      trk.srclang = 'en';
      trk.default = true;
      trk.src = `/api/subtitle?rel=${encodeURIComponent(video.relPath)}`;
      vidEl.appendChild(trk);
      if (vidEl.textTracks && vidEl.textTracks[0]) vidEl.textTracks[0].mode = 'showing';
    };

    if (transBtn && video.relPath) {
      const subUrl = `/api/subtitle?rel=${encodeURIComponent(video.relPath)}`;
      fetch(subUrl).then((r) => {
        if (r.ok) {
          attachSubtitleTrack();
          transBtn.textContent = 'Subtitles ready';
          transBtn.disabled = true;
        }
      }).catch(() => {});

      transBtn.addEventListener('click', async () => {
        transBtn.disabled = true;
        transBtn.textContent = 'Transcribing…';
        try {
          const res = await fetch('/api/transcribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ relPath: video.relPath }),
          });
          const data = await res.json();
          if (res.ok && data.ok) {
            attachSubtitleTrack();
            transBtn.textContent = 'Subtitles ready';
            toast(`Subtitles ready for <b>${video.t}</b>`, 'Subtitles');
          } else {
            transBtn.disabled = false;
            transBtn.textContent = 'Transcribe';
            toast(data.error || 'Transcription failed (requires local server.py)', 'Subtitles');
          }
        } catch (e) {
          transBtn.disabled = false;
          transBtn.textContent = 'Transcribe';
          toast('Transcribe requires local server.py', 'Subtitles');
        }
      });
    }

    const paintClips = () => {
      if (!clipsRow) return;
      const list = getVideoClips(video.relPath);
      clipsRow.innerHTML = list.map((c) =>
        `<button type="button" class="pill pill-info" data-jump-clip="${c.sec}" style="cursor:pointer;border:0">@${c.hms} · ${c.label}</button>`
      ).join('');
    };

    if (clipsRow && vidEl) {
      clipsRow.addEventListener('click', (e) => {
        const b = e.target.closest('[data-jump-clip]');
        if (!b) return;
        vidEl.currentTime = Number(b.dataset.jumpClip || 0);
        vidEl.play().catch(() => {});
      });
    }

    if (clipBtn && vidEl) {
      clipBtn.addEventListener('click', () => {
        const sec = Math.floor(vidEl.currentTime || 0);
        const hms = fmtHMS(sec);
        const label = (tsNoteInp && tsNoteInp.value.trim()) || 'Bookmark';
        addVideoClip(video.relPath, { sec, hms, label });
        paintClips();
        toast(`Bookmarked clip at <b>@${hms}</b>`, 'Clip');
      });
    }

    if (tsSaveBtn && tsNoteInp && vidEl) {
      tsSaveBtn.addEventListener('click', () => {
        const rawText = tsNoteInp.value.trim();
        if (!rawText) return toast('Write a quick note first', 'Notes');
        const sec = Math.floor(vidEl.currentTime || 0);
        const hms = fmtHMS(sec);
        const line = `@${hms} ${rawText}`;
        const notes = getNotes();
        let note = notes.find((n) => n.relPath === video.relPath);
        if (!note) {
          note = {
            id: Date.now(),
            title: video.t,
            tags: [video.track.toLowerCase(), 'video-note'],
            when: todayISO(),
            track: `${video.track} · ${video.folder}`,
            relPath: video.relPath,
            excerpt: line.slice(0, 110),
            body: [line],
          };
          notes.unshift(note);
        } else {
          note.body.push(line);
          note.excerpt = line.slice(0, 110);
        }
        saveNotes();
        const extracted = extractCardsFromText(rawText, `Video · ${video.t}`);
        tsNoteInp.value = '';
        toast(`Saved note @${hms}${extracted ? ` + ${extracted} card` : ''}`, 'Notes');
      });
    }

    if (vidEl) {
      vidEl.playbackRate = getPlaybackRate();
      vidEl.addEventListener('loadedmetadata', () => {
        vidEl.playbackRate = getPlaybackRate();
        const targetTime = typeof seekSec === 'number' ? seekSec : video.watchSec;
        if (targetTime > 0 && targetTime < (vidEl.duration || Infinity) - 1) {
          vidEl.currentTime = targetTime;
        }
      });

      let lastTick = 0;
      const syncUI = (forceSave = false) => {
        const cur = vidEl.currentTime || 0;
        const now = Date.now();
        if (forceSave || now - lastTick >= 2000) {
          const delta = cur > lastSavedTime ? Math.min(5, cur - lastSavedTime) : 0;
          lastSavedTime = cur;
          lastTick = now;
          saveVideoProgress(video, Math.max(video.watchSec || 0, cur), delta);
          if (covBar) covBar.style.width = `${Math.max(video.cov, 0.8)}%`;
          if (covVal) covVal.textContent = `${video.cov.toFixed(1)}%`;
          if (watchVal) watchVal.textContent = `${video.watch} / ${video.dur}`;
          if (onProgress) onProgress(video);
        }
      };

      vidEl.addEventListener('timeupdate', () => syncUI(false));
      vidEl.addEventListener('pause', () => syncUI(true));
      vidEl.addEventListener('ended', () => {
        saveVideoProgress(video, video.durSec || vidEl.duration || 0, 0);
        if (onProgress) onProgress(video);
      });
    }

    const speedSel = qs('#smSpeed');
    if (speedSel && vidEl) {
      speedSel.addEventListener('change', () => {
        const r = Number(speedSel.value) || 1;
        vidEl.playbackRate = r;
        setPlaybackRate(r);
        toast(`Playback speed saved: <b>${r}×</b>`, 'Playback');
      });
    }

    if (addBtn) {
      addBtn.addEventListener('click', () => {
        const mins = Math.max(10, Math.min(180, Math.round((video.durSec || 1800) / 60)));
        addTaskToDate(todayISO(), {
          title: video.t,
          meta: `${video.roadmap || video.track} · ${video.folder}`,
          dur: `${mins} min`,
          durMin: mins,
          videoId: video.id,
          relPath: video.relPath,
        });
        toast(`Added <b>${video.t}</b> to today's plan`, 'Planner');
        if (onAddToPlan) onAddToPlan(video);
      });
    }

    if (doneBtn) {
      doneBtn.addEventListener('click', () => {
        saveVideoProgress(video, video.durSec || 1, 0);
        if (covBar) covBar.style.width = '100%';
        if (covVal) covVal.textContent = '100.0%';
        if (watchVal) watchVal.textContent = `${video.dur} / ${video.dur}`;
        toast(`Marked <b>${video.t}</b> complete`, 'Study Queue');
        if (onProgress) onProgress(video);
      });
    }
  });
}

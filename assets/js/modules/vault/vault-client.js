/* ============================================================
   vault-client.js — the only place that talks to /api/vault.

   Two modes, chosen at runtime:
     server  — Python backend present, notes are real .md files
     local   — static host (Cloudflare/Vercel), notes live in
               localStorage under the same shape, and Export
               still produces real .md files via a zip download.

   Every screen imports from here, never from fetch directly.
   ============================================================ */

const API = '/api/vault';
const LS_KEY = 'meridian-vault-v1';

let mode = 'unknown'; // 'server' | 'local'

/* ---------------- local fallback store ---------------- */

function lsRead() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) return JSON.parse(raw);
  } catch (e) { /* private mode */ }
  return { notes: [], lessons: [], daily: {} };
}

function lsWrite(db) {
  try { localStorage.setItem(LS_KEY, JSON.stringify(db)); } catch (e) { /* quota */ }
}

function slugify(s) {
  return String(s).toLowerCase().replace(/[^\w\s-]/g, '').trim().replace(/[\s_-]+/g, '-').slice(0, 80) || 'untitled';
}

function excerptOf(body) {
  for (const raw of String(body).split('\n')) {
    const line = raw.trim();
    if (!line || /^(#|>|---|\||```)/.test(line)) continue;
    return line.replace(/\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g, '$1').replace(/[*_`]/g, '').slice(0, 150);
  }
  return '';
}

function localRecord(n) {
  return {
    ...n,
    excerpt: n.excerpt || excerptOf(n.body || ''),
    words: (n.body || '').split(/\s+/).filter(Boolean).length,
    mtime: n.mtime || Date.now(),
  };
}

/* ---------------- mode detection ---------------- */

export async function detectMode() {
  if (mode !== 'unknown') return mode;
  try {
    const ctrl = new AbortController();
    const tid = setTimeout(() => ctrl.abort(), 1200);
    const res = await fetch(`${API}/stats`, { headers: { Accept: 'application/json' }, signal: ctrl.signal });
    clearTimeout(tid);
    const ct = res.headers.get('content-type') || '';
    if (res.ok && ct.includes('application/json')) {
      mode = 'server';
      return mode;
    }
  } catch (e) { /* no backend */ }
  mode = 'local';
  return mode;
}

export function currentMode() { return mode; }

/* ---------------- reads ---------------- */

export async function listNotes(kind = 'notes') {
  if (await detectMode() === 'server') {
    const res = await fetch(`${API}/notes?kind=${encodeURIComponent(kind)}`);
    if (res.ok) return (await res.json()).notes || [];
  }
  const db = lsRead();
  const arr = kind === 'daily' ? Object.values(db.daily || {}) : (db[kind] || []);
  return arr.map(localRecord).sort((a, b) => (b.mtime || 0) - (a.mtime || 0));
}

export async function readNote(path) {
  if (await detectMode() === 'server') {
    const res = await fetch(`${API}/note?path=${encodeURIComponent(path)}`);
    if (res.ok) return await res.json();
    return null;
  }
  const db = lsRead();
  const all = [...(db.notes || []), ...(db.lessons || []), ...Object.values(db.daily || {})];
  const note = all.find((n) => n.path === path);
  if (!note) return null;
  return { note: localRecord(note), backlinks: localBacklinks(db, note), outgoing: [] };
}

function localBacklinks(db, note) {
  const needles = [note.title.toLowerCase(), note.slug.toLowerCase()];
  const out = [];
  for (const other of [...(db.notes || []), ...(db.lessons || [])]) {
    if (other.path === note.path) continue;
    const links = [...String(other.body || '').matchAll(/\[\[([^\]|#]+)/g)].map((m) => m[1].trim().toLowerCase());
    if (links.some((l) => needles.includes(l) || slugify(l) === note.slug)) {
      out.push({ path: other.path, title: other.title, excerpt: excerptOf(other.body), kind: 'notes' });
    }
  }
  return out;
}

export async function searchNotes(q) {
  const query = String(q || '').trim().toLowerCase();
  if (!query) return [];
  if (await detectMode() === 'server') {
    const res = await fetch(`${API}/search?q=${encodeURIComponent(query)}`);
    if (res.ok) return (await res.json()).hits || [];
  }
  const db = lsRead();
  const all = [...(db.notes || []), ...(db.lessons || []), ...Object.values(db.daily || {})];
  return all
    .filter((n) => `${n.title} ${(n.tags || []).join(' ')} ${n.body}`.toLowerCase().includes(query))
    .map((n) => ({ ...localRecord(n), kind: 'notes' }))
    .slice(0, 40);
}

export async function vaultStats() {
  if (await detectMode() === 'server') {
    const res = await fetch(`${API}/stats`);
    if (res.ok) return await res.json();
  }
  const db = lsRead();
  return {
    root: 'localStorage',
    notes: (db.notes || []).length,
    lessons: (db.lessons || []).length,
    daily: Object.keys(db.daily || {}).length,
    links: [...(db.notes || []), ...(db.lessons || [])]
      .reduce((s, n) => s + (String(n.body || '').match(/\[\[/g) || []).length, 0),
    words: (db.notes || []).reduce((s, n) => s + String(n.body || '').split(/\s+/).filter(Boolean).length, 0),
  };
}

/* ---------------- writes ---------------- */

export async function saveNote({ path = null, title, body, tags = [], lesson = '', kind = 'notes' }) {
  if (await detectMode() === 'server') {
    const res = await fetch(`${API}/note`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path, title, body, tags, lesson, kind }),
    });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Save failed');
    return (await res.json()).note;
  }

  const db = lsRead();
  const now = new Date().toISOString();
  const bucket = kind === 'daily' ? 'daily' : kind;
  const list = kind === 'daily' ? Object.values(db.daily || {}) : (db[bucket] || []);

  let rec = path ? list.find((n) => n.path === path) : null;
  if (!rec) {
    const slug = slugify(title);
    let p = `${kind}/${slug}.md`;
    let n = 2;
    const taken = new Set([...(db.notes || []), ...(db.lessons || []), ...Object.values(db.daily || {})].map((x) => x.path));
    while (taken.has(p)) { p = `${kind}/${slug}-${n}.md`; n++; }
    rec = { path: p, slug, created: now, mtime: Date.now() };
    if (kind === 'daily') { db.daily = db.daily || {}; db.daily[slug] = rec; }
    else { db[bucket] = db[bucket] || []; db[bucket].unshift(rec); }
  }
  Object.assign(rec, { title, body, tags, lesson, updated: now, mtime: Date.now() });
  lsWrite(db);
  return localRecord(rec);
}

export async function deleteNote(path) {
  if (await detectMode() === 'server') {
    const res = await fetch(`${API}/delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path }),
    });
    return res.ok;
  }
  const db = lsRead();
  db.notes = (db.notes || []).filter((n) => n.path !== path);
  db.lessons = (db.lessons || []).filter((n) => n.path !== path);
  if (db.daily) delete db.daily[path.replace(/^daily\//, '').replace(/\.md$/, '')];
  lsWrite(db);
  return true;
}

/* ---------------- daily note ---------------- */

export async function ensureDaily(date = null) {
  const d = date || new Date().toISOString().slice(0, 10);
  if (await detectMode() === 'server') {
    const res = await fetch(`${API}/daily?date=${d}`);
    if (res.ok) return (await res.json()).note;
  }
  const db = lsRead();
  db.daily = db.daily || {};
  if (!db.daily[d]) {
    const pretty = new Date(d + 'T00:00:00').toLocaleDateString('en-US', {
      weekday: 'long', day: '2-digit', month: 'long', year: 'numeric',
    });
    db.daily[d] = {
      path: `daily/${d}.md`,
      slug: d,
      title: pretty,
      tags: ['daily'],
      created: d,
      updated: d,
      mtime: Date.now(),
      body: `# ${pretty}\n\n## Sessions\n\n## What I got through\n\n## Open questions\n\n`,
    };
    lsWrite(db);
  }
  return localRecord(db.daily[d]);
}

export async function appendDaily(text, { date = null, section = 'What I got through' } = {}) {
  const d = date || new Date().toISOString().slice(0, 10);
  if (await detectMode() === 'server') {
    const res = await fetch(`${API}/daily/append`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, date: d, section }),
    });
    if (res.ok) return (await res.json()).note;
  }
  const note = await ensureDaily(d);
  const stamp = new Date().toTimeString().slice(0, 5);
  const entry = `- **${stamp}** — ${text.trim()}`;
  const heading = `## ${section}`;
  let body = note.body || '';
  if (body.includes(heading)) {
    const start = body.indexOf(heading) + heading.length;
    const next = body.indexOf('\n## ', start);
    const at = next === -1 ? body.length : next + 1;
    body = body.slice(0, at).replace(/\s*$/, '\n') + entry + '\n' + body.slice(at);
  } else {
    body = body.replace(/\s*$/, '') + `\n\n${heading}\n\n${entry}\n`;
  }
  return saveNote({ path: note.path, title: note.title, body, tags: note.tags, kind: 'daily' });
}

/* ---------------- export ---------------- */

/** Download the whole vault as a .zip of real .md files. */
export async function exportVaultZip() {
  if (await detectMode() === 'server') {
    window.location.href = `${API}/export.zip`;
    return;
  }
  // Local mode: build the zip in the browser with a minimal store-only writer.
  const db = lsRead();
  const files = [
    ...(db.notes || []).map((n) => [n.path, toMarkdown(n)]),
    ...(db.lessons || []).map((n) => [n.path, toMarkdown(n)]),
    ...Object.values(db.daily || {}).map((n) => [n.path, toMarkdown(n)]),
  ];
  const blob = await zipStore(files);
  triggerDownload(blob, 'meridian-vault.zip');
}

function toMarkdown(n) {
  const fm = ['---', `title: ${n.title}`];
  if (n.tags && n.tags.length) fm.push(`tags: ${n.tags.join(', ')}`);
  if (n.lesson) fm.push(`lesson: ${n.lesson}`);
  if (n.created) fm.push(`created: ${n.created}`);
  if (n.updated) fm.push(`updated: ${n.updated}`);
  fm.push('---', '');
  return fm.join('\n') + '\n' + (n.body || '');
}

/** Minimal ZIP (stored, no compression) — enough for text files. */
async function zipStore(files) {
  const enc = new TextEncoder();
  const chunks = [];
  const central = [];
  let offset = 0;

  const crcTable = (() => {
    const t = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
      t[i] = c >>> 0;
    }
    return t;
  })();
  const crc32 = (bytes) => {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) c = crcTable[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  };

  for (const [name, text] of files) {
    const nameBytes = enc.encode(name);
    const data = enc.encode(text);
    const crc = crc32(data);
    const local = new Uint8Array(30 + nameBytes.length);
    const dv = new DataView(local.buffer);
    dv.setUint32(0, 0x04034b50, true);
    dv.setUint16(4, 20, true);
    dv.setUint16(6, 0, true);
    dv.setUint16(8, 0, true);
    dv.setUint16(10, 0, true);
    dv.setUint16(12, 0, true);
    dv.setUint32(14, crc, true);
    dv.setUint32(18, data.length, true);
    dv.setUint32(22, data.length, true);
    dv.setUint16(26, nameBytes.length, true);
    dv.setUint16(28, 0, true);
    local.set(nameBytes, 30);
    chunks.push(local, data);

    const cd = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    cd.set(nameBytes, 46);
    central.push(cd);

    offset += local.length + data.length;
  }

  const centralSize = central.reduce((s, c) => s + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);

  return new Blob([...chunks, ...central, end], { type: 'application/zip' });
}

export function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/** CSV export used by Reports and the board. */
export function downloadCSV(rows, filename) {
  const esc = (v) => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = rows.map((r) => r.map(esc).join(',')).join('\n');
  triggerDownload(new Blob([csv], { type: 'text/csv;charset=utf-8' }), filename);
}

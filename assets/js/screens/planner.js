/* ============================================================
   planner.js — daily study planner linked to indexed videos
   ============================================================ */

import { QUEUE, START_DATE } from '../data.js';
import { html, icon, ledger, pagehead, sechead, btn, empty, on, qs } from '../ui.js';
import { toast, dialog } from '../chrome.js';
import {
  todayISO,
  fmtHMS,
  getTasksForDate,
  getAllTasksMap,
  addTaskToDate,
  saveTasks,
  getDailyWatchedSec,
  addDailyWatchedSec,
  openVideoPlayer,
} from '../store.js';

let selectedDate = todayISO();
const seededDates = new Set();

function ensureScheduledTasks(dateStr) {
  const cur = getTasksForDate(dateStr);
  if (cur.length || seededDates.has(dateStr) || dateStr < START_DATE) return cur;
  seededDates.add(dateStr);
  const due = QUEUE.filter((v) => v.dateStart && dateStr >= v.dateStart && dateStr <= (v.dateEnd || v.dateStart));
  for (const v of due) {
    const rawMin = Math.max(15, Math.round((v.durSec || 1800) / 60));
    const mins = Math.min(360, rawMin);
    cur.push({
      id: `sched-${v.id}-${dateStr}`,
      title: v.t,
      meta: `${v.roadmap || v.track} · ${v.folder}`,
      dur: `${mins} min`,
      durMin: mins,
      videoId: v.id,
      relPath: v.relPath,
      done: v.st === 'done',
    });
  }
  if (due.length) saveTasks();
  return cur;
}

function parseISO(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}

function addDaysISO(iso, delta) {
  const dt = parseISO(iso);
  dt.setDate(dt.getDate() + delta);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatDayHeading(iso) {
  return parseISO(iso).toLocaleDateString('en-US', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
}

function centerDateLabel(iso) {
  const t = todayISO();
  if (iso === t) return 'Today';
  if (iso === addDaysISO(t, 1)) return 'Tomorrow';
  if (iso === addDaysISO(t, -1)) return 'Yesterday';
  return parseISO(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function isoWeekInfo(iso) {
  const dt = parseISO(iso);
  const target = new Date(dt.valueOf());
  const dayNr = (dt.getDay() + 6) % 7;
  target.setDate(target.getDate() - dayNr + 3);
  const firstThu = target.valueOf();
  target.setMonth(0, 1);
  if (target.getDay() !== 4) {
    target.setMonth(0, 1 + ((4 - target.getDay()) + 7) % 7);
  }
  const week = 1 + Math.ceil((firstThu - target) / 604800000);
  return `${dt.getFullYear()} · week ${week}`;
}

function parseDurMin(durStr, fallback = 30) {
  const m = String(durStr || '').match(/(\d+)/);
  return m ? Number(m[1]) : fallback;
}

function getOverdueCount() {
  const today = todayISO();
  const all = getAllTasksMap();
  let count = 0;
  for (const [dt, list] of Object.entries(all)) {
    if (dt < today && Array.isArray(list)) {
      count += list.filter((t) => !t.done).length;
    }
  }
  return count;
}

function getSuggestions(dateStr) {
  const picks = [];
  const seen = new Set();
  const pushVid = (v, reason) => {
    if (!v || seen.has(v.id)) return;
    seen.add(v.id);
    const mins = Math.max(15, Math.min(90, Math.round((v.durSec || 1800) / 60)));
    picks.push({
      t: v.t,
      m: `${v.track} · ${reason}`,
      dur: `${mins} min`,
      durMin: mins,
      videoId: v.id,
      relPath: v.relPath,
    });
  };

  // 1. Videos scheduled by filename date range matching selectedDate
  for (const v of QUEUE) {
    if (v.st !== 'done' && v.dateStart && dateStr >= v.dateStart && dateStr <= (v.dateEnd || v.dateStart)) {
      pushVid(v, `scheduled ${v.dateStart}`);
      if (picks.length >= 3) return picks;
    }
  }
  // 2. In-progress videos
  for (const v of QUEUE) {
    if (v.st === 'progress') {
      pushVid(v, `${v.cov.toFixed(0)}% watched · continues`);
      if (picks.length >= 3) return picks;
    }
  }
  // 3. Next incomplete videos from ML and DA
  for (const v of QUEUE) {
    if (v.st === 'incomplete') {
      pushVid(v, v.folder);
      if (picks.length >= 4) break;
    }
  }
  return picks.slice(0, 4);
}

function findVideoForTask(task) {
  if (!task) return null;
  if (task.relPath) {
    const byPath = QUEUE.find((v) => v.relPath === task.relPath);
    if (byPath) return byPath;
  }
  if (task.videoId) {
    return QUEUE.find((v) => v.id === task.videoId) || null;
  }
  return null;
}

function computePlannerLedger(tasks, dateStr) {
  const plannedMin = tasks.reduce((s, t) => s + (t.durMin || parseDurMin(t.dur, 30)), 0);
  const doneCount = tasks.filter((t) => t.done).length;
  const pendingCount = tasks.length - doneCount;
  const overdue = getOverdueCount();
  const watchedHMS = fmtHMS(getDailyWatchedSec(dateStr));

  return [
    { k: 'Planned', v: String(plannedMin), u: 'min', d: `${(plannedMin / 60).toFixed(1)} h allocated` },
    { k: 'Actual study', v: watchedHMS, mono: true, d: 'verified watch' },
    { k: 'Pending', v: String(pendingCount), d: 'on this day' },
    { k: 'Overdue', v: String(overdue), d: 'past due', alert: overdue > 0 },
    { k: 'Completed', v: String(doneCount), d: 'total done' },
  ];
}

function taskRows(tasks, dateStr, suggestions) {
  if (!tasks.length) {
    const dayName = parseISO(dateStr).toLocaleDateString('en-US', { weekday: 'long' });
    const queuedCount = QUEUE.filter((v) => v.st !== 'done').length;
    return String(empty(
      'calendar',
      `Nothing scheduled for ${dayName}`,
      `${queuedCount} videos are indexed in your queue. Add a task or pick a suggested lesson to schedule it for this day.`,
      html`
        <button class="btn btn-primary" type="button" data-new>${icon('plus', 13)}<span>Add a task</span></button>
        ${suggestions.length ? html`<button class="btn btn-ghost" type="button" data-suggest>Use a suggestion</button>` : ''}
      `
    ));
  }
  return String(html`
    <div class="rows">
      ${tasks.map((t, i) => {
        const linked = findVideoForTask(t);
        return html`
          <div class="task-row" data-done="${String(!!t.done)}">
            <button class="chk" type="button" role="checkbox" aria-checked="${String(!!t.done)}"
                    aria-label="Mark ${t.title} complete" data-idx="${i}">
              ${icon('check', 9)}
            </button>
            <div class="tt">
              <b>${t.title}</b>
              <span>${t.meta}${linked ? ` · ${linked.cov.toFixed(0)}% watched` : ''}</span>
            </div>
            <div class="flex" style="gap:var(--s2)">
              <span class="dur">${t.dur}</span>
              ${linked ? html`
                <button class="btn btn-quiet btn-icon btn-sm" type="button" aria-label="Play video" title="Play video" data-play="${i}">
                  ${icon('play', 12)}
                </button>
              ` : ''}
              <button class="btn btn-quiet btn-icon btn-sm" type="button" aria-label="Remove task" data-del="${i}">
                ${icon('trash', 12)}
              </button>
            </div>
          </div>
        `;
      })}
    </div>
  `);
}

export function render(root) {
  const tasks = ensureScheduledTasks(selectedDate);
  const suggestions = getSuggestions(selectedDate);
  const plannedMin = tasks.reduce((s, t) => s + (t.durMin || parseDurMin(t.dur, 30)), 0);
  const capPct = Math.min(100, Math.round((plannedMin / 720) * 100));
  const overdue = getOverdueCount();

  root.innerHTML = String(html`
    <div class="page">
      ${pagehead(
        'Planner',
        'A daily log, measured against what you actually recorded.',
        html`
          ${btn('Target date', { rank: 'ghost', icon: 'calendar', data: 'data-target-sched' })}
          ${btn('New task', { rank: 'primary', icon: 'plus', data: 'data-new' })}
        `
      )}

      <div id="planLedger">${ledger(computePlannerLedger(tasks, selectedDate))}</div>

      <div class="monthbar">
        <h2 id="planDateHeading" style="min-width:225px">${formatDayHeading(selectedDate)}</h2>
        <div class="seg" role="group" aria-label="Date navigation">
          <button type="button" aria-label="Previous day" data-prev>${icon('chevleft', 12)}</button>
          <button type="button" data-today id="planTodayBtn" style="min-width:82px;text-align:center">${centerDateLabel(selectedDate)}</button>
          <button type="button" aria-label="Next day" data-next>${icon('chevron', 12)}</button>
        </div>
        <span id="planWeekInfo" style="margin-left:auto;font-size:var(--t-sm);color:var(--muted)">
          ${isoWeekInfo(selectedDate)}
        </span>
      </div>

      <div class="plan-grid">
        <section aria-label="Tasks for today">
          <div id="taskBody"></div>
        </section>

        <aside class="plan-side" aria-label="Suggestions and plan">
          <div>
            ${sechead('Suggested', 'From your queue')}
            <div class="rows" id="suggList">
              ${suggestions.map((s, i) => html`
                <div class="row" role="button" tabindex="0" data-sugg="${i}">
                  <span class="idx" style="width:16px">${icon('plus', 12)}</span>
                  <div class="body">
                    <div class="t">${s.t}</div>
                    <div class="m"><span>${s.m}</span></div>
                  </div>
                  <div class="r"><span class="dur num" style="font-size:var(--t-xs);color:var(--muted)">${s.dur}</span></div>
                </div>
              `)}
            </div>
          </div>

          <div class="mini">
            <div class="k">Capacity today</div>
            <div class="v" id="capVal">${plannedMin} <u>/ 720 min</u></div>
            <div class="bar" style="margin-top:var(--s2)"><i id="capBar" style="width:${capPct}%"></i></div>
            <p style="font-size:var(--t-xs);color:var(--faint);margin-top:8px;line-height:1.55">
              Target 720 min/day (6h Data-Analyst + 6h Machine-Learning).
            </p>
          </div>

          <div class="mini">
            <div class="k">Overdue</div>
            <div class="v" style="color:var(--warn)">${overdue}</div>
            <p style="font-size:var(--t-xs);color:var(--faint);margin-top:8px;line-height:1.55">
              ${overdue ? `${overdue} scheduled task${overdue === 1 ? '' : 's'} from earlier days still pending.` : 'Nothing has slipped. All earlier days are clear.'}
            </p>
          </div>
        </aside>
      </div>
    </div>
  `);

  const body = qs('#taskBody');
  const planLedger = qs('#planLedger');
  const capVal = qs('#capVal');
  const capBar = qs('#capBar');
  const dateHeading = qs('#planDateHeading');
  const weekInfo = qs('#planWeekInfo');
  const todayBtn = qs('#planTodayBtn');
  const suggList = qs('#suggList');

  function paint() {
    const curTasks = ensureScheduledTasks(selectedDate);
    const curSugg = getSuggestions(selectedDate);
    if (dateHeading) dateHeading.textContent = formatDayHeading(selectedDate);
    if (weekInfo) weekInfo.textContent = isoWeekInfo(selectedDate);
    if (todayBtn) todayBtn.textContent = centerDateLabel(selectedDate);
    if (suggList) {
      suggList.innerHTML = String(html`
        ${curSugg.map((s, i) => html`
          <div class="row" role="button" tabindex="0" data-sugg="${i}">
            <span class="idx" style="width:16px">${icon('plus', 12)}</span>
            <div class="body">
              <div class="t">${s.t}</div>
              <div class="m"><span>${s.m}</span></div>
            </div>
            <div class="r"><span class="dur num" style="font-size:var(--t-xs);color:var(--muted)">${s.dur}</span></div>
          </div>
        `)}
      `);
    }
    body.innerHTML = taskRows(curTasks, selectedDate, curSugg);
    planLedger.innerHTML = String(ledger(computePlannerLedger(curTasks, selectedDate)));
    const pMin = curTasks.reduce((s, t) => s + (t.durMin || parseDurMin(t.dur, 30)), 0);
    if (capVal) capVal.innerHTML = `${pMin} <u>/ 720 min</u>`;
    if (capBar) capBar.style.width = `${Math.min(100, Math.round((pMin / 720) * 100))}%`;
  }
  paint();

  function add(title, meta, dur, extra = {}) {
    const durMin = extra.durMin || parseDurMin(dur, 30);
    addTaskToDate(selectedDate, { title, meta, dur, durMin, ...extra });
    paint();
    toast(`Added <b>${title}</b>`, 'Planner');
  }

  on(root, 'click', '[data-new]', () => {
    dialog({
      title: 'New study task',
      sub: `Pinned to ${formatDayHeading(selectedDate)}.`,
      body: String(html`
        <div class="formrow">
          <label for="nvfilter">Filter videos (M:\projecto1)</label>
          <input id="nvfilter" placeholder="Type to filter ${QUEUE.length} videos…">
        </div>
        <div class="formrow">
          <label for="nvideo">Link video (optional)</label>
          <select id="nvideo">
            <option value="">— No linked video (custom task) —</option>
            ${html`${QUEUE.map((v) => html`<option value="${v.id}">[${v.track}] ${v.n} · ${v.t} (${v.dur})</option>`)}`}
          </select>
        </div>
        <div class="formrow">
          <label for="nt">Task</label>
          <input id="nt" placeholder="e.g. Finish Excel pivot tables" autofocus>
        </div>
        <div class="formrow">
          <label for="ntrack">Roadmap</label>
          <select id="ntrack">
            <option>Data-Analyst Roadmap</option>
            <option>Machine-Learning Roadmap</option>
            <option>Cross-track</option>
          </select>
        </div>
        <div class="formrow">
          <label for="ndur">Planned length</label>
          <select id="ndur">
            <option>15 min</option><option selected>30 min</option>
            <option>45 min</option><option>60 min</option><option>90 min</option><option>120 min</option>
          </select>
        </div>
      `),
      confirm: 'Add task',
      onConfirm: (s) => {
        const vidId = Number(qs('#nvideo', s).value || 0);
        const vid = vidId ? QUEUE.find((v) => v.id === vidId) : null;
        const t = qs('#nt', s).value.trim() || (vid ? vid.t : 'Untitled task');
        const r = qs('#ntrack', s).value;
        const d = qs('#ndur', s).value;
        add(t, vid ? `${vid.roadmap || vid.track} · ${vid.folder}` : r, d, vid ? {
          videoId: vid.id,
          relPath: vid.relPath,
        } : {});
      },
    });

    requestAnimationFrame(() => {
      const fInp = qs('#nvfilter');
      const vSel = qs('#nvideo');
      const tInp = qs('#nt');
      const rSel = qs('#ntrack');
      if (!vSel) return;

      if (fInp) {
        fInp.addEventListener('input', () => {
          const q = fInp.value.trim().toLowerCase();
          const matches = q
            ? QUEUE.filter((v) => `${v.track} ${v.folder} ${v.t}`.toLowerCase().includes(q))
            : QUEUE;
          vSel.innerHTML = `<option value="">— No linked video (${matches.length} shown) —</option>` +
            matches.slice(0, 150).map((v) => `<option value="${v.id}">[${v.track}] ${v.n} · ${v.t} (${v.dur})</option>`).join('');
        });
      }

      vSel.addEventListener('change', () => {
        const vid = QUEUE.find((v) => v.id === Number(vSel.value));
        if (!vid) return;
        if (tInp && !tInp.value.trim()) tInp.value = vid.t;
        if (rSel) {
          rSel.value = vid.track === 'ML'
            ? 'Machine-Learning Roadmap'
            : vid.track === 'DA'
              ? 'Data-Analyst Roadmap'
              : 'Productivity';
        }
      });
    });
  });

  on(root, 'click', '[data-suggest]', () => {
    const s = getSuggestions(selectedDate)[0];
    if (s) add(s.t, s.m, s.dur, { durMin: s.durMin, videoId: s.videoId, relPath: s.relPath });
  });

  on(root, 'click', '[data-sugg]', (e, el) => {
    const s = getSuggestions(selectedDate)[Number(el.dataset.sugg)];
    if (s) add(s.t, s.m, s.dur, { durMin: s.durMin, videoId: s.videoId, relPath: s.relPath });
  });

  on(root, 'click', '[data-idx]', (e, b) => {
    const curTasks = getTasksForDate(selectedDate);
    const i = Number(b.dataset.idx);
    curTasks[i].done = !curTasks[i].done;
    const mins = curTasks[i].durMin || parseDurMin(curTasks[i].dur, 30);
    addDailyWatchedSec(selectedDate, curTasks[i].done ? mins * 60 : -(mins * 60));
    saveTasks();
    paint();
  });

  on(root, 'click', '[data-play]', (e, b) => {
    const curTasks = getTasksForDate(selectedDate);
    const task = curTasks[Number(b.dataset.play)];
    const vid = findVideoForTask(task);
    if (!vid) return toast('Linked video not found in index', 'Planner');
    openVideoPlayer(vid, { onProgress: paint });
  });

  on(root, 'click', '[data-del]', (e, b) => {
    const curTasks = getTasksForDate(selectedDate);
    const i = Number(b.dataset.del);
    const t = curTasks[i].title;
    curTasks.splice(i, 1);
    saveTasks();
    paint();
    toast(`Removed <b>${t}</b>`, 'Planner');
  });

  on(root, 'click', '[data-prev]', () => { selectedDate = addDaysISO(selectedDate, -1); paint(); });
  on(root, 'click', '[data-next]', () => { selectedDate = addDaysISO(selectedDate, 1); paint(); });
  on(root, 'click', '[data-today]', () => {
    const t = todayISO();
    if (selectedDate === t) { toast('Already on today', 'Planner'); return; }
    selectedDate = t;
    paint();
  });

  on(root, 'click', '[data-target-sched]', () => {
    dialog({
      title: 'Target-date reverse scheduler',
      sub: 'Distribute remaining lessons evenly from tomorrow through your target finish date.',
      body: String(html`
        <div class="formrow">
          <label for="tsTrack">Roadmap</label>
          <select id="tsTrack">
            <option value="DA">Data-Analyst Roadmap</option>
            <option value="ML">Machine-Learning Roadmap</option>
            <option value="ALL">Both Roadmaps</option>
          </select>
        </div>
        <div class="formrow">
          <label for="tsDate">Target finish date</label>
          <input id="tsDate" type="date" value="2027-01-31">
        </div>
        <p id="tsPreview" style="font-size:var(--t-xs);color:var(--muted);line-height:1.5;margin-top:var(--s2)"></p>
      `),
      confirm: 'Schedule plan',
      onConfirm: (s) => {
        const track = qs('#tsTrack', s).value;
        const endIso = qs('#tsDate', s).value || '2027-01-31';
        const vids = QUEUE.filter((v) => v.st !== 'done' && (track === 'ALL' || v.track === track));
        const d1 = parseISO(START_DATE);
        const d2 = parseISO(endIso);
        const totalDays = Math.max(1, Math.round((d2 - d1) / 86400000) + 1);
        vids.forEach((v, idx) => {
          const dayOffset = Math.floor((idx / Math.max(vids.length, 1)) * totalDays);
          const iso = addDaysISO(START_DATE, dayOffset);
          const list = getTasksForDate(iso);
          if (!list.some((t) => t.relPath === v.relPath)) {
            const mins = Math.max(15, Math.min(120, Math.round((v.durSec || 1800) / 60)));
            list.push({
              id: `rev-${v.id}-${iso}`,
              title: v.t,
              meta: `${v.track} · target ${endIso}`,
              dur: `${mins} min`,
              durMin: mins,
              videoId: v.id,
              relPath: v.relPath,
              done: false,
            });
          }
        });
        saveTasks();
        paint();
        toast(`Scheduled <b>${vids.length} lessons</b> across ${totalDays} days`, 'Planner');
      },
    });

    requestAnimationFrame(() => {
      const tr = qs('#tsTrack');
      const dt = qs('#tsDate');
      const prev = qs('#tsPreview');
      const updatePrev = () => {
        if (!tr || !dt || !prev) return;
        const vids = QUEUE.filter((v) => v.st !== 'done' && (tr.value === 'ALL' || v.track === tr.value));
        const remMin = vids.reduce((s, v) => s + Math.max(0, (v.durSec || 0) - (v.watchSec || 0)) / 60, 0);
        const days = Math.max(1, Math.round((parseISO(dt.value || '2027-01-31') - parseISO(START_DATE)) / 86400000) + 1);
        prev.textContent = `${vids.length} lessons (${(remMin / 60).toFixed(1)} h) across ${days} days ≈ ${Math.round(remMin / days)} min/day.`;
      };
      if (tr) tr.addEventListener('change', updatePrev);
      if (dt) dt.addEventListener('change', updatePrev);
      updatePrev();
    });
  });
}

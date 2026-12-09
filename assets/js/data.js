/* ============================================================
   data.js — the only file with values in it.
   Shape mirrors the app's API payloads so the UI can be wired
   to a real endpoint by replacing this module alone.
   ============================================================ */

import { GENERATED_VIDEOS, GENERATED_ROADMAPS, GENERATED_RESOURCES } from './videos.generated.js';
import { GENERATED_REVISION_CARDS, GENERATED_NOTES } from './study_bank.generated.js';

export const NAV = [
  {
    group: 'Workspace',
    items: [
      { id: 'overview', label: 'Overview', icon: 'grid' },
      { id: 'queue', label: 'Study Queue', icon: 'list', count: String(GENERATED_VIDEOS.length) },
      { id: 'roadmaps', label: 'Roadmaps', icon: 'tree' },
      { id: 'board', label: 'Board', icon: 'layers' },
      { id: 'library', label: 'My Library', icon: 'book' },
    ],
  },
  {
    group: 'Study & Recall',
    items: [
      { id: 'planner', label: 'Planner', icon: 'calendar' },
      { id: 'focus', label: 'Focus Center', icon: 'timer' },
      { id: 'notes', label: 'Notes', icon: 'note', count: String(GENERATED_NOTES.length) },
      { id: 'revision', label: 'Revision', icon: 'cards', count: String(GENERATED_REVISION_CARDS.length) },
      { id: 'ask', label: 'Ask', icon: 'spark' },
    ],
  },
  {
    group: 'Insights',
    items: [
      { id: 'analytics', label: 'Analytics', icon: 'chart' },
      { id: 'calendar', label: 'Calendar', icon: 'grid-cal' },
      { id: 'reports', label: 'Reports', icon: 'doc' },
    ],
  },
  {
    group: '',
    items: [{ id: 'settings', label: 'Settings', icon: 'gear' }],
  },
];

export const USER = { name: 'This browser', initials: 'M', plan: 'Local study' };

export const START_DATE = '2026-12-09';

export const FOCUS = {
  state: 'idle',         // 'idle' | 'running' | 'paused'
  elapsed: 0,
  blockTotal: 1500,      // 25m default preset
  blockTarget: 4,
  breaksUsed: 0,
  breakTarget: 3,
};

/* ---------------- OVERVIEW ---------------- */
export const OVERVIEW = {
  ledger: [
    { k: 'Videos completed', v: '0', u: `/ ${GENERATED_VIDEOS.length}`, d: '0.0% of syllabus' },
    { k: 'Valid watched', v: '0.00', u: 'h', d: 'of 491.02 h indexed' },
    { k: 'Studied today', v: '00:00:00', mono: true, d: 'No study logged yet' },
    { k: 'Playback sessions', v: '0', d: 'verified watch' },
    { k: 'Study streak', v: '0', u: 'days', d: 'No completed day yet' },
  ],
  continue: {
    ep: '01 · Lesson',
    title: 'Excel-Full for DataAnalyst',
    track: 'Data-Analyst Roadmap',
    phase: '01_Excel_and_Spreadsheet_Analytics',
    watched: '00:00:00',
    pct: 0,
    remaining: '11h 05m',
    duration: '11:05:10',
  },
  curriculum: [
    { name: 'Machine-Learning', code: 'ML', done: 0, total: 196, pct: 0, ah: '0.00', th: '350.85' },
    { name: 'Data-Analyst', code: 'DA', done: 0, total: 157, pct: 0, ah: '0.00', th: '140.17' },
  ],
  recent: [],
  trend: [
    { label: 'Dec 09', study: 0, focus: 0 },
    { label: 'Dec 16', study: 0, focus: 0 },
    { label: 'Dec 23', study: 0, focus: 0 },
    { label: 'Dec 30', study: 0, focus: 0 },
    { label: 'Jan 06', study: 0, focus: 0 },
    { label: 'Jan 13', study: 0, focus: 0 },
  ],
};

/* ---------------- QUEUE ---------------- */
export const QUEUE = GENERATED_VIDEOS;
export const RESOURCES = GENERATED_RESOURCES;

/* ---------------- FOCUS HISTORY ---------------- */
export const FOCUS_SESSIONS = [];

/* ---------------- ANALYTICS ---------------- */
export const ANALYTICS = {
  ledger: [
    { k: 'Study streak', v: '0', u: 'days', d: 'starts 9 Dec' },
    { k: 'Recorded study', v: '0.00', u: 'h', d: 'this month' },
    { k: 'Focus time', v: '00:00:00', mono: true, d: '0 blocks this week' },
    { k: 'Tasks done', v: '0', u: '/ 0', d: '0.0 h planned · 0 overdue' },
    { k: 'Revision accuracy', v: '0.0', u: '%', d: '9 new · 0 reviews' },
  ],
  tracks: [
    { name: 'Machine-Learning', code: 'ML', done: 0, total: 196, pct: 0, ah: '0.00', th: '350.85' },
    { name: 'Data-Analyst', code: 'DA', done: 0, total: 157, pct: 0, ah: '0.00', th: '140.17' },
  ],
  trend: [
    { label: 'Dec 09', study: 0, focus: 0 },
    { label: 'Dec 16', study: 0, focus: 0 },
    { label: 'Dec 23', study: 0, focus: 0 },
    { label: 'Dec 30', study: 0, focus: 0 },
    { label: 'Jan 06', study: 0, focus: 0 },
    { label: 'Jan 13', study: 0, focus: 0 },
  ],
  sessions: { hours: '0.00', note: 'verified watch sessions' },
};

/* 12 weeks × 7 days starting clean at 0 until real activity is logged. */
export const HEATMAP = Array(84).fill(0);

/* ---------------- PLANNER ---------------- */
export const PLANNER = {
  date: '2026-12-08',
  ledger: [
    { k: 'Planned', v: '0', u: 'min', d: '0.0 h allocated' },
    { k: 'Actual study', v: '00:00:00', mono: true, d: 'non-double-counted' },
    { k: 'Pending', v: '0', d: 'total pending' },
    { k: 'Overdue', v: '0', d: 'past due', alert: true },
    { k: 'Completed', v: '0', d: 'total done' },
  ],
  tasks: [],
  suggestions: [
    { t: 'Finish Excel — Pivot Tables', m: 'Data-Analyst · lesson 01 continues', dur: '45 min' },
    { t: 'SQL joins drill', m: 'Machine-Learning · weakest coverage', dur: '30 min' },
    { t: 'Review 3 recall cards', m: 'Revision · overdue by 1 day', dur: '10 min' },
  ],
};

/* ---------------- ROADMAPS ---------------- */
export const ROADMAPS = GENERATED_ROADMAPS;

/* ---------------- NOTES ---------------- */
const CURATED_NOTES = [
  {
    id: 1,
    title: 'Why CTEs beat nested subqueries',
    tags: ['sql', 'patterns'],
    when: 'Dec 07',
    track: 'ML · 01_Core_Fundamentals',
    excerpt: 'Read order vs. logical order is the whole difference. A CTE names an intermediate result so the planner can reuse it…',
    body: [
      { h: 'The mental model' },
      'A nested subquery forces you to read **inside-out**. A CTE lets you read **top-down**, in the order you actually think about the data. That is not a style preference — it changes how long a review takes six weeks later.',
      { h: 'What the planner does' },
      'In PostgreSQL 12+ a non-recursive CTE is inlined by default, so `WITH` is **not** a performance penalty any more. It becomes an optimisation fence only when marked `MATERIALIZED`.',
      { quote: 'Name the step. If you cannot name it, you do not yet understand it.' },
      { h: 'When I reach for one' },
      'Three cases, and only three: (1) the same aggregate is used twice, (2) the query has more than two joins and one is a staging filter, (3) I need to debug the middle of a pipeline without rewriting the whole thing.',
      { callout: 'Recall card created · due Dec 9. Confidence was 2/5 when I first answered the joins question.' },
    ],
  },
  {
    id: 2,
    title: 'Excel pivot tables — the 6 settings that matter',
    tags: ['excel', 'da'],
    when: 'Dec 06',
    track: 'DA · 01_Core_Fundamentals',
    excerpt: 'Show Values As is buried three menus deep and it is the one that turns a crosstab into an actual answer…',
    body: [
      { h: 'Show Values As' },
      'The default is **Sum**. Most analytical questions want *% of row total* or *difference from previous*. Both live under Show Values As, which is the third item in the field-settings dialog — the single highest-leverage dropdown in the tool.',
      { h: 'Tabular, never compact' },
      'Compact layout hides which field a column belongs to. Report Layout → Show in Tabular Form. Then Repeat All Item Labels so the table survives being copied into a deck.',
    ],
  },
  {
    id: 3,
    title: 'Window functions: the frame is the whole point',
    tags: ['sql', 'advanced'],
    when: 'Dec 04',
    track: 'ML · 01_Core_Fundamentals',
    excerpt: 'PARTITION BY decides the group; the frame clause decides which rows inside that group the function can see…',
    body: [
      { h: 'Default frame is not "the whole partition"' },
      'With an `ORDER BY` present, the default frame is `RANGE UNBOUNDED PRECEDING TO CURRENT ROW`. Without one it is the entire partition. That single difference explains most "why is my running total wrong" bugs.',
      { h: 'Naming the frame' },
      'Write `ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW` explicitly. It documents the intent and it stops the planner from surprising you on a tie in the sort key.',
    ],
  },
  {
    id: 4,
    title: 'Reading a query plan — cost is a proxy, not a time',
    tags: ['sql', 'perf'],
    when: 'Dec 02',
    track: 'ML · 01_Core_Fundamentals',
    excerpt: 'EXPLAIN ANALYZE gives you actual time; plain EXPLAIN gives you an estimate in arbitrary units. Confusing them wastes afternoons…',
    body: [
      { h: 'Read the arrows, not the numbers first' },
      'Find the widest node — that is where rows multiply. Then look at rows-removed-by-filter. A filter discarding 99% of rows is a missing index, not a bad query.',
    ],
  },
  {
    id: 5,
    title: 'Active recall beats re-watching — my own numbers',
    tags: ['meta', 'recall'],
    when: 'Nov 29',
    track: 'Cross-track',
    excerpt: 'Six weeks of logs: re-watching produced 0.4 h of retention per hour; recall cards produced roughly three times that…',
    body: [
      { h: 'What the logs actually show' },
      'Of 57 playback sessions, the 21 followed by a recall card within 24 hours show a re-watch rate of 12%. The 36 without show 61%. Correlation is not causation, but the gap is too large to ignore.',
    ],
  },
];

export const NOTES = [
  ...CURATED_NOTES,
  ...GENERATED_NOTES.map((n, i) => ({ ...n, id: 100 + i })),
];

/* ---------------- REVISION ---------------- */
export const REVISION = {
  buckets: [
    { id: 'new', k: 'New', v: String(GENERATED_REVISION_CARDS.length), s: 'unreviewed', sel: true },
    { id: 'due', k: 'Due today', v: '0', s: 'scheduled' },
    { id: 'overdue', k: 'Overdue', v: '0', s: 'past due' },
    { id: 'upcoming', k: 'Upcoming', v: '0', s: 'this week' },
  ],
  accuracy: { pct: '0.0', detail: '0 / 0 correct' },
  cards: GENERATED_REVISION_CARDS,
  history: [],
};

/* ---------------- CALENDAR ---------------- */
export const CALENDAR = {
  month: 'December 2026',
  firstDow: 2,          // Tue — Dec 1 2026 is a Tuesday
  days: 31,
  prevTail: 29,         // Nov 29, 30 shown dimmed
  today: 8,
  selected: 8,
  events: {
    4: [{ type: 'studied', n: 1 }],
    8: [{ type: 'task', n: 3 }, { type: 'rev', n: 1 }],
    11: [{ type: 'studied', n: 1 }],
    15: [{ type: 'task', n: 2 }],
    18: [{ type: 'rev', n: 2 }],
    22: [{ type: 'task', n: 1 }],
  },
  dayLedger: [
    { k: 'Studied', v: '00:00:00', mono: true, d: 'Tue 8 Dec' },
    { k: 'Tasks', v: '0', d: 'planned today' },
    { k: 'Deadlines', v: '0', d: 'none' },
    { k: 'Revisions', v: '1', d: 'due today' },
    { k: 'Scheduled', v: '46', u: 'videos', d: 'queued' },
  ],
  dayItems: [
    { cat: 'Video', t: '01 · Python-Full for Data Analyst', d: 'Data-Analyst Roadmap', st: 'progress' },
    { cat: 'Video', t: '01 · Power-BI for DataAnalyst', d: 'Data-Analyst Roadmap', st: 'incomplete' },
    { cat: 'Video', t: '09 · The Main Ideas of Fitting a Line to Data', d: 'Machine-Learning Roadmap', st: 'incomplete' },
    { cat: 'Video', t: '10 · Linear Regression, Clearly Explained', d: 'Machine-Learning Roadmap', st: 'incomplete' },
    { cat: 'Revision', t: 'Why CTEs beat nested subqueries', d: 'Recall card · interval 6d', st: 'due' },
  ],
};

/* ---------------- REPORTS ---------------- */
export const REPORTS = {
  summary: { range: '2026-12-09 → 2027-01-09', days: '0', total: '00:00:00', hours: '0.00' },
  rows: [],
  exports: [
    { label: 'Today', kind: 'day' },
    { label: 'CSV', kind: 'csv' },
    { label: 'PDF', kind: 'pdf' },
  ],
};

/* ---------------- SETTINGS ---------------- */
export const SETTINGS = [
  {
    id: 'dirs',
    title: 'Study video directories',
    badge: 'ML + DA',
    desc: 'Two separate roots, one per track. Multi-format scanning — mp4, mkv, mov, webm.',
    rows: [
      { type: 'path', label: 'Machine-Learning root', hint: 'D:\\Study\\ML', value: 'D:\\Study\\ML', set: true },
      { type: 'path', label: 'Data-Analyst root', hint: 'Select Data-Analyst video folder…', value: '', set: false },
      { type: 'switch', label: 'Auto-scan on launch', hint: 'Re-index both roots when the app starts.', on: true },
      { type: 'number', label: 'Scan interval', hint: 'Hours between background re-scans.', value: 24, unit: 'hrs' },
    ],
    actions: [{ label: 'Save directories', primary: true }, { label: 'Scan now', primary: false }],
  },
  {
    id: 'prefs',
    title: 'Preferences',
    badge: '',
    desc: 'Sensible defaults are already in place — VLC on localhost 8089, 90% completion threshold, daily backups.',
    rows: [
      { type: 'switch', label: 'Show day summary on close', hint: 'A short report of today before the window closes.', on: false },
      { type: 'switch', label: 'Strict focus mode', hint: 'Blocks the app during a running focus block.', on: true },
      { type: 'switch', label: 'Daily backup', hint: 'Writes study_monitor_auto_{date} to the backup root.', on: true },
      { type: 'number', label: 'Completion threshold', hint: 'Watched coverage needed to mark a video complete.', value: 90, unit: '%' },
    ],
    actions: [],
  },
  {
    id: 'advanced',
    title: 'Advanced',
    badge: '',
    desc: 'VLC executable path, backup retention, DPAPI credential bindings and the focus whitelist.',
    rows: [
      { type: 'switch', label: 'Allow focus whitelist', hint: 'Only whitelisted processes may run during a focus block.', on: false },
    ],
    actions: [{ label: 'Show advanced settings', primary: false }],
  },
];

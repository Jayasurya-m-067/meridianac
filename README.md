<div align="center">

# Meridian

**A local-first study instrument for people working through a long video syllabus.**

It indexes your lesson library, tracks what you actually watched, schedules recall cards
from the same index, and keeps a focus log — all in one JSON file on your own disk.

[**Live demo →**](https://meridianac.meridianhub.workers.dev/) · [Architecture](#architecture) · [Run it](#run-it) · [State model](#state-model)

</div>

![Meridian overview](docs/screenshot-overview.png)

---

## The problem it solves

A 350-hour video syllabus has no natural feedback loop. You watch, you feel like you learned
something, and six weeks later you cannot recall the third lesson. Playlists do not tell you
what you skipped, what you re-watched, or what is about to fall out of memory.

Meridian closes that loop with three things a playlist cannot do:

| | |
|---|---|
| **It knows what you actually watched** | Coverage is computed from real playback position against real file duration, read out of the MP4 `mvhd` box — not from a "mark as watched" button. |
| **It schedules recall from your own syllabus** | 125 cards generated from the lesson index, bucketed into new / due / overdue / upcoming. |
| **It keeps study time and focus time separate** | Two logs, never merged. Watching a lecture and sitting in a focus block are different activities and averaging them hides both. |

---

## Architecture

One codebase, two deployment modes, no build step. The Python layer indexes and serves;
the browser layer renders. Nothing is compiled, bundled or transpiled.

![Architecture](docs/architecture.png)

**Band 01 — Index (offline, Python).** `scan_videos.py` walks your media root, reads each
video's duration directly from the container header, parses `01_[2026-11-30]_Title` style
filenames, and emits `videos.generated.js`. `generate_study_bank.py` then builds recall cards
and phase notes from that same index. Both write plain ES modules, so the browser imports
them with no loader.

**Band 02 — Serve (local, Python stdlib).** `server.py` is a threaded `http.server` with six
endpoints: read state, merge state, stream media with byte-range support, re-scan, backup, and
a Windows focus guard. No Flask, no FastAPI, no dependencies at all.

**Band 03 — Render (browser, vanilla ES modules).** A hash router lazy-imports the screen
modules. `store.js` owns study state and persistence; optional Supabase modules provide
account authentication, private media storage and per-account cloud state.

> **Hosted mode.** Bands 01 and 02 are absent. The same band-03 bundle is served statically
> from Cloudflare Workers, Vercel or GitHub Pages. Without Supabase configuration it runs
> locally in the browser as a demo. Configure Supabase to enable account workspaces and private
> uploads. The [live demo](https://meridianac.meridianhub.workers.dev/) is the unconfigured mode.

---

## The study loop

Every screen writes into one state object and reads derived values back out of it. There is
no second source of truth and nothing is stored twice.

![The study loop](docs/study-loop.png)

Watching a lesson calls `saveVideoProgress()`, which updates `progress[relPath]` and adds the
delta to `dailyLog[today]`. A focus block calls `recordFocusSession()`, which appends to
`focusSessions` and adds to `focusLog[today]`. Overview, Analytics and Reports never store
anything — they call `getWeeklyTrend()` and `getHeatmap84()` and render what comes back.

That is why the heatmap, the trend chart and the streak can never disagree with each other:
they are three views of the same two dictionaries.

---

## State model

In local mode, the application is one JSON object, `study-data.json`, written atomically
(`tmp` → `replace`) so a crash mid-write cannot corrupt it. In cloud mode, each account's
study state is stored in its own row and uploaded files live in private object storage.

![State model](docs/state-model.png)

Local mode merges its nine state keys on load rather than overwriting them: a key present on
the server wins, and a key that exists only in `localStorage` is kept. Cloud workspaces use
account-scoped local caches and Supabase row-level security to prevent cross-account access.

---

## Screens

![Screens](docs/screens.png)

Eleven routes. Every one opens with the same **ledger strip** — a single hairline-bounded row
of inline stats, no boxes, no fills, one hero figure in serif — and the same page head. The
only thing that changes is what sits underneath.

| Route | What it does |
|---|---|
| **Overview** | Syllabus progress, the lesson to continue, six-week trend, next in queue |
| **Study Queue** | All 353 lessons, filterable by track / phase / status, `J` `K` `Enter` `Space` `X` |
| **Roadmaps** | Track → phase → lesson tree with per-phase coverage |
| **Planner** | Day buckets, task suggestions, planned vs. actual |
| **Focus Center** | Ring timer, block targets, session history |
| **Notes** | Block editor (`{h}` / `{quote}` / `{callout}`), full-text search |
| **Revision** | 125 cards in four buckets, answer → grade → next |
| **Analytics** | Trend, 12-week heatmap, per-track coverage |
| **Calendar** | Month grid with study / task / revision markers, day ledger |
| **Reports** | Date range, per-day rows, CSV export |
| **My Library** | Private account, folder uploads, cloud video playback and documents |
| **Settings** | Study preferences, completion threshold, and backup |

---

## Run it

**Requirements:** Python 3.9+ and a Chromium-based browser. Nothing else — no `pip install`,
no `npm install`.

```bash
git clone https://github.com/Jayasurya-m-067/meridian.git
cd meridian
python server.py
```

Open <http://127.0.0.1:8099>.

On Windows you can double-click **`launch.pyw`** instead: it starts the server detached with no
console window and opens the browser. Point it at a shortcut in your Start menu and it behaves
like a native app.

### Point it at your own lessons

By default the scanner reads `M:\projecto1`. Override it with an environment variable:

```bash
# macOS / Linux
MEDIA_ROOT="$HOME/Videos/courses" python server.py

# Windows (PowerShell)
$env:MEDIA_ROOT="D:\Study"; python server.py
```

The scanner expects a two-level structure — a track folder, then phase folders:

```
<MEDIA_ROOT>/
  Data-Analyst Roadmap/
    01_Excel_and_Spreadsheet_Analytics/
      01_[2026-11-30]_Excel-Full for DataAnalyst.mp4
      02_[2026-12-01]_Metric Trees_ Building a Tree Live.mp4
    02_SQL_and_Git/
      ...
  Machine-Learning Roadmap/
    01_Core_Fundamentals/
      ...
```

Filenames are parsed for an optional leading number and an optional `[YYYY-MM-DD]` or
`[start_to_end]` date range. Everything after that becomes the title. `.mp4`, `.mkv`, `.mov`,
`.webm` and `.m4v` are indexed; `.xlsx`, `.pbix`, `.csv`, `.md`, `.pdf` and `.zip` are picked
up as attached resources.

Then re-index without restarting:

```bash
curl -X POST http://127.0.0.1:8099/api/rescan
```

### Deploy the hosted version

The repo is already static-hostable. Push it and point any static host at the root:

- **Cloudflare Workers / Pages** — connect the repo, no build command, output directory `/`
- **Vercel** — `vercel.json` is included; `cleanUrls` is on and `/assets/*` is cached for an hour
- **GitHub Pages** — `.nojekyll` is included so `assets/` is served as-is

`update_website.bat` does the whole loop on Windows: re-scan → regenerate cards → commit → push.

### Enable private accounts and cloud storage

The static site remains a local demo until Supabase is configured. Create a Supabase project
and apply `supabase/migrations/20261209130000_user_workspaces.sql` in its SQL editor. The
migration creates the **private** `meridian-media` bucket and account-isolated database
tables. Configure the bucket's file-size limit within your Supabase plan's upload limit; the
database migration enforces per-account ownership and the 12 GiB aggregate quota.

Add the project URL and its public publishable (or legacy anon) key to
`assets/js/cloud-config.js` before deployment:

```js
export const SUPABASE_URL = 'https://your-project.supabase.co';
export const SUPABASE_ANON_KEY = 'your-public-publishable-key';
export const SUPABASE_STORAGE_ENDPOINT = '';
```

Never put a service-role key in the site. Keep Row Level Security enabled, configure the
Supabase Auth site's URL and allowed redirect URLs for the deployed domain, and keep email
confirmation enabled. Users enter their email and receive a one-time verification/sign-in
link; the first successful link creates their private account and opens their Library. Large
files use chunked TUS uploads; interrupted uploads can be retried, but the same file must be
selected again after a page reload. Study state is synced per account; account media stays in
private Storage and is not included in JSON backups.

---

## API

Six endpoints, all on `127.0.0.1:8099`. There is no auth because there is no network exposure —
the server binds to loopback only.

| Method | Path | Body | Returns |
|---|---|---|---|
| `GET` | `/api/state` | — | the full state object |
| `POST` | `/api/state` | partial state | `{ ok: true }` — merges 9 known keys |
| `GET` | `/media/<relPath>` | — | the file, with `Range` support and `206` responses |
| `POST` | `/api/rescan` | — | `{ ok, count, hours }` |
| `POST` | `/api/backup` | — | `{ ok, file }` — timestamped copy in `backups/` |
| `POST` | `/api/focus-guard` | `{ apps: [...] }` | `{ ok, closed }` — Windows only |

`/media` resolves the requested path against `MEDIA_ROOT` and rejects anything that escapes it,
so a crafted `../` cannot read outside your library.

---

## Design system

The interface is built on two token layers. Components reference semantic tokens only —
`--surface`, `--ink`, `--accent` — never a raw hex. Swapping the `[data-theme]` block
re-themes every component at once.

**Colour.** Warm paper `#F6F4EF` and ink `#17181A`, not blue-black. One accent — ember
`#C2410C` — for action and focus only. Sage `#4A6B52` for progress and completion, never for a
button. Amber, red and slate are status only. If a colour is doing decoration, it is a bug.

**Type.** Instrument Serif for page titles and hero numerals — the product's voice. Inter
11.5–13.5px for UI. JetBrains Mono with `tabular-nums` for every duration, percentage and
date, which is what makes columns actually align.

**Contrast.** Four text tiers, all measured against `--paper`:

| Token | Light | Ratio | Dark | Ratio |
|---|---|---|---|---|
| `--ink` | `#17181A` | 15.9:1 | `#F2F0E9` | 16.4:1 |
| `--ink-2` | `#4A4B4E` | 7.9:1 | `#C3C1B8` | 10.6:1 |
| `--muted` | `#5C5D5F` | 6.0:1 | `#9A988F` | 6.1:1 |
| `--faint` | `#6B6A64` | 4.9:1 | `#8E8C84` | 4.7:1 |

`--faint` is the AA floor. It is the lightest text allowed anywhere; there is no fifth tier.

![Dark theme](docs/screenshot-overview-dark.png)

---

## Project layout

```
meridian/
├── index.html                  app shell — rail, topbar, #view mount
├── server.py                   stdlib HTTP server: state, media, rescan, backup
├── scan_videos.py              media indexer → videos.generated.js
├── generate_study_bank.py      card + note generator → study_bank.generated.js
├── launch.pyw                  Windows launcher (detached, no console)
├── update_website.bat          re-scan → regenerate → commit → push
├── manifest.webmanifest        installable as a standalone PWA
├── vercel.json                 cleanUrls + asset caching
├── assets/
│   ├── css/
│   │   ├── tokens.css          Layer 1 primitives + Layer 2 semantic (light/dark)
│   │   ├── base.css            reset, type roles, app frame, reduced-motion
│   │   ├── chrome.css          sidebar + topbar
│   │   ├── components.css      ledger, rows, table, chips, pills, buttons, empty, toast
│   │   └── screens.css         per-screen layout, all 11
│   ├── js/
│   │   ├── app.js              boot
│   │   ├── router.js           hash router, 11 lazy routes
│   │   ├── chrome.js           rail, topbar, theme, toast, dialog
│   │   ├── ui.js               html`` template, 39 icons, formatters, ledger/pagehead/empty
│   │   ├── store.js            state, persistence, media playback
│   │   ├── data.js             the only file with values in it
│   │   ├── videos.generated.js     ← generated
│   │   ├── study_bank.generated.js ← generated
│   │   └── screens/            11 screen modules
│   ├── tokens.json             W3C design-token format
│   └── tailwind.config.js      drop-in Tailwind v3 config
└── docs/                       diagrams and screenshots for this README
```

---

## Design decisions worth knowing

**Why no framework.** The whole app is ~7,500 lines of vanilla ES modules. There is no build
step, so `git pull` is the entire deploy, and the app still runs in five years. `ui.js` maps
1:1 to React components if you ever want to port it — `ledger()` → `<Ledger>`, `btn()` →
`<Button variant>`, and so on.

**Why durations are read from the container.** `parse_mp4_duration()` seeks to the `moov`/`mvhd`
box and reads `timescale` and `duration` without loading `mdat`. Indexing 353 files takes about
a second instead of minutes, and the numbers are exact rather than estimated from bitrate.

**Why `progress` is keyed by relative path.** Re-scanning rebuilds the video list from disk, so
numeric IDs are not stable. Keying by path means a re-scan never loses your watch position.

**Why study and focus are separate logs.** They answer different questions. `dailyLog` is "how
much of the syllabus did I get through"; `focusLog` is "how long did I sit down for". Merging
them would make a 4-hour focus block with no video look like a productive day.

**Why the ledger instead of cards.** The previous design opened every screen with a 4–6 tile
card grid, all the same size and weight, so the eye had no entry point. One hairline row with a
single hero figure gives each screen a clear first read.

---

## Known limitations

- **`data.js` ships demo values.** The heatmap's older weeks are seeded heavier than real logs
  so the full five-step ramp is visible. Swap for real daily totals.
- **The folder picker and VLC handoff are stubs** that show a toast. They need a native bridge.
- **Notes search is client-side** over the loaded notes, not indexed.
- **`/api/focus-guard` is Windows-only** — it shells out to `taskkill`.
- **No sync between machines.** State lives in one `study-data.json`; copy it or use the backup
  endpoint. There is no server-side account model by design.
- **Verified in headless Chromium only** at 1440px and 390px. Real-device rendering and
  screen-reader output have not been tested.

---

## License

MIT.

<div align="center">
<sub>Built for one person working through 491 hours of coursework, and shared in case it helps another.</sub>
</div>

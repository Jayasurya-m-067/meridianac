/* ============================================================
   reports.js — 4 report views, real session counts, CSV & PDF
   ============================================================ */

import { QUEUE } from '../data.js';
import { html, icon, pagehead, sechead, btn, pill, on, qs } from '../ui.js';
import { toast } from '../chrome.js';
import {
  fmtHMS,
  getAllDailyLog,
  getAllFocusLog,
  getFocusSessions,
  getRoadmaps,
  todayISO,
} from '../store.js';

let filterFrom = '2026-12-09';
let filterTo = '2027-01-09';
let reportType = 'daily'; // 'daily' | 'sessions' | 'coverage'

function sessionIsoDate(s) {
  if (!s) return '';
  if (s.isoDate && /^\d{4}-\d{2}-\d{2}$/.test(s.isoDate)) return s.isoDate;
  if (s.date && /^\d{4}-\d{2}-\d{2}$/.test(s.date)) return s.date;
  if (s.start && /^\d{4}-\d{2}-\d{2}/.test(s.start)) return s.start.slice(0, 10);
  if (s.start) {
    const parsed = new Date(s.start);
    if (!Number.isNaN(parsed.getTime())) {
      const y = parsed.getFullYear();
      const m = String(parsed.getMonth() + 1).padStart(2, '0');
      const d = String(parsed.getDate()).padStart(2, '0');
      return `${y}-${m}-${d}`;
    }
  }
  return '';
}

export function render(root) {
  const daily = getAllDailyLog();
  const focusLog = getAllFocusLog();
  const sessions = getFocusSessions();

  const dailyRows = Object.entries(daily)
    .filter(([date, sec]) => sec > 0 && date >= filterFrom && date <= filterTo)
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([date, sec]) => {
      const fSec = focusLog[date] || 0;
      const sessCount = sessions.filter((s) => sessionIsoDate(s) === date).length;
      return {
        date,
        time: fmtHMS(sec),
        hours: (sec / 3600).toFixed(2),
        focusHours: (fSec / 3600).toFixed(2),
        sessions: sessCount,
      };
    });

  const totalSec = dailyRows.reduce((s, r) => s + (daily[r.date] || 0), 0);
  const totalSessions = dailyRows.reduce((s, r) => s + r.sessions, 0);

  const covRows = [];
  for (const rm of getRoadmaps()) {
    for (const ph of rm.phases) {
      const vids = QUEUE.filter((v) => v.track.toLowerCase() === rm.id && v.folder === ph.name);
      const done = vids.filter((v) => v.st === 'done').length;
      const tSec = vids.reduce((s, v) => s + (v.durSec || 0), 0);
      const wSec = vids.reduce((s, v) => s + (v.watchSec || 0), 0);
      covRows.push({
        track: rm.code,
        phase: ph.name,
        done,
        total: vids.length || ph.topics.length,
        pct: tSec > 0 ? ((wSec / tSec) * 100).toFixed(1) : '0.0',
        hours: (wSec / 3600).toFixed(2),
      });
    }
  }

  const r = {
    summary: {
      range: `${filterFrom} → ${filterTo}`,
      days: String(dailyRows.length),
      total: fmtHMS(totalSec),
      hours: (totalSec / 3600).toFixed(2),
    },
  };

  function tableHTML() {
    if (reportType === 'sessions') {
      return String(html`
        <table class="tbl">
          <thead>
            <tr>
              <th scope="col">Started</th><th scope="col">Phase</th><th scope="col" class="num">Duration</th>
              <th scope="col">Track</th><th scope="col">Task</th><th scope="col">Status</th>
            </tr>
          </thead>
          <tbody>
            ${sessions.length ? sessions.map((s) => html`
              <tr>
                <td class="t num">${s.start}</td>
                <td>${s.phase}</td>
                <td class="num">${s.dur}</td>
                <td>${s.track}</td>
                <td>${s.task}</td>
                <td>${pill(s.st)}</td>
              </tr>
            `) : html`<tr><td colspan="6" style="color:var(--muted);padding:var(--s5)">No focus or playback sessions recorded yet.</td></tr>`}
          </tbody>
        </table>
      `);
    }
    if (reportType === 'coverage') {
      return String(html`
        <table class="tbl">
          <thead>
            <tr>
              <th scope="col">Track</th><th scope="col">Phase</th><th scope="col" class="num">Done</th>
              <th scope="col" class="num">Total</th><th scope="col" class="num">Coverage</th><th scope="col" class="num">Hours</th>
            </tr>
          </thead>
          <tbody>
            ${covRows.map((c) => html`
              <tr>
                <td><span class="q-trackbadge ${c.track.toLowerCase()}">${c.track}</span></td>
                <td class="t">${c.phase}</td>
                <td class="num">${c.done}</td>
                <td class="num">${c.total}</td>
                <td class="num">${c.pct}%</td>
                <td class="num">${c.hours} h</td>
              </tr>
            `)}
          </tbody>
        </table>
      `);
    }
    return String(html`
      <table class="tbl">
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col" class="num">Study time</th>
            <th scope="col" class="num">Hours</th>
            <th scope="col" class="num">Focus h</th>
            <th scope="col" class="num">Sessions</th>
            <th scope="col"><span class="sr-only">Open</span></th>
          </tr>
        </thead>
        <tbody>
          ${dailyRows.length ? dailyRows.map((row) => html`
            <tr data-open-cal="${row.date}" style="cursor:pointer">
              <td class="t num" style="font-size:var(--t-ui)">${row.date}</td>
              <td class="num">${row.time}</td>
              <td class="num">${row.hours}</td>
              <td class="num">${row.focusHours}</td>
              <td class="num">${row.sessions}</td>
              <td style="text-align:right">
                <span class="row-act" title="Open in Calendar">${icon('arrowright', 13)}</span>
              </td>
            </tr>
          `) : html`<tr><td colspan="6" style="color:var(--muted);padding:var(--s5)">No study logged in this date range.</td></tr>`}
        </tbody>
      </table>
    `);
  }

  const rowCount = reportType === 'sessions' ? sessions.length : reportType === 'coverage' ? covRows.length : dailyRows.length;
  const titleMap = { daily: 'Daily study report', sessions: 'Session detail', coverage: 'Coverage audit' };

  root.innerHTML = String(html`
    <div class="page">
      ${pagehead(
        'Reports',
        'Playback history and the audit trail behind every number.',
        html`${btn('Export PDF', { rank: 'ghost', icon: 'download', data: 'data-pdf' })}`
      )}

      <div class="report-builder">
        <div class="fld">
          <label for="rtype">Report</label>
          <select id="rtype" class="select" style="height:30px">
            <option value="daily" ${reportType === 'daily' ? 'selected' : ''}>Daily study report</option>
            <option value="sessions" ${reportType === 'sessions' ? 'selected' : ''}>Session detail</option>
            <option value="coverage" ${reportType === 'coverage' ? 'selected' : ''}>Coverage audit</option>
            <option value="migration" disabled>Migration log (No migration recorded)</option>
          </select>
        </div>
        <div class="fld">
          <label for="rfrom">From</label>
          <input id="rfrom" type="date" value="${filterFrom}">
        </div>
        <div class="fld">
          <label for="rto">To</label>
          <input id="rto" type="date" value="${filterTo}">
        </div>
        <div class="end">
          ${btn('Generate', { rank: 'primary', data: 'data-gen' })}
          ${btn('Today', { rank: 'ghost', sm: true, data: 'data-rep-today' })}
          ${btn('CSV', { rank: 'ghost', sm: true, icon: 'download', data: 'data-csv' })}
        </div>
      </div>

      <div class="report-summary">
        <div class="m"><div class="k">Range</div><div class="v mono" style="font-size:15px">${r.summary.range}</div></div>
        <div class="m"><div class="k">Active days</div><div class="v">${r.summary.days}</div></div>
        <div class="m"><div class="k">Total time</div><div class="v mono">${r.summary.total}</div></div>
        <div class="m"><div class="k">Hours</div><div class="v">${r.summary.hours}<u> h</u></div></div>
        <div class="m"><div class="k">Sessions</div><div class="v">${totalSessions}</div></div>
      </div>

      <section style="margin-top:var(--s5)">
        ${sechead(titleMap[reportType], 'Click any day row to inspect in Calendar',
          html`<span style="font-family:var(--f-mono);font-size:var(--t-xs);color:var(--muted)">${rowCount} rows</span>`)}
        <div class="tblwrap" id="repTableWrap"></div>
      </section>
    </div>
  `);

  const wrap = qs('#repTableWrap');
  if (wrap) wrap.innerHTML = tableHTML();

  const selType = qs('#rtype');
  if (selType) {
    selType.addEventListener('change', () => {
      reportType = selType.value;
      render(root);
    });
  }

  on(root, 'click', '[data-open-cal]', (e, tr) => {
    sessionStorage.setItem('sm-cal-date', tr.dataset.openCal);
    location.hash = '#/calendar';
  });

  on(root, 'click', '[data-gen]', () => {
    filterFrom = qs('#rfrom', root).value || filterFrom;
    filterTo = qs('#rto', root).value || filterTo;
    render(root);
    toast('Report updated', 'Reports');
  });

  on(root, 'click', '[data-rep-today]', () => {
    const t = todayISO();
    filterFrom = t;
    filterTo = t;
    render(root);
  });

  on(root, 'click', '[data-csv]', () => {
    let csvLines = [];
    if (reportType === 'sessions') {
      csvLines = ['Started,Phase,Duration,Track,Task,Status', ...sessions.map((s) => `"${s.start}",${s.phase},${s.dur},"${s.track}","${s.task}",${s.st}`)];
    } else if (reportType === 'coverage') {
      csvLines = ['Track,Phase,Done,Total,CoveragePct,Hours', ...covRows.map((c) => `${c.track},"${c.phase}",${c.done},${c.total},${c.pct},${c.hours}`)];
    } else {
      csvLines = ['Date,StudyTime,Hours,FocusHours,Sessions', ...dailyRows.map((row) => `${row.date},${row.time},${row.hours},${row.focusHours},${row.sessions}`)];
    }
    const blob = new Blob([csvLines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `meridian-${reportType}-${filterFrom}-to-${filterTo}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
    toast('Downloaded CSV report', 'Reports');
  });

  on(root, 'click', '[data-pdf]', () => {
    window.print();
  });
}

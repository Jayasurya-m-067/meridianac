/* ============================================================
   analytics.js — coverage, trend, heatmap with real dates
   ============================================================ */

import { QUEUE } from '../data.js';
import { html, ledger, pagehead, sechead, btn, on, fmtPct } from '../ui.js';
import { toast } from '../chrome.js';
import {
  fmtHMS,
  todayISO,
  getAllDailyLog,
  getAllFocusLog,
  getAllTasksMap,
  getWeeklyTrend,
  getHeatmap84,
  getRevisionState,
  getRoadmaps,
} from '../store.js';

function trendChart(points) {
  const peak = Math.max(...points.map((p) => Math.max(p.study, p.focus)), 0);
  const max = Math.max(peak, 1.0);
  return html`
    <div class="chart">
      <div class="chart-legend">
        <span class="k"><i class="study"></i>Study hours</span>
        <span class="k"><i class="focus"></i>Focus hours</span>
        <span style="margin-left:auto;font-family:var(--f-mono)">peak ${peak.toFixed(2)} h</span>
      </div>
      <div class="plot">
        <div class="gridlines">
          <i style="top:0"></i><i style="top:33%"></i><i style="top:66%"></i>
        </div>
        ${points.map((p) => html`
          <div class="barcol" title="${p.label}: ${p.study.toFixed(2)} h study, ${p.focus.toFixed(2)} h focus">
            <div class="b study" style="height:${(p.study / max) * 100}%"></div>
            <div class="b focus" style="height:${(p.focus / max) * 100}%"></div>
          </div>
        `)}
      </div>
      <div class="xaxis">
        ${points.map((p) => html`<span>${p.label}</span>`)}
      </div>
    </div>
  `;
}

function heatmap(cells) {
  const dayLabels = ['', 'M', '', 'W', '', 'F', ''];
  const months = [];
  for (let i = 0; i < cells.length; i += 21) {
    const [y, m, d] = cells[i].date.split('-').map(Number);
    months.push(new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'short' }));
  }
  const activeCount = cells.filter((c) => c.level > 0).length;
  return html`
    <div class="heat">
      <div class="months">${months.map((m) => html`<span>${m}</span>`)}</div>
      <div class="body">
        <div class="daylabels">${dayLabels.map((d) => html`<span>${d}</span>`)}</div>
        <div class="grid">
          ${cells.map((c) => html`<div class="cell" data-l="${c.level}" data-date="${c.date}" data-hours="${c.hours}" title="${c.date} · ${c.hours} h"></div>`)}
        </div>
      </div>
      <div class="scale">
        <span>Less</span>
        <i data-l="0"></i><i data-l="1"></i><i data-l="2"></i><i data-l="3"></i><i data-l="4"></i>
        <span>More</span>
        <span style="margin-left:auto">84 days · ${activeCount} active</span>
      </div>
    </div>
  `;
}

export function render(root) {
  const studySec = Object.values(getAllDailyLog()).reduce((s, v) => s + v, 0);
  const focusSec = Object.values(getAllFocusLog()).reduce((s, v) => s + v, 0);
  const activeDays = Object.values(getAllDailyLog()).filter((v) => v > 0).length;

  const allTasks = Object.values(getAllTasksMap()).flat();
  const doneTasks = allTasks.filter((t) => t.done).length;
  const rev = getRevisionState();
  const revPct = rev.total ? ((rev.right / rev.total) * 100).toFixed(1) : '0.0';

  const aLedger = [
    { k: 'Study days', v: String(activeDays), u: 'days', d: activeDays ? 'recorded' : 'No completed day yet' },
    { k: 'Recorded study', v: (studySec / 3600).toFixed(2), u: 'h', d: 'verified playback' },
    { k: 'Focus time', v: fmtHMS(focusSec), mono: true, d: 'independent timer' },
    { k: 'Tasks done', v: String(doneTasks), u: `/ ${allTasks.length}`, d: 'across planner' },
    { k: 'Revision accuracy', v: revPct, u: '%', d: `${rev.cards.filter((c) => !c.nextReviewDate && (c.bucket || 'new') === 'new').length} new · ${rev.total} reviews` },
  ];

  const tracks = getRoadmaps().map((rm) => {
    const vids = QUEUE.filter((v) => v.track.toLowerCase() === rm.id);
    const tSec = vids.reduce((s, v) => s + (v.durSec || 0), 0);
    const wSec = vids.reduce((s, v) => s + (v.watchSec || 0), 0);
    return {
      name: rm.name.replace(' Roadmap', ''),
      code: rm.code,
      done: vids.filter((v) => v.st === 'done').length,
      total: vids.length,
      pct: tSec > 0 ? Number(((wSec / tSec) * 100).toFixed(1)) : 0,
      ah: (wSec / 3600).toFixed(2),
      th: (tSec / 3600).toFixed(2),
    };
  });

  const trend = getWeeklyTrend();
  const heat = getHeatmap84();

  root.innerHTML = String(html`
    <div class="page">
      ${pagehead(
        'Analytics',
        'Where coverage actually sits, across real daily logs.',
        html`${btn('Export CSV', { rank: 'ghost', icon: 'download', data: 'data-export-analytics' })}`
      )}

      ${ledger(aLedger)}

      <div class="split" style="margin-bottom:var(--s6)">
        <section>
          ${sechead('Track coverage', 'Completed lessons against total')}
          <div class="curr">
            ${tracks.map((t) => html`
              <div class="track">
                <div class="top">
                  <span class="tag">${t.code}</span>
                  <span class="nm">${t.name}</span>
                  <span class="fig">${t.done}<u> / ${t.total}</u> · ${fmtPct(t.pct)}</span>
                </div>
                <div class="bar" role="progressbar" aria-valuenow="${t.pct}" aria-valuemin="0"
                     aria-valuemax="100" aria-label="${t.name} coverage">
                  <i style="width:${t.pct}%"></i>
                </div>
                <div class="foot">${t.ah} h watched of ${t.th} h indexed</div>
              </div>
            `)}
          </div>

          <div style="margin-top:var(--s6)">
            ${sechead('Playback', 'Verified watch sessions')}
            <div class="flex" style="gap:var(--s5);align-items:baseline">
              <span class="display" style="font-size:32px">${(studySec / 3600).toFixed(2)}</span>
              <span style="font-size:var(--t-sm);color:var(--muted)">hours recorded</span>
            </div>
            <p style="font-size:var(--t-sm);color:var(--muted);margin-top:6px;max-width:52ch;line-height:1.6">
              Sessions only count wall-clock time while the video is actually playing.
              Paused tabs and background playback are excluded by design.
            </p>
          </div>
        </section>

        <section>
          ${sechead('6-week trend', 'Study and focus, never merged')}
          ${trendChart(trend)}
          <p style="font-size:var(--t-xs);color:var(--faint);margin-top:var(--s3);line-height:1.6">
            Each bar fills as you log real video playback and focus blocks.
          </p>
        </section>
      </div>

      <section>
        ${sechead('Activity', '84 days · combined study and focus')}
        ${heatmap(heat)}
      </section>
    </div>
  `);

  on(root, 'click', '[data-export-analytics]', () => {
    const lines = [
      'Section,Name,Value,Detail',
      ...tracks.map((t) => `Track,"${t.name}",${t.pct}%,"${t.done}/${t.total} (${t.ah}h/${t.th}h)"`),
      ...trend.map((p) => `Week,"${p.label}",${p.study}h study,${p.focus}h focus`),
      ...heat.filter((c) => Number(c.hours) > 0).map((c) => `Day,"${c.date}",${c.hours}h,level ${c.level}`),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `meridian-analytics-${todayISO()}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
    toast('Downloaded analytics CSV', 'Analytics');
  });

  on(root, 'click', '.heat .cell', (e, c) => {
    const l = Number(c.dataset.l);
    const words = ['No activity', 'Under 30 min', '30–60 min', '1–2 h', 'Over 2 h'];
    toast(`${c.dataset.date} · <b>${words[l] || words[0]}</b> (${c.dataset.hours} h)`, 'Activity');
  });
}

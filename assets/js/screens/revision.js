/* ============================================================
   revision.js — adaptive FSRS recall + cloze deck
   ============================================================ */

import { html, raw, pagehead, sechead, btn, empty, on, qs } from '../ui.js';
import { toast, dialog, updateNavCounts } from '../chrome.js';
import { getRevisionState, saveRevisionState, todayISO } from '../store.js';

const state = { bucket: 'new', idx: 0, picked: null, revealed: false, conf: null, selfRight: null };

function addDaysISO(iso, delta) {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + delta);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

/* Adaptive FSRS-inspired interval calculator */
function computeFSRS(card, isRight, conf = 3) {
  const rating = !isRight ? 1 : conf <= 2 ? 2 : conf === 3 ? 3 : 4; // 1=Again, 2=Hard, 3=Good, 4=Easy
  let d = typeof card.difficulty === 'number' ? card.difficulty : 5.0;
  let s = typeof card.stability === 'number' ? card.stability : 0;

  if (rating === 1) {
    card.lapses = (card.lapses || 0) + 1;
    d = Math.min(10, d + 1.2);
    s = Math.max(1, s * 0.35);
    card.difficulty = Number(d.toFixed(2));
    card.stability = Number(s.toFixed(2));
    return 1;
  }

  card.reps = (card.reps || 0) + 1;
  d = Math.max(1, Math.min(10, d - 0.35 * (rating - 3)));
  if (s <= 0) {
    s = rating === 2 ? 2 : rating === 3 ? 4 : 7;
  } else {
    const mult = rating === 2 ? 0.85 : rating === 3 ? 1.0 : 1.3;
    const gain = 1 + (11 - d) * 0.14 * mult;
    s = Math.min(180, s * gain);
  }
  card.difficulty = Number(d.toFixed(2));
  card.stability = Number(s.toFixed(2));
  return Math.max(1, Math.round(s));
}

function renderClozeText(text, revealed) {
  const esc = String(text)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return esc.replace(/\{\{(?:c\d+::)?(.+?)\}\}/g, (_, ans) =>
    revealed
      ? `<strong style="color:var(--pos);text-decoration:underline">${ans}</strong>`
      : `<span class="pill pill-info">[ … ]</span>`
  );
}

function isClozeCard(card) {
  return card && (card.type === 'Cloze' || /\{\{.+?\}\}/.test(card.question || ''));
}

function cardsForBucket(rev, bucket) {
  const today = todayISO();
  if (bucket === 'new') {
    return rev.cards.filter((c) => !c.nextReviewDate && (c.bucket || 'new') === 'new');
  }
  if (bucket === 'due') {
    return rev.cards.filter((c) => c.nextReviewDate === today || (!c.nextReviewDate && c.bucket === 'due'));
  }
  if (bucket === 'overdue') {
    return rev.cards.filter((c) => c.nextReviewDate && c.nextReviewDate < today);
  }
  if (bucket === 'upcoming') {
    return rev.cards.filter((c) => c.nextReviewDate && c.nextReviewDate > today);
  }
  return rev.cards;
}

function bucketsHTML(rev) {
  const defs = [
    { id: 'new', k: 'New', s: 'unreviewed' },
    { id: 'due', k: 'Due today', s: 'scheduled' },
    { id: 'overdue', k: 'Overdue', s: 'past due' },
    { id: 'upcoming', k: 'Upcoming', s: 'this week' },
  ];
  return defs.map((b) => {
    const count = cardsForBucket(rev, b.id).length;
    return html`
      <button class="bucket${b.id === state.bucket ? ' sel' : ''}" type="button" data-bucket="${b.id}">
        <div class="k">${b.k}</div>
        <div class="v">${count}</div>
        <div class="s">${b.s}</div>
      </button>
    `;
  }).join('');
}

function quizHTML(rev) {
  const list = cardsForBucket(rev, state.bucket);
  if (!list.length) {
    return String(empty(
      'cards',
      `No cards in "${state.bucket}"`,
      'Switch to the New bucket to review your ML & DA cards, or add a new card.',
      html`
        <button class="btn btn-primary" type="button" data-bucket="new">Open New cards</button>
        <button class="btn btn-ghost" type="button" data-new-card>New card</button>
      `
    ));
  }

  const card = list[state.idx % list.length];
  const cloze = isClozeCard(card);
  const revealed = state.revealed;
  const isRight = cloze ? state.selfRight === true : state.picked === card.answer;

  return String(html`
    <div class="quiz">
      <div class="qtype">
        <span>${cloze ? 'Cloze' : (card.type || 'Recall')}</span><span class="sep"></span>
        <span class="src">${card.source}</span>
        ${card.stability ? html`<span class="sep"></span><span class="mono" style="font-size:var(--t-xs)">S:${card.stability}d · D:${card.difficulty}</span>` : ''}
        <span style="margin-left:auto;font-family:var(--f-mono);font-size:var(--t-xs);color:var(--muted)">
          ${(state.idx % list.length) + 1} / ${list.length}
        </span>
      </div>
      <h2>${cloze ? raw(renderClozeText(card.question, revealed)) : card.question}</h2>

      ${cloze ? html`
        ${!revealed ? html`
          <p style="font-size:var(--t-sm);color:var(--muted);margin:var(--s3) 0">
            Recall the masked term(s) mentally, pick your confidence, then reveal.
          </p>
        ` : html`
          <div style="display:flex;gap:var(--s2);margin:var(--s3) 0">
            <button class="btn ${state.selfRight === false ? 'btn-primary' : 'btn-ghost'} btn-sm" type="button" data-self="0">Missed</button>
            <button class="btn ${state.selfRight === true ? 'btn-primary' : 'btn-ghost'} btn-sm" type="button" data-self="1">Got it</button>
          </div>
        `}
      ` : html`
        <div class="opts" role="group" aria-label="Answer options">
          ${(card.options || []).map((o, i) => {
            let cls = 'opt';
            if (revealed) {
              if (i === card.answer) cls += ' right';
              else if (i === state.picked) cls += ' wrong';
            } else if (i === state.picked) cls += ' picked';
            return html`
              <button class="${cls}" type="button" data-opt="${i}" ${revealed ? raw('disabled') : ''}>
                <span class="key">${o.k}</span>
                <span>${o.text}</span>
              </button>
            `;
          })}
        </div>
      `}

      ${revealed && (!cloze || state.selfRight !== null) ? html`
        <div class="verdict${isRight ? '' : ' miss'}">
          <div class="body">
            <b>${isRight ? 'Correct' : 'Not quite'}</b>
            ${card.explain || (!cloze && card.options ? `Correct option: ${card.options[card.answer].k}.` : 'Cloze answer revealed.')}
            <div class="interval">FSRS interval: ${card.intervalDays || 1} d · next review ${card.nextReviewDate || 'tomorrow'}</div>
          </div>
        </div>
      ` : ''}

      <div class="conf">
        <span>How sure were you?</span>
        <div class="conf-rate" role="group" aria-label="Confidence">
          ${[1, 2, 3, 4, 5].map((n) => html`
            <button type="button" data-conf="${n}" aria-pressed="${String(state.conf === n)}">${n}</button>
          `)}
        </div>
        <span style="margin-left:auto;display:flex;gap:var(--s2)">
          ${revealed
            ? btn('Next card', { rank: 'primary', icon: 'arrowright', data: 'data-next' })
            : btn('Reveal answer', { rank: 'primary', data: 'data-reveal' })}
        </span>
      </div>
    </div>
  `);
}

function asideHTML(rev) {
  const pct = rev.total ? ((rev.right / rev.total) * 100).toFixed(1) : '0.0';
  return String(html`
    ${sechead('Accuracy', 'All-time · FSRS')}
    <div class="flex" style="align-items:baseline;gap:var(--s3)">
      <span class="display" style="font-size:34px">${pct}<span style="font-size:18px">%</span></span>
      <span style="font-size:var(--t-sm);color:var(--muted)">${rev.right} / ${rev.total} correct</span>
    </div>
    <p style="font-size:var(--t-xs);color:var(--faint);margin-top:8px;line-height:1.6">
      ${rev.total ? 'Intervals adapt dynamically from your accuracy and confidence (FSRS).' : 'Accuracy stays at zero until a card is answered.'}
    </p>

    <div style="margin-top:var(--s6)">
      ${sechead('Recent reviews', '')}
      ${!rev.history.length
        ? html`<p style="font-size:var(--t-xs);color:var(--faint);line-height:1.6">No reviews recorded yet.</p>`
        : html`
          <div class="rows">
            ${rev.history.slice(0, 6).map((h) => html`
              <div class="row" style="cursor:default">
                <div class="body">
                  <div class="t" style="font-size:var(--t-sm)">${h.q}</div>
                  <div class="m">
                    <span>${h.at}</span><span class="dot"></span>
                    <span>conf ${h.conf}</span><span class="dot"></span>
                    <span>${h.interval}</span>
                  </div>
                </div>
                <div class="r">
                  <span class="pill ${h.result === 'right' ? 'pill-pos' : 'pill-neg'}">${h.result === 'right' ? 'Right' : 'Missed'}</span>
                </div>
              </div>
            `)}
          </div>
        `}
    </div>
  `);
}

export function render(root) {
  const rev = getRevisionState();

  root.innerHTML = String(html`
    <div class="page">
      ${pagehead(
        'Revision',
        'Adaptive FSRS recall & cloze deletions over your ML and Data-Analyst syllabus.',
        html`
          ${btn('New card', { rank: 'ghost', icon: 'plus', data: 'data-new-card' })}
          ${btn('Start session', { rank: 'primary', icon: 'play', data: 'data-start-rev' })}
        `
      )}

      <div class="rev-buckets" role="group" aria-label="Buckets" id="buckets">
        ${raw(bucketsHTML(rev))}
      </div>

      <div class="split-wide">
        <section aria-label="Current card">
          <div id="quizBody">${raw(quizHTML(rev))}</div>
        </section>

        <aside id="revAside">${raw(asideHTML(rev))}</aside>
      </div>
    </div>
  `);

  const quiz = qs('#quizBody');
  const buckets = qs('#buckets');
  const aside = qs('#revAside');

  function paint() {
    quiz.innerHTML = quizHTML(rev);
    buckets.innerHTML = bucketsHTML(rev);
    aside.innerHTML = asideHTML(rev);
    const activeCount = cardsForBucket(rev, 'new').length + cardsForBucket(rev, 'due').length + cardsForBucket(rev, 'overdue').length;
    updateNavCounts({ revision: activeCount });
  }

  function recordGrade(card, isRight) {
    const days = computeFSRS(card, isRight, state.conf || 3);
    card.intervalDays = days;
    card.nextReviewDate = addDaysISO(todayISO(), days);
    card.bucket = days <= 1 ? 'due' : 'upcoming';

    rev.total += 1;
    if (isRight) rev.right += 1;
    const nowLabel = new Date().toLocaleDateString('en-US', { month: 'short', day: '2-digit' });
    rev.history.unshift({
      at: nowLabel,
      q: card.question.replace(/\{\{(?:c\d+::)?(.+?)\}\}/g, '$1'),
      conf: `${state.conf || 3} / 5`,
      result: isRight ? 'right' : 'miss',
      interval: `${days} d`,
    });
    saveRevisionState();
  }

  on(root, 'click', '[data-bucket]', (e, b) => {
    state.bucket = b.dataset.bucket;
    state.idx = 0;
    state.picked = null;
    state.revealed = false;
    state.conf = null;
    state.selfRight = null;
    paint();
  });

  on(root, 'click', '[data-opt]', (e, b) => {
    if (state.revealed) return;
    state.picked = Number(b.dataset.opt);
    paint();
  });

  on(root, 'click', '[data-conf]', (e, b) => {
    state.conf = Number(b.dataset.conf);
    paint();
  });

  on(root, 'click', '[data-reveal]', () => {
    const list = cardsForBucket(rev, state.bucket);
    const card = list[state.idx % list.length];
    if (!card) return;
    if (!isClozeCard(card) && state.picked === null) {
      toast('Pick an option first', 'Revision');
      return;
    }
    state.revealed = true;
    if (!isClozeCard(card)) {
      recordGrade(card, state.picked === card.answer);
    }
    paint();
  });

  on(root, 'click', '[data-self]', (e, b) => {
    const list = cardsForBucket(rev, state.bucket);
    const card = list[state.idx % list.length];
    if (!card || state.selfRight !== null) return;
    state.selfRight = b.dataset.self === '1';
    recordGrade(card, state.selfRight);
    paint();
  });

  on(root, 'click', '[data-next]', () => {
    state.idx += 1;
    state.picked = null;
    state.revealed = false;
    state.conf = null;
    state.selfRight = null;
    paint();
  });

  on(root, 'click', '[data-start-rev]', () => {
    state.bucket = cardsForBucket(rev, 'due').length ? 'due' : 'new';
    state.idx = 0;
    state.picked = null;
    state.revealed = false;
    state.selfRight = null;
    paint();
    toast('Revision session ready', 'Revision');
  });

  on(root, 'click', '[data-new-card]', () => {
    dialog({
      title: 'New revision card',
      sub: 'Supports Recall (MCQ) or Cloze ({{answer}}).',
      body: String(html`
        <div class="formrow">
          <label for="rcType">Card type</label>
          <select id="rcType">
            <option value="Recall">Recall (4 options)</option>
            <option value="Cloze">Cloze deletion ({{term}})</option>
          </select>
        </div>
        <div class="formrow">
          <label for="rcSrc">Topic / Source</label>
          <input id="rcSrc" placeholder="e.g. ML · Gradient Descent" autofocus>
        </div>
        <div class="formrow">
          <label for="rcQ">Question / Cloze sentence</label>
          <input id="rcQ" placeholder="e.g. Regularisation {{L1 (Lasso)}} zeroes out weights">
        </div>
        <div id="rcMcqWrap">
          <div class="formrow"><label for="rcA">Option A</label><input id="rcA" placeholder="Option A"></div>
          <div class="formrow"><label for="rcB">Option B</label><input id="rcB" placeholder="Option B"></div>
          <div class="formrow"><label for="rcC">Option C</label><input id="rcC" placeholder="Option C"></div>
          <div class="formrow"><label for="rcD">Option D</label><input id="rcD" placeholder="Option D"></div>
          <div class="formrow">
            <label for="rcAns">Correct option</label>
            <select id="rcAns">
              <option value="0">A</option><option value="1">B</option>
              <option value="2">C</option><option value="3">D</option>
            </select>
          </div>
        </div>
      `),
      confirm: 'Add card',
      onConfirm: (s) => {
        const type = qs('#rcType', s).value;
        const src = qs('#rcSrc', s).value.trim() || 'Custom · Recall';
        const q = qs('#rcQ', s).value.trim();
        if (!q) return toast('Question is required', 'Revision');
        const newCard = {
          id: Date.now(),
          bucket: 'new',
          type,
          source: src,
          question: q,
          explain: '',
        };
        if (type === 'Recall') {
          newCard.options = [
            { k: 'A', text: qs('#rcA', s).value.trim() || 'Option A' },
            { k: 'B', text: qs('#rcB', s).value.trim() || 'Option B' },
            { k: 'C', text: qs('#rcC', s).value.trim() || 'Option C' },
            { k: 'D', text: qs('#rcD', s).value.trim() || 'Option D' },
          ];
          newCard.answer = Number(qs('#rcAns', s).value);
        }
        rev.cards.push(newCard);
        saveRevisionState();
        state.bucket = 'new';
        state.idx = cardsForBucket(rev, 'new').length - 1;
        state.picked = null;
        state.revealed = false;
        state.selfRight = null;
        paint();
        toast(`Added new ${type} card`, 'Revision');
      },
    });

    requestAnimationFrame(() => {
      const tSel = qs('#rcType');
      const wrap = qs('#rcMcqWrap');
      if (tSel && wrap) {
        tSel.addEventListener('change', () => {
          wrap.style.display = tSel.value === 'Cloze' ? 'none' : 'block';
        });
      }
    });
  });
}

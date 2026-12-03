/*
 * On-demand detail for developers and mentors:
 *  - Sequence: an implementation-level sequence diagram generated from the steps that actually played
 *    (so it always matches the animation).
 *  - Decisions: every branch of dashboard() / reserve() in code order, with the path taken highlighted.
 *  - Step detail: method, source file:line, Redis commands, SQL and HTTP for the current step.
 */
(function (g) {
  'use strict';
  const PW = g.PW;
  const h = PW.h;
  const T = PW.time;

  const LADDERS = {
    dashboard: [
      ['d.memory', 'Sold-out copy in this instance\'s memory?', 'finalDays.get(date)'],
      ['d.redis', 'Can Redis be read?', 'HGETALL parking:reservations:{date}'],
      ['d.final', 'Marked sold out, and every pair matches?', 'DaySnapshot.fromHash → keepIfFinal'],
      ['d.fresh', 'Last full reload under 60 s ago?', 'isFresh(complete)'],
      ['d.reloadLock', 'Reload lock free right now?', 'tryLock(0, 10 s) on …:reload'],
      ['d.reload', 'Reload: SELECT, HMSET, PEXPIREAT, unlock', 'findConfirmedOn → putAll → expire'],
      ['d.fallback', 'PostgreSQL fallback: answer under 1 s old?', 'databaseOccupancy (memo or findOccupancy)'],
    ],
    reserve: [
      ['r.client', 'Page: is the board open?', 'dashboard.ts reserve(): board.open'],
      ['r.window', 'Server: is the window open?', 'window.requireOpen()  (no I/O)'],
      ['r.known', 'Does the space exist?', 'isKnownSpace  (no I/O)'],
      ['r.lookup', 'What does the cache already know?', 'HMGET s:{space} v:{vehicle} final'],
      ['r.facts', 'Do committed facts decide it?', 'answerFromCommittedFacts'],
      ['r.db', "Check the car's reservation status", 'findDayStatus (this car only)'],
      ['r.lock', 'Wait for the space\'s lock', 'fair lock, wait ≤ 10 s, lease 20 s'],
      ['r.recheck', 'Check the cache again under the lock', 'lookup again'],
      ['r.permit', 'Take a database permit', 'semaphore, wait ≤ 3 s, lease 15 s'],
      ['r.tx', 'Transaction: claim, pay, ledger', 'BEGIN … COMMIT / ROLLBACK'],
      ['r.cache', 'Write the result to the cache', 'recordConfirmed: HMSET (best effort)'],
      ['r.unlock', 'Release the lock', 'unlockQuietly (finally)'],
      ['r.repair', 'Cache missed a reservation: reload', 'reloadQuietly(date)'],
    ],
  };
  const LIFE = { browser: 'Browser', A: 'Instance A', B: 'Instance B', C: 'Instance C', redis: 'Redis', pg: 'PostgreSQL' };

  let el;
  let bodyEl;
  let tabs = {};
  let tab = 'seq';
  let onClose = null;
  let last = { steps: [], idx: -1, chapter: '3a' };

  function mount(container, opts) {
    el = container;
    onClose = opts && opts.onClose;
    el.innerHTML = '';
    const head = h('div', { class: 'drawer-head', role: 'tablist' });
    for (const [k, label] of [['seq', 'Sequence'], ['ladder', 'Decisions'], ['detail', 'Step detail']]) {
      const b = h('button', { class: 'tab', role: 'tab', 'aria-selected': String(k === tab), onclick: () => select(k) }, label);
      tabs[k] = b;
      head.append(b);
    }
    head.append(h('button', { class: 'tbtn x', 'aria-label': 'Close', onclick: () => onClose && onClose() }, 'Close  (D)'));
    bodyEl = h('div', { class: 'drawer-body' });
    el.append(head, bodyEl);
  }

  function select(k) {
    tab = k;
    for (const [n, b] of Object.entries(tabs)) b.setAttribute('aria-selected', String(n === k));
    render(last.steps, last.idx, last.chapter);
  }

  function render(steps, idx, chapter) {
    last = { steps, idx, chapter };
    if (!el || !el.classList.contains('open')) return;
    bodyEl.innerHTML = '';
    if (tab === 'seq') renderSeq(steps, idx);
    else if (tab === 'ladder') renderLadder(steps, idx, chapter);
    else renderDetail(steps[idx]);
  }

  function renderSeq(steps, idx) {
    if (!steps.length) {
      bodyEl.append(h('p', { class: 'drawer-note' }, 'Start the scenario: the diagram is drawn from the steps as they play.'));
      return;
    }
    bodyEl.append(h('p', { class: 'drawer-note' }, 'Generated from the steps played so far. Solid = call, dashed = answer. Grey boxes are work inside one component.'));
    const used = ['browser', 'A', 'B', 'C', 'redis', 'pg'].filter((k) => steps.some((s) => s.actor === k || (s.moves || []).some((m) => m.from === k || m.to === k)));
    const Wd = 960;
    const left = 70;
    const gap = (Wd - left - 60) / Math.max(1, used.length - 1);
    const X = Object.fromEntries(used.map((k, i) => [k, left + i * gap]));
    const rowH = 30;
    const top = 44;
    const H = top + steps.length * rowH + 20;
    const svg = h('svg:svg', { class: 'seq', width: Wd, height: H, viewBox: `0 0 ${Wd} ${H}` },
      h('svg:defs', null, h('svg:marker', { id: 'arr', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' }, h('svg:path', { d: 'M0,0 L10,5 L0,10 z', fill: '#4c5b70' }))));
    // Lifeline names stay visible while the diagram scrolls.
    const head = h('svg:svg', { class: 'seq seq-head', width: Wd, height: 34, viewBox: `0 0 ${Wd} 34` });
    for (const k of used) {
      head.append(h('svg:text', { class: 'life-h', x: X[k], y: 22, 'text-anchor': 'middle' }, LIFE[k]));
      svg.append(h('svg:line', { class: 'life', x1: X[k], y1: 30, x2: X[k], y2: H - 6 }));
    }
    bodyEl.append(head);
    let curY = 0;
    steps.forEach((s, i) => {
      const y = top + i * rowH + 14;
      const row = h('svg:g', { class: ['row', i === idx && 'cur'] });
      row.append(h('svg:text', { class: 'n', x: 6, y: y + 4 }, `${i + 1} ${s.req ? s.req.label[0] : ''}`));
      const pairs = {};
      for (const m of s.moves || []) {
        const key = `${m.from}>${m.to}`;
        (pairs[key] = pairs[key] || []).push(m);
      }
      const keys = Object.keys(pairs);
      if (keys.length) {
        keys.forEach((key, j) => {
          const ms = pairs[key];
          const m = ms[0];
          if (!(m.from in X) || !(m.to in X)) return;
          const yy = y + j * 4;
          const x1 = X[m.from];
          const x2 = X[m.to];
          const label = ms.length > 1 ? `${ms.length} × ${m.kind === 'sql' ? 'SELECT' : 'request'}` : m.label + (m.back ? `  ⇢ ${m.back}` : '');
          row.append(h('svg:line', { class: ['msg', m.kind === 'resp' && 'resp', m.fail && 'fail'], x1, y1: yy, x2: x2 + (x2 > x1 ? -3 : 3), y2: yy, 'marker-end': 'url(#arr)' }),
            h('svg:text', { class: 'lbl', x: (x1 + x2) / 2, y: yy - 5, 'text-anchor': 'middle' }, label));
        });
      } else if (s.actor in X) {
        const txt = s.title.length > 58 ? s.title.slice(0, 56) + '…' : s.title;
        const w = Math.min(420, txt.length * 6.3 + 16);
        const x = Math.min(Math.max(X[s.actor] - w / 2, 40), Wd - w - 4);
        row.append(h('svg:rect', { class: 'note-r', x, y: y - 11, width: w, height: 20, rx: 4 }), h('svg:text', { class: 'note-t', x: x + 8, y: y + 3 }, txt));
      }
      if (i === idx) curY = y;
      svg.append(row);
    });
    bodyEl.append(svg);
    bodyEl.scrollTop = Math.max(0, curY - 200);
  }

  function renderLadder(steps, idx, chapter) {
    const visits = {};
    steps.forEach((s, i) => {
      if (!s.branch || (s.req && s.req.user !== 1 && steps.some((x) => x.req && x.req.user === 1))) return;
      (visits[s.branch] = visits[s.branch] || []).push({ i, result: s.result });
    });
    const cur = steps[idx] && steps[idx].branch;
    const which = chapter === '3b' ? ['reserve', 'dashboard'] : ['dashboard'];
    bodyEl.append(h('p', { class: 'drawer-note' }, 'Every decision in code order. Filled numbers: visited by the request being shown; the chip is the result.'));
    for (const lad of which) {
      bodyEl.append(h('h4', null, lad === 'reserve' ? 'reserve(): ReservationService.java:104-140' : 'dashboard() → occupancy(): ReservationStateCache.java:213-237'));
      const ol = h('ol', { class: 'ladder' });
      LADDERS[lad].forEach(([id, q, code], n) => {
        const v = visits[id];
        ol.append(h('li', { class: [v && 'visited', cur === id && 'current'] },
          h('span', { class: 'i' }, n + 1),
          h('span', null, h('span', { class: 'q' }, q), h('span', { class: 'code' }, code)),
          v ? h('span', { class: 'res' }, [...new Set(v.map((x) => x.result))].join(' → ')) : h('span')));
      });
      bodyEl.append(ol);
    }
  }

  function renderDetail(s) {
    if (!s) {
      bodyEl.append(h('p', { class: 'drawer-note' }, 'No step yet.'));
      return;
    }
    const d = h('div', { class: 'detail' });
    d.append(h('h4', null, `Step ${s.n} · ${s.req ? s.req.label : ''} · ${LIFE[s.actor] || s.actor} · ${T.clock(s.t, true)} (simulated)`), h('pre', null, s.title + (s.note ? '\n' + s.note : '')));
    if (s.method) d.append(h('h4', null, 'Method'), h('pre', null, s.method));
    if (s.src) d.append(h('h4', null, 'Source'), h('pre', null, s.src));
    if (s.http) d.append(h('h4', null, 'HTTP'), h('pre', null, s.http));
    if (s.redis && s.redis.length) d.append(h('h4', null, 'Redis'), h('pre', null, s.redis.join('\n')));
    if (s.sql && s.sql.length) d.append(h('h4', null, 'SQL / JPQL'), h('pre', null, s.sql.join('\n\n')));
    bodyEl.append(d);
  }

  PW.Drawer = {
    mount, render, select,
    open(k) {
      el.classList.add('open');
      if (k) select(k);
      else render(last.steps, last.idx, last.chapter);
    },
    close() {
      el.classList.remove('open');
    },
    get isOpen() {
      return el && el.classList.contains('open');
    },
  };
})(globalThis);

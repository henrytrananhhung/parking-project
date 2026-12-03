/*
 * Phase strip: where each request is in its journey, one lane per request.
 * Phases come from the steps' `ph` field (set in the flows), so the strip follows the real execution order,
 * including the hidden technical steps. A phase that the request never entered while a later one ran is "skipped",
 * never "done". Failure turns the phase where it happened coral, waiting pulses amber.
 */
(function (g) {
  'use strict';
  const PW = g.PW;
  const h = PW.h;

  const READ = [
    ['request', 'Request', 'GET /api/spaces'],
    ['memory', 'Instance memory', 'finalDays'],
    ['cache', 'Redis cache', 'HGETALL'],
    ['reload', 'Reload', 'tryLock · SELECT · HMSET'],
    ['fallback', 'Ask PostgreSQL', 'findOccupancy (1 s)'],
    ['answer', 'Board on screen', 'JSON → grid'],
  ];
  const WRITE = [
    ['request', 'Request', 'POST'],
    ['cache', 'Cache', 'HMGET'],
    ['lock', 'Lock', 'fair lock'],
    ['recheck', 'Recheck', 'HMGET again'],
    ['permit', 'Permit', 'semaphore'],
    ['tx', 'Transaction', 'BEGIN … COMMIT'],
    ['write', 'Cache write', 'HMSET'],
    ['unlock', 'Unlock', 'unlock'],
    ['answer', 'Answer', 'HTTP + refresh'],
  ];
  const STATUS = { reject: 'failed', rollback: 'failed', warn: 'warn', wait: 'wait' };
  const WORD = { failed: 'failed', warn: '', wait: 'waiting', skipped: 'skipped', pending: '', done: '', active: '' };

  /** Phase states of one request from its steps (all applied steps, visible or not). */
  function laneState(defs, steps, finished) {
    const idx = Object.fromEntries(defs.map(([k], i) => [k, i]));
    const ph = Object.fromEntries(defs.map(([k]) => [k, { status: 'pending', pr: '' }]));
    let last = null;
    for (const s of steps) {
      if (!s.ph || !(s.ph in idx)) continue;
      const p = ph[s.ph];
      const next = STATUS[s.outcome] || 'done';
      // failed and warn stick to the phase; a later success clears "waiting" (the lock was granted).
      if (p.status === 'failed' || (p.status === 'warn' && next !== 'failed')) {
        /* keep */
      } else p.status = next;
      if (s.pr) p.pr = s.pr;
      p.visited = true;
      last = s.ph;
    }
    const lastIdx = last == null ? -1 : idx[last];
    defs.forEach(([k], i) => {
      if (ph[k].visited) return;
      // Never entered, while a later phase ran (or the request has finished): skipped.
      if (i < lastIdx || finished) ph[k].status = 'skipped';
    });
    return { ph, last };
  }

  function render(container, ctx) {
    const defs = ctx.chapter === '3b' ? WRITE : READ;
    const byReq = new Map();
    for (const s of ctx.steps) {
      if (!byReq.has(s.req.id)) byReq.set(s.req.id, { req: s.req, steps: [] });
      byReq.get(s.req.id).steps.push(s);
    }
    let lanes = [...byReq.values()];
    if (!lanes.length) lanes = [{ req: { id: '-', label: ctx.subject || 'Alice', inst: 'A' }, steps: [] }];
    if (lanes.length > 3) lanes = lanes.slice(-3);
    const cur = ctx.current ? ctx.current.req.id : null;
    const seen = {};
    container.innerHTML = '';
    container.classList.toggle('multi', lanes.length > 1);
    container.dataset.lanes = String(lanes.length);
    for (const lane of lanes) {
      const key = lane.req.label;
      seen[key] = (seen[key] || 0) + 1;
      const name = `${lane.req.label}${seen[key] > 1 ? ' (again)' : ''}`;
      const finished = ctx.done || (ctx.finishedReqs && ctx.finishedReqs.has(lane.req.id));
      const { ph, last } = laneState(defs, lane.steps, finished);
      const isCur = lane.req.id === cur;
      const row = h('div', { class: ['lane', isCur && 'current'], 'data-req': lane.req.id },
        h('div', { class: 'lane-who' }, h('b', null, name), h('small', null, lane.req.inst ? `Instance ${lane.req.inst}` : '')));
      const chain = h('ol', { class: 'chain', 'aria-label': `${name}: progress` });
      defs.forEach(([k, label, tech]) => {
        const p = ph[k];
        const active = isCur && !ctx.done && k === last;
        const word = p.pr || WORD[p.status];
        chain.append(h('li', { class: ['ph', `st-${p.status}`, active && 'active'], 'data-ph': k, title: `${label}: ${p.status}${p.pr ? ` (${p.pr})` : ''}` },
          h('span', { class: 'ph-l' }, h('span', { class: 'pl' }, label), h('span', { class: 'tk' }, tech)),
          h('span', { class: 'ph-r' }, word)));
      });
      row.append(chain);
      container.append(row);
    }
  }

  PW.Phases = { render, READ, WRITE, laneState };
})(globalThis);

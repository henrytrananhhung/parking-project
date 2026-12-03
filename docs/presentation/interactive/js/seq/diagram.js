/*
 * Sequence diagram (UML style): participants, lifelines, activation bars, call and reply arrows, one row per step.
 * Built from the steps the model produced: a step's `moves` become arrows, a step without moves is a short note on
 * its own lifeline. Only the shown steps get rows (presentation mode hides the technical ones).
 */
(function (g) {
  'use strict';
  const PW = g.PW;
  const h = PW.h;

  const COLOR = { 1: '#1f7f7f', 2: '#6a4fb3', 3: '#b0641a' };
  const colorOf = (user) => COLOR[user] || '#4a6fa5';
  const GUTTER = 150;
  const ROW = 64;
  const BACK = 42;
  const SELF = 58;

  const PHASE = {
    request: 'Request', memory: 'Server memory', cache: 'Cache check', reload: 'Cache refresh', fallback: 'PostgreSQL read',
    answer: 'Answer', lock: 'Space lock', recheck: 'Check again', permit: 'Permit', tx: 'Transaction', write: 'Cache update', unlock: 'Unlock',
  };

  const endpoint = (step, id) => (id === 'browser' ? `b${step.req.user}` : id);

  /** Participants in a fixed order: browsers, servers, Redis, PostgreSQL. */
  function participants(steps) {
    const users = [];
    const inst = [];
    for (const s of steps) {
      if (!users.includes(s.req.user)) users.push(s.req.user);
      for (const id of [s.actor, ...(s.moves || []).flatMap((m) => [m.from, m.to])]) if (/^[ABC]$/.test(id) && !inst.includes(id)) inst.push(id);
    }
    inst.sort();
    const name = (u) => PW.World.person(u).name;
    return [
      ...users.map((u) => ({ id: `b${u}`, title: `${name(u)}'s browser`, sub: 'the web page', user: u })),
      ...inst.map((i) => ({ id: i, title: `Server ${i}`, sub: 'one Cloud Run instance' })),
      { id: 'redis', title: 'Redis', sub: 'locks · permits · cache' },
      { id: 'pg', title: 'PostgreSQL', sub: 'the source of truth' },
    ];
  }

  // ------------------------------------------------------------------------------------------- plain labels
  function plainMove(m, s) {
    if (m.plain) return m.plain;
    const L = m.label;
    if (/GET \/api\/spaces/.test(L)) return 'get the board';
    if (/80 spaces/.test(L)) return 'the board (80 spaces)';
    if (L === 'LOCK') return s.ph === 'reload' ? 'take the refresh lock' : 'take the space lock';
    if (L === 'LOCK?') return 'take the refresh lock?';
    if (L === 'SELECT') {
      if (s.ph === 'reload') return 'read all reservations';
      if (s.ph === 'fallback') return 'read who has which space';
      if (s.ph === 'tx') return /reservation/i.test(s.title) ? 'does this car have one?' : 'is this your car?';
      return 'look up the facts';
    }
    if (L === 'INSERT') return /ledger/i.test(s.title) ? 'write the payment record' : 'claim the space (insert row)';
    const map = {
      HGETALL: 'read the cache', HMGET: 'read the cache entries', HMSET: 'save to the cache', UNLOCK: 'release the lock',
      PERMIT: 'take a permit', 'PERMIT ↩': 'give the permit back', BEGIN: 'start a transaction', COMMIT: 'commit',
      ROLLBACK: 'roll back (undo all)', UPDATE: 'take $10 from the wallet', 'wake-up': 'your turn', LEAVE: 'leave the line',
    };
    return map[L] || L;
  }
  function plainBack(m) {
    const b = String(m.back);
    if (/^id \d+/.test(b)) return 'row added';
    if (b === '1 row') return 'paid';
    if (b === '0 rows') return m.label === 'UPDATE' ? 'not enough money' : 'already taken';
    if (/fields$/.test(b)) return 'copy found';
    const map = { acquired: 'you hold it', queued: 'wait in line', granted: 'granted', busy: 'busy (someone else)', OK: 'saved', ok: m.label === 'COMMIT' ? 'saved for good' : 'done', 'owner ok': 'yes', empty: 'nothing there', none: 'none' };
    return map[b] || b;
  }
  /** The full text of a self-note (never shortened): the plain sentence, or the Java call without its comment. */
  const selfLabel = (s, tech) => String(tech ? (s.method || s.title).replace(/\s+\/\/.*$/, '') : s.say || s.title);

  // ---- text measuring and wrapping (a label is wrapped onto more lines, never cut)
  let canvas = null;
  function measure(text, font) {
    canvas = canvas || document.createElement('canvas').getContext('2d');
    canvas.font = font;
    return canvas.measureText(text).width;
  }
  /** The widest state a label can take: the current row (bold, larger). */
  function labelFont(tech) {
    const css = getComputedStyle(document.documentElement);
    return tech ? `700 19px ${css.getPropertyValue('--mono')}` : `700 23px ${css.getPropertyValue('--display')}`;
  }
  /** Greedy word wrap into lines no wider than maxW; a word longer than a line is split (code has long words). */
  function wrap(text, maxW, font) {
    const lines = [];
    let line = '';
    const push = (word) => {
      const next = line ? `${line} ${word}` : word;
      if (measure(next, font) <= maxW) { line = next; return; }
      if (line) lines.push(line);
      line = '';
      if (measure(word, font) <= maxW) { line = word; return; }
      let part = '';
      for (const ch of word) {
        if (measure(part + ch, font) > maxW && part) { lines.push(part); part = ''; }
        part += ch;
      }
      line = part;
    };
    for (const word of String(text).split(/\s+/).filter(Boolean)) push(word);
    if (line) lines.push(line);
    return lines.length ? lines : [''];
  }
  const LINE = 27;

  // ------------------------------------------------------------------------------------------- layout
  function layout(steps, dk, selfs) {
    let y = 30;
    return steps.map((s, i) => {
      const moves = s.moves || [];
      const extra = selfs && selfs[i] ? (selfs[i].lines.length - 1) * LINE : 0;
      const hgt = moves.length ? dk * (ROW + (moves.some((m) => m.back) ? BACK : 0) + (moves.length - 1) * BACK) : SELF * Math.max(dk, 0.8) + extra;
      const row = { step: s, y: y + 26 * dk, top: y, h: hgt };
      y += hgt;
      return row;
    });
  }

  /**
   * @param ctx { steps (shown, in order), cur (last highlighted row, -1 before the first), curFrom (first highlighted
   *   row; a group of rows is highlighted together), starts (rows that begin a group: they carry the number),
   *   overview, dense (compact rows for a long overview), tech, width }
   * @returns { height, rowY(i) }
   */
  function render(headEl, bodyEl, ctx) {
    const parts = participants(ctx.all || ctx.steps);
    const W = ctx.width;
    const colW = (W - GUTTER - 10) / parts.length;
    const X = Object.fromEntries(parts.map((p, i) => [p.id, GUTTER + colW * (i + 0.5)]));
    const dk = ctx.dense ? 0.62 : 1; // compact overview: shorter rows, same text size
    // self-notes: full text, on the side of the lifeline with more room, wrapped to fit (rows grow to hold them)
    const font = labelFont(ctx.tech);
    const LEFT_MIN = GUTTER + 40; // clear of the phase names in the gutter
    const selfs = ctx.steps.map((s) => {
      if ((s.moves || []).length) return null;
      const x = X[endpoint(s, s.actor)] || X[s.req.inst];
      const text = selfLabel(s, ctx.tech);
      const right = W - 8 - (x + 58);
      const leftRoom = x - 10 - LEFT_MIN;
      const w1 = measure(text, font);
      const left = !(w1 <= right) && leftRoom > right;
      return { x, text, left, lines: wrap(text, left ? leftRoom : right, font) };
    });
    const rows = layout(ctx.steps, dk, selfs);
    const H = (rows.length ? rows[rows.length - 1].top + rows[rows.length - 1].h : 30) + 40;
    const boxW = Math.min(colW - 14, 236);
    const tight = colW < 200; // many lifelines: short titles
    const titleOf = (p) => (tight && p.user ? PW.World.person(p.user).name : p.title);
    const subOf = (p) => (!tight ? p.sub : p.user ? 'browser' : p.id === 'redis' ? 'shared' : p.id === 'pg' ? 'source of truth' : 'Cloud Run');

    // ---- participants (header)
    headEl.innerHTML = '';
    const head = h('svg:svg', { class: ['seq-head', tight && 'tight'], width: W, height: 84, viewBox: `0 0 ${W} 84` });
    for (const p of parts) {
      const x = X[p.id];
      const grp = h('svg:g', { class: ['part', `p-${p.id}`] },
        h('svg:rect', { x: x - boxW / 2, y: 8, width: boxW, height: 68, rx: 10, class: 'pbox', style: p.user ? `stroke:${colorOf(p.user)}` : null }),
        p.user ? h('svg:rect', { x: x - boxW / 2, y: 8, width: 8, height: 68, rx: 4, style: `fill:${colorOf(p.user)}` }) : null,
        h('svg:text', { x, y: 38, class: 'ptitle', 'text-anchor': 'middle' }, titleOf(p)),
        h('svg:text', { x, y: 62, class: 'psub', 'text-anchor': 'middle' }, subOf(p)));
      head.append(grp);
    }
    headEl.append(head);

    // ---- body
    bodyEl.innerHTML = '';
    const svg = h('svg:svg', { class: ['seq-body', ctx.overview && 'overview', ctx.dense && 'dense'], width: W, height: H, viewBox: `0 0 ${W} ${H}` });
    const defs = h('svg:defs', null);
    const mk = (id, color, open) => h('svg:marker', { id, viewBox: '0 0 12 12', refX: 11, refY: 6, markerWidth: 11, markerHeight: 11, orient: 'auto-start-reverse', markerUnits: 'userSpaceOnUse' },
      h('svg:path', { d: open ? 'M1 1 L11 6 L1 11' : 'M0 0 L12 6 L0 12 Z', style: open ? `fill:none;stroke:${color};stroke-width:2` : `fill:${color}` }));
    const colors = new Set(Object.values(COLOR).concat(['#4a6fa5', '#c2463d']));
    for (const c of colors) {
      const k = c.slice(1);
      defs.append(mk(`a-${k}`, c, false), mk(`o-${k}`, c, true));
    }
    svg.append(defs);

    const cur = ctx.overview ? -1 : ctx.cur;
    const from = ctx.overview || ctx.curFrom == null || ctx.curFrom < 0 ? cur : ctx.curFrom;
    const tense = (i) => (ctx.overview ? 'past' : i < from ? 'past' : i <= cur ? 'now' : 'future');

    // current band: the highlighted row, or the highlighted group of rows
    if (cur >= 0 && rows[cur]) svg.append(h('svg:rect', { class: 'band', x: 0, y: rows[from].top + 2, width: W, height: rows[cur].top + rows[cur].h - rows[from].top - 4, rx: 10 }));

    // lifelines
    for (const p of parts) svg.append(h('svg:line', { class: 'life', x1: X[p.id], x2: X[p.id], y1: 0, y2: H }));

    // activation bars: per request, on its browser and its server, from its first to its last row there
    const span = new Map();
    rows.forEach((r, i) => {
      const s = r.step;
      const ids = new Set([endpoint(s, s.actor), ...(s.moves || []).flatMap((m) => [endpoint(s, m.from), endpoint(s, m.to)])]);
      for (const id of ids) {
        if (id === 'redis' || id === 'pg') continue;
        const key = `${s.req.id}|${id}`;
        const e = span.get(key) || { req: s.req, id, from: r.top + 14, to: 0, firstI: i };
        e.to = r.top + r.h - 10;
        e.lastI = i;
        span.set(key, e);
      }
    });
    const bars = h('svg:g', { class: 'bars' });
    for (const e of span.values()) {
      const state = ctx.overview ? 'past' : e.firstI > cur ? 'future' : 'past';
      bars.append(h('svg:rect', { class: ['act', state], x: X[e.id] - 8, y: e.from, width: 16, height: Math.max(12, e.to - e.from), rx: 3, style: `stroke:${colorOf(e.req.user)}` }));
    }
    // waiting in line: from the "queued" row to the request's next row (its words are placed once the labels exist)
    const waits = [];
    rows.forEach((r, i) => {
      const s = r.step;
      if (s.outcome !== 'wait') return;
      const next = rows.findIndex((x, j) => j > i && x.step.req.id === s.req.id);
      const end = next >= 0 ? rows[next].top + 10 : r.top + r.h;
      const x = X[s.req.inst];
      const st = ctx.overview ? 'past' : i > cur ? 'future' : 'past';
      bars.append(h('svg:rect', { class: ['waitbar', st], x: x - 8, y: r.y + 14, width: 16, height: Math.max(16, end - r.y - 14), rx: 3 }));
      if (end - r.y > 90) waits.push({ x: x + 16, from: r.y + 40, to: end - 8, st, text: `${s.req.label} waits in line` });
    });
    svg.append(bars);

    // rows
    let lastPh = {};
    let num = 0;
    rows.forEach((r, i) => {
      const s = r.step;
      const t = tense(i);
      const col = colorOf(s.req.user);
      const k = col.slice(1);
      const grp = h('svg:g', { class: ['row', t], 'data-i': i, 'data-n': s.n });
      // gutter: the number (once per group) and the phase (when it changes for this request)
      if (!ctx.starts || ctx.starts.has(i)) {
        num += 1;
        grp.append(h('svg:circle', { class: 'num', cx: 24, cy: r.y - 6, r: 16 * Math.max(dk, 0.8), style: t === 'now' ? `fill:${col};stroke:${col}` : `stroke:${col}` }),
          h('svg:text', { class: 'numt', x: 24, y: r.y, 'text-anchor': 'middle', style: t === 'now' ? 'fill:#fff' : `fill:${col}` }, String(num)));
      }
      if (s.ph && lastPh[s.req.id] !== s.ph) {
        grp.append(h('svg:text', { class: 'phase', x: 48, y: r.y, style: `fill:${col}` }, PHASE[s.ph] || s.ph));
        lastPh[s.req.id] = s.ph;
      }
      const moves = s.moves || [];
      if (!moves.length) {
        const { x, text, left, lines } = selfs[i];
        const fail = s.outcome === 'reject' || s.outcome === 'rollback';
        const c = fail ? '#c2463d' : col;
        const tx = left ? x - 10 : x + 58;
        grp.append(h('svg:path', { class: 'self', d: `M${x + 8} ${r.y - 12 * dk} h40 v${24 * dk} h-40`, style: `stroke:${c}`, 'marker-end': `url(#a-${c.slice(1)})` }),
          h('svg:text', { class: ['lbl', 'self-l'], x: tx, y: r.y + 6, 'text-anchor': left ? 'end' : null, style: fail ? 'fill:#a8432a' : null, 'data-full': text },
            ...lines.map((ln, j) => h('svg:tspan', { x: tx, dy: j ? LINE : 0 }, ln))));
      }
      moves.forEach((m, j) => {
        const y = r.y + j * BACK * dk;
        const a = X[endpoint(s, m.from)];
        const b = X[endpoint(s, m.to)];
        if (a == null || b == null) return;
        const dir = b > a ? 1 : -1;
        const c = m.fail ? '#c2463d' : col;
        const resp = m.kind === 'resp';
        grp.append(h('svg:line', { class: ['arrow', resp && 'reply', m.fail && 'fail'], x1: a + dir * 9, y1: y, x2: b - dir * 9, y2: y, style: `stroke:${c}`, 'marker-end': `url(#${resp ? 'o' : 'a'}-${c.slice(1)})` }));
        const label = (ctx.tech ? m.label : plainMove(m, s)) + (m.fail ? '  ✕' : '');
        grp.append(h('svg:text', { class: 'lbl', x: (a + b) / 2, y: y - (dk < 1 ? 7 : 11), 'text-anchor': 'middle', style: m.fail ? 'fill:#a8432a' : null, 'data-full': label }, label));
        if (m.back) {
          const y2 = y + BACK * dk;
          grp.append(h('svg:line', { class: 'arrow reply', x1: b - dir * 9, y1: y2, x2: a + dir * 9, y2, style: `stroke:${col}`, 'marker-end': `url(#o-${k})` }),
            h('svg:text', { class: ['lbl', 'back'], x: (a + b) / 2, y: y2 - (dk < 1 ? 6 : 10), 'text-anchor': 'middle', 'data-full': ctx.tech ? String(m.back) : plainBack(m) }, ctx.tech ? String(m.back) : plainBack(m)));
          // the target is busy while it answers
          grp.append(h('svg:rect', { class: 'act tgt', x: b - 8, y: y - 8, width: 16, height: BACK * dk + 16, rx: 3, style: `stroke:${col}` }));
        }
      });
      svg.append(grp);
    });
    bodyEl.append(svg);
    // "… waits in line": beside its bar, at the first height (from the middle outwards) where it covers no label;
    // if there is none, the bar and the "wait in line" arrow say it alone
    if (waits.length) {
      const taken = [...svg.querySelectorAll('.lbl')].map((t) => t.getBBox());
      const wfont = `17px ${getComputedStyle(document.documentElement).getPropertyValue('--display')}`;
      for (const wt of waits) {
        const tw = measure(wt.text, wfont);
        const mid = (wt.from + wt.to) / 2;
        const free = (y) => !taken.some((b) => b.x < wt.x + tw + 6 && b.x + b.width > wt.x - 6 && b.y < y + 6 && b.y + b.height > y - 20);
        let y = null;
        for (let d = 0; d <= (wt.to - wt.from) / 2 && y == null; d += 6) {
          if (free(mid + d)) y = mid + d;
          else if (free(mid - d)) y = mid - d;
        }
        if (y != null) bars.append(h('svg:text', { class: ['waittext', wt.st], x: wt.x, y }, wt.text));
      }
    }
    return { height: H, rowTop: (i) => (rows[i] ? rows[i].top : 0), rowH: (i) => (rows[i] ? rows[i].h : 0), parts };
  }

  PW.SeqDiagram = { render, participants, plainMove, plainBack, colorOf, PHASE };
})(globalThis);

/*
 * Sequence page v2 only: who is doing what right now, on the diagram itself.
 *
 *   PW.SeqFocus.states(steps, snaps, idxs, cur, { overview })   pure, read-only
 *     Derived only from the steps of the current Next press (idxs), their actors and arrow ends, and the world
 *     snapshot after the press (lock holders and lines, open transactions, Redis or PostgreSQL failures). Nothing is
 *     written per scenario. Returns, per request: acting now (and, when the press itself is a wait, waiting for a
 *     permit or joining a lock line), notified (a message was just sent to it), waiting #n in a lock line, working
 *     (holds a lock or is between steps), done ✓ / failed ✕ with its HTTP status (result.status, or the status line
 *     in step.http for board answers), or not started; and per participant (browser, server, Redis, PostgreSQL):
 *     active, involved, notified, waiting, working, crashed, failed, done or idle, plus a separate infrastructure
 *     fault (Redis down or full, disk full, crashed server) that being involved never hides, with short chips.
 *
 *   The renderer wrapper (PW.SeqDiagram.render is replaced in place; app.js keeps the same object) draws, after the
 *   original diagram: a taller header with a status line under each participant and a state fill on its box (the
 *   acting box filled teal with white text), a column background (clearly visible for the acting column), an
 *   emphasised lifeline, and a solid activation bar in the request's own colour on the columns of the press. Request colours stay the ones of the original diagram. The overview shows only
 *   final states. Presentation focus (the highlighted press) and execution state (the snapshot) are kept apart:
 *   "active" comes from the press, "waiting / working / done" from the snapshot.
 */
(function (g) {
  'use strict';
  const PW = g.PW;
  const D = PW.SeqDiagram;
  const W = PW.World;
  const R = PW.Redis;
  const h = PW.h;
  const HEAD = 116;
  const GUTTER = 150; // as in diagram.js

  const endpoint = (step, id) => (id === 'browser' ? `b${step.req.user}` : id);
  /** The HTTP answer a step sends back to the browser: result.status (3B) or the status line in step.http (3A). */
  function answerOf(s) {
    if (s.ph !== 'answer') return null;
    if (s.result && typeof s.result === 'object' && s.result.status != null) return s.result;
    const toBrowser = (s.moves || []).some((m) => m.to === 'browser' && m.kind === 'resp');
    const m = toBrowser && /^(?:HTTP )?(\d{3})\b/.exec(s.http || '');
    if (!m) return null;
    const code = (/"code": "([^"]+)"/.exec(s.http) || [])[1];
    return { status: Number(m[1]), code: code || '' };
  }
  const isOk = (a) => a.status < 400;
  const okText = (a) => `${a.status} ${a.status === 201 ? 'Created' : 'OK'}`;
  /** A step that is itself the wait for a permit (DbPermits: no permit within the 3 s wait). */
  const permitWait = (s) => s.ph === 'permit' && s.result !== 'granted' && (s.dt || 0) >= PW.C.permitWaitMs;
  const lockHeld = (k, t) => (k && k.holder && !(k.holderUntil != null && k.holderUntil <= t) ? k.holder : null);

  /** Pure: request and participant states after the press idxs (step indices; the press ends at cur). */
  function states(steps, snaps, idxs, cur, opts) {
    const overview = !!(opts && opts.overview);
    const upto = overview ? steps.length - 1 : cur;
    const w = snaps[upto + 1] || snaps[0];
    const now = new Set(overview ? [] : idxs || []);
    const date = W.targetDate(snaps[0]);
    const reqs = [...new Map(steps.map((s) => [s.req.id, s.req])).values()];

    // execution state from the snapshot: lock lines and holders (fair locks and the reload lock)
    const queued = {};
    const holding = {};
    const crashed = [];
    for (const [name, k] of Object.entries(w.redis.keys)) {
      if (k.type === 'fairlock') {
        const sp = name.slice(name.lastIndexOf(':') + 1);
        k.queue.forEach((q, i) => { queued[q.id] = { space: sp, pos: i + 1 }; });
        const held = lockHeld(k, w.t);
        if (held) {
          holding[held.id] = { what: `lock ${sp}`, until: k.holderUntil };
          if (held.crashed) crashed.push({ who: held, what: `space ${sp}'s lock`, until: k.holderUntil });
        }
      } else if (k.type === 'lock' && k.holder && (k.expireAt == null || k.expireAt > w.t)) {
        holding[k.holder.id] = { what: 'refresh lock', until: k.expireAt };
        if (k.holder.crashed) crashed.push({ who: k.holder, what: 'the refresh lock', until: k.expireAt });
      }
    }
    // a message sent in this press: the queue head (before the unlock) of every released fair lock
    const notified = new Set();
    for (const i of now) {
      const s = steps[i];
      if (s.branch !== 'r.unlock' || s.result !== 'released') continue;
      const k = snaps[i] && snaps[i].redis.keys[R.lockName(date, s.req.spaceId)];
      if (k && k.queue.length) notified.add(k.queue[0].id);
    }
    const txOpen = (w.pg.txs || []).filter((t) => t.state === 'open');

    const out = reqs.map((r) => {
      const mine = [];
      steps.forEach((s, i) => { if (s.req.id === r.id) mine.push(i); });
      const past = mine.filter((i) => i <= upto);
      const acting = mine.filter((i) => now.has(i));
      let answer = null;
      for (const i of past) { const a = answerOf(steps[i]); if (a) answer = a; }
      const finished = past.length > 0 && past.length === mine.length;
      const e = { req: r, id: r.id, label: r.label, user: r.user, inst: r.inst, now: acting.length > 0 };
      const last = past.length ? steps[past[past.length - 1]] : null;
      if (!past.length) Object.assign(e, { state: 'idle', short: 'not started', detail: 'not started yet' });
      else if (acting.length) {
        const s = steps[acting[acting.length - 1]];
        const woke = acting.some((i) => steps[i].branch === 'r.lock' && steps[i].result === 'acquired' && (steps[i].redis || []).some((x) => x.startsWith('(PUBLISH')));
        Object.assign(e, { state: 'active', short: woke ? 'woken, acting' : 'acting', detail: s.say || s.title });
        // acting, but what this press does is wait: no permit within the wait, or joining a lock line
        const pw = acting.map((i) => steps[i]).find(permitWait);
        if (pw) Object.assign(e, { wait: 'permit', short: `waited ${Math.round(pw.dt / 1000)} s for a permit`, detail: `waited ${Math.round(pw.dt / 1000)} s for a database permit: none came free` });
        else if (queued[r.id]) Object.assign(e, { wait: 'lock', short: `waiting #${queued[r.id].pos}`, pos: queued[r.id].pos, detail: `joins the line #${queued[r.id].pos} for space ${queued[r.id].space}'s lock` });
        if (answer) Object.assign(e, { answer, final: isOk(answer) ? 'done' : 'failed' });
      } else if (answer) {
        const ok = isOk(answer);
        Object.assign(e, { state: ok ? 'done' : 'failed', short: `${ok ? '✓' : '✕'} ${answer.status}`, detail: ok ? okText(answer) : `${answer.status} ${answer.code}`, answer });
      } else if (finished) Object.assign(e, { state: 'done', short: '✓ finished', detail: 'finished' });
      else if (notified.has(r.id)) Object.assign(e, { state: 'notified', short: 'notified', detail: `message received: its turn for lock ${queued[r.id] ? queued[r.id].space : ''}`.trim() });
      else if (queued[r.id]) Object.assign(e, { state: 'waiting', short: `waiting #${queued[r.id].pos}`, detail: `waiting in line #${queued[r.id].pos} for space ${queued[r.id].space}'s lock`, pos: queued[r.id].pos });
      else if (holding[r.id]) Object.assign(e, { state: 'working', short: `holds ${holding[r.id].what}`, detail: `holds ${holding[r.id].what}, working` });
      else Object.assign(e, { state: 'working', short: 'working', detail: last ? `last: ${last.say || last.title}` : 'working' });
      if (txOpen.some((t) => t.req === r.id)) e.tx = true;
      return e;
    });

    // participants
    const parts = {};
    const part = (id) => (parts[id] = parts[id] || { id, state: 'idle', chips: [], note: null });
    const active = new Set();
    const involved = new Set();
    for (const i of now) {
      const s = steps[i];
      const a = endpoint(s, s.actor);
      active.add(a);
      for (const m of s.moves || []) for (const x of [endpoint(s, m.from), endpoint(s, m.to)]) if (x !== a) involved.add(x);
    }
    for (const x of active) involved.delete(x);
    const RANK = { active: 9, involved: 8, notified: 7, waiting: 6, crashed: 5, failed: 4, working: 3, done: 2, idle: 1 };
    const raise = (id, st) => { const p = part(id); if (RANK[st] > RANK[p.state]) p.state = st; };
    for (const e of out) {
      if (e.state === 'idle') continue;
      // the server: what the request is doing there; an answered request (even a 409) is finished work, not a fault
      const onServer = e.state === 'failed' ? 'done' : e.wait ? 'waiting' : e.state;
      part(e.inst).chips.push({ user: e.user, label: e.label, state: onServer, text: e.short });
      raise(e.inst, onServer === 'active' ? 'working' : onServer);
      // the browser: only what its user sees - the answer, or "request sent" while it waits (the header names the user)
      // an answer that arrives in this very press already counts on the browser
      const fin = e.state === 'done' || e.state === 'failed' ? e.state : e.final || null;
      const onBrowser = fin || 'working';
      const said = e.answer ? `${isOk(e.answer) ? '✓' : '✕'} ${e.answer.status}` : e.short;
      part(`b${e.user}`).chips.push({ user: e.user, label: e.label, state: onBrowser, text: fin ? said : 'request sent', browser: true });
      raise(`b${e.user}`, onBrowser);
    }
    // infrastructure faults: kept as their own flag, so being involved in this press never hides them
    for (const c of crashed) {
      const p = part(c.who.inst);
      p.chips.push({ user: c.who.user || null, label: c.who.label, state: 'crashed', text: 'crashed' });
      p.fault = 'crashed';
      raise(c.who.inst, 'crashed');
    }
    const rd = part('redis');
    if (!w.redis.up) { rd.note = 'down'; rd.fault = 'down'; raise('redis', 'failed'); }
    else if (w.redis.oom) { rd.note = 'memory full'; rd.fault = 'memory full'; raise('redis', 'failed'); }
    const pg = part('pg');
    if (w.pg.diskFull) { pg.note = 'disk full'; pg.fault = 'disk full'; raise('pg', 'failed'); }
    if (txOpen.length) pg.note = [pg.note, `transaction: ${txOpen.map((t) => t.label).join(', ')}`].filter(Boolean).join(' · ');
    for (const id of involved) raise(id, 'involved');
    for (const id of active) raise(id, 'active');
    return { reqs: out, parts, crashed, overview, upto };
  }

  // ------------------------------------------------------------------------------------------- drawing
  let canvas = null;
  function measure(text, font) {
    canvas = canvas || document.createElement('canvas').getContext('2d');
    canvas.font = font;
    return canvas.measureText(text).width;
  }
  const colorOf = (user) => (user ? D.colorOf(user) : '#7b889a');

  /** The status line under one participant: as many chips as fit, then "+n". */
  function statusLine(x, room, p, font) {
    const items = [];
    if (p.note) items.push({ text: p.note, user: null, state: 'failed' });
    const chips = p.chips.filter((c) => c.state !== 'done' || p.chips.every((d) => d.state === 'done' || d.state === 'failed'));
    for (const c of chips) items.push({ text: chips.length > 1 && !c.browser ? `${c.label} ${c.text}` : c.text, user: c.user, state: c.state, name: c.browser ? c.text : c.label, browser: c.browser });
    if (!items.length) return null;
    const DOT = 14;
    const pad = 10;
    // longest form that fits: full texts, then names only (with their state colour), then "n requests"
    const forms = [items, items.map((i) => Object.assign({}, i, { text: i.name ? `${i.name}${i.text.includes('#') ? ` ${i.text.match(/#\d+/)[0]}` : ''}` : i.text }))];
    let use = null;
    let width = 0;
    for (const f of forms) {
      width = f.reduce((s, i) => s + (i.user != null ? DOT : 0) + measure(i.text, font) + 12, 0) - 12 + 2 * pad;
      if (width <= room) { use = f; break; }
    }
    if (!use) {
      use = [{ text: items.length === 1 ? (items[0].browser ? 'sent' : items[0].name || items[0].text) : `${items.length} requests`, user: null, state: items[0].state }];
      width = measure(use[0].text, font) + 2 * pad;
    }
    width = Math.min(width, room);
    const g0 = h('svg:g', { class: ['pstat', `st-${p.state}`, p.fault && 'fault'], 'data-part': p.id });
    const y = 84;
    g0.append(h('svg:rect', { x: x - width / 2, y, width, height: 26, rx: 13, class: 'pstat-bg' }));
    let cx = x - width / 2 + pad;
    for (const i of use) {
      if (i.user != null) {
        g0.append(h('svg:circle', { cx: cx + 5, cy: y + 13, r: 5.5, style: `fill:${colorOf(i.user)}` }));
        cx += DOT;
      }
      g0.append(h('svg:text', { x: cx, y: y + 18, class: ['pstat-t', `c-${i.state}`] }, i.text));
      cx += measure(i.text, font) + 12;
    }
    return g0;
  }

  function decorate(headEl, bodyEl, ctx, res) {
    const st = PW.seq && PW.seq.state && PW.seq.state();
    if (!st || st.kind !== 'seq' || !st.steps.length) return;
    if (PW.SeqDemos) PW.SeqDemos.forget();
    const grs = PW.seq.groups();
    const idxs = st.overview || st.cur < 0 ? [] : grs.find((gr) => gr[gr.length - 1] === st.cur) || [st.cur];
    const F = states(st.steps, st.snaps, idxs, st.cur, { overview: st.overview });
    const parts = res.parts;
    const Wd = ctx.width;
    const colW = (Wd - GUTTER - 10) / parts.length;
    const X = Object.fromEntries(parts.map((p, i) => [p.id, GUTTER + colW * (i + 0.5)]));

    // ---- header: taller, a state on each box, a status line under it
    const head = headEl.querySelector('svg');
    head.setAttribute('height', HEAD);
    head.setAttribute('viewBox', `0 0 ${Wd} ${HEAD}`);
    const css = getComputedStyle(document.documentElement);
    const font = `600 15px ${css.getPropertyValue('--display')}`;
    for (const p of parts) {
      const fp = F.parts[p.id] || { state: 'idle', chips: [] };
      const grp = head.querySelector(`g.part.p-${p.id}`);
      if (grp) {
        grp.classList.add(`st-${fp.state}`);
        grp.setAttribute('data-state', fp.state);
        if (fp.fault) { grp.classList.add('fault'); grp.setAttribute('data-fault', fp.fault); }
      }
      const line = statusLine(X[p.id], colW - 10, Object.assign({ id: p.id }, fp), font);
      if (line) head.append(line);
    }

    // ---- body: column backgrounds behind the lifelines, emphasised lifelines, activation bars of this press
    const svg = bodyEl.querySelector('svg.seq-body');
    if (!svg) return;
    const H = Number(svg.getAttribute('height'));
    const first = svg.querySelector('line.life');
    const cols = h('svg:g', { class: 'cols' });
    for (const p of parts) {
      const fp = F.parts[p.id] || { state: 'idle' };
      cols.append(h('svg:rect', { class: ['colbg', `st-${fp.state}`, fp.fault && 'fault'], x: X[p.id] - colW / 2 + 3, y: 0, width: colW - 6, height: H, 'data-part': p.id }));
    }
    svg.insertBefore(cols, svg.querySelector('rect.band') || first);
    svg.querySelectorAll('line.life').forEach((ln, i) => {
      const p = parts[i];
      if (!p) return;
      const fp = F.parts[p.id] || { state: 'idle' };
      ln.classList.add(`st-${fp.state}`);
      if (fp.fault) ln.classList.add('fault');
      ln.setAttribute('data-part', p.id);
    });
    if (st.overview || ctx.cur < 0) return;
    const top = res.rowTop(ctx.curFrom >= 0 ? ctx.curFrom : ctx.cur);
    const bottom = res.rowTop(ctx.cur) + res.rowH(ctx.cur);
    const bars = svg.querySelector('g.bars') || svg;
    const seen = new Set();
    for (const i of idxs) {
      const s = st.steps[i];
      if (!ctx.steps.includes(s)) continue;
      for (const id of new Set([endpoint(s, s.actor), ...(s.moves || []).flatMap((m) => [endpoint(s, m.from), endpoint(s, m.to)])])) {
        if (id === 'redis' || id === 'pg' || X[id] == null) continue;
        const key = `${s.req.id}|${id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        bars.append(h('svg:rect', { class: 'act-now', x: X[id] - 9, y: top + 8, width: 18, height: Math.max(14, bottom - top - 16), rx: 4, style: `fill:${D.colorOf(s.req.user)};stroke:${D.colorOf(s.req.user)}`, 'data-req': s.req.id, 'data-part': id }));
      }
    }
  }

  const base = D.render;
  D.render = function render(headEl, bodyEl, ctx) {
    const res = base(headEl, bodyEl, ctx);
    decorate(headEl, bodyEl, ctx, res);
    return res;
  };
  PW.SeqFocus = { states, HEAD };
})(globalThis);

/*
 * System map: Browser -> Cloud Run instances A/B/C, and from EACH instance two separate connections, one to Redis
 * and one to PostgreSQL (the backend talks to both independently; Redis never talks to PostgreSQL).
 * Request tokens are HTML "tickets" moved along the SVG edges with the Web Animations API.
 */
(function (g) {
  'use strict';
  const PW = g.PW;
  const h = PW.h;

  const W = 1158;
  const H = 300;
  const INST = { A: 64, B: 150, C: 236 }; // vertical centres
  const BROWSER = { x: 14, y: 98, w: 186, h: 104 };
  const IN = { x: 292, w: 336, h: 74 };
  const REDIS = { x: 886, y: 14, w: 258, h: 118 };
  const PG = { x: 886, y: 168, w: 258, h: 118 };
  const RY = REDIS.y + REDIS.h / 2;
  const PY = PG.y + PG.h / 2;

  const edgeDefs = {};
  for (const [id, y] of Object.entries(INST)) {
    edgeDefs[`browser-${id}`] = `M${BROWSER.x + BROWSER.w},${BROWSER.y + BROWSER.h / 2} C${BROWSER.x + BROWSER.w + 50},${BROWSER.y + BROWSER.h / 2} ${IN.x - 50},${y} ${IN.x},${y}`;
    edgeDefs[`${id}-redis`] = `M${IN.x + IN.w},${y} C${IN.x + IN.w + 100},${y} ${REDIS.x - 110},${RY} ${REDIS.x},${RY}`;
    edgeDefs[`${id}-pg`] = `M${IN.x + IN.w},${y} C${IN.x + IN.w + 100},${y} ${PG.x - 110},${PY} ${PG.x},${PY}`;
  }

  let svg;
  let layer;
  let paths = {};
  let nodes = {};
  let mem = {};

  const ICONS = {
    browser: 'M-14,-10 h28 v20 h-28 z M-14,-5 h28 M-10,-7.5 h0.1 M-7,-7.5 h0.1',
    inst: 'M-12,-12 h24 v9 h-24 z M-12,3 h24 v9 h-24 z M-7,-7.5 h0.1 M-7,7.5 h0.1',
    redis: 'M-13,-9 l13,-5 l13,5 l-13,5 z M-13,-1 l13,5 l13,-5 M-13,7 l13,5 l13,-5',
    pg: 'M-12,-9 a12,4 0 1,0 24,0 a12,4 0 1,0 -24,0 M-12,-9 v18 a12,4 0 0,0 24,0 v-18 M-12,0 a12,4 0 0,0 24,0',
  };

  function node(id, x, y, w, hh, title, sub, tech, icon) {
    const gEl = h('svg:g', { class: 'node', 'data-node': id });
    gEl.append(
      h('svg:rect', { class: 'box', x, y, width: w, height: hh, rx: 10 }),
      h('svg:path', { class: 'ico', d: ICONS[icon], transform: `translate(${x + 30},${y + 32}) scale(1.15)` }),
      h('svg:text', { class: 't', x: x + 58, y: y + 40 }, title),
      h('svg:text', { class: 's', x: x + 18, y: y + 70 }, sub));
    if (tech) gEl.append(h('svg:text', { class: 'm', x: x + 18, y: y + hh - 14 }, tech));
    nodes[id] = gEl;
    return gEl;
  }

  function mount(container) {
    container.innerHTML = '';
    paths = {};
    nodes = {};
    mem = {};
    svg = h('svg:svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'System map: browser, Cloud Run instances, Redis and PostgreSQL' });
    svg.append(h('svg:defs', null,
      h('svg:pattern', { id: 'hatch', width: 10, height: 10, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' },
        h('svg:rect', { width: 10, height: 10, fill: '#fbeee9' }), h('svg:line', { x1: 0, y1: 0, x2: 0, y2: 10, stroke: '#efc3b4', 'stroke-width': 4 }))));
    svg.append(h('svg:rect', { class: 'group', x: IN.x - 20, y: 6, width: IN.w + 40, height: H - 12, rx: 14 }),
      h('svg:text', { class: 'group-t', x: IN.x + IN.w + 12, y: H - 14, 'text-anchor': 'end' }, 'Cloud Run'));
    for (const [k, d] of Object.entries(edgeDefs)) {
      const p = h('svg:path', { class: 'edge', d, 'data-edge': k });
      paths[k] = p;
      svg.append(p);
    }
    svg.append(node('browser', BROWSER.x, BROWSER.y, BROWSER.w, BROWSER.h, 'Browser', 'Angular page', 'Bearer JWT', 'browser'));
    for (const [id, y] of Object.entries(INST)) {
      const top = y - IN.h / 2;
      const gEl = node(id, IN.x, top, IN.w, IN.h, `Instance ${id}`, '', null, 'inst');
      gEl.querySelector('.t').setAttribute('y', top + 32);
      gEl.querySelector('.ico').setAttribute('transform', `translate(${IN.x + 30},${top + 25}) scale(1.05)`);
      const chips = h('svg:g', { class: 'memchips', transform: `translate(${IN.x + 58},${top + 42})` });
      gEl.append(chips);
      mem[id] = chips;
      svg.append(gEl);
    }
    svg.append(node('redis', REDIS.x, REDIS.y, REDIS.w, REDIS.h, 'Redis', 'Shared by every instance', 'Memorystore · noeviction', 'redis'));
    svg.append(node('pg', PG.x, PG.y, PG.w, PG.h, 'PostgreSQL', 'The source of truth', 'Cloud SQL · Flyway V1–V4', 'pg'));
    layer = h('div', { class: 'tokens' });
    container.append(svg, layer);
  }

  function chip(gEl, x, text, on) {
    const t = h('svg:text', { x: x + 9, y: 17 }, text);
    const grp = h('svg:g', { class: on ? 'on' : '' }, h('svg:rect', { x, y: 0, height: 24, rx: 12, width: 10 }), t);
    gEl.append(grp);
    const w = Math.ceil(t.getComputedTextLength ? t.getComputedTextLength() : text.length * 8) + 18;
    grp.firstChild.setAttribute('width', w);
    return x + w + 6;
  }

  /** Static state: active/quiet nodes, Redis down, instance memory chips, hot edges for the step. */
  function render(w, step, opts = {}) {
    const used = opts.usedInstances || new Set(['A']);
    // Spotlight: the actor and both ends of every move are "involved"; everything else steps back.
    const involved = new Set();
    if (step) {
      involved.add(step.actor);
      for (const m of step.moves || []) {
        involved.add(m.from);
        involved.add(m.to);
      }
    }
    for (const [id, n] of Object.entries(nodes)) {
      n.classList.toggle('active', !!step && step.actor === id);
      n.classList.toggle('dim', !!step && !involved.has(id));
      if (id in INST) n.classList.toggle('quiet', !used.has(id) && !(step && step.actor === id));
    }
    nodes.redis.classList.toggle('down', !w.redis.up);
    nodes.redis.querySelector('.s').textContent = w.redis.up ? 'Shared by every instance' : 'Unreachable';
    for (const id of Object.keys(INST)) {
      const inst = w.inst[id];
      const gEl = mem[id];
      gEl.innerHTML = '';
      let x = 0;
      const date = PW.World.targetDate(w);
      const memo = inst.memo && w.t - inst.memo.at < PW.C.dbFallbackTtlMs;
      if (inst.finalDays[date]) x = chip(gEl, x, 'sold-out copy', true);
      else if (memo) x = chip(gEl, x, 'DB answer < 1 s', true);
    }
    for (const p of Object.values(paths)) p.classList.remove('hot', 'fail');
    if (step) {
      for (const m of step.moves || []) {
        const e = edgeFor(m.from, m.to);
        if (e) {
          e.path.classList.add('hot');
          if (m.fail) e.path.classList.add('fail');
        }
      }
    }
  }

  function edgeFor(from, to) {
    if (paths[`${from}-${to}`]) return { path: paths[`${from}-${to}`], reverse: false };
    if (paths[`${to}-${from}`]) return { path: paths[`${to}-${from}`], reverse: true };
    return null;
  }

  function samples(path, reverse, upTo = 1) {
    const len = path.getTotalLength();
    const pts = [];
    const n = 26;
    for (let i = 0; i <= n; i++) {
      const f = (i / n) * upTo;
      const p = path.getPointAtLength(len * (reverse ? 1 - f : f));
      pts.push(p);
    }
    return pts;
  }

  function travel(label, cls, edge, durMs, upTo = 1, delay = 0, dy = 0) {
    const t = h('div', { class: `ticket ${cls}`, title: label }, label);
    layer.appendChild(t);
    const tw = t.offsetWidth;
    const th = t.offsetHeight / 2;
    const pts = samples(edge.path, edge.reverse, upTo).map((p) => ({ x: p.x, y: p.y + dy }));
    const frames = pts.map((p) => ({ transform: `translate(${p.x - tw / 2}px, ${p.y - th}px)` }));
    frames[0].opacity = 0;
    frames[1].opacity = 1;
    const a = t.animate(frames, { duration: durMs, delay, easing: 'cubic-bezier(0.45, 0, 0.25, 1)', fill: 'forwards' });
    return { el: t, anim: a, end: pts[pts.length - 1], tw, th };
  }

  /** Animates the step's moves. Resolves when every token has arrived (or failed). */
  function animate(step, speed = 1) {
    layer.innerHTML = '';
    const moves = (step && step.moves) || [];
    if (!moves.length) return Promise.resolve();
    const reduce = g.matchMedia && g.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce) return Promise.resolve();
    const base = 980 / speed;
    // Several tickets on one edge (e.g. the four parallel GETs) travel side by side as a column, not on top of each other.
    const lane = {};
    const laneCount = {};
    for (const m of moves) {
      const k = [m.from, m.to].sort().join('|');
      laneCount[k] = (laneCount[k] || 0) + 1;
    }
    const jobs = moves.map((m, i) => {
      const edge = edgeFor(m.from, m.to);
      if (!edge) return Promise.resolve();
      const lk = [m.from, m.to].sort().join('|');
      const li = (lane[lk] = (lane[lk] ?? -1) + 1);
      const dy = (li - (laneCount[lk] - 1) / 2) * 38;
      const kind = m.kind === 'resp' ? 'resp' : m.kind === 'redis' ? 'redis' : m.kind === 'sql' ? 'sql' : '';
      const cls = [kind, m.fail ? 'fail' : '', m.minor ? 'minor' : ''].join(' ');
      const stagger = (i * 90) / speed;
      if (m.fail && m.kind !== 'resp') {
        const tk = travel(m.label, cls, edge, base * 0.8, 0.62, stagger, dy);
        return tk.anim.finished.then(() => {
          const shake = tk.el.animate(
            [{ transform: `translate(${tk.end.x - tk.tw / 2}px, ${tk.end.y - tk.th}px)` },
              { transform: `translate(${tk.end.x - tk.tw / 2 - 8}px, ${tk.end.y - tk.th}px)` },
              { transform: `translate(${tk.end.x - tk.tw / 2 + 8}px, ${tk.end.y - tk.th}px)` },
              { transform: `translate(${tk.end.x - tk.tw / 2}px, ${tk.end.y - tk.th}px)`, opacity: 0.9 }],
            { duration: 360 / speed, fill: 'forwards' });
          return shake.finished;
        });
      }
      const tk = travel(m.label, cls, edge, base, 1, stagger, dy);
      return tk.anim.finished.then(() => {
        if (!m.back) return tk.el.animate([{ opacity: 1 }, { opacity: 0.0 }], { duration: 260 / speed, fill: 'forwards' }).finished;
        tk.el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160 / speed, fill: 'forwards' });
        const back = travel(m.back, `back ${m.minor ? 'minor' : ''}`, { path: edge.path, reverse: !edge.reverse }, base * 0.75, 1, 40 / speed, dy);
        return back.anim.finished;
      });
    });
    return Promise.all(jobs).catch(() => {});
  }

  function clearTokens() {
    if (layer) {
      for (const el of layer.children) for (const a of el.getAnimations()) a.cancel();
      layer.innerHTML = '';
    }
  }

  PW.MapView = { mount, render, animate, clearTokens };
})(globalThis);

/*
 * Sequence-diagram player. A scenario is run once, up front, by the model's scheduler; a snapshot of the world is
 * kept after every step, so Previous / Next / Reset / Overview are exact and instant. Presentation mode shows the
 * story steps; the technical layer shows every step. Both views read the same steps and snapshots.
 *
 * Presentation mode also groups steps for Next: consecutive story steps of the same request in the same stage
 * (check, lock, transaction…) are one press. Execution order never changes, every arrow is still drawn and
 * highlighted, and a decision (queued, lock acquired, compete, reject, rollback, commit, timeout…) always ends a
 * group, so the caption, which tells the group's last step, always names it. The technical layer: one step per press.
 */
(function (g) {
  'use strict';
  const PW = g.PW;
  const D = PW.SeqDiagram;
  const ST = PW.SeqState;
  const $ = (s) => document.querySelector(s);
  const reduced = () => g.matchMedia && g.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // kind: 'seq' (a 3A/3B scenario) or 'deck' (chapters 1 and 2: slides, one per press)
  const st = { kind: 'seq', deck: null, slide: 0, sc: null, steps: [], snaps: [], ctx: null, cur: -1, tech: false, overview: false, playing: false, timer: null, panel: true, speed: 1 };
  const isDeck = () => st.kind === 'deck';

  const visible = (s) => st.tech || s.tier !== 'tech';
  const shownIdx = () => st.steps.map((s, i) => (visible(s) ? i : -1)).filter((i) => i >= 0);

  // ---- presentation groups
  const STAGE = { request: 'ask', memory: 'check', cache: 'check', reload: 'db', fallback: 'db', lock: 'lock', recheck: 'prep', tx: 'tx', write: 'finish', unlock: 'finish', answer: 'answer' };
  const stageOf = (s) => (s.ph === 'permit' ? (s.result === 'granted' ? 'prep' : 'finish') : STAGE[s.ph] || s.ph);
  const DECIDE_OUT = new Set(['reject', 'rollback', 'commit', 'warn', 'wait']);
  const DECIDE_RES = new Set(['queued', 'acquired', 'compete', 'decided', 'taken', 'timeout', 'replay']);
  const decides = (s) => DECIDE_OUT.has(s.outcome) || DECIDE_RES.has(s.result);
  /** Groups of step indices, in execution order: one per Next press. */
  function groups() {
    const out = [];
    let g = null;
    shownIdx().forEach((i) => {
      const s = st.steps[i];
      const stage = stageOf(s);
      // requests sent at almost the same moment (consecutive "ask" steps) also share one press
      const same = g && (g.req === s.req.id || (stage === 'ask' && g.stage === 'ask'));
      if (!st.tech && g && !g.closed && same && g.stage === stage) g.idx.push(i);
      else out.push((g = { req: s.req.id, stage, idx: [i] }));
      g.closed = decides(s);
    });
    return out;
  }
  const endOf = (gr) => gr.idx[gr.idx.length - 1];

  function load(id) {
    stop();
    const deck = PW.seqChapter(id);
    if (deck) {
      Object.assign(st, { kind: 'deck', deck, slide: 0, sc: null, steps: [], snaps: [], ctx: null, cur: -1, overview: false });
      $('#stage').dataset.kind = 'deck';
      syncTop();
      draw();
      return;
    }
    st.kind = 'seq';
    st.deck = null;
    $('#stage').dataset.kind = 'seq';
    const sc = PW.seqScenario(id) || PW.SeqScenarios[0];
    const w = sc.setup();
    const specs = sc.specs(w);
    const w0 = PW.clone(w);
    const sched = PW.Sched(w, specs);
    const steps = [];
    const snaps = [w0];
    for (let s = sched.next(); s; s = sched.next()) {
      steps.push(s);
      snaps.push(PW.clone(w));
    }
    Object.assign(st, { sc, steps, snaps, ctx: ST.context(sc, steps, w0), cur: -1, overview: false });
    syncTop();
    draw();
  }

  function go(cur) {
    st.cur = cur;
    draw();
  }
  function next() {
    if (isDeck()) {
      if (st.slide >= st.deck.slides.length - 1) return false;
      st.slide += 1;
      draw();
      return true;
    }
    const n = groups().map(endOf).find((i) => i > st.cur);
    if (n == null) return false;
    go(n);
    return true;
  }
  function prev() {
    if (isDeck()) {
      if (st.slide > 0) st.slide -= 1;
      return draw();
    }
    const ends = groups().map(endOf).filter((i) => i < st.cur);
    go(ends.length ? ends[ends.length - 1] : -1);
  }
  function reset() {
    stop();
    st.overview = false;
    if (isDeck()) {
      st.slide = 0;
      return draw();
    }
    go(-1);
  }
  function toEnd() {
    if (isDeck()) {
      st.slide = st.deck.slides.length - 1;
      return draw();
    }
    const ends = groups().map(endOf);
    go(ends.length ? ends[ends.length - 1] : -1);
  }

  function play() {
    if (st.playing) return stop();
    st.playing = true;
    st.overview = false;
    $('#play').setAttribute('aria-pressed', 'true');
    $('#play').textContent = 'Pause';
    const tick = () => {
      if (!st.playing) return;
      if (!next()) return stop();
      st.timer = setTimeout(tick, 2600 / st.speed);
    };
    if (!next()) return stop();
    st.timer = setTimeout(tick, 2600 / st.speed);
  }
  function stop() {
    st.playing = false;
    clearTimeout(st.timer);
    const b = $('#play');
    if (b) {
      b.setAttribute('aria-pressed', 'false');
      b.textContent = 'Autoplay';
    }
  }

  function setTech(on) {
    st.tech = !!on;
    // back to presentation: stay on the last group that ends at or before the current step (never jump ahead)
    if (!st.tech && st.cur >= 0) {
      const ends = groups().map(endOf).filter((i) => i <= st.cur);
      st.cur = ends.length ? ends[ends.length - 1] : -1;
    }
    $('#stage').dataset.tech = st.tech ? '1' : '0';
    $('#tech').setAttribute('aria-pressed', String(st.tech));
    draw();
  }
  function setOverview(on) {
    st.overview = !!on && !isDeck(); // chapters 1 and 2 have no overview
    if (st.overview) stop();
    draw();
  }
  function setPanel(on) {
    st.panel = !!on;
    $('#stage').dataset.panel = st.panel ? '1' : '0';
    $('#panel-x').setAttribute('aria-expanded', String(st.panel));
    draw();
  }

  // ------------------------------------------------------------------------------------------- drawing
  const WORD = { verified: 'Tested', impl: 'From the code', untested: 'Untested', sim: 'Simulated timing', example: 'Example values' };
  function evidence(list) {
    const ev = $('#evidence');
    ev.innerHTML = '';
    for (const k of [...new Set(list.map((e) => e.kind))]) {
      const texts = list.filter((e) => e.kind === k).map((e) => e.text).join('\n');
      ev.append(PW.h('span', { class: ['ev', `ev-${k}`], title: texts }, WORD[k]));
    }
  }
  function syncTop() {
    const ch = isDeck() ? st.deck.ch : st.sc.ch;
    for (const b of document.querySelectorAll('.tabs button')) b.setAttribute('aria-current', String(b.dataset.ch === ch));
    const sel = $('#scenario');
    sel.innerHTML = '';
    if (isDeck()) {
      for (const s of st.deck.slides) sel.append(PW.h('option', { value: s.id }, s.menu));
      sel.value = st.deck.slides[st.slide].id;
      return;
    }
    const sc = st.sc;
    for (const [grp, label] of [['main', 'Main flows'], ['adv', 'Advanced scenarios']]) {
      const og = document.createElement('optgroup');
      og.label = label;
      for (const s of PW.SeqScenarios.filter((x) => x.ch === sc.ch && x.group === grp)) {
        const o = document.createElement('option');
        o.value = s.id;
        o.textContent = s.title + (s.untested ? '  (untested)' : '');
        og.append(o);
      }
      sel.append(og);
    }
    sel.value = sc.id;
    evidence(sc.evidence);
  }

  /** Chapters 1 and 2: one slide, its caption and its evidence. */
  function drawDeck() {
    const deck = st.deck;
    const sl = deck.slides[st.slide];
    const el = $('#slide');
    el.innerHTML = sl.render(PW.seqChapterData());
    if (sl.after) sl.after(el);
    el.scrollTop = 0;
    $('#pos').textContent = String(st.slide + 1);
    $('#total').textContent = `of ${deck.slides.length}`;
    $('#who').textContent = `Chapter ${deck.ch} · ${deck.title}`;
    $('#title').textContent = sl.title;
    $('#title').classList.toggle('long', sl.title.length > 62);
    $('#note').textContent = sl.note;
    $('#prev').disabled = st.slide === 0;
    $('#next').disabled = st.slide >= deck.slides.length - 1;
    $('#overview').disabled = true;
    $('#overview').setAttribute('aria-pressed', 'false');
    $('#scenario').value = sl.id;
    evidence(sl.evidence);
  }

  function draw() {
    if (isDeck()) return drawDeck();
    $('#overview').disabled = false;
    const idx = shownIdx();
    const shown = idx.map((i) => st.steps[i]);
    const grs = groups();
    const gi = grs.findIndex((gr) => endOf(gr) === st.cur); // -1 before the first group
    const gr = gi >= 0 ? grs[gi] : null;
    const pos = idx.indexOf(st.cur); // row of the group's last step
    const from = gr ? idx.indexOf(gr.idx[0]) : pos; // row of the group's first step
    const starts = new Set(grs.map((x) => idx.indexOf(x.idx[0])));
    const body = $('#dbody');
    const width = body.clientWidth - 4;
    const opts = { steps: shown, all: st.steps, cur: pos, curFrom: from, starts, overview: st.overview, tech: st.tech, width };
    let r = D.render($('#dhead'), body, opts);
    if (st.overview) {
      // the whole sequence: if it does not fit at full size, a compact layout (shorter rows, text still readable)
      // that scrolls; the text is never scaled down
      if (r.height > body.clientHeight - 8) r = D.render($('#dhead'), body, { ...opts, dense: true });
      body.scrollTop = 0;
    } else if (pos >= 0) {
      const top = r.rowTop(from);
      const hgt = r.rowTop(pos) + r.rowH(pos) - top;
      const y = hgt > body.clientHeight - 40 ? top - 20 : top - (body.clientHeight - hgt) / 2;
      body.scrollTo({ top: Math.max(0, y), behavior: reduced() || st.instant ? 'auto' : 'smooth' });
    } else body.scrollTop = 0;

    // caption: the group's last step (a decision, when the group has one); several requests sent together: all named
    const s = pos >= 0 ? shown[pos] : null;
    const askers = gr && !st.overview ? [...new Map(gr.idx.map((i) => [st.steps[i].req.id, st.steps[i].req])).values()] : [];
    const multi = askers.length > 1;
    $('#pos').textContent = st.overview ? '' : String(gi + 1);
    $('#total').textContent = st.overview ? 'Overview' : gi >= 0 ? `of ${grs.length}` : `${grs.length} steps`;
    $('#who').innerHTML = '';
    if (multi) {
      for (const q of askers) $('#who').append(PW.h('i', { style: `background:${D.colorOf(q.user)}` }));
      $('#who').append(`${askers.map((q) => q.label).join(', ')} · browsers`);
    } else if (s) {
      $('#who').append(PW.h('i', { style: `background:${D.colorOf(s.req.user)}` }), `${s.req.label} · ${s.actor === 'browser' ? 'browser' : `server ${s.req.inst}`}`);
    } else $('#who').textContent = st.overview ? 'The whole sequence' : 'Before the first step: press Next (→) to start';
    const names = (list) => (list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}` : list[0]);
    const title = multi
      ? (s.req.spaceId ? `${names(askers.map((q) => q.label))} ask to reserve space ${s.req.spaceId}` : `${names(askers.map((q) => q.label))}: their pages ask for the parking board`)
      : s && !st.overview ? s.say || s.title : st.sc.title;
    $('#title').textContent = title;
    $('#title').classList.toggle('long', title.length > 62);
    const plainNote = (x) => x.sayNote || x.note || '';
    const note = multi
      ? [...new Set(gr.idx.map((i) => plainNote(st.steps[i]).replace(/\s*(This|The) request lands on server( instance)? [A-Z]\.$/, '')).filter(Boolean)), 'Each request lands on its own server.'].join(' ')
      : s && !st.overview ? plainNote(s) : st.sc.blurb;
    $('#note').textContent = note;
    $('#prev').disabled = st.overview || st.cur < 0;
    $('#next').disabled = st.overview || gi >= grs.length - 1;
    $('#panel-x .pl-open').textContent = st.overview ? 'Final state' : 'State after this step';
    $('#overview').setAttribute('aria-pressed', String(st.overview));

    // state after this step (the step's own snapshot; before the first step, the starting state)
    const w = st.snaps[st.overview ? st.snaps.length - 1 : st.cur + 1];
    const prevEnd = gi > 0 ? endOf(grs[gi - 1]) : -1;
    const before = st.overview || st.cur < 0 ? null : st.snaps[prevEnd + 1];
    ST.render($('#pbody'), st.ctx, PW.clone(w), before ? PW.clone(before) : null, { tech: st.tech });
    // technical layer: this step's real calls, in full, above the state
    if (st.tech && s && !st.overview) {
      const calls = PW.h('section', { class: 'calls', 'aria-label': 'What this step runs' }, PW.h('div', { class: 'sec' }, 'This step runs'));
      const line = (k, v) => calls.append(PW.h('div', { class: 'cl' }, PW.h('b', null, k), PW.h('code', null, v)));
      if (s.method) line('Java', s.method);
      if (s.src) line('Source', s.src);
      for (const x of s.redis || []) line('Redis', x);
      for (const x of s.sql || []) line('SQL', x);
      if (s.http) line('HTTP', s.http);
      $('#pbody').prepend(calls);
    }
    $('#pbody').scrollTop = 0;
  }

  // ------------------------------------------------------------------------------------------- shell
  function scale() {
    const stage = $('#stage');
    const s = Math.min(innerWidth / 1920, innerHeight / 1080);
    stage.style.transform = `translate(${(innerWidth - 1920 * s) / 2}px, ${(innerHeight - 1080 * s) / 2}px) scale(${s})`;
  }
  function fullscreen() {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen().catch(() => {});
  }

  function keys(e) {
    if (e.target && e.target.tagName === 'SELECT') {
      if (e.key === 'Escape') e.target.blur();
      return;
    }
    const k = e.key;
    if (k === 'ArrowRight' || k === 'Enter') { stop(); next(); }
    else if (k === 'ArrowLeft') { stop(); prev(); }
    else if (k === ' ') play();
    else if (k === 'Home') reset();
    else if (k === 'End') { stop(); toEnd(); }
    else if (k === 't' || k === 'T') setTech(!st.tech);
    else if (k === 'o' || k === 'O') setOverview(!st.overview);
    else if (k === 'f' || k === 'F') fullscreen();
    else if ((k === 'p' || k === 'P') && !isDeck()) setPanel(!st.panel);
    else if (k === 's' || k === 'S') $('#scenario').focus();
    else if (k === 'Escape') setOverview(false);
    else return;
    e.preventDefault();
  }

  function init() {
    scale();
    addEventListener('resize', scale);
    document.addEventListener('keydown', keys);
    $('#next').addEventListener('click', () => { stop(); next(); });
    $('#prev').addEventListener('click', () => { stop(); prev(); });
    $('#reset').addEventListener('click', reset);
    $('#play').addEventListener('click', play);
    $('#overview').addEventListener('click', () => setOverview(!st.overview));
    $('#tech').addEventListener('click', () => setTech(!st.tech));
    $('#fs').addEventListener('click', fullscreen);
    $('#panel-x').addEventListener('click', () => setPanel(!st.panel));
    $('#scenario').addEventListener('change', (e) => {
      if (isDeck()) {
        stop();
        st.slide = Math.max(0, st.deck.slides.findIndex((s) => s.id === e.target.value));
        draw();
      } else load(e.target.value);
      e.target.blur();
    });
    for (const b of document.querySelectorAll('.tabs button')) {
      b.addEventListener('click', () => {
        const deck = PW.SeqChapters.find((c) => c.ch === b.dataset.ch);
        load(deck ? deck.id : PW.SeqScenarios.find((x) => x.ch === b.dataset.ch).id);
      });
    }
    const hash = (location.hash || '').slice(1);
    load(PW.seqScenario(hash) || PW.seqChapter(hash) ? hash : PW.SeqChapters[0].id);
  }

  PW.seq = {
    state: () => st, load, next, prev, reset, toEnd, play, stop, setTech, setOverview, setPanel,
    /** Position among the shown steps (0 = before the first). */
    pos: () => (isDeck() ? st.slide + 1 : groups().findIndex((gr) => endOf(gr) === st.cur) + 1),
    shownCount: () => (isDeck() ? st.deck.slides.length : groups().length),
    /** 'seq' or 'deck'; every chapter and scenario id, in menu order (tests). */
    kind: () => st.kind,
    ids: () => [...PW.SeqChapters.map((c) => c.id), ...PW.SeqScenarios.map((s) => s.id)],
    /** Step indices of each Next press (tests). */
    groups: () => groups().map((gr) => gr.idx.slice()),
    decides,
    world: () => st.snaps[st.cur + 1],
    instant: (on) => { st.instant = !!on; },
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})(globalThis);

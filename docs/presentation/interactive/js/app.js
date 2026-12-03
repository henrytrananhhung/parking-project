/*
 * Controller: chapters, scenarios, the step player (play, pause, previous, next, reset, to end, speed), keyboard,
 * fullscreen and the 1920 x 1080 stage scaling. One shared world feeds every view.
 * "Previous" is exact: the world is restored from the snapshot taken when the flow started and the flow is replayed
 * to the step before (flows are deterministic).
 * Two layers, one simulation: the presentation layer shows the story steps; the technical layer (T) shows every
 * step. Hidden steps still run, in their real order, and still move the phase strip; only their animation is skipped.
 */
(function (g) {
  'use strict';
  const PW = g.PW;
  const h = PW.h;
  const T = PW.time;
  const $ = (sel) => document.querySelector(sel);

  const CHAPTERS = [
    { id: '1', t: 'Redis key design', d: 'Names, granularity, leases and lifetimes.', later: true },
    { id: '2', t: 'Redis and PostgreSQL data structures', d: 'Hashes, queues, permits; six tables and their constraints.', later: true },
    { id: '3a', t: 'Dashboard: reading the board', d: 'Page load, four requests, 15-second polling, every cache path.' },
    { id: '3b', t: 'Reservation: taking a space', d: 'Click a space: lock, permit, one transaction, cache, unlock.' },
    { id: '4', t: 'First come, first served', d: 'Distributed FIFO and what it guarantees.', later: true },
    { id: '5', t: 'Cache management', d: 'Fresh, stale, sold out, lost writes, recovery.', later: true },
    { id: '6', t: 'Failure handling', d: 'Redis memory, Redis down, disk full.', later: true },
  ];
  const ACTOR = { browser: 'Browser', A: 'Instance A', B: 'Instance B', C: 'Instance C', redis: 'Redis', pg: 'PostgreSQL' };
  const OUTCOME = { ok: 'answered', commit: 'committed', reject: 'rejected', rollback: 'rolled back', warn: 'fallback', wait: 'waiting' };

  const st = {
    chapter: 'intro',
    scenario: null,
    world: null,
    base: null,
    specsFactory: null,
    sched: null,
    steps: [],
    done: false,
    playing: false,
    speed: 1,
    tech: false,
    animating: null,
    sinceTx: 0,
    used: new Set(['A']),
    plan: null, // every step of the current run, from a dry run on a copy of the world (for "n of N")
    pinned: new Set(),
    fullstate: false,
  };

  const visible = (s) => st.tech || s.tier !== 'tech';
  const shownCount = () => st.steps.filter(visible).length;
  function lastShown() {
    for (let i = st.steps.length - 1; i >= 0; i--) if (visible(st.steps[i])) return st.steps[i];
    return null;
  }
  function computePlan() {
    st.plan = null;
    if (!st.specsFactory) return;
    const w = PW.clone(st.base);
    st.plan = PW.Sched(w, st.specsFactory(w)).drain();
  }
  const moreVisible = () => (st.plan ? st.plan.slice(st.steps.length).some(visible) : true);
  function finishedReqs() {
    const out = new Set();
    if (!st.plan) return out;
    const lastAt = {};
    st.plan.forEach((s, i) => {
      lastAt[s.req.id] = i;
    });
    for (const [id, i] of Object.entries(lastAt)) if (i < st.steps.length) out.add(id);
    return out;
  }

  // ------------------------------------------------------------------------------------------ rendering
  function present(step, animate) {
    const w = st.world;
    const idle = !st.sched || st.done;
    const money = PW.Replica.render(w, step, { animate, speed: st.speed, idle: idle && st.chapter !== 'intro', suggest: st.scenario && st.scenario.suggest });
    // Presentation layer: the page steps back while the servers work (it is the entry point, not the subject).
    $('#replica').classList.toggle('rest', !!step && step.actor !== 'browser' && !(step.focus && step.focus.replica) && !st.done);
    PW.MapView.render(w, step, { usedInstances: st.used });
    PW.Phases.render($('#phases'), {
      chapter: st.chapter, steps: st.steps, current: step, done: st.done, finishedReqs: finishedReqs(),
      subject: 'Alice',
    });
    PW.Spot.render(w, step, {
      animate, chapter: st.chapter, steps: st.steps, sinceTx: st.sinceTx, base: st.base, pinned: st.pinned, tech: st.tech,
      space: st.scenario && st.scenario.suggest,
    });
    PW.Outcome.render(PW.Spot.outcomeLayer(), st, animate);
    if (st.fullstate) PW.BoardView.render(w, step, { animate, sinceTx: st.sinceTx, usedInstances: st.used });
    renderCaption(step, animate);
    $('#clock').textContent = T.clock(w.t, true);
    PW.Drawer.render(st.steps, st.steps.length - 1, st.chapter);
    const p = animate ? PW.MapView.animate(step, st.speed) : Promise.resolve();
    if (!animate) PW.MapView.clearTokens();
    return Promise.all([p, money]);
  }

  function renderCaption(step, animate) {
    const sign = $('#stepsign');
    const cap = $('#caption');
    sign.className = 'stepsign';
    cap.innerHTML = '';
    if (!step) {
      sign.classList.add('idle');
      $('#stepn').textContent = '—';
      $('#stepof').textContent = st.scenario ? 'ready' : '';
      const sc = st.scenario;
      cap.append(h('div', { class: 'who' }, h('span', null, sc ? sc.title : '')),
        h('h2', null, st.chapter === '3b'
          ? sc && sc.retry ? 'Press Next to resend the same request' : `Click a free space to reserve it${sc && sc.suggest ? ` (suggested: ${sc.suggest})` : ''}, or press Next`
          : 'Press Next or Play to start'),
        h('p', { class: 'note' }, sc ? sc.blurb : ''));
      return;
    }
    const pos = shownCount();
    const total = st.plan ? st.plan.filter(visible).length : null;
    $('#stepn').textContent = String(pos);
    $('#stepof').textContent = st.done ? 'done' : total ? `of ${total}` : 'step';
    $('#stepprog').style.width = total ? `${Math.round((pos / total) * 100)}%` : '0';
    if (st.done) sign.classList.add('done');
    const who = h('div', { class: 'who' }, h('i', { class: 'dot' }), `${step.req.label} · ${ACTOR[step.actor] || step.actor}`,
      step.outcome ? h('span', { class: ['outcome', step.outcome] }, OUTCOME[step.outcome]) : null,
      st.tech && step.tier === 'tech' ? h('span', { class: 'tier' }, 'technical step') : null,
      h('span', { class: 'when' }, `${T.clock(step.t, true)} simulated`));
    // Technical layer: the code and every command of this step (the console).
    const tech = h('div', { class: 'tech' });
    if (step.method) tech.append(h('div', { class: 'ln code', title: step.method }, step.method, h('span', { class: 'src' }, step.src ? `  ${step.src}` : '')));
    const extra = [...(step.redis || []).map((x) => ['redis', x]), ...(step.sql || []).map((x) => ['sql', x.replace(/\s+/g, ' ')]), ...(step.http ? [['http', step.http]] : [])];
    for (const [k, x] of extra.slice(0, 3)) tech.append(h('div', { class: ['ln', k], title: x }, h('b', null, k === 'redis' ? 'Redis' : k === 'sql' ? 'SQL' : 'HTTP'), x));
    if (extra.length > 3) tech.append(h('div', { class: 'ln more', 'data-n': extra.length - 3 }, `+${extra.length - 3} more: D → Step detail`));
    const title = st.tech ? step.title : step.say || step.title;
    const note = st.tech ? step.note : step.sayNote || step.note;
    cap.append(who, h('h2', { class: animate ? 'caption-enter' : '', title }, title), h('p', { class: 'note' }, note || ''), tech);
    cap.setAttribute('aria-live', 'polite');
    fitCaption(cap);
  }

  /** Nothing in the caption is cut: if the text does not fit, step the type down; if the technical lines still do
   *  not fit, the last ones move to Step detail (D), named in a "+N more" line. */
  function fitCaption(cap) {
    const shown = () => [...cap.children].filter((e) => e.getClientRects().length);
    const over = () => {
      const kids = shown();
      const gap = parseFloat(getComputedStyle(cap).rowGap) || 0;
      const need = kids.reduce((n, e) => n + e.offsetHeight, 0) + gap * Math.max(0, kids.length - 1);
      return need > cap.clientHeight + 1 || [...cap.querySelectorAll('h2, .note, .ln')].some((e) => e.getClientRects().length
        && (e.scrollHeight > e.clientHeight + 2 || e.scrollWidth > e.clientWidth + 2));
    };
    cap.classList.remove('fit1', 'fit2');
    if (!over()) return;
    cap.classList.add('fit1');
    if (!over()) return;
    cap.classList.replace('fit1', 'fit2');
    const tech = cap.querySelector('.tech');
    if (!tech || !tech.getClientRects().length) return;
    let more = tech.querySelector('.ln.more');
    let hidden = more ? Number(more.dataset.n || 0) : 0;
    while (over()) {
      const lines = [...tech.querySelectorAll('.ln:not(.code):not(.more)')];
      if (!lines.length) break;
      lines[lines.length - 1].remove();
      hidden += 1;
      if (!more) tech.append((more = h('div', { class: 'ln more' })));
      more.dataset.n = String(hidden);
      more.textContent = `+${hidden} more: D → Step detail`;
    }
  }

  // ------------------------------------------------------------------------------------------ player
  function rebase() {
    st.base = PW.clone(st.world);
    st.sinceTx = st.world.seq.tx;
  }

  function loadScenario(id, opts = {}) {
    pause();
    const sc = PW.scenario(id);
    st.scenario = sc;
    st.chapter = sc.ch;
    st.world = sc.setup();
    st.sched = null;
    st.steps = [];
    st.done = false;
    st.specsFactory = sc.specs ? (w) => sc.specs(w) : null;
    st.used = new Set(['A']);
    if (sc.specs) for (const s of sc.specs(PW.clone(st.world))) st.used.add(s.req.inst);
    rebase();
    computePlan();
    PW.BoardView.resetDiff();
    PW.Spot.resetDiff();
    syncChrome();
    present(null, false);
    if (opts.autoplay) play();
  }

  function startReserve(space) {
    if (st.sched && !st.done) return false;
    if (st.chapter !== '3b') {
      // The board just loaded in 3A is the board Alice reserves from: same world, no reset.
      st.chapter = '3b';
      st.scenario = { id: 'live', ch: '3b', title: 'From the board you just loaded', blurb: 'Same world as chapter 3A.', evidence: PW.scenario('happy').evidence, suggest: space };
      syncChrome();
    }
    const sc = st.scenario;
    rebase();
    const t0 = st.world.t;
    st.specsFactory = (w) => {
      w.t = t0;
      return PW.reserveSpecs(w, sc, space);
    };
    st.used = new Set(['A']);
    for (const s of st.specsFactory(PW.clone(st.world))) st.used.add(s.req.inst);
    computePlan();
    st.sched = PW.Sched(st.world, st.specsFactory(st.world));
    st.steps = [];
    st.done = false;
    PW.Spot.resetDiff();
    return next();
  }

  /** Runs the rest of the flow (only hidden steps are left) and marks it done. */
  function finish() {
    for (let s = st.sched.next(); s; s = st.sched.next()) st.steps.push(s);
    st.done = true;
    st.sched.settle();
  }

  async function next() {
    if (st.chapter === 'intro') return false;
    if (st.animating) PW.MapView.clearTokens();
    if (!st.sched || st.done) {
      if (st.done) return false;
      if (st.specsFactory) st.sched = PW.Sched(st.world, st.specsFactory(st.world));
      else if (st.chapter === '3b' && st.scenario && st.scenario.suggest) return startReserve(st.scenario.suggest);
      else return false;
    }
    // Hidden (technical) steps run silently, in order, until the next visible one.
    let step;
    for (;;) {
      step = st.sched.next();
      if (!step) {
        st.done = true;
        st.sched.settle();
        present(lastShown(), false);
        return false;
      }
      st.steps.push(step);
      if (visible(step)) break;
    }
    // Nothing visible follows: finish now, so the last story step already shows the outcome.
    if (!moreVisible()) finish();
    const anim = present(step, true);
    st.animating = anim;
    await anim;
    st.animating = null;
    return true;
  }

  function prev() {
    const pos = shownCount();
    if (!pos) return;
    pause();
    const target = pos - 1;
    st.world = PW.clone(st.base);
    st.done = false;
    st.steps = [];
    st.sched = null;
    if (target > 0) {
      st.sched = PW.Sched(st.world, st.specsFactory(st.world));
      // Replay up to and including the target-th visible step: the same point forward stepping stops at.
      for (let n = 0; n < target;) {
        const s = st.sched.next();
        if (!s) break;
        st.steps.push(s);
        if (visible(s)) n += 1;
      }
    }
    PW.BoardView.resetDiff();
    PW.Spot.resetDiff();
    present(lastShown(), false);
  }

  function reset() {
    pause();
    if (st.scenario && st.scenario.id !== 'live') loadScenario(st.scenario.id);
    else {
      st.world = PW.clone(st.base);
      st.sched = null;
      st.steps = [];
      st.done = false;
      PW.BoardView.resetDiff();
      PW.Spot.resetDiff();
      present(null, false);
    }
  }

  function toEnd() {
    pause();
    if (!st.sched) {
      if (st.specsFactory) st.sched = PW.Sched(st.world, st.specsFactory(st.world));
      else if (st.chapter === '3b' && st.scenario && st.scenario.suggest) {
        rebase();
        const sc = st.scenario;
        const t0 = st.world.t;
        st.specsFactory = (w) => {
          w.t = t0;
          return PW.reserveSpecs(w, sc, sc.suggest);
        };
        for (const s of st.specsFactory(PW.clone(st.world))) st.used.add(s.req.inst);
        computePlan();
        st.sched = PW.Sched(st.world, st.specsFactory(st.world));
      } else return;
    }
    finish();
    PW.BoardView.resetDiff();
    PW.Spot.resetDiff();
    present(lastShown(), false);
  }

  function dwell(step) {
    const len = (step.say || step.title || '').length + (step.sayNote || step.note || '').length * 0.5;
    return Math.min(3600, 1100 + len * 22) / st.speed;
  }

  async function play() {
    if (st.playing || st.chapter === 'intro') return;
    st.playing = true;
    syncTransport();
    while (st.playing) {
      const ok = await next();
      if (!ok) break;
      const step = st.steps[st.steps.length - 1];
      await new Promise((r) => setTimeout(r, dwell(step)));
    }
    st.playing = false;
    syncTransport();
  }
  function pause() {
    st.playing = false;
    syncTransport();
  }
  function setSpeed(s) {
    st.speed = s;
    for (const b of document.querySelectorAll('.speed button')) b.setAttribute('aria-pressed', String(Number(b.dataset.speed) === s));
  }

  // ------------------------------------------------------------------------------------------ chrome
  function syncTransport() {
    const b = $('#play');
    b.textContent = st.playing ? 'Pause' : 'Play';
    b.setAttribute('aria-label', st.playing ? 'Pause (Space)' : 'Play (Space)');
  }
  function syncChrome() {
    for (const b of document.querySelectorAll('.chapters [data-ch]')) b.setAttribute('aria-current', String(b.dataset.ch === st.chapter));
    $('#intro').hidden = st.chapter !== 'intro';
    $('#scenario-val').textContent = st.scenario ? st.scenario.title : '';
    const ev = $('#evidence');
    ev.innerHTML = '';
    if (st.scenario) {
      const kinds = [...new Set(st.scenario.evidence.map((e) => e.kind))];
      const name = { verified: 'Verified by test', impl: 'From implementation', illustrative: 'Simulated time' };
      for (const k of ['verified', 'impl', 'illustrative']) if (kinds.includes(k)) ev.append(h('span', { class: `ev-chip ev-${k}` }, h('i'), name[k]));
      ev.append(h('span', { style: { color: 'var(--ink-3)' } }, 'details'));
    }
    $('#tech').setAttribute('aria-pressed', String(st.tech));
    $('#stage').dataset.tech = st.tech ? '1' : '0';
  }

  /** Switch layers on the same simulation: nothing is re-run, only what is shown changes. */
  function setTech(on) {
    st.tech = !!on;
    if (!st.tech) st.fullstate = false;
    syncChrome();
    syncFullstate();
    if (st.chapter !== 'intro') present(lastShown(), false);
  }
  function syncFullstate() {
    $('#fullstate').hidden = !st.fullstate;
    if (st.fullstate) {
      PW.BoardView.resetDiff();
      PW.BoardView.render(st.world, lastShown(), { sinceTx: st.sinceTx, usedInstances: st.used });
    }
  }
  function toggleFullstate() {
    if (!st.tech) setTech(true);
    st.fullstate = !st.fullstate;
    syncFullstate();
    present(lastShown(), false);
  }
  function togglePin(k) {
    if (st.pinned.has(k)) st.pinned.delete(k);
    else st.pinned.add(k);
    present(lastShown(), false);
  }

  function chapter(id) {
    closePops();
    if (id === 'intro') {
      pause();
      st.chapter = 'intro';
      syncChrome();
      return;
    }
    const first = PW.Scenarios.find((s) => s.ch === id);
    loadScenario(first.id);
  }

  function openScenarioMenu() {
    const pop = $('#scenario-pop');
    if (!pop.hidden) return closePops();
    closePops();
    pop.innerHTML = '';
    const list = PW.Scenarios.filter((s) => s.ch === (st.chapter === 'intro' ? '3a' : st.chapter));
    pop.append(h('h3', null, st.chapter === '3b' ? 'Reservation write: scenarios' : 'Dashboard read: scenarios'));
    list.forEach((s, i) => {
      pop.append(h('button', { class: 'sc-item', 'aria-current': String(st.scenario && st.scenario.id === s.id), onclick: () => { closePops(); loadScenario(s.id); } },
        h('span', { class: 'sc-key' }, i + 1), h('span', { class: 'sc-title' }, s.title), h('span', { class: 'sc-blurb' }, s.blurb)));
    });
    pop.hidden = false;
    const cur = pop.querySelector('[aria-current="true"]') || pop.querySelector('.sc-item');
    if (cur) cur.focus();
  }
  function openEvidence() {
    const pop = $('#evidence-pop');
    if (!pop.hidden) return closePops();
    closePops();
    if (!st.scenario) return;
    pop.innerHTML = '';
    const name = { verified: 'Verified by test', impl: 'From implementation', illustrative: 'Illustrative' };
    pop.append(h('h3', null, `What backs "${st.scenario.title}"`),
      h('ul', null, st.scenario.evidence.map((e) => h('li', null, h('span', { class: `ev-chip ev-${e.kind}` }, h('i'), name[e.kind]), h('span', null, e.text)))),
      h('p', null, 'Data is fictional. Behaviour follows develop @ 99f1c7b. Test names refer to backend/src/test and backend/src/integrationTest.'));
    pop.hidden = false;
  }
  function closePops() {
    $('#scenario-pop').hidden = true;
    $('#evidence-pop').hidden = true;
    $('#help').hidden = true;
  }

  function toggleDrawer(tab) {
    if (PW.Drawer.isOpen && !tab) PW.Drawer.close();
    else PW.Drawer.open(tab);
  }

  function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen().catch(() => {});
  }

  function scale() {
    const s = Math.min(innerWidth / 1920, innerHeight / 1080);
    const stage = $('#stage');
    stage.style.transform = `translate(${(innerWidth - 1920 * s) / 2}px, ${(innerHeight - 1080 * s) / 2}px) scale(${s})`;
  }

  // ------------------------------------------------------------------------------------------ keyboard
  function onKey(e) {
    if (e.target && (e.target.tagName === 'SELECT' || e.target.tagName === 'INPUT')) return;
    const k = e.key;
    const popOpen = !$('#scenario-pop').hidden || !$('#evidence-pop').hidden || !$('#help').hidden;
    if (k === 'Escape') {
      closePops();
      if (PW.Drawer.isOpen) PW.Drawer.close();
      if (st.fullstate) toggleFullstate();
      return;
    }
    if (popOpen && !/^[1-9]$/.test(k)) return;
    if (k === 'ArrowRight' || k === 'PageDown' || k === 'Enter') {
      if (st.chapter === 'intro') chapter('3a');
      else {
        pause();
        next();
      }
    } else if (k === 'ArrowLeft' || k === 'PageUp') prev();
    else if (k === ' ') (st.playing ? pause() : play());
    else if (k === 'Home') reset();
    else if (k === 'End') toEnd();
    else if (k === 't' || k === 'T') setTech(!st.tech);
    else if ((k === 'g' || k === 'G') && st.chapter !== 'intro') toggleFullstate();
    else if (k === 'd' || k === 'D') toggleDrawer();
    else if (k === 'f' || k === 'F') toggleFullscreen();
    else if (k === 's' || k === 'S') openScenarioMenu();
    else if (k === '?') $('#help').hidden = !$('#help').hidden;
    else if (k === ']') chapter(st.chapter === '3a' ? '3b' : st.chapter === 'intro' ? '3a' : '3b');
    else if (k === '[') chapter(st.chapter === '3b' ? '3a' : 'intro');
    else if (k === 'o' || k === 'O') chapter('intro');
    else if (k === '+' || k === '=') setSpeed([0.5, 1, 2, 4].find((s) => s > st.speed) || 4);
    else if (k === '-') setSpeed([...[0.5, 1, 2, 4]].reverse().find((s) => s < st.speed) || 0.5);
    else if (/^[1-9]$/.test(k)) {
      const list = PW.Scenarios.filter((s) => s.ch === (st.chapter === 'intro' ? '3a' : st.chapter));
      const sc = list[Number(k) - 1];
      if (sc) {
        closePops();
        loadScenario(sc.id);
      }
    } else return;
    e.preventDefault();
  }

  // ------------------------------------------------------------------------------------------ boot
  function buildIntro() {
    const intro = $('#intro');
    intro.append(
      h('div', null,
        h('h1', null, 'How a parking space gets reserved'),
        h('p', { class: 'lede' }, 'A working model of the system: the real Angular page, the Cloud Run instances, Redis and PostgreSQL, driven by the same rules as the code. Every step can be paused, inspected and replayed.'),
        h('div', { class: 'keys' },
          h('span', null, h('kbd', null, '→'), 'next step'), h('span', null, h('kbd', null, '←'), 'previous step'),
          h('span', null, h('kbd', null, 'Space'), 'play / pause'), h('span', null, h('kbd', null, 'T'), 'technical layer'),
          h('span', null, h('kbd', null, 'D'), 'sequence and decisions'), h('span', null, h('kbd', null, 'S'), 'scenarios'),
          h('span', null, h('kbd', null, 'F'), 'fullscreen'), h('span', null, h('kbd', null, '?'), 'all keys'))),
      h('ol', { class: 'toc' }, CHAPTERS.map((c) => h('li', { class: c.later ? 'later' : '' },
        h('button', { onclick: c.later ? null : () => chapter(c.id), disabled: !!c.later, 'aria-disabled': String(!!c.later) },
          h('span', { class: 'num' }, c.id.toUpperCase()), h('span', { class: 't' }, c.t), h('span', { class: 'd' }, c.later ? `${c.d} After the prototype review.` : c.d))))));
  }

  function boot() {
    PW.Replica.mount($('#replica'), {
      onSpaceClick: (id) => {
        if (st.chapter === 'intro') return;
        pause();
        startReserve(id);
      },
      onVehicle: (id) => {
        if (st.sched && !st.done) return;
        st.world.browser.selectedVehicleId = id;
        rebase();
        computePlan();
      },
    });
    PW.MapView.mount($('#map'));
    PW.BoardView.mount($('#board'));
    PW.Spot.mount($('#spot'), { onPin: togglePin, onAll: toggleFullstate });
    $('#fullstate-x').addEventListener('click', toggleFullstate);
    PW.Drawer.mount($('#drawer'), { onClose: () => PW.Drawer.close() });
    buildIntro();
    for (const b of document.querySelectorAll('.chapters [data-ch]')) b.addEventListener('click', () => chapter(b.dataset.ch));
    $('#next').addEventListener('click', () => { pause(); next(); });
    $('#prev').addEventListener('click', prev);
    $('#reset').addEventListener('click', reset);
    $('#end').addEventListener('click', toEnd);
    $('#play').addEventListener('click', () => (st.playing ? pause() : play()));
    $('#seq').addEventListener('click', () => toggleDrawer());
    $('#scenario-btn').addEventListener('click', openScenarioMenu);
    $('#evidence').addEventListener('click', openEvidence);
    $('#tech').addEventListener('click', () => setTech(!st.tech));
    $('#fs').addEventListener('click', toggleFullscreen);
    for (const b of document.querySelectorAll('.speed button')) b.addEventListener('click', () => setSpeed(Number(b.dataset.speed)));
    addEventListener('keydown', onKey);
    addEventListener('resize', scale);
    scale();
    // A world for the views behind the overview screen.
    loadScenario('load');
    const params = new URLSearchParams(location.search);
    if (params.get('scenario')) loadScenario(params.get('scenario'));
    else st.chapter = 'intro';
    if (params.get('tech') === '1') st.tech = true;
    if (params.get('speed')) setSpeed(Number(params.get('speed')));
    syncChrome();
    if (st.chapter !== 'intro') present(lastShown(), false);
    if (params.get('autoplay') !== null && params.get('scenario')) play();
  }

  // Test and automation hooks (used by the Playwright checks; also the basis for recording videos later).
  PW.app = {
    state: () => st,
    /** Steps shown so far in the current layer (the presenter's position). */
    pos: () => shownCount(),
    chapter,
    scenario: (id) => loadScenario(id),
    next,
    prev,
    reset,
    toEnd,
    play,
    pause,
    click: (space) => startReserve(space),
    setSpeed,
    setTech,
    fullstate: toggleFullstate,
    pin: togglePin,
    drawer: (tab) => PW.Drawer.open(tab),
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})(globalThis);

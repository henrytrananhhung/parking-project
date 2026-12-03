"""
Browser checks for the interactive walkthrough (chapters 3A and 3B), using Playwright for Python (no pytest needed).

Run from docs/presentation/interactive with the demo venv, after `node tools/inline.mjs`:
    ../demo/.work/venv/Scripts/python.exe -I tests/browser/run_browser_tests.py

Every page is opened from file:// with ALL network requests blocked, so a pass also proves the page works offline.
Writes screenshots and report.md / results.json into test-output/.
"""
import json
import pathlib
import sys
import time
import traceback

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[2]
OUT = ROOT / 'test-output'
SHOTS = OUT / 'screens'
TARGETS = {
    'source': (ROOT / 'index.html').as_uri(),
    'single-file': (ROOT / 'dist' / 'parking-walkthrough.html').as_uri(),
}

# End state of every scenario, checked through window.PW after "jump to the end".
# own = the last HTTP answer to Alice's own request (None when the page never sent one).
JS_END_STATE = """
() => {
  const st = PW.app.state();
  const w = st.world;
  const own = st.steps.filter(s => s.req && s.req.user === 1 && /^HTTP \\d+/.test(s.http || '') && (s.moves || []).some(m => m.to === 'browser'));
  const last = own.length ? Number(own[own.length - 1].http.match(/^HTTP (\\d+)/)[1]) : null;
  const date = PW.World.targetDate(w);
  const res = w.pg.reservations.filter(r => r.reservation_date === date);
  const cell = (id) => document.querySelector(`.space[data-space="${id}"]`).className;
  return {
    done: st.done, steps: st.steps.length, status: last,
    retryAfter: st.steps.some(s => /Retry-After: 1/.test(s.http || '')),
    alice: w.pg.wallets.find(x => x.user_id === 1).balance_cents,
    bob: w.pg.wallets.find(x => x.user_id === 2).balance_cents,
    aliceRes: res.filter(r => r.user_id === 1).map(r => r.space_id),
    bobRes: res.filter(r => r.user_id === 2).map(r => r.space_id),
    reservations: res.length,
    ledgerAlice: w.pg.ledger.filter(l => l.user_id === 1 && l.type === 'RESERVATION').length,
    // Transactions of the presented flow only (the scenario's setup may have committed its own).
    rollbacks: w.pg.txs.filter(t => t.id > st.sinceTx && t.state === 'rolled back').length,
    commits: w.pg.txs.filter(t => t.id > st.sinceTx && t.state === 'committed').length,
    message: w.browser.message,
    branches: [...new Set(st.steps.map(s => s.branch).filter(Boolean))],
    actors: [...new Set(st.steps.map(s => s.actor))],
    redisMoves: st.steps.filter(s => (s.moves || []).some(m => m.to === 'redis')).length,
    sqlMoves: st.steps.filter(s => (s.moves || []).some(m => m.to === 'pg')).length,
    board: w.browser.board ? { open: w.browser.board.open, available: w.browser.board.spaces.filter(s => !s.reserved).length } : null,
    cell15: cell(15), cell22: cell(22), cell33: cell(33),
    hash: !!w.redis.keys[PW.Redis.hashName(date)],
    hashFresh: (() => { const k = w.redis.keys[PW.Redis.hashName(date)]; return k && k.fields.complete ? w.t - Number(k.fields.complete) : null; })(),
    finalCopies: Object.values(w.inst).filter(i => i.finalDays[date]).length,
    locksLeft: Object.values(w.redis.keys).filter(k => k.type === 'fairlock' && k.holder).length,
    permitsUsed: (() => { const s = Object.values(w.redis.keys).find(k => k.type === 'semaphore'); return s ? Object.keys(s.permits).length : null; })(),
    redisUp: w.redis.up,
  };
}
"""

EXPECT = {
    # chapter 3A
    'load': lambda e: e['board'] and e['board']['available'] == 57 and e['branches'][:2] == ['d.memory', 'd.redis'] and 'd.fresh' in e['branches']
    and e['sqlMoves'] >= 1 and e['alice'] == 2500,
    'empty': lambda e: 'd.reload' in e['branches'] and e['hash'] and e['hashFresh'] is not None and e['hashFresh'] < 1000 and e['board']['available'] == 57,
    'stale': lambda e: 'd.reload' in e['branches'] and e['hashFresh'] < 1000,
    'busy': lambda e: 'd.fallback' in e['branches'] and 'd.reload' not in e['branches'],
    'soldout': lambda e: 'd.memory' in e['branches'] and e['finalCopies'] >= 1 and e['board']['available'] == 0,
    'redisdown': lambda e: 'd.fallback' in e['branches'] and not e['redisUp'] and e['board']['available'] == 57,
    'instances': lambda e: {'A', 'B', 'C'} <= set(e['actors']) and 'd.reload' in e['branches'] and 'd.fallback' in e['branches'],
    # chapter 3B
    'happy': lambda e: e['status'] == 201 and e['alice'] == 1500 and e['aliceRes'] == [15] and e['ledgerAlice'] == 1 and 'mine' in e['cell15']
    and e['commits'] == 1 and e['locksLeft'] == 0 and e['permitsUsed'] == 0 and e['message']['kind'] == 'success',
    'low': lambda e: e['status'] == 409 and e['alice'] == 600 and e['aliceRes'] == [] and e['ledgerAlice'] == 0 and e['rollbacks'] == 1
    and 'balance' in e['message']['text'].lower() and e['locksLeft'] == 0 and e['permitsUsed'] == 0,
    'taken': lambda e: e['status'] == 409 and e['alice'] == 2500 and e['bobRes'] == [22] and 'reserved' in e['cell22'] and e['message']['kind'] == 'error',
    'same': lambda e: e['status'] == 409 and e['bobRes'] == [15] and e['aliceRes'] == [] and e['alice'] == 2500 and e['commits'] == 1 and e['locksLeft'] == 0,
    'retry': lambda e: e['status'] == 201 and e['aliceRes'] == [15] and e['ledgerAlice'] == 1 and e['alice'] == 1500 and e['commits'] == 0,
    'lost': lambda e: e['status'] == 409 and 'r.repair' in e['branches'] and e['bobRes'] == [33] and e['alice'] == 2500 and 'reserved' in e['cell33'],
    # The reservation itself never reaches PostgreSQL; the page's refresh afterwards does (board fallback, wallet...).
    'reserve-redisdown': lambda e: e['status'] == 503 and e['retryAfter'] and e['alice'] == 2500 and e['commits'] == 0
    and e['rollbacks'] == 0 and 'r.db' not in e['branches'] and 'r.tx' not in e['branches'],
    'closed': lambda e: e['status'] == 409 and e['redisMoves'] == 0 and e['sqlMoves'] == 0 and e['alice'] == 2500,
}


# The business outcome card shown when a scenario ends (presentation mode).
OUTCOME = {
    'load': 'The board shows 57 of 80 spaces free',
    'soldout': '0 of 80',
    'redisdown': 'Redis is down, and the board still shows 57 of 80 free',
    'happy': "Space 15 is Alice's",
    'low': 'Not enough money',
    'taken': "Space 22 was already Bob's",
    'same': "Space 15 was already Bob's",
    'retry': 'Alice keeps space 15, charged once',
    'lost': "Space 33 was already Bob's",
    'reserve-redisdown': 'refused safely',
    'closed': 'Not open yet',
}

# Phase states of Alice's lane at the end: a bypassed phase is "skipped", never "done".
PHASES = {
    'low': {'tx': 'failed', 'write': 'skipped', 'unlock': 'done'},
    'taken': {'lock': 'skipped', 'permit': 'skipped', 'tx': 'skipped'},
    'same': {'permit': 'skipped', 'tx': 'skipped', 'write': 'skipped', 'unlock': 'done'},
    'reserve-redisdown': {'lock': 'skipped', 'permit': 'skipped', 'tx': 'skipped'},
    'happy': {'lock': 'done', 'permit': 'done', 'tx': 'done', 'write': 'done', 'unlock': 'done'},
    'redisdown': {'reload': 'skipped', 'fallback': 'done'},
    'load': {'reload': 'skipped', 'fallback': 'skipped', 'cache': 'done'},
}

# Text cut off silently inside the stage: an element that hides overflow and has more content than room,
# unless it ends in an ellipsis or a line clamp on purpose.
JS_OVERFLOW = """
() => {
  const bad = [];
  for (const el of document.querySelectorAll('#stage *')) {
    if (!el.getClientRects().length) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || Number(cs.opacity) === 0) continue;
    const hides = /hidden|clip/.test(cs.overflowX + cs.overflowY);
    if (!hides || cs.textOverflow === 'ellipsis' || cs.webkitLineClamp !== 'none') continue;
    if (el.closest('svg, .scroll, #drawer, #fullstate, #help, #scenario-pop, #evidence-pop')) continue;
    const w = el.scrollWidth - el.clientWidth, h = el.scrollHeight - el.clientHeight;
    if (w > 2 || h > 2) bad.push(`${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}.${[...el.classList].join('.')} +${w}x${h}`);
  }
  return bad;
}
"""


class Run:
    def __init__(self):
        self.results = []

    def check(self, target, name, fn):
        t0 = time.time()
        try:
            detail = fn()
            self.results.append({'target': target, 'test': name, 'ok': True, 'ms': int((time.time() - t0) * 1000), 'detail': detail or ''})
            print(f'  PASS  {name}')
        except Exception as ex:  # noqa: BLE001 - report every failure and keep going
            self.results.append({'target': target, 'test': name, 'ok': False, 'ms': int((time.time() - t0) * 1000),
                                 'detail': f'{type(ex).__name__}: {ex}', 'trace': traceback.format_exc(limit=3)})
            print(f'  FAIL  {name}: {ex}')


def open_page(browser, url, viewport=(1920, 1080), reduced=False):
    ctx = browser.new_context(viewport={'width': viewport[0], 'height': viewport[1]}, reduced_motion='reduce' if reduced else 'no-preference')
    external = []

    def route(r):
        if r.request.url.startswith('file:'):
            r.continue_()
        else:
            external.append(r.request.url)
            r.abort()

    ctx.route('**/*', route)
    page = ctx.new_page()
    errors = []
    page.on('console', lambda m: errors.append(f'{m.type}: {m.text}') if m.type in ('error', 'warning') else None)
    page.on('pageerror', lambda e: errors.append(f'pageerror: {e}'))
    page.goto(url)
    page.wait_for_function('window.PW && PW.app')
    return ctx, page, errors, external


def step_until(page, cond, limit=80):
    """Steps forward (animations play) until cond(s) holds for a step that just ran (shown or run silently
    before it in presentation mode). cond is a JS expression on s."""
    return page.evaluate(f"""async () => {{
      for (let i = 0; i < {limit}; i++) {{
        const from = PW.app.state().steps.length;
        const ok = await PW.app.next();
        const st = PW.app.state();
        if (st.steps.slice(from).some(s => {cond})) return true;
        if (!ok) return false;
      }}
      return false;
    }}""")


def shot(page, name):
    SHOTS.mkdir(parents=True, exist_ok=True)
    page.wait_for_timeout(600)  # let the caption and state transitions settle
    page.screenshot(path=str(SHOTS / f'{name}.png'))


OVERFLOW_STATES = [
    ("PW.app.scenario('load')", None),
    ("PW.app.scenario('load')", 'end'),
    ("PW.app.scenario('instances')", 'end'),
    ("PW.app.scenario('redisdown')", 'end'),
    ("PW.app.scenario('happy')", 'mid'),
    ("PW.app.scenario('happy')", 'end'),
    ("PW.app.scenario('same')", 'mid'),
    ("PW.app.scenario('same')", 'end'),
    ("PW.app.scenario('low')", 'end'),
    ("PW.app.scenario('lost')", 'end'),
    ("PW.app.scenario('reserve-redisdown')", 'end'),
    ("PW.app.scenario('closed')", 'end'),
]


def overflow_check(page):
    bad = []
    for tech in ('false', 'true'):
        page.evaluate(f'PW.app.setTech({tech})')
        for js, where in OVERFLOW_STATES:
            page.evaluate(js)
            if where == 'end':
                page.evaluate('PW.app.toEnd()')
            elif where == 'mid':
                page.evaluate("async () => { const s = PW.app.state(); if (s.chapter === '3b' && !s.steps.length) await PW.app.click(15); for (let i = 0; i < 8; i++) await PW.app.next(); }")
            page.wait_for_timeout(150)
            for b in page.evaluate(JS_OVERFLOW):
                bad.append(f'{js.split("(")[-1][1:-2]}/{where}/{"tech" if tech == "true" else "story"}: {b}')
    page.evaluate('PW.app.setTech(false)')
    if bad:
        raise AssertionError(f'{len(bad)} clipped: ' + '; '.join(sorted(set(bad))[:12]))
    return f'{len(OVERFLOW_STATES) * 2} states clean'


def suite(run, browser, target, url, screenshots):
    ctx, page, errors, external = open_page(browser, url)
    page.evaluate('PW.app.setSpeed(4)')
    ok = lambda cond, msg: (_ for _ in ()).throw(AssertionError(msg)) if not cond else None  # noqa: E731

    def overview():
        ok(page.is_visible('#intro'), 'overview not visible')
        ok(page.locator('.toc li:not(.later) button').count() == 2, 'expected 2 active chapters')
        ok(page.locator('.toc li.later button[disabled]').count() == 5, 'later chapters must be disabled')
        if screenshots:
            shot(page, '01-overview')
    run.check(target, 'overview shows 3A and 3B, other chapters disabled', overview)

    for sid, expect in EXPECT.items():
        def scenario(sid=sid, expect=expect):
            page.evaluate(f"PW.app.scenario('{sid}')")
            page.evaluate('PW.app.toEnd()')
            e = page.evaluate(JS_END_STATE)
            ok(e['done'], 'flow did not finish')
            ok(expect(e), f'unexpected end state: {json.dumps({k: e[k] for k in ("status", "alice", "aliceRes", "bobRes", "branches", "message", "rollbacks", "commits")})}')
            if sid in OUTCOME:
                head = page.inner_text('.outcome-card h3')
                ok(OUTCOME[sid] in head, f'outcome card says {head!r}')
            if sid in PHASES:
                lane = page.locator('#phases .lane').first
                got = {k: lane.locator(f'[data-ph="{k}"]').get_attribute('class') for k in PHASES[sid]}
                for k, want in PHASES[sid].items():
                    ok(f'st-{want}' in got[k], f'phase {k}: {got[k]!r}, expected {want}')
            return f"{e['steps']} steps, HTTP {e['status']}, Alice {e['alice'] / 100:.2f}"
        run.check(target, f'scenario {sid}: end state, outcome card and phases match the code', scenario)

    def stepping_matches_jump():
        # Playing step by step (with animations) must end in exactly the same world as jumping to the end,
        # in presentation mode (hidden technical steps run silently) and in technical mode (every step shown).
        out = []
        for tech in ('false', 'true'):
            for sid in ('same', 'instances', 'lost'):
                page.evaluate(f'PW.app.setTech({tech})')
                page.evaluate(f"PW.app.scenario('{sid}')")
                n = page.evaluate('async () => { let n = 0; while (await PW.app.next()) n++; return n; }')
                a = page.evaluate('JSON.stringify(PW.app.state().world)')
                ka = page.evaluate('PW.app.state().steps.length')
                page.evaluate(f"PW.app.scenario('{sid}')")
                page.evaluate('PW.app.toEnd()')
                b = page.evaluate('JSON.stringify(PW.app.state().world)')
                kb = page.evaluate('PW.app.state().steps.length')
                ok(a == b and ka == kb, f'{sid} tech={tech}: stepped world differs from jumped world')
                out.append(f'{sid}/{"tech" if tech == "true" else "story"} {n} clicks')
        page.evaluate('PW.app.setTech(false)')
        return ', '.join(out)
    run.check(target, 'stepping and jumping reach the same state, both modes', stepping_matches_jump)

    def story_is_ordered_subset():
        # Presentation mode shows fewer steps, in the same order, and runs the same steps underneath.
        page.evaluate("PW.app.setTech(true); PW.app.scenario('happy')")
        page.evaluate('PW.app.toEnd()')
        all_titles = page.evaluate('PW.app.state().steps.map(s => s.title)')
        page.evaluate('PW.app.setTech(false)')
        page.evaluate("PW.app.scenario('happy')")
        shown = page.evaluate("""async () => { const t = []; while (await PW.app.next()) { const st = PW.app.state(); t.push(st.steps[st.steps.length - 1].title); } return t; }""")
        it = iter(all_titles)
        ok(all(any(x == y for y in it) for x in shown), 'story steps are not in execution order')
        ok(len(shown) < len(all_titles), 'presentation mode should hide technical steps')
        return f'{len(shown)} story steps of {len(all_titles)}'
    run.check(target, 'story steps are an ordered subset of the technical steps', story_is_ordered_subset)

    def toggle_keeps_world():
        page.evaluate("PW.app.setTech(false); PW.app.scenario('same')")
        page.evaluate('async () => { for (let i = 0; i < 6; i++) await PW.app.next(); }')
        a = page.evaluate('JSON.stringify(PW.app.state().world)')
        n = page.evaluate('PW.app.state().steps.length')
        page.keyboard.press('t')
        b = page.evaluate('JSON.stringify(PW.app.state().world)')
        m = page.evaluate('PW.app.state().steps.length')
        page.keyboard.press('t')
        ok(a == b and n == m, 'T changed the simulation')
    run.check(target, 'T switches the layer mid-scenario without changing the world', toggle_keeps_world)

    def prev_is_exact():
        page.evaluate("PW.app.scenario('happy')")
        out = []
        for tech in ('false', 'true'):
            page.evaluate(f"PW.app.setTech({tech}); PW.app.scenario('happy')")
            page.evaluate('async () => { await PW.app.click(15); for (let i = 0; i < 9; i++) await PW.app.next(); }')
            at9 = page.evaluate('JSON.stringify(PW.app.state().world)')
            k9 = page.evaluate('PW.app.pos()')
            page.evaluate('async () => { for (let i = 0; i < 4; i++) await PW.app.next(); }')
            page.evaluate('() => { for (let i = 0; i < 4; i++) PW.app.prev(); }')
            n = page.evaluate('PW.app.pos()')
            back = page.evaluate('JSON.stringify(PW.app.state().world)')
            ok(n == k9, f'tech={tech}: expected step {k9} after going back, got {n}')
            ok(back == at9, f'tech={tech}: world after Previous differs from the original')
            out.append(f'{"tech" if tech == "true" else "story"} back to {n}')
        page.evaluate('PW.app.setTech(false)')
        return ', '.join(out)
    run.check(target, '"Previous" restores the exact earlier state, both modes', prev_is_exact)

    def tokens_animate():
        page.evaluate("PW.app.scenario('load'); PW.app.setSpeed(1)")
        found = page.evaluate("""async () => {
          for (let i = 0; i < 6; i++) {
            const p = PW.app.next();
            await new Promise(r => setTimeout(r, 250));
            const n = document.querySelectorAll('#map .ticket').length;
            await p;
            if (n >= 4) return n;
          }
          return 0;
        }""")
        page.evaluate('PW.app.setSpeed(4)')
        ok(found >= 4, 'expected the 4 parallel requests as 4 moving tickets')
        return f'{found} tickets in flight at once'
    run.check(target, 'page load animates 4 parallel requests on the map', tokens_animate)

    def three_a_to_three_b():
        # The board read in 3A is the board reserved from in 3B: same world, no reset.
        page.evaluate("PW.app.scenario('load')")
        page.evaluate('PW.app.toEnd()')
        page.click('.space[data-space="14"]')
        page.evaluate('async () => { while (await PW.app.next()); }')
        e = page.evaluate(JS_END_STATE)
        ch = page.evaluate('PW.app.state().chapter')
        cls = page.get_attribute('.space[data-space="14"]', 'class')
        ok(ch == '3b', f'chapter is {ch}')
        ok(e['alice'] == 1500 and e['aliceRes'] == [14] and 'mine' in cls, f'not reserved from the 3A board: {e["aliceRes"]} {cls}')
        ok(page.inner_text('.app .balance') == '$15.00', 'wallet card did not update')
    run.check(target, 'clicking the 3A board reserves in 3B with the same world', three_a_to_three_b)

    def vehicle_choice():
        page.evaluate("PW.app.scenario('happy')")
        page.select_option('.app select', '8')
        page.click('.space[data-space="40"]')
        page.evaluate('async () => { while (await PW.app.next()); }')
        info = page.inner_text('.space[data-space="40"] .space-info')
        ok(info.endswith('812'), f'space 40 shows {info!r}, expected the 29A88812 suffix')
    run.check(target, 'chosen vehicle is the one reserved (plate suffix on the grid)', vehicle_choice)

    def keyboard():
        page.evaluate("PW.app.chapter('intro')")
        page.keyboard.press('ArrowRight')
        ok(page.evaluate('PW.app.state().chapter') == '3a', 'ArrowRight on overview should open 3A')
        page.keyboard.press('ArrowRight')
        page.wait_for_function('PW.app.pos() === 1 && !PW.app.state().animating')
        page.keyboard.press('ArrowLeft')
        ok(page.evaluate('PW.app.pos()') == 0, 'ArrowLeft should go back one step')
        page.keyboard.press('t')
        ok(page.get_attribute('#stage', 'data-tech') == '1', 'T should turn the technical layer on')
        page.keyboard.press('g')
        ok(page.is_visible('#fullstate'), 'G should open the full state')
        page.keyboard.press('Escape')
        ok(not page.is_visible('#fullstate'), 'Esc should close the full state')
        page.keyboard.press('t')
        page.keyboard.press('d')
        ok(page.evaluate("document.querySelector('#drawer').classList.contains('open')"), 'D should open the drawer')
        page.keyboard.press('Escape')
        ok(not page.evaluate("document.querySelector('#drawer').classList.contains('open')"), 'Esc should close the drawer')
        page.keyboard.press('?')
        ok(page.is_visible('#help'), '? should show the keys')
        page.keyboard.press('Escape')
        page.keyboard.press('s')
        ok(page.is_visible('#scenario-pop'), 'S should open the scenario list')
        page.keyboard.press('Escape')
        page.keyboard.press('4')
        ok(page.evaluate('PW.app.state().scenario.id') == 'busy', '4 should load the 4th 3A scenario')
        page.keyboard.press('End')
        ok(page.evaluate('PW.app.state().done'), 'End should finish the flow')
        page.keyboard.press('Home')
        ok(page.evaluate('PW.app.state().steps.length') == 0, 'Home should reset')
        page.keyboard.press(']')
        ok(page.evaluate('PW.app.state().chapter') == '3b', '] should go to 3B')
        page.keyboard.press(' ')
        page.wait_for_function('PW.app.state().steps.length >= 2', timeout=15000)
        page.keyboard.press(' ')
        ok(not page.evaluate('PW.app.state().playing'), 'Space should pause')
    run.check(target, 'keyboard: arrows, Space, Home/End, T, G, D, S, ?, 1-8, [ ], Esc', keyboard)

    def overflow():
        return overflow_check(page)
    run.check(target, 'no clipped text at 1920 x 1080 (12 states, both modes)', overflow)

    def fullscreen():
        page.keyboard.press('f')
        page.wait_for_timeout(300)
        on = page.evaluate('!!document.fullscreenElement')
        page.keyboard.press('f')
        page.wait_for_timeout(300)
        off = not page.evaluate('!!document.fullscreenElement')
        ok(on and off, f'fullscreen on={on} off={off}')
    run.check(target, 'F enters and leaves fullscreen', fullscreen)

    if screenshots:
        def screens():
            page.evaluate('PW.app.setSpeed(1); PW.app.setTech(false)')

            def pair(name):
                shot(page, name)
                page.evaluate('PW.app.setTech(true)')
                shot(page, name + '-technical')
                page.evaluate('PW.app.setTech(false)')
            # 3A: reading the board
            page.evaluate("PW.app.scenario('load')")
            shot(page, '02-3a-ready')
            page.evaluate('void PW.app.next()')
            page.wait_for_timeout(420)
            SHOTS.mkdir(parents=True, exist_ok=True)
            page.screenshot(path=str(SHOTS / '03-3a-page-asks-in-flight.png'))
            page.wait_for_timeout(1400)
            step_until(page, "s.branch === 'd.fresh'")
            pair('04-3a-fresh-cache-decides')
            page.evaluate('PW.app.toEnd()')
            pair('05-3a-outcome')
            page.evaluate("PW.app.scenario('stale')")
            step_until(page, "s.branch === 'd.reload'")
            pair('06-3a-stale-reload')
            page.evaluate("PW.app.scenario('busy')")
            step_until(page, "s.branch === 'd.fallback'")
            shot(page, '07-3a-reload-busy-postgres-fallback')
            page.evaluate("PW.app.scenario('instances')")
            page.evaluate('PW.app.toEnd()')
            shot(page, '08-3a-three-instances-outcome')
            page.evaluate("PW.app.scenario('redisdown')")
            step_until(page, "s.branch === 'd.fallback'")
            shot(page, '09-3a-redis-down')
            # 3B: reserving a space
            page.evaluate("PW.app.scenario('happy')")
            shot(page, '10-3b-ready-suggested-space')
            page.click('.space[data-space="15"]')
            step_until(page, 'PW.app.state().world.browser.confirm')
            shot(page, '11-3b-confirm-dialog')
            step_until(page, "s.branch === 'r.lock'")
            pair('12-3b-lock')
            step_until(page, "s.ph === 'permit'")
            shot(page, '13-3b-permit')
            step_until(page, "s.outcome === 'commit'")
            pair('14-3b-commit')
            page.evaluate('async () => { while (await PW.app.next()); }')
            shot(page, '15-3b-outcome')
            page.evaluate("PW.app.drawer('seq')")
            page.wait_for_timeout(450)
            shot(page, '16-3b-sequence-diagram')
            page.evaluate("PW.app.drawer('ladder')")
            shot(page, '17-3b-decisions')
            page.keyboard.press('Escape')
            page.wait_for_timeout(400)
            page.evaluate("PW.app.scenario('same')")
            step_until(page, "s.outcome === 'wait'")
            page.evaluate('PW.app.next()')
            pair('18-3b-same-space-queue')
            page.evaluate('PW.app.toEnd()')
            shot(page, '19-3b-same-space-outcome')
            page.evaluate("PW.app.scenario('low')")
            step_until(page, "s.outcome === 'rollback'")
            pair('20-3b-low-balance-rollback')
            page.evaluate('PW.app.toEnd()')
            shot(page, '21-3b-low-balance-outcome')
            page.evaluate("PW.app.scenario('lost')")
            step_until(page, "s.branch === 'r.repair'")
            shot(page, '22-3b-lost-cache-write-repaired')
            page.evaluate("PW.app.scenario('reserve-redisdown')")
            page.evaluate('PW.app.toEnd()')
            shot(page, '23-3b-redis-down-503')
            page.evaluate("PW.app.scenario('closed')")
            page.evaluate('PW.app.toEnd()')
            shot(page, '24-3b-before-2000')
            page.evaluate("PW.app.scenario('happy')")
            page.evaluate('async () => { await PW.app.click(15); for (let i = 0; i < 9; i++) await PW.app.next(); }')
            page.evaluate('PW.app.setTech(true); PW.app.fullstate()')
            shot(page, '25-full-state')
            page.evaluate('PW.app.fullstate(); PW.app.setTech(false)')
            page.click('#scenario-btn')
            shot(page, '26-scenario-menu')
            page.keyboard.press('Escape')
            page.click('#evidence')
            shot(page, '27-evidence')
            page.keyboard.press('Escape')
        run.check(target, 'screenshots (1920 x 1080)', screens)

    def clean():
        ok(not errors, f'console: {errors[:5]}')
        ok(not external, f'network requests attempted: {external[:5]}')
        return 'no console errors or warnings, no network requests'
    run.check(target, 'no console errors and no network requests', clean)
    ctx.close()

    # Small screens: the stage scales down and stays whole.
    ctx, page, errors, external = open_page(browser, url, viewport=(1366, 768))

    def small():
        page.evaluate("PW.app.scenario('happy')")
        page.evaluate('PW.app.toEnd()')
        r = page.evaluate("(() => { const b = document.querySelector('#stage').getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom]; })()")
        ok(r[0] >= -0.5 and r[1] >= -0.5 and r[2] <= 1366.5 and r[3] <= 768.5, f'stage outside viewport: {r}')
        if screenshots:
            shot(page, '28-1366x768-3b-outcome')
        ok(not errors, f'console: {errors[:5]}')
        return f'stage box {[round(x) for x in r]}; ' + overflow_check(page)
    run.check(target, 'scales to 1366 x 768 without cropping or clipped text', small)
    ctx.close()

    ctx, page, errors, external = open_page(browser, url, reduced=True)

    def reduced():
        page.evaluate("PW.app.scenario('happy')")
        t0 = time.time()
        page.evaluate('async () => { while (await PW.app.next()); }')
        e = page.evaluate(JS_END_STATE)
        ok(EXPECT['happy'](e), 'wrong end state with reduced motion')
        return f'{e["steps"]} steps in {time.time() - t0:.1f} s with reduced motion'
    run.check(target, 'reduced motion: no travelling tokens, same result', reduced)
    ctx.close()


def main():
    run = Run()
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        for target, url in TARGETS.items():
            print(f'[{target}] {url}')
            suite(run, browser, target, url, screenshots=(target == 'source'))
        browser.close()
    OUT.mkdir(exist_ok=True)
    (OUT / 'results.json').write_text(json.dumps(run.results, indent=2), encoding='utf8')
    passed = sum(r['ok'] for r in run.results)
    lines = [f'# Browser test results', '', f'{passed} of {len(run.results)} checks passed '
             f'(Chromium headless, file://, network blocked). Generated {time.strftime("%Y-%m-%d %H:%M")}.', '',
             '| Target | Check | Result | Detail |', '|---|---|---|---|']
    for r in run.results:
        lines.append(f"| {r['target']} | {r['test']} | {'pass' if r['ok'] else '**FAIL**'} | {str(r['detail']).replace('|', '/')} |")
    (OUT / 'report.md').write_text('\n'.join(lines) + '\n', encoding='utf8')
    print(f'\n{passed}/{len(run.results)} passed')
    sys.exit(0 if passed == len(run.results) else 1)


if __name__ == '__main__':
    main()

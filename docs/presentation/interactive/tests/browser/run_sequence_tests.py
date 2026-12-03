"""
Browser checks for the sequence-diagram page (sequence.html and dist/parking-sequence-diagram.html),
using Playwright for Python (no pytest needed).

Run from docs/presentation/interactive with the demo venv, after `node tools/inline.mjs`:
    ../demo/.work/venv/Scripts/python.exe -I tests/browser/run_sequence_tests.py

Every page is opened from file:// with ALL network requests blocked, so a pass also proves the page works offline.
Writes screenshots and report.md / results.json into test-output/sequence/.
"""
import json
import pathlib
import sys
import time
import traceback

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[2]
OUT = ROOT / 'test-output' / 'sequence'
SHOTS = OUT / 'screens'
TARGETS = {
    'source': (ROOT / 'sequence.html').as_uri(),
    'single-file': (ROOT / 'dist' / 'parking-sequence-diagram.html').as_uri(),
}
SIZES = [(1920, 1080), (1366, 768)]

# End state of a scenario, read from the last snapshot (the page never re-runs the model).
JS_END = """
() => {
  const st = PW.seq.state();
  const w = st.snaps[st.snaps.length - 1];
  const date = PW.World.targetDate(w);
  const http = st.steps.filter(s => s.ph === 'answer' && s.result && s.result.status).map(s => s.result.status + (s.result.status === 201 ? '' : ' ' + s.result.code));
  const board = w.browser.board ? w.browser.board.spaces.filter(s => !s.reserved).length : null;
  return {
    http, board,
    wallets: Object.fromEntries(w.pg.wallets.map(x => [x.user_id, x.balance_cents])),
    reservations: w.pg.reservations.filter(r => r.reservation_date === date).length,
    locks: Object.keys(w.redis.keys).filter(n => n.startsWith('parking:lock:')).length,
    permitsUsed: (() => { const s = Object.values(w.redis.keys).find(k => k.type === 'semaphore'); return s ? Object.keys(s.permits).filter(id => s.permits[id] > w.t).length : 0; })(),
  };
}
"""

# Oracles: from the backend rules and the model tests (tests/model/sequence.test.mjs), not from the page texts.
EXPECT = {
    'hit': lambda e: e['board'] == 57,
    'miss': lambda e: e['board'] == 57,
    'stale': lambda e: e['board'] == 57,
    'busy': lambda e: e['board'] == 57,
    'instances': lambda e: e['board'] == 57,
    'soldout': lambda e: e['board'] == 0,
    'redisdown3a': lambda e: e['board'] == 57,
    'oom3a': lambda e: e['board'] == 57,
    'success': lambda e: e['http'] == ['201'] and e['wallets']['1'] == 1500 and e['locks'] == 0,
    'same': lambda e: sorted(e['http']) == ['201', '409 SPACE_ALREADY_RESERVED'] and e['locks'] == 0,
    'fifo': lambda e: e['http'] == ['409 INSUFFICIENT_BALANCE', '201', '409 SPACE_ALREADY_RESERVED'] and e['wallets']['1'] == 1500
    and e['wallets']['2'] == 600 and e['wallets']['3'] == 3000 and e['locks'] == 0,
    'parallel': lambda e: e['http'] == ['201', '201'] and e['locks'] == 0,
    'permits': lambda e: e['http'] == ['503 TEMPORARILY_UNAVAILABLE'] and e['wallets']['1'] == 2500,
    'low': lambda e: e['http'] == ['409 INSUFFICIENT_BALANCE'] and e['locks'] == 0,
    'locktimeout': lambda e: e['http'] == ['503 TEMPORARILY_UNAVAILABLE', '201'] and e['wallets']['1'] == 2500,
    'lost': lambda e: e['http'][-1] == '409 SPACE_ALREADY_RESERVED',
    'redisdown': lambda e: e['http'] == ['503 TEMPORARILY_UNAVAILABLE'] and e['wallets']['1'] == 2500,
    'oom': lambda e: e['http'] == ['503 TEMPORARILY_UNAVAILABLE'] and e['wallets']['1'] == 2500 and e['locks'] == 0,
    'diskfull': lambda e: e['http'] == ['500 INTERNAL_SERVER_ERROR'] and e['wallets']['1'] == 2500 and e['locks'] == 0,
    'retry': lambda e: e['http'][-1] == '201' and e['wallets']['1'] == 1500,
    'taken': lambda e: e['http'] == ['409 SPACE_ALREADY_RESERVED'],
}

# Clipped HTML text (ellipsis / line clamp count as clipped here: every caption must be readable in full).
JS_CLIPPED = """
() => {
  const bad = [];
  for (const el of document.querySelectorAll('#stage *')) {
    if (!el.getClientRects().length || el.closest('svg, .scroll, select, .sr')) continue;
    const cs = getComputedStyle(el);
    if (!/hidden|clip/.test(cs.overflowX + cs.overflowY)) continue;
    const w = el.scrollWidth - el.clientWidth, h = el.scrollHeight - el.clientHeight;
    if (w > 2 || h > 2) bad.push(`${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}.${[...el.classList].join('.')} +${w}x${h}`);
  }
  // SVG: participant titles inside their boxes, every label inside the drawing.
  for (const g of document.querySelectorAll('.seq-head g')) {
    const box = g.querySelector('rect'); if (!box) continue;
    const r = box.getBBox();
    for (const t of g.querySelectorAll('text')) { const b = t.getBBox(); if (b.x < r.x - 1 || b.x + b.width > r.x + r.width + 1) bad.push(`participant "${t.textContent}"`); }
  }
  const body = document.querySelector('.seq-body');
  if (body) {
    const W = Number(body.getAttribute('width'));
    for (const t of body.querySelectorAll('text')) { const b = t.getBBox(); if (b.width && (b.x < -1 || b.x + b.width > W + 1)) bad.push(`label "${t.textContent}" outside the drawing`); }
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


def open_page(browser, url, viewport=(1920, 1080)):
    ctx = browser.new_context(viewport={'width': viewport[0], 'height': viewport[1]}, reduced_motion='reduce')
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
    page.wait_for_function('window.PW && PW.seq && PW.seq.state().steps.length > 0')
    page.evaluate('PW.seq.instant(true)')
    return ctx, page, errors, external


def shot(page, name):
    SHOTS.mkdir(parents=True, exist_ok=True)
    page.wait_for_timeout(250)
    page.screenshot(path=str(SHOTS / f'{name}.png'))


def ids(page):
    return page.evaluate('PW.SeqScenarios.map(s => s.id)')


def suite(run, browser, target, url, screenshots):
    ctx, page, errors, external = open_page(browser, url)
    T = lambda name, fn: run.check(target, name, fn)  # noqa: E731
    all_ids = ids(page)

    def every_scenario_end_state():
        bad = []
        for sid in all_ids:
            page.evaluate(f"PW.seq.load('{sid}')")
            page.evaluate('PW.seq.toEnd()')
            e = page.evaluate(JS_END)
            if sid not in EXPECT:
                bad.append(f'{sid}: no oracle')
            elif not EXPECT[sid](e):
                bad.append(f'{sid}: {e}')
        if bad:
            raise AssertionError('; '.join(bad))
        return f'{len(all_ids)} scenarios'
    T('every scenario reaches its expected end (HTTP, wallets, locks)', every_scenario_end_state)

    def grouping():
        g = page.evaluate("""() => [...document.querySelectorAll('#scenario optgroup')].map(o => o.label + ':' + o.children.length)""")
        assert g[0].startswith('Main flows:') and g[1].startswith('Advanced scenarios:'), g
        page.click('.tabs button[data-ch="3b"]')
        n3b = page.evaluate("document.querySelectorAll('#scenario option').length")
        u = page.evaluate("[...document.querySelectorAll('#scenario option')].filter(o => /untested/.test(o.textContent)).map(o => o.value)")
        assert sorted(u) == ['diskfull', 'oom'], u
        page.click('.tabs button[data-ch="3a"]')
        n3a = page.evaluate("document.querySelectorAll('#scenario option').length")
        assert n3a + n3b == len(all_ids), (n3a, n3b)
        return f'3A {n3a} + 3B {n3b} scenarios, grouped Main / Advanced, untested labelled'
    T('scenario menu: two diagrams, Main flows / Advanced, untested labelled', grouping)

    def next_prev_exact():
        page.evaluate("PW.seq.load('fifo')")
        snaps = []
        for _ in range(12):
            page.evaluate('PW.seq.next()')
            snaps.append(page.evaluate('JSON.stringify(PW.seq.world())'))
        for i in range(10, -1, -1):
            page.evaluate('PW.seq.prev()')
            assert page.evaluate('JSON.stringify(PW.seq.world())') == snaps[i], f'step {i + 1} differs after Previous'
        return '12 forward, 11 back, identical states'
    T('Next / Previous restore the exact state', next_prev_exact)

    def grouping_rules():
        out = []
        for sid in all_ids:
            r = page.evaluate(f"""() => {{
              PW.seq.load('{sid}'); PW.seq.setTech(false);
              const st = PW.seq.state(), gs = PW.seq.groups();
              const story = st.steps.map((s, i) => s.tier !== 'tech' ? i : -1).filter(i => i >= 0);
              const flat = gs.flat();
              const midDecision = gs.some(g => g.slice(0, -1).some(i => PW.seq.decides(st.steps[i])));
              const mixed = gs.some(g => new Set(g.map(i => st.steps[i].req.id)).size > 1 && g.some(i => st.steps[i].ph !== 'request'));
              PW.seq.setTech(true); const tech = PW.seq.groups(); PW.seq.setTech(false);
              return {{ same: JSON.stringify(flat) === JSON.stringify(story), midDecision, mixed, n: gs.length, story: story.length,
                        techSingles: tech.every(g => g.length === 1) }};
            }}""")
            assert r['same'], f'{{sid}}: groups must cover every story step once, in execution order'
            assert not r['midDecision'], f'{{sid}}: a decision inside a group'
            assert not r['mixed'], f'{{sid}}: only simultaneous requests may share a press'
            assert r['techSingles'], f'{{sid}}: technical layer must be one step per press'
            out.append((sid, r['story'], r['n']))
        fifo = next(x for x in out if x[0] == 'fifo')
        assert fifo[2] < fifo[1], fifo
        return f"FIFO {fifo[1]} -> {fifo[2]} presses; " + ', '.join(f'{s} {a}->{b}' for s, a, b in out if s != 'fifo')
    T('Presentation groups: execution order kept, decisions end a group, technical = one step per press', grouping_rules)

    def captions_and_panel():
        page.evaluate("PW.seq.load('hit'); PW.seq.next()")
        first = page.text_content('#title')
        assert 'later' not in first.lower() and 'board' in first, first
        page.evaluate("PW.seq.load('fifo'); PW.seq.next()")
        assert 'Alice, Bob and Carol' in page.text_content('#title')
        assert 'clicked first' in page.text_content('#note'), page.text_content('#note')
        # what changed comes first in the state panel
        bad = []
        for sid in ('success', 'fifo', 'stale', 'diskfull'):
            page.evaluate(f"PW.seq.load('{sid}')")
            for i in range(page.evaluate('PW.seq.shownCount()')):
                page.evaluate('PW.seq.next()')
                r = page.evaluate("""() => { const items = [...document.querySelectorAll('#pbody .item')];
                  const ch = items.filter(x => x.classList.contains('chg')); return { n: ch.length, firstChanged: !ch.length || items.slice(0, ch.length).every(x => x.classList.contains('chg')) }; }""")
                if not r['firstChanged']:
                    bad.append(f'{sid}/{i + 1}')
        assert not bad, bad
        assert page.text_content('#panel-x .pl-open') == 'State after this step'
        page.evaluate('PW.seq.setOverview(true)')
        assert page.text_content('#panel-x .pl-open') == 'Final state'
        page.evaluate('PW.seq.setOverview(false)')
        return 'standalone 3A caption; simultaneous requests named; changed items on top; "Final state" in overview'
    T('Captions, changed-first state panel, "Final state" label', captions_and_panel)

    def overview_readable():
        r = page.evaluate("""() => { PW.seq.load('fifo'); PW.seq.setOverview(true);
          const svg = document.querySelector('.seq-body'), body = document.querySelector('#dbody');
          const lbl = parseFloat(getComputedStyle(svg.querySelector('.lbl')).fontSize);
          const out = { dense: svg.classList.contains('dense'), lbl, scaled: Math.abs(svg.getBoundingClientRect().width - Number(svg.getAttribute('width'))) > 2 };
          PW.seq.load('hit'); PW.seq.setOverview(true);
          out.shortDense = document.querySelector('.seq-body').classList.contains('dense');
          PW.seq.setOverview(false); return out; }""")
        assert r['dense'] and not r['scaled'] and r['lbl'] >= 15, r
        assert not r['shortDense'], r
        return f"long scenario: compact rows, labels {r['lbl']:.0f} px, not scaled; short scenario: normal layout"
    T('Overview of a long scenario stays readable', overview_readable)

    def reset_and_bounds():
        page.evaluate("PW.seq.load('success'); PW.seq.next(); PW.seq.next();")
        page.click('#reset')
        assert page.evaluate('PW.seq.pos()') == 0
        assert page.is_disabled('#prev')
        page.evaluate('PW.seq.toEnd()')
        assert page.is_disabled('#next')
        return 'Reset to 0; Previous disabled at start, Next at the end'
    T('Reset and the first/last step', reset_and_bounds)

    def autoplay():
        page.evaluate("PW.seq.load('hit')")
        page.evaluate("PW.seq.state().speed = 40")
        page.click('#play')
        assert page.text_content('#play') == 'Pause'
        page.wait_for_function('PW.seq.pos() === PW.seq.shownCount()', timeout=10000)
        page.wait_for_function("document.querySelector('#play').textContent === 'Autoplay'", timeout=3000)
        page.evaluate("PW.seq.state().speed = 1")
        return 'plays to the end, then stops'
    T('Autoplay runs to the end and stops', autoplay)

    def overview():
        page.evaluate("PW.seq.load('same')")
        page.click('#overview')
        st = page.evaluate("""() => ({ future: document.querySelectorAll('.seq-body .row.future').length,
          rows: document.querySelectorAll('.seq-body .row').length, ov: document.querySelector('.seq-body').classList.contains('overview') })""")
        assert st['ov'] and st['rows'] > 5, st
        assert page.is_disabled('#next')
        page.keyboard.press('Escape')
        assert not page.evaluate('PW.seq.state().overview')
        return f"{st['rows']} arrows rows shown at once"
    T('Overview shows the whole sequence; Esc leaves it', overview)

    def tech_toggle():
        page.evaluate("PW.seq.load('fifo')")
        for _ in range(6):
            page.evaluate('PW.seq.next()')
        story = page.evaluate('PW.seq.shownCount()')
        before = page.evaluate('JSON.stringify(PW.seq.world())')
        page.keyboard.press('t')
        assert page.evaluate('PW.seq.state().tech')
        assert page.evaluate('JSON.stringify(PW.seq.world())') == before, 'state changed on T'
        full = page.evaluate('PW.seq.shownCount()')
        assert full >= story
        raw = page.evaluate("document.querySelector('#pbody').innerText")
        assert 'parking:lock:' in raw and 'redisson_lock_queue' in raw, 'raw keys in technical mode'
        page.keyboard.press('t')
        plain = page.evaluate("document.querySelector('#pbody').innerText")
        assert 'parking:lock:' not in plain, 'raw keys hidden in presentation mode'
        return f'{story} story steps / {full} technical steps; raw keys only in technical mode'
    T('Technical toggle keeps the state and shows raw keys only on demand', tech_toggle)

    def panel():
        page.click('#panel-x')
        assert page.get_attribute('#stage', 'data-panel') == '0'
        w_closed = page.evaluate("document.querySelector('.diagram').getBoundingClientRect().width")
        page.keyboard.press('p')
        w_open = page.evaluate("document.querySelector('.diagram').getBoundingClientRect().width")
        stage = page.evaluate("document.querySelector('#stage').getBoundingClientRect().width")
        assert w_closed > w_open
        share = w_open / stage
        assert 0.70 <= share <= 0.78, share
        return f'diagram {share:.0%} of the width with the panel open'
    T('State panel collapses and reopens; diagram ~75 %', panel)

    def keyboard():
        page.evaluate("PW.seq.load('success')")
        page.keyboard.press('ArrowRight')
        page.keyboard.press('ArrowRight')
        assert page.evaluate('PW.seq.pos()') == 2
        page.keyboard.press('ArrowLeft')
        assert page.evaluate('PW.seq.pos()') == 1
        page.keyboard.press('End')
        assert page.evaluate('PW.seq.pos() === PW.seq.shownCount()')
        page.keyboard.press('Home')
        assert page.evaluate('PW.seq.pos()') == 0
        page.keyboard.press('o')
        assert page.evaluate('PW.seq.state().overview')
        page.keyboard.press('o')
        page.keyboard.press('s')
        assert page.evaluate("document.activeElement.id") == 'scenario'
        page.keyboard.press('Escape')
        return '→ ← End Home O S Esc'
    T('Keyboard controls', keyboard)

    def fullscreen():
        assert page.evaluate("typeof document.documentElement.requestFullscreen") == 'function'
        page.click('#fs')
        page.wait_for_timeout(200)
        page.evaluate('document.fullscreenElement && document.exitFullscreen()')
        return 'button calls the Fullscreen API without errors'
    T('Fullscreen button', fullscreen)

    def readable(size):
        def fn():
            c2, p2, e2, x2 = open_page(browser, url, size)
            bad = []
            n = 0
            for tech in (False, True):
                p2.evaluate(f'PW.seq.setTech({str(tech).lower()})')
                for sid in all_ids:
                    p2.evaluate(f"PW.seq.load('{sid}')")
                    count = p2.evaluate('PW.seq.shownCount()')
                    for i in range(count + 1):
                        n += 1
                        for b in p2.evaluate(JS_CLIPPED):
                            bad.append(f"{sid}/{'tech' if tech else 'story'}/step {i}: {b}")
                        p2.evaluate('PW.seq.next()')
                p2.evaluate('PW.seq.setOverview(true)')
                for b in p2.evaluate(JS_CLIPPED):
                    bad.append(f'overview: {b}')
            p2.evaluate('PW.seq.setTech(false)')
            c2.close()
            if bad:
                uniq = sorted(set(bad))
                raise AssertionError(f'{len(uniq)} clipped: ' + '; '.join(uniq[:14]))
            assert not e2 and not x2, (e2, x2)
            return f'{n} states, nothing clipped'
        return fn
    for size in SIZES:
        T(f'Every step readable at {size[0]}x{size[1]} (no clipped caption, title, panel or label)', readable(size))

    def scale_768():
        c2, p2, _, _ = open_page(browser, url, (1366, 768))
        s = p2.evaluate("document.querySelector('#stage').getBoundingClientRect().width / 1920")
        label = p2.evaluate("parseFloat(getComputedStyle(document.querySelector('.seq-body .lbl')).fontSize)")
        c2.close()
        px = label * s
        assert px >= 13, px
        return f'stage scale {s:.2f}; arrow labels {px:.1f} px on screen'
    T('1366x768: stage scales, arrow labels stay legible', scale_768)

    if screenshots:
        def screens():
            plan = [
                ('01-3a-hit-start', "PW.seq.load('hit')", None, False),
                ('02-3a-miss-mid', "PW.seq.load('miss')", 5, False),
                ('03-3a-stale-overview', "PW.seq.load('stale'); PW.seq.setOverview(true)", None, False),
                ('04-3a-busy-tech', "PW.seq.load('busy')", 'end', True),
                ('05-3a-oom3a', "PW.seq.load('oom3a')", 6, False),
                ('06-3b-success-tx', "PW.seq.load('success')", 7, False),
                ('07-3b-success-tech', "PW.seq.load('success')", 14, True),
                ('08-3b-same-wait', "PW.seq.load('same')", 8, False),
                ('09-3b-fifo-queue', "PW.seq.load('fifo')", 10, False),
                ('10-3b-fifo-tech-keys', "PW.seq.load('fifo')", 30, True),
                ('11-3b-parallel', "PW.seq.load('parallel')", 9, False),
                ('12-3b-permits', "PW.seq.load('permits')", 'end', False),
                ('13-3b-locktimeout', "PW.seq.load('locktimeout')", 5, False),
                ('14-3b-oom', "PW.seq.load('oom')", 'end', True),
                ('15-3b-diskfull', "PW.seq.load('diskfull')", 'end', False),
                ('16-3b-lost-overview', "PW.seq.load('lost'); PW.seq.setOverview(true)", None, False),
                ('17-3b-panel-closed', "PW.seq.load('fifo'); PW.seq.setPanel(false)", 10, False),
            ]
            for name, js, where, tech in plan:
                page.evaluate(f'PW.seq.setTech({str(tech).lower()}); PW.seq.setPanel(true)')
                page.evaluate(js)
                if where == 'end':
                    page.evaluate('PW.seq.toEnd()')
                elif isinstance(where, int):
                    page.evaluate(f'for (let i = 0; i < {where}; i++) PW.seq.next()')
                shot(page, name)
            page.evaluate('PW.seq.setTech(false); PW.seq.setPanel(true)')
            c2, p2, _, _ = open_page(browser, url, (1366, 768))
            p2.evaluate("PW.seq.load('fifo'); for (let i = 0; i < 10; i++) PW.seq.next()")
            shot(p2, '18-1366x768-fifo')
            p2.evaluate("PW.seq.setTech(true)")
            shot(p2, '19-1366x768-fifo-tech')
            c2.close()
            return f'{len(plan) + 2} screenshots in test-output/sequence/screens'
        T('Screenshots', screens)

    def clean():
        assert not errors, errors[:5]
        assert not external, external[:5]
        return '0 console errors, 0 network requests'
    T('No console errors, no network requests (works offline)', clean)
    ctx.close()


def main():
    run = Run()
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        for target, url in TARGETS.items():
            print(f'[{target}] {url}')
            suite(run, browser, target, url, screenshots=(target == 'source'))
        browser.close()
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / 'results.json').write_text(json.dumps(run.results, indent=2), encoding='utf8')
    passed = sum(r['ok'] for r in run.results)
    lines = ['# Sequence page: browser test results', '', f'{passed} of {len(run.results)} checks passed '
             f'(Chromium headless, file://, network blocked). Generated {time.strftime("%Y-%m-%d %H:%M")}.', '',
             '| Target | Check | Result | Detail |', '|---|---|---|---|']
    for r in run.results:
        lines.append(f"| {r['target']} | {r['test']} | {'pass' if r['ok'] else '**FAIL**'} | {str(r['detail']).replace('|', '/')} |")
    (OUT / 'report.md').write_text('\n'.join(lines) + '\n', encoding='utf8')
    print(f'\n{passed}/{len(run.results)} passed')
    sys.exit(0 if passed == len(run.results) else 1)


if __name__ == '__main__':
    main()

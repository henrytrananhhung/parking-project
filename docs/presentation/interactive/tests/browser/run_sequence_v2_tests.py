"""
Browser checks for the improved sequence page (sequence-v2.html and dist/parking-sequence-diagram-v2.html).

Runs the whole existing sequence-page suite (run_sequence_tests.suite) against the v2 page, then the v2 checks:
panel widgets, their sync with Next / Previous / Reset / Autoplay, the busy scenario's third request, the reload
lock in the 3B repair, plain vs technical content, panel overflow and height, and review screenshots.

Run from docs/presentation/interactive with the demo venv, after `node tools/inline.mjs`:
    ../demo/.work/venv/Scripts/python.exe -I tests/browser/run_sequence_v2_tests.py
Writes screenshots and report.md / results.json into test-output/sequence-v2/.
"""
import json
import pathlib
import sys
import time

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import run_sequence_tests as base  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

ROOT = base.ROOT
OUT = ROOT / 'test-output' / 'sequence-v2'
base.OUT = OUT
base.SHOTS = OUT / 'screens'
base.CHAPTER_SLIDES = {'keys': 5, 'structures': 10}
base.PLAIN_CAR_CHECK = 'hidden'  # v2: the read-only car check after "already taken" is drawn in the technical layer only
TARGETS = {
    'v2-source': (ROOT / 'sequence-v2.html').as_uri(),
    'v2-single-file': (ROOT / 'dist' / 'parking-sequence-diagram-v2.html').as_uri(),
}
ORIGINAL = (ROOT / 'dist' / 'parking-sequence-diagram.html').as_uri()

# DOM of the lock widget vs the model's lock at the current snapshot (oracle: the world, not the page text)
JS_LOCK_SYNC = """
(sp) => {
  const w = PW.seq.world(); const date = PW.World.targetDate(w);
  const k = w.redis.keys[PW.Redis.lockName(date, sp)];
  const held = k && k.holder && !(k.holderUntil != null && k.holderUntil <= w.t) ? k.holder.label : null;
  const model = { holder: held, queue: k ? k.queue.map(q => q.label) : [] };
  const it = document.querySelector(`#pbody .item[data-id="lock${sp}"]`);
  if (!it) return { model, dom: null };
  const rows = [...it.querySelectorAll('.vz-row')];
  const dom = { holder: (rows.find(r => !r.classList.contains('q')) || { querySelector: () => null }).querySelector('.vz-who b')?.textContent || null,
                queue: rows.filter(r => r.classList.contains('q')).map(r => r.querySelector('.vz-who b').textContent) };
  return { model, dom };
}
"""

# Horizontal overflow inside the panel, and its height
JS_PANEL = """
() => {
  const b = document.querySelector('#pbody'); const bad = [];
  if (b.scrollWidth - b.clientWidth > 1) bad.push('panel scrolls sideways +' + (b.scrollWidth - b.clientWidth));
  for (const el of b.querySelectorAll('.vz-who, .vz-row, .vz-meter, .vz-evs li, .vz-ids table, .vz-code li, .item')) {
    if (!el.getClientRects().length) continue;
    if (el.scrollWidth - el.clientWidth > 1) bad.push(`${el.className} "${el.textContent.trim().slice(0, 40)}" +${el.scrollWidth - el.clientWidth}`);
  }
  return { bad, ratio: b.scrollHeight / b.clientHeight };
}
"""

# open chapter 2 and move slide by slide to a given slide id (the menu order is the oracle's concern, not this helper's)
JS_TO_SLIDE = """
(id) => { PW.seq.load('structures'); for (let i = 0; i < 12 && PW.seq.state().deck.slides[PW.seq.state().slide].id !== id; i++) PW.seq.next();
  return PW.seq.state().deck.slides[PW.seq.state().slide].id; }
"""
JS_SLIDE = "() => { const st = PW.seq.state(); return st.kind === 'deck' ? st.deck.slides[st.slide].id : null; }"
JS_DEMO_I = "(id) => { const d = document.querySelector(`#slide .demo[data-demo='${id}']`); return d ? Number(d.dataset.i) : null; }"

# one demo step: what the page shows vs the demo model (ZSET values, permit counter, message), and clipping
JS_DEMO_DOM = """
(id) => {
  const m = PW.SeqDemos.model(id); const d = document.querySelector(`#slide .demo[data-demo='${id}']`);
  const i = Number(d.dataset.i); const fr = m.frames[i]; const R = PW.RedisV2;
  const out = { i, tag: fr.tag, bad: [] };
  const cur = (td) => { const c = td.cloneNode(true); c.querySelectorAll('s, .dm-sub, code, .dm-tag').forEach(x => x.remove()); const m = c.textContent.match(/(-?\\d+) s\\b/); return m ? `${m[1]} s` : c.textContent.trim(); };
  const secs = (ms) => `${Math.round(ms / 1000)} s`;
  // ZSET card: the live entries, in seconds on the demo clock
  const zname = m.kind === 'fair' ? m.names.timeout : m.kind === 'sem' ? m.names.timeout : null;
  if (zname) {
    const z = R.get(fr.after, zname); const card = d.querySelector('.dm-card.c-zset');
    const dom = card ? [...card.querySelectorAll('tr:not(.del) td:nth-child(2)')].map(cur) : [];
    const want = z ? Object.values(z.v).map(secs) : [];
    if (m.kind === 'fair') out.z = { dom: dom.slice().sort(), want: want.slice().sort() };
    else out.z = { dom: dom.slice().sort(), want: want.slice().sort(), more: card ? (card.querySelector('.dm-foot, .dm-more')?.textContent || '') : '' };
  }
  if (m.kind === 'sem') {
    const v = R.get(fr.after, m.names.value); const b = d.querySelector('.dm-card.c-count .dm-count b');
    out.count = { dom: b ? b.textContent : null, want: v ? v.v : null };
  }
  out.msg = { dom: !!d.querySelector('.dm-msg'), want: !!fr.pub };
  // clipping and fit: nothing inside the demo overflows its box; the slide does not scroll
  for (const el of d.querySelectorAll('*')) {
    const cs = getComputedStyle(el);
    if (!el.getClientRects().length || cs.display === 'contents') continue;
    if ((cs.overflowX === 'hidden' || cs.overflow === 'hidden') && el.scrollWidth - el.clientWidth > 1) out.bad.push(`clipped ${el.className} "${el.textContent.trim().slice(0, 30)}"`);
  }
  const box = document.querySelector('#slide').getBoundingClientRect();
  for (const el of d.querySelectorAll('.dm-lab, .dm-card, .dm-step, .dm-ctl button, .dm-tl')) {
    const r = el.getBoundingClientRect(); if (!r.width) continue;
    if (r.right > box.right + 1 || r.left < box.left - 1 || r.bottom > box.bottom + 1) out.bad.push(`outside the slide: ${el.className} "${el.textContent.trim().slice(0, 30)}"`);
  }
  // the blocks of the left column never overlap each other, and every card's content stays inside its card
  const blocks = [...d.querySelectorAll('.dm-left > *, .dm-cards > *, .dm-callers > *')].filter(e => e.getClientRects().length && getComputedStyle(e).display !== 'contents');
  for (let a = 0; a < blocks.length; a++) for (let b = a + 1; b < blocks.length; b++) {
    if (blocks[a].contains(blocks[b]) || blocks[b].contains(blocks[a])) continue;
    const A = blocks[a].getBoundingClientRect(), B = blocks[b].getBoundingClientRect();
    if (A.left < B.right - 1 && B.left < A.right - 1 && A.top < B.bottom - 1 && B.top < A.bottom - 1) out.bad.push(`overlap: ${blocks[a].className} / ${blocks[b].className}`);
  }
  for (const c of d.querySelectorAll('.dm-card, .dm-pubsub, .dm-tl, .dm-right')) {
    const r = c.getBoundingClientRect();
    for (const e of c.querySelectorAll('*')) { const fd = e.closest('details'); if (fd && !fd.open && !e.closest('summary')) continue; const q = e.getBoundingClientRect(); if (q.width && (q.bottom > r.bottom + 1 || q.right > r.right + 1)) { out.bad.push(`spills out of ${c.className}: ${e.tagName} "${e.textContent.trim().slice(0, 30)}"`); break; } }
  }
  const labs = [...d.querySelectorAll('.dm-lab')].map(x => x.getBoundingClientRect());
  for (let a = 0; a < labs.length; a++) for (let b = a + 1; b < labs.length; b++) {
    const A = labs[a], B = labs[b];
    if (A.left < B.right - 1 && B.left < A.right - 1 && A.top < B.bottom - 1 && B.top < A.bottom - 1) out.bad.push('timeline labels overlap');
  }
  const sl = document.querySelector('#slide');
  if (sl.scrollHeight - sl.clientHeight > 2) out.bad.push(`slide scrolls +${sl.scrollHeight - sl.clientHeight}`);
  return out;
}
"""

# the header boxes, column backgrounds and lifelines carry exactly the state PW.SeqFocus computes for this press
JS_FOCUS = """
() => {
  const st = PW.seq.state(); const grs = PW.seq.groups();
  const idxs = st.overview || st.cur < 0 ? [] : grs.find(g => g[g.length - 1] === st.cur) || [st.cur];
  const F = PW.SeqFocus.states(st.steps, st.snaps, idxs, st.cur, { overview: st.overview });
  const bad = [];
  for (const g of document.querySelectorAll('.diagram g.part')) {
    const id = [...g.classList].find(c => c.startsWith('p-')).slice(2);
    const want = (F.parts[id] || { state: 'idle' }).state;
    if (g.dataset.state !== want) bad.push(`head ${id}: ${g.dataset.state} != ${want}`);
    const col = document.querySelector(`.seq-body rect.colbg[data-part='${id}']`);
    if (!col || !col.classList.contains(`st-${want}`)) bad.push(`column ${id}`);
    const life = document.querySelector(`.seq-body line.life[data-part='${id}']`);
    if (!life || !life.classList.contains(`st-${want}`)) bad.push(`lifeline ${id}`);
  }
  const bars = [...document.querySelectorAll('.seq-body rect.act-now')].map(r => r.dataset.req);
  const nowReqs = [...new Set(idxs.map(i => st.steps[i].req.id))];
  for (const r of nowReqs) if (!st.overview && !bars.includes(r)) bad.push(`no activation bar for ${r}`);
  for (const r of bars) if (!nowReqs.includes(r)) bad.push(`activation bar for ${r}, not acting now`);
  const states = Object.values(F.parts).map(p => p.state);
  return { bad, states };
}
"""


# computed colours (not class names): contrast of each header box against its title, and of fills against white
JS_CONTRAST = r"""
const rgb = (c) => (c.match(/[\d.]+/g) || []).map(Number);
const lum = (c) => { const [r, g, b] = rgb(c).slice(0, 3).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const clear = (f) => !f || f === 'none' || /rgba\(\d+, \d+, \d+, 0\)/.test(f);
const vsWhite = (f) => (clear(f) ? 1 : ratio(f, 'rgb(255, 255, 255)'));
"""
JS_LOOK = "() => {" + JS_CONTRAST + r"""
  const out = { parts: [], cols: [], bars: [] };
  for (const g of document.querySelectorAll('.diagram g.part')) {
    const id = [...g.classList].find(c => c.startsWith('p-')).slice(2);
    const box = getComputedStyle(g.querySelector('.pbox')).fill, txt = getComputedStyle(g.querySelector('.ptitle')).fill;
    out.parts.push({ id, state: g.dataset.state, fault: g.dataset.fault || null, contrast: ratio(box, txt), strength: vsWhite(box) });
  }
  for (const r of document.querySelectorAll('.seq-body rect.colbg')) out.cols.push({ state: [...r.classList].find(c => c.startsWith('st-')).slice(3), fault: r.classList.contains('fault'), strength: vsWhite(getComputedStyle(r).fill) });
  for (const r of document.querySelectorAll('.seq-body rect.act-now')) out.bars.push(Number(getComputedStyle(r).fillOpacity));
  return out;
}"""
# one demo step: the acting caller card, timing only on timed steps, changed cards marked, navigation words
JS_DEMO_LOOK = "(id) => {" + JS_CONTRAST + r"""
  const m = PW.SeqDemos.model(id); const d = document.querySelector(`#slide .demo[data-demo='${id}']`);
  const fr = m.frames[Number(d.dataset.i)]; const bad = []; const tech = PW.seq.state().tech;
  const now = [...d.querySelectorAll('.dm-caller.now')];
  const who = now.map(c => c.dataset.who).sort().join(',');
  if (who !== fr.acting.slice().sort().join(',')) bad.push(`acting ${who} != ${fr.acting}`);
  for (const c of now) {
    const bg = getComputedStyle(c).backgroundColor, fg = getComputedStyle(c.querySelector('.dm-cst')).color;
    if (vsWhite(bg) < 1.25) bad.push(`acting card ${c.dataset.who} is not filled (${bg})`);
    if (ratio(bg, fg) < 4.5) bad.push(`acting card ${c.dataset.who} text contrast ${ratio(bg, fg).toFixed(2)}`);
  }
  for (const c of d.querySelectorAll('.dm-caller:not(.now)')) if (vsWhite(getComputedStyle(c).backgroundColor) > 1.6) bad.push(`not acting but strongly filled: ${c.dataset.who}`);
  const shown = (el) => !!el && el.getClientRects().length > 0;
  if (shown(d.querySelector('.dm-tl')) !== !!fr.timed) bad.push(`timeline shown ${shown(d.querySelector('.dm-tl'))}, timed ${fr.timed}`);
  const clock = /illustrative clock/.test((d.querySelector('.dm-right .dm-time') || {}).textContent || '');
  if (clock !== !!fr.timed) bad.push(`clock shown ${clock}, timed ${fr.timed}`);
  for (const b of d.querySelectorAll('.dm-cbits')) if (shown(b) && !fr.timed && !tech) bad.push('caller times shown on an untimed plain step');
  const tagged = [...d.querySelectorAll('.dm-card')].filter(c => c.querySelector('.dm-tag'));
  for (const c of tagged) if (!c.classList.contains('chg')) bad.push(`a changed card is not marked: ${c.querySelector('.dm-name').textContent}`);
  if (fr.changed && !d.querySelector('.dm-card.chg')) bad.push('a Redis change but no card marked');
  if (!fr.changed && !fr.chan.any && d.querySelector('.dm-card.chg, .dm-card.same')) bad.push('no Redis or channel change but cards marked');
  // Pub/Sub lane: filled (computed background) when this step subscribes, unsubscribes or publishes; the channel
  // concerned filled strongly with readable text and its tag; the others dimmed; the border stays dashed
  const ps = d.querySelector('.dm-pubsub');
  if (ps) {
    const ev = fr.chan; const cs = getComputedStyle(ps);
    if (ps.classList.contains('active') !== ev.any) bad.push(`Pub/Sub lane active ${ps.classList.contains('active')}, step activity ${ev.any}`);
    if (cs.borderTopStyle !== 'dashed') bad.push(`Pub/Sub border ${cs.borderTopStyle}, not dashed`);
    const want = new Set([...ev.sub.map(x => x[0]), ...ev.unsub.map(x => x[0]), ...(ev.pub ? [ev.pub.channel] : [])]);
    const chips = [...ps.querySelectorAll('.dm-chan')];
    for (const c of chips) {
      const ch = c.dataset.chan; const on = want.has(ch);
      const pre = getComputedStyle(c, '::before').content;
      if (pre !== 'none' && pre !== 'normal') bad.push(`channel chip shows stray content ${pre}`);
      if (c.classList.contains('ch-on') !== on) bad.push(`channel ${ch.slice(-14)} marked ${c.classList.contains('ch-on')}, involved ${on}`);
      const bg = getComputedStyle(c).backgroundColor, fg = getComputedStyle(c.querySelector('.dm-cname')).color;
      if (on && vsWhite(bg) < 1.25) bad.push(`involved channel not filled (${bg})`);
      if (on && ratio(bg, fg) < 4.5) bad.push(`involved channel text contrast ${ratio(bg, fg).toFixed(2)}`);
      if (!on && ev.any && Number(getComputedStyle(c).opacity) >= 1) bad.push(`inactive channel ${ch.slice(-14)} not dimmed`);
      const tags = c.querySelector('.dm-cname').textContent;
      if (ev.sub.some(x => x[0] === ch) && !/SUBSCRIBE/.test(tags)) bad.push('SUBSCRIBE not named');
      if (ev.unsub.some(x => x[0] === ch) && !/UNSUBSCRIBE/.test(tags)) bad.push('UNSUBSCRIBE not named');
      if (ev.pub && ev.pub.channel === ch && !/PUBLISH/.test(tags)) bad.push('PUBLISH not named');
    }
    // every channel that gains or loses a listener is drawn; a message's receivers are marked on its channel
    for (const [ch] of [...ev.sub, ...ev.unsub]) if (!chips.some(c => c.dataset.chan === ch)) bad.push(`channel ${ch.slice(-14)} missing`);
    if (ev.pub && ev.pub.receivers.length) {
      const c = chips.find(x => x.dataset.chan === ev.pub.channel);
      const n = c ? c.querySelectorAll('.dm-rcv').length : 0;
      if (n !== ev.pub.receivers.length) bad.push(`receivers marked ${n}, sent to ${ev.pub.receivers.length}`);
    }
    if (ev.any && vsWhite(cs.backgroundColor) < 1.25) bad.push(`active Pub/Sub lane background too faint (${cs.backgroundColor})`);
    if (!ev.any && fr.changed && Number(cs.opacity) > 0.7) bad.push('inactive Pub/Sub lane not dimmed');
  }
  if (!/Demo step \d+ of \d+/.test(d.querySelector('.dm-nav').textContent)) bad.push('demo step counter');
  if (document.querySelector('#next').textContent.trim() !== 'Next slide ▶') bad.push(`footer says "${document.querySelector('#next').textContent}"`);
  return { tag: fr.tag, bad };
}"""


def v2_suite(run, browser, target, url, screenshots):
    T = lambda name, fn: run.check(target, name, fn)  # noqa: E731
    ctx, page, errors, external = base.open_page(browser, url)

    def presses(sid, tech=False):
        page.evaluate(f"PW.seq.setTech({str(tech).lower()}); PW.seq.load('{sid}')")
        return page.evaluate('PW.seq.shownCount()')

    def widgets_present():
        need = {'stale': ['cache', 'reload', 'memA'], 'busy': ['reload', 'memA'], 'instances': ['reload'],
                'success': ['lock15', 'permits'], 'fifo': ['lock15', 'permits'], 'parallel': ['lock15', 'lock16'],
                'locktimeout': ['lock15'], 'permits': ['permits'], 'lost': ['reload']}
        bad = []
        for sid, ids in need.items():
            seen = set()
            for _ in range(presses(sid)):
                page.evaluate('PW.seq.next()')
                seen |= set(page.evaluate("[...document.querySelectorAll('#pbody .item')].filter(i => i.querySelector('.vz')).map(i => i.dataset.id)"))
            bad += [f'{sid}: no widget in {i}' for i in ids if i not in seen]
        assert not bad, bad
        return f'{len(need)} scenarios: cache age, refresh lock, local copy, space lock, permits widgets present'
    T('v2: widgets present (cache, refresh lock, local copy, space lock, permits)', widgets_present)

    def lock_sync():
        out = []
        for sid, sp in (('fifo', 15), ('same', 15), ('locktimeout', 15)):
            n = presses(sid)
            fwd = []
            for i in range(n):
                page.evaluate('PW.seq.next()')
                r = page.evaluate(JS_LOCK_SYNC, sp)
                if r['dom'] is not None:
                    assert r['model'] == r['dom'] or (r['model']['holder'] is None and not r['model']['queue']), (sid, i + 1, r)
                fwd.append(r)
            for i in range(n - 2, -1, -1):
                page.evaluate('PW.seq.prev()')
                assert page.evaluate(JS_LOCK_SYNC, sp) == fwd[i], (sid, 'previous', i + 1)
            page.click('#reset')
            assert page.evaluate('PW.seq.pos()') == 0
            r = page.evaluate(JS_LOCK_SYNC, sp)
            assert r['dom'] is None or r['dom'] == r['model'] or not r['model']['queue'], r
            out.append(f'{sid} {n}')
        # autoplay ends on the final state with the lock widget matching the model
        page.evaluate("PW.seq.load('fifo'); PW.seq.state().speed = 40")
        page.click('#play')
        page.wait_for_function('PW.seq.pos() === PW.seq.shownCount()', timeout=20000)
        page.wait_for_function("document.querySelector('#play').textContent === 'Autoplay'", timeout=5000)
        page.evaluate('PW.seq.state().speed = 1')
        r = page.evaluate(JS_LOCK_SYNC, 15)
        assert r['model'] == {'holder': None, 'queue': []}, r
        return 'holder + FIFO line equal the model at every press, forward and back; Reset; Autoplay end: ' + ', '.join(out)
    T('v2: lock widget follows Next / Previous / Reset / Autoplay', lock_sync)

    def notifications():
        n = presses('fifo')
        sent, future = [], 0
        for _ in range(n):
            page.evaluate('PW.seq.next()')
            sent += page.evaluate("[...document.querySelectorAll('#pbody .vz-evs li.pub')].map(li => li.querySelector('.pl').textContent)")
        page.evaluate("PW.seq.setTech(true); PW.seq.load('fifo')")
        for _ in range(page.evaluate('PW.seq.shownCount()')):
            page.evaluate('PW.seq.next()')
            txt = page.evaluate("document.querySelector('#pbody').innerText")
            future += 'next unlock would PUBLISH 0 to redisson_lock__channel:' in txt
            for li in page.evaluate("[...document.querySelectorAll('#pbody .vz-evs li.pub')].map(li => li.innerText)"):
                assert 'PUBLISH redisson_lock__channel:{parking:lock:' in li and 'message "0"' in li, li
        page.evaluate('PW.seq.setTech(false)')
        assert [s.split(':')[0] for s in sent] == ['Bob unlocks', 'Alice unlocks'], sent
        assert future > 0
        return f'2 messages actually sent (Bob → Alice, Alice → Carol); the future channel labelled separately on {future} steps'
    T('v2: a sent notification is distinct from the channel of the next one', notifications)

    def busy_local_copy():
        n = presses('busy')
        evs = []
        for _ in range(n):
            page.evaluate('PW.seq.next()')
            evs += page.evaluate("""[...document.querySelectorAll('#pbody .item[data-id="memA"] .vz-evs li .pl')].map(x => x.textContent)""")
        assert len(evs) == 3, evs
        assert evs[0].startswith('No copy on this server: PostgreSQL queried'), evs[0]
        assert evs[1].startswith("Reused this server's copy (400 ms old"), evs[1]
        assert 'over 1 s' in evs[2] and 'queried again' in evs[2], evs[2]
        q = page.evaluate("""document.querySelector('#pbody .item[data-id="memA"] .vz-cap:last-of-type') && [...document.querySelectorAll('#pbody .item[data-id="memA"] .vz-cap')].map(x => x.textContent).join(' | ')""")
        assert 'so far: 2' in q, q
        return ' / '.join(evs) + f'  ({q.split("|")[-1].strip()})'
    T('v2: busy shows query, reuse at 400 ms, query again after 1 s', busy_local_copy)

    def repair_reload_lock():
        n = presses('lost')
        seen = []
        for _ in range(n):
            page.evaluate('PW.seq.next()')
            r = page.evaluate("""() => { const it = document.querySelector('#pbody .item[data-id="reload"]'); return it ? [it.querySelector('.vz-row .vz-who b')?.textContent || 'free', [...it.querySelectorAll('.vz-evs .pl')].map(x => x.textContent).join(' ')] : null; }""")
            if r:
                seen.append(r)
        assert any(r[0] == 'Alice' for r in seen), seen
        assert any('tried once and got it' in r[1] for r in seen) and any('released it' in r[1] for r in seen), seen
        allt = []
        page.evaluate("PW.seq.load('lost')")
        for _ in range(n):
            page.evaluate('PW.seq.next()')
            allt += page.evaluate("[...document.querySelectorAll('#pbody .vz-evs .pl')].map(x => x.textContent)")
        assert any('PostgreSQL refused a second row for space 33' in t for t in allt), allt
        return f'refresh lock shown in 3B on {len(seen)} presses (Alice holds it during the repair); double booking refused by PostgreSQL'
    T('v2: 3B "Cache write lost" shows the PostgreSQL refusal and the refresh lock during repair', repair_reload_lock)

    def layers():
        leaks, missing = [], set()
        tech_words = {'Redisson client', 'Thread', 'Permit id', 'Instance', 'redisson_lock_queue', 'redisson_lock_timeout', 'STRING', 'ZSET', 'LIST', 'HASH', 'cleanup time'}
        found = set()
        for sid in ('busy', 'fifo', 'permits', 'lost', 'locktimeout'):
            for tech in (False, True):
                for _ in range(presses(sid, tech)):
                    page.evaluate('PW.seq.next()')
                    txt = page.evaluate("document.querySelector('#pbody').innerText")
                    if not tech:
                        for wd in ('parking:', 'redisson_', 'PTTL', 'tryLock(', 'ZSET', 'HASH'):
                            if wd in txt:
                                leaks.append(f'{sid}: {wd}')
                    else:
                        found |= {wd for wd in tech_words if wd in txt}
        page.evaluate('PW.seq.setTech(false)')
        missing = tech_words - found
        assert not leaks, sorted(set(leaks))[:8]
        assert not missing, missing
        legend = page.evaluate("PW.seq.setTech(true); PW.seq.load('fifo'); PW.seq.next(); [...document.querySelectorAll('.vz-ids th')].map(x => x.textContent)")
        page.evaluate('PW.seq.setTech(false)')
        assert legend == ['User', 'Instance', 'Redisson client', 'Thread', 'Permit id'], legend
        return 'plain: no keys or commands; technical: keys, structure types, identity table (user / instance / client / thread / permit id)'
    T('v2: plain layer stays simple; technical layer shows keys, structures and identities', layers)

    for target_name, (wd, ht) in (('1920x1080', (1920, 1080)), ('1366x768', (1366, 768))):
        def overflow(size=(wd, ht)):
            c2, p2, e2, x2 = base.open_page(browser, url, size)
            bad, worst = [], {False: 0, True: 0}
            n = 0
            for tech in (False, True):
                p2.evaluate(f'PW.seq.setTech({str(tech).lower()})')
                for sid in p2.evaluate('PW.SeqScenarios.map(s => s.id)'):
                    p2.evaluate(f"PW.seq.load('{sid}')")
                    for i in range(p2.evaluate('PW.seq.shownCount()') + 1):
                        r = p2.evaluate(JS_PANEL)
                        n += 1
                        bad += [f"{sid}/{'tech' if tech else 'plain'}/{i}: {b}" for b in r['bad']]
                        worst[tech] = max(worst[tech], r['ratio'])
                        p2.evaluate('PW.seq.next()')
            c2.close()
            assert not bad, sorted(set(bad))[:10]
            assert not e2 and not x2, (e2, x2)
            assert worst[True] <= 2.0, f'technical panel too tall: {worst[True]:.2f} screens'
            return f"{n} panel states, no sideways overflow; tallest panel: plain {worst[False]:.2f}, technical {worst[True]:.2f} screens"
        T(f'v2: panel has no sideways overflow at {target_name} (both modes, every step)', overflow)

    def height_vs_original():
        # plain mode is the presentation mode: its panel should not grow much against the original page
        def heights(u):
            c2, p2, _, _ = base.open_page(browser, u)
            out = {}
            for sid in ('stale', 'busy', 'instances', 'success', 'same', 'fifo', 'locktimeout', 'permits', 'lost'):
                p2.evaluate(f"PW.seq.setTech(false); PW.seq.load('{sid}')")
                hs = []
                for _ in range(p2.evaluate('PW.seq.shownCount()')):
                    p2.evaluate('PW.seq.next()')
                    hs.append(p2.evaluate("document.querySelector('#pbody').scrollHeight / document.querySelector('#pbody').clientHeight"))
                out[sid] = max(hs)
            c2.close()
            return out
        a, b = heights(ORIGINAL), heights(url)
        worse = {k: (a[k], b[k]) for k in a if b[k] > a[k] * 1.25 and b[k] > 1.05}
        assert not worse, worse
        return 'tallest plain panel, original → v2: ' + ', '.join(f'{k} {a[k]:.2f}→{b[k]:.2f}' for k in a)
    T('v2: plain-mode panel height stays close to the original page', height_vs_original)


    # ------------------------------------------------------------------ chapter 2 demos
    DEMOS = ['demo-cache', 'demo-fair', 'demo-reload', 'demo-permits']

    def demo_controls():
        out = []
        for id_ in DEMOS:
            assert page.evaluate(JS_TO_SLIDE, id_) == id_
            n = page.evaluate("(id) => PW.SeqDemos.model(id).frames.length", id_)
            sel = f"#slide .demo[data-demo='{id_}']"
            assert page.evaluate(JS_DEMO_I, id_) == 0, 'a demo opens at its first step'
            assert page.is_disabled(f"{sel} button[data-act='prev']")
            page.click(f"{sel} button[data-act='next']"); assert page.evaluate(JS_DEMO_I, id_) == 1
            page.click(f"{sel} button[data-act='next']"); assert page.evaluate(JS_DEMO_I, id_) == 2
            page.click(f"{sel} button[data-act='prev']"); assert page.evaluate(JS_DEMO_I, id_) == 1
            page.keyboard.press('ArrowRight'); assert page.evaluate(JS_DEMO_I, id_) == 2, '→ steps the demo'
            page.keyboard.press('ArrowLeft'); assert page.evaluate(JS_DEMO_I, id_) == 1, '← steps the demo back'
            page.keyboard.press('t'); assert page.evaluate(JS_DEMO_I, id_) == 1, 'T keeps the step'
            page.keyboard.press('t')
            page.click(f"{sel} button[data-act='reset']"); assert page.evaluate(JS_DEMO_I, id_) == 0
            # the example tabs jump to the first step of their example
            tracks = page.evaluate(f"[...document.querySelectorAll(\"{sel} button[data-track]\")].map(b => b.dataset.track)")
            for tr in tracks:
                page.click(f"{sel} button[data-track='{tr}']")
                first = page.evaluate("([id, tr]) => PW.SeqDemos.model(id).frames.findIndex(f => f.track === tr)", [id_, tr])
                assert page.evaluate(JS_DEMO_I, id_) == first, (id_, tr)
            # the footer moves slides whatever the demo step is, and leaves the demo alone
            page.evaluate("([id, i]) => PW.SeqDemos.go(id, i)", [id_, 3])
            page.click('#next')
            nxt = page.evaluate(JS_SLIDE)
            assert nxt != id_, 'footer Next changes the slide'
            page.click('#prev')
            assert page.evaluate(JS_SLIDE) == id_
            assert page.evaluate(JS_DEMO_I, id_) == n - 1, 'coming back from the next slide shows the last step'
            # at the last step → goes to the next slide; ← at the first step goes to the previous slide
            page.keyboard.press('ArrowRight')
            assert page.evaluate(JS_SLIDE) == nxt, '→ at the end moves on'
            page.keyboard.press('ArrowLeft')
            assert page.evaluate(JS_SLIDE) == id_ and page.evaluate(JS_DEMO_I, id_) == n - 1
            page.click(f"{sel} button[data-act='reset']")
            prev_id = page.evaluate("(id) => { const d = PW.seq.state().deck; return d.slides[d.slides.findIndex(s => s.id === id) - 1].id; }", id_)
            page.keyboard.press('ArrowLeft')
            assert page.evaluate(JS_SLIDE) == prev_id, '← at the first step goes back a slide'
            page.keyboard.press('ArrowRight')
            assert page.evaluate(JS_SLIDE) == id_ and page.evaluate(JS_DEMO_I, id_) == 0, 'arriving forward starts at step 1'
            # Play steps on its own and can be paused
            page.evaluate("PW.seq.state().speed = 40")
            page.click(f"{sel} button[data-act='play']")
            page.wait_for_function(f"(() => Number(document.querySelector(\"{sel}\").dataset.i) >= 2)()", timeout=5000)
            page.click(f"{sel} button[data-act='play']")
            i1 = page.evaluate(JS_DEMO_I, id_)
            page.wait_for_timeout(300)
            assert page.evaluate(JS_DEMO_I, id_) == i1, 'Pause stops'
            page.evaluate("PW.seq.state().speed = 1")
            out.append(f'{id_} {n} steps')
        return '; '.join(out) + ': buttons, ←/→, T, Reset, example tabs, Play/Pause, footer independent, ends hand over to the slides'
    T('v2 demos: own Previous / Next / Reset / Play, arrow keys step first, footer moves slides', demo_controls)

    for size_name, size in (('1920x1080', (1920, 1080)), ('1366x768', (1366, 768))):
        def demo_dom(size=size):
            c2, p2, e2, x2 = base.open_page(browser, url, size)
            bad, n = [], 0
            for tech in (False, True):
                p2.evaluate(f'PW.seq.setTech({str(tech).lower()})')
                for id_ in DEMOS:
                    p2.evaluate(JS_TO_SLIDE, id_)
                    frames = p2.evaluate("(id) => PW.SeqDemos.model(id).frames.length", id_)
                    for i in range(frames):
                        p2.evaluate("([id, i]) => PW.SeqDemos.go(id, i)", [id_, i])
                        r = p2.evaluate(JS_DEMO_DOM, id_)
                        n += 1
                        where = f"{'tech' if tech else 'plain'} {id_} {i + 1} {r['tag']}"
                        if 'z' in r:
                            z = r['z']
                            if id_ == 'demo-permits':
                                ok = all(v in z['want'] for v in z['dom'])
                            else:
                                ok = z['dom'] == z['want']
                            if not ok:
                                bad.append(f"{where}: ZSET {z['dom']} != {z['want']}")
                        if 'count' in r and r['count']['dom'] != r['count']['want']:
                            bad.append(f"{where}: counter {r['count']}")
                        if r['msg']['dom'] != r['msg']['want']:
                            bad.append(f"{where}: message shown {r['msg']['dom']}, sent {r['msg']['want']}")
                        bad += [f'{where}: {b}' for b in r['bad']]
            c2.close()
            assert not bad, bad[:10]
            assert not e2 and not x2, (e2[:3], x2[:3])
            return f'{n} demo steps (both modes): ZSET values, permit counter and Pub/Sub message equal the model; nothing clipped, no slide scroll, no label overlap'
        T(f'v2 demos: page equals the model, no clipping, at {size_name}', demo_dom)

    def focus_classes():
        out = []
        for sid in ('fifo', 'same', 'busy', 'instances', 'locktimeout', 'lost', 'parallel', 'permits'):
            for tech in (False, True):
                n = presses(sid, tech)
                for i in range(n):
                    page.evaluate('PW.seq.next()')
                    r = page.evaluate(JS_FOCUS)
                    assert not r['bad'], (sid, tech, i + 1, r['bad'][:4])
            out.append(sid)
        page.evaluate('PW.seq.setTech(false)')
        return 'header box, column background, lifeline and activation bars equal PW.SeqFocus on every press (both modes): ' + ', '.join(out)
    T('v2 focus: highlighted participants follow the model on every press', focus_classes)


    def strong_highlight():
        seen = {'active': 0, 'fault-involved': 0, 'waiting': 0, 'notified': 0}
        for sid in ('fifo', 'same', 'permits', 'redisdown3a', 'redisdown', 'oom', 'diskfull', 'busy'):
            for tech in (False, True):
                for i in range(presses(sid, tech)):
                    page.evaluate('PW.seq.next()')
                    r = page.evaluate(JS_LOOK)
                    where = f"{sid} {'tech' if tech else 'plain'} {i + 1}"
                    for p in r['parts']:
                        assert p['contrast'] >= 4.5, (where, p)
                        if p['state'] == 'active':
                            assert p['strength'] >= 4.5, (where, 'acting box is not strongly filled', p)
                            seen['active'] += 1
                        if p['fault']:
                            assert p['strength'] >= 4.5, (where, 'fault not strongly shown', p)
                            if p['state'] in ('involved', 'active'):
                                seen['fault-involved'] += 1
                        if p['state'] in ('waiting', 'notified'):
                            assert p['strength'] >= 1.25, (where, p)
                            seen[p['state']] += 1
                    cols = {c['state']: c['strength'] for c in r['cols'] if not c['fault']}
                    if 'active' in cols:
                        assert cols['active'] >= 1.25, (where, 'acting column too faint', cols)
                        if 'involved' in cols:
                            assert cols['active'] > cols['involved'] > 1.05, (where, cols)
                    for c in r['cols']:
                        if c['fault']:
                            assert c['strength'] >= 1.2, (where, 'fault column', c)
                    assert all(b == 1 for b in r['bars']), (where, 'activation bar not solid', r['bars'])
        page.evaluate('PW.seq.setTech(false)')
        assert all(seen.values()), seen
        return ('computed colours: acting box contrast ≥ 4.5 with white text on every press, faults stay deep coral while involved '
                f"({seen['fault-involved']} presses), waiting/notified filled, acting column strongest, solid activation bars")
    T('v2 focus: strong highlighting measured from computed colours (both modes)', strong_highlight)

    def completed_chips():
        # a board request that got its 200 is shown as finished on its browser, not as still working
        n = presses('busy')
        page.evaluate('PW.seq.reset()')
        seen = []
        for _ in range(n):
            page.evaluate('PW.seq.next()')
            # per user: every request started so far has its 200 -> the browser must show it, not "request sent"
            r = page.evaluate("""() => { const st = PW.seq.state(); const started = {}, answered = {};
              st.steps.forEach((s, i) => { if (i > st.cur) return; (started[s.req.user] = started[s.req.user] || new Set()).add(s.req.id);
                if (s.ph === 'answer' && /^200/.test(s.http || '')) (answered[s.req.user] = answered[s.req.user] || new Set()).add(s.req.id); });
              return Object.keys(answered).filter(u => [...started[u]].every(id => answered[u].has(id)))
                .map(u => [u, document.querySelector(`.seq-head g.pstat[data-part='b${u}']`)?.textContent || '']); }""")
            for u, txt in r:
                seen.append(txt)
                assert '✓ 200' in txt and 'request sent' not in txt, (u, txt)
        assert any('✓ 200' in t for t in seen), seen
        return 'busy: every browser whose board answer (200, in step.http) arrived shows ✓ 200, never "request sent" alone'
    T('v2 focus: answered requests are shown finished (3A answers carry their status in step.http)', completed_chips)

    def car_check_hidden():
        # what is actually drawn: rows, arrows between the server and PostgreSQL, labels, the PostgreSQL header,
        # column and activation, read from the rendered SVG at the current position
        JS_CC = r"""() => {
          const st = PW.seq.state();
          const sel = st.steps.findIndex(s => (s.sql || []).some(q => /VehicleDayStatus/.test(q)) && (s.moves || []).some(m => m.to === 'pg'));
          const req = st.steps[sel].req.id; const mine = st.steps.map((s, i) => s.req.id === req ? i : -1).filter(i => i >= 0);
          const k = mine.indexOf(sel); const [dec, ver, ans] = [mine[k - 1], mine[k + 1], mine[k + 2]];
          const vis = st.steps.map((s, i) => (st.tech || s.tier !== 'tech') ? i : -1).filter(i => i >= 0);
          const rowOf = (i) => vis.indexOf(i);
          const rows = [...document.querySelectorAll('.seq-body g.row')];
          const xs = {}; for (const g of document.querySelectorAll('.diagram g.part')) { const id = [...g.classList].find(c => c.startsWith('p-')).slice(2); const b = g.querySelector('.pbox'); xs[id] = +b.getAttribute('x') + +b.getAttribute('width') / 2; }
          const near = (a, b) => Math.abs(a - b) < 14; const inst = st.steps[sel].req.inst;
          // rows from the decision to the 409 answer (both always visible)
          const span = rows.filter(r => { const i = +r.dataset.i; return i >= rowOf(dec) && i <= rowOf(ans); });
          const pgArrows = span.flatMap(r => [...r.querySelectorAll('line.arrow')]).filter(l => { const a = +l.getAttribute('x1'), b = +l.getAttribute('x2');
            return (near(a, xs[inst]) && near(b, xs.pg)) || (near(b, xs[inst]) && near(a, xs.pg)); }).length;
          const pgAct = span.flatMap(r => [...r.querySelectorAll('rect.act.tgt')]).filter(r => near(+r.getAttribute('x') + 8, xs.pg)).length;
          const labels = [...document.querySelectorAll('.seq-body .lbl')].map(t => t.getAttribute('data-full') || t.textContent);
          const words = labels.filter(t => /reservation status|no reservation|This car has no reservation|VehicleDayStatus/.test(t));
          const pg = document.querySelector('.diagram g.part.p-pg'); const col = document.querySelector(".seq-body rect.colbg[data-part='pg']");
          return { cur: st.cur, sel, dec, ver, ans, tech: st.tech, rows: rows.length, vis: vis.length, selRow: rowOf(sel), verRow: rowOf(ver), decRow: rowOf(dec), ansRow: rowOf(ans),
                   pgArrows, pgAct, words, pgState: pg.dataset.state, pgCol: col ? [...col.classList].join(' ') : '',
                   title: document.querySelector('#title').textContent, note: document.querySelector('#note').textContent,
                   calls: document.querySelector('#pbody .calls')?.innerText || '' };
        }"""
        agreed_note = ('Redis confirms the space is taken. PostgreSQL checks whether the vehicle already has another reservation '
                       'to determine the correct business error.')
        out = []
        for sid, sp in (('same', 15), ('fifo', 15), ('taken', 22)):
            agreed = f'Space {sp} is already taken. No booking transaction needed.'
            # 1) Technical OFF: every press and the Overview: the SELECT and its verdict have no row, arrow or label
            n = presses(sid, False)
            seen_dec = seen_ans = False
            for i in range(n + 1):
                r = page.evaluate(JS_CC)
                where = (sid, 'plain press', i)
                assert r['rows'] == r['vis'] and r['selRow'] == -1 and r['verRow'] == -1, (where, r)
                assert not r['words'], (where, r['words'])
                assert r['cur'] not in (r['sel'], r['ver']), (where, 'a hidden step is the current position')
                if r['cur'] >= r['dec']:
                    assert r['pgArrows'] == 0 and r['pgAct'] == 0, (where, 'server ↔ PostgreSQL arrow or activation', r)
                    assert r['ansRow'] == r['decRow'] + 1, (where, 'a gap between the decision and the 409', r['decRow'], r['ansRow'])
                if r['cur'] == r['dec']:
                    seen_dec = True
                    assert r['title'] == agreed and r['note'] == agreed_note, (where, r['title'], r['note'])
                if r['cur'] in (r['dec'], r['ans']):
                    seen_ans = seen_ans or r['cur'] == r['ans']
                    assert r['pgState'] not in ('active', 'involved') and 'st-active' not in r['pgCol'] and 'st-involved' not in r['pgCol'], (where, r['pgState'], r['pgCol'])
                if i < n:
                    page.evaluate('PW.seq.next()')
            assert seen_dec and seen_ans, (sid, seen_dec, seen_ans)
            page.evaluate('PW.seq.setOverview(true)')
            r = page.evaluate(JS_CC)
            assert r['rows'] == r['vis'] and r['selRow'] == -1 and not r['words'] and r['pgArrows'] == 0 and r['pgAct'] == 0, (sid, 'plain overview', r)
            page.evaluate('PW.seq.setOverview(false)')
            # 2) Technical ON: the SELECT row with its arrow to PostgreSQL and reply, PostgreSQL involved, the SQL shown
            page.evaluate("""() => { PW.seq.setTech(true); PW.seq.reset(); const st = PW.seq.state();
              const sel = st.steps.findIndex(s => (s.sql || []).some(q => /VehicleDayStatus/.test(q)));
              while (PW.seq.state().cur < sel && PW.seq.next()); }""")
            t = page.evaluate(JS_CC)
            assert t['cur'] == t['sel'] and t['selRow'] >= 0 and t['rows'] == t['vis'], (sid, 'tech', t)
            assert t['pgArrows'] >= 2 and t['pgAct'] >= 1, (sid, 'tech: arrow + reply + activation', t)
            assert any('no reservation' in w for w in t['words']), (sid, t['words'])
            assert t['pgState'] == 'involved' and 'st-involved' in t['pgCol'], (sid, t['pgState'])
            assert t['title'] == "Check the vehicle's reservation status in PostgreSQL" and 'VehicleDayStatus' in t['calls'], (sid, t['title'], t['calls'][:120])
            page.evaluate('PW.seq.setOverview(true)')
            t2 = page.evaluate(JS_CC)
            assert t2['selRow'] >= 0 and t2['verRow'] >= 0 and t2['pgArrows'] >= 2, (sid, 'tech overview', t2)
            page.evaluate('PW.seq.setOverview(false)')
            # 3) mode switching: from the SELECT and from its verdict, Technical OFF lands on the decision press
            for target in ('sel', 'ver'):
                page.evaluate(f"""() => {{ PW.seq.setTech(true); PW.seq.reset(); const st = PW.seq.state();
                  const sel = st.steps.findIndex(s => (s.sql || []).some(q => /VehicleDayStatus/.test(q)));
                  const to = sel + ({1 if target == 'ver' else 0}); while (PW.seq.state().cur < to && PW.seq.next()); PW.seq.setTech(false); }}""")
                m = page.evaluate(JS_CC)
                assert m['cur'] == m['dec'] and m['selRow'] == -1 and not m['words'] and m['title'] == agreed, (sid, 'switch from', target, m)
            page.evaluate('PW.seq.setTech(true); PW.seq.next()')
            m = page.evaluate(JS_CC)
            assert m['cur'] == m['sel'] and m['selRow'] >= 0, (sid, 'back to technical: Next shows the SELECT', m)
            # 4) navigation: decision -> 409 -> back gives the same picture and panel; Reset; Autoplay never stops on a hidden step
            page.evaluate("""() => { PW.seq.setTech(false); PW.seq.reset(); const st = PW.seq.state();
              const sel = st.steps.findIndex(s => (s.sql || []).some(q => /VehicleDayStatus/.test(q)));
              while (PW.seq.state().cur < sel - 1 && PW.seq.next()); }""")
            snap = lambda: page.evaluate("() => [PW.seq.state().cur, document.querySelector('#title').textContent, document.querySelector('#note').textContent, document.querySelector('#dbody').innerHTML, document.querySelector('#pbody').innerHTML]")  # noqa: E731
            a = snap()
            page.evaluate('PW.seq.next()')
            b = page.evaluate(JS_CC)
            assert b['cur'] == b['ans'] and b['pgArrows'] == 0, (sid, 'next = the 409 answer', b)
            page.evaluate('PW.seq.prev()')
            assert snap() == a, (sid, 'Previous restores the decision press exactly')
            page.evaluate('PW.seq.reset()')
            assert page.evaluate('PW.seq.state().cur') == -1 and page.evaluate(JS_CC)['selRow'] == -1, (sid, 'reset')
            page.evaluate("""() => { window.__curs = []; window.__rows = []; PW.seq.state().speed = 20;
              window.__t = setInterval(() => { window.__curs.push(PW.seq.state().cur); window.__rows.push(document.querySelectorAll('.seq-body g.row').length); }, 20); PW.seq.play(); }""")
            page.wait_for_function('() => !PW.seq.state().playing', timeout=60000)
            ap = page.evaluate("""() => { clearInterval(window.__t); const st = PW.seq.state();
              const vis = st.steps.filter(s => s.tier !== 'tech').length; return { curs: [...new Set(window.__curs)], rows: [...new Set(window.__rows)], vis, end: st.cur }; }""")
            assert r['sel'] not in ap['curs'] and r['ver'] not in ap['curs'], (sid, 'autoplay stopped on a hidden step', ap['curs'])
            assert r['dec'] in ap['curs'] and ap['rows'] == [ap['vis']], (sid, 'autoplay', ap)
            out.append(f"{sid}: plain {n} presses, decision → 409 adjacent (rows {r['decRow']}→{r['decRow'] + 1}), technical SELECT at step {t['sel']}")
        page.evaluate('PW.seq.setTech(false)')
        return ('car check not drawn in Technical OFF (no row, server↔PostgreSQL arrow, label or PostgreSQL highlight; no gap; also Overview, '
                'mode switching, Previous, Reset, Autoplay); fully drawn in Technical ON: ' + '; '.join(out))
    T('v2: the read-only car check is invisible in Technical OFF and complete in Technical ON (rendered DOM)', car_check_hidden)

    def footer_words():
        page.evaluate("PW.seq.load('structures')")
        deck = (page.text_content('#prev').strip(), page.text_content('#next').strip())
        page.evaluate("PW.seq.load('fifo')")
        scn = (page.text_content('#prev').strip(), page.text_content('#next').strip())
        page.evaluate("PW.seq.load('keys')")
        back = page.text_content('#next').strip()
        assert deck == ('◀ Previous slide', 'Next slide ▶') and scn == ('◀ Previous', 'Next ▶') and back == 'Next slide ▶', (deck, scn, back)
        return 'chapters: "Previous slide / Next slide"; scenarios: "Previous / Next"; demo buttons: "◀ Step / Step ▶" in a framed "Demo step n of N" group'
    T('v2: slide navigation and demo-step navigation are named differently', footer_words)

    def demo_look():
        bad, n = [], 0
        for tech in (False, True):
            page.evaluate(f'PW.seq.setTech({str(tech).lower()})')
            for id_ in DEMOS:
                page.evaluate(JS_TO_SLIDE, id_)
                for i in range(page.evaluate("(id) => PW.SeqDemos.model(id).frames.length", id_)):
                    page.evaluate("([id, i]) => PW.SeqDemos.go(id, i)", [id_, i])
                    r = page.evaluate(JS_DEMO_LOOK, id_)
                    n += 1
                    bad += [f"{'tech' if tech else 'plain'} {id_} {i + 1} {r['tag']}: {b}" for b in r['bad']]
        page.evaluate('PW.seq.setTech(false)')
        assert not bad, bad[:10]
        return (f'{n} demo steps: acting caller filled (text contrast ≥ 4.5), clock and time axis only on timed steps, changed structures marked, '
                'others dimmed; Pub/Sub lane and the channel concerned filled on SUBSCRIBE / UNSUBSCRIBE / PUBLISH, receivers marked, dashed border kept')
    T('v2 demos: acting caller, timing only where needed, changed structures and Pub/Sub channels (computed styles)', demo_look)

    def pubsub_counts():
        # the lane follows the steps: count the steps the page highlights against the model's own listener changes
        r = page.evaluate("""() => { const out = {};
          for (const id of ['demo-fair', 'demo-reload', 'demo-permits']) { const m = PW.SeqDemos.model(id); let lit = 0, want = 0;
            for (const f of m.frames) { const b = f.before.subs || {}, a = f.after.subs || {};
              const moved = Object.keys({ ...a, ...b }).some(ch => JSON.stringify(a[ch] || []) !== JSON.stringify(b[ch] || []));
              if (moved || f.pub) want += 1; if (f.chan.any) lit += 1; }
            out[id] = [lit, want]; }
          return out; }""")
        assert all(a == b and b > 0 for a, b in r.values()), r
        return 'channel activity per demo (highlighted / SUBSCRIBE, UNSUBSCRIBE or PUBLISH steps): ' + ', '.join(f'{k[5:]} {a}/{b}' for k, (a, b) in r.items())
    T('v2 demos: Pub/Sub highlighting comes from the steps (fair lock, reload lock, permits)', pubsub_counts)

    if screenshots:
        def screens():
            plan = [
                ('v2-01-3a-stale', 'stale', 2), ('v2-02-3a-busy-1-query', 'busy', 4), ('v2-03-3a-busy-2-reuse', 'busy', 9),
                ('v2-04-3a-busy-3-query-again', 'busy', 14), ('v2-05-3a-instances', 'instances', 6),
                ('v2-06-3b-success-permit', 'success', 6), ('v2-07-3b-same-queue', 'same', 6), ('v2-08-3b-fifo-queue', 'fifo', 8),
                ('v2-09-3b-fifo-unlock-message', 'fifo', 15), ('v2-10-3b-fifo-woken', 'fifo', 16), ('v2-11-3b-locktimeout-wait', 'locktimeout', 3),
                ('v2-12-3b-locktimeout-left', 'locktimeout', 4), ('v2-13-3b-locktimeout-lease', 'locktimeout', 8),
                ('v2-14-3b-permits-none', 'permits', 'end'), ('v2-15-3b-lost-conflict', 'lost', 5), ('v2-16-3b-lost-repair', 'lost', 7),
            ]
            n = 0
            for size in base.SIZES:
                c3, p3, _, _ = base.open_page(browser, url, size)
                for tech in (False, True):
                    for name, sid, where in plan:
                        p3.evaluate(f"PW.seq.setTech({str(tech).lower()}); PW.seq.load('{sid}')")
                        if where == 'end':
                            p3.evaluate('PW.seq.toEnd()')
                        else:
                            # the same moment in both modes: the technical step that ends presentation press `where`
                            p3.evaluate(f"""(() => {{ PW.seq.setTech(false); for (let i = 0; i < {where}; i++) PW.seq.next();
                              const cur = PW.seq.state().cur; PW.seq.setTech({str(tech).lower()});
                              if ({str(tech).lower()}) {{ PW.seq.reset(); while (PW.seq.state().cur < cur && PW.seq.next()); }} }})()""")
                        base.shot(p3, f"{name}-{'tech' if tech else 'plain'}-{size[0]}x{size[1]}")
                        n += 1
                    # the read-only car check: plain = the "already taken" press (no check drawn); technical = the SELECT
                    for k, sid in enumerate(('same', 'fifo', 'taken')):
                        p3.evaluate(f"""(() => {{ PW.seq.setTech({str(tech).lower()}); PW.seq.load('{sid}'); const st = PW.seq.state();
                          const sel = st.steps.findIndex(s => (s.sql || []).some(q => /VehicleDayStatus/.test(q)));
                          const to = {str(tech).lower()} ? sel : sel - 1; while (PW.seq.state().cur < to && PW.seq.next()); }})()""")
                        base.shot(p3, f"v2-{17 + k}-3b-{sid}-car-check-{'tech' if tech else 'plain'}-{size[0]}x{size[1]}")
                        n += 1
                c3.close()
            for size in base.SIZES:
                c3, p3, _, _ = base.open_page(browser, url, size)
                for tech in (False, True):
                    mode = 'tech' if tech else 'plain'
                    p3.evaluate(f'PW.seq.setTech({str(tech).lower()})')
                    for id_ in DEMOS:
                        p3.evaluate(JS_TO_SLIDE, id_)
                        for i in range(p3.evaluate("(id) => PW.SeqDemos.model(id).frames.length", id_)):
                            p3.evaluate("([id, i]) => PW.SeqDemos.go(id, i)", [id_, i])
                            base.shot(p3, f"demo-{id_[5:]}-{i + 1:02d}-{mode}-{size[0]}x{size[1]}")
                            n += 1
                    for sid in p3.evaluate('PW.SeqScenarios.map(s => s.id)'):
                        p3.evaluate(f"PW.seq.load('{sid}')")
                        k = p3.evaluate('PW.seq.shownCount()')
                        for where, label in ((max(1, k // 2), 'mid'), (k, 'end')):
                            p3.evaluate(f"PW.seq.reset(); for (let i = 0; i < {where}; i++) PW.seq.next()")
                            base.shot(p3, f"scn-{sid}-{label}-{mode}-{size[0]}x{size[1]}")
                            n += 1
                c3.close()
            return f'{n} screenshots in test-output/sequence-v2/screens'
        T('v2: review screenshots (both modes, both sizes)', screens)

    def clean():
        assert not errors, errors[:5]
        assert not external, external[:5]
        return '0 console errors, 0 network requests'
    T('v2: no console errors, no network requests', clean)
    ctx.close()


def main():
    sys.stdout.reconfigure(encoding='utf-8')
    run = base.Run()
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        for target, url in TARGETS.items():
            print(f'[{target}] {url}')
            base.suite(run, browser, target, url, screenshots=False)
            v2_suite(run, browser, target, url, screenshots=(target == 'v2-source'))
        browser.close()
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / 'results.json').write_text(json.dumps(run.results, indent=2), encoding='utf8')
    passed = sum(r['ok'] for r in run.results)
    lines = ['# Sequence page v2: browser test results', '', f'{passed} of {len(run.results)} checks passed '
             f'(Chromium headless, file://, network blocked). Generated {time.strftime("%Y-%m-%d %H:%M")}.', '',
             '| Target | Check | Result | Detail |', '|---|---|---|---|']
    for r in run.results:
        lines.append(f"| {r['target']} | {r['test']} | {'pass' if r['ok'] else '**FAIL**'} | {str(r['detail']).replace('|', '/')} |")
    (OUT / 'report.md').write_text('\n'.join(lines) + '\n', encoding='utf8')
    print(f'\n{passed}/{len(run.results)} passed')
    sys.exit(0 if passed == len(run.results) else 1)


if __name__ == '__main__':
    main()

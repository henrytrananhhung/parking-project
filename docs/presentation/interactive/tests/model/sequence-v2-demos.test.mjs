// Model tests for the v2 Redis demos (v2-redis.js, v2-demos.js) and the participant highlighting (v2-focus.js).
// Oracles: the Redisson 4.8.0 Lua scripts (RedissonFairLock, RedissonLock, RedissonPermitExpirableSemaphore), the
// backend rules (application.yaml, deploy-cloud-run.ps1, ReservationStateCache) and the shared simulation's own
// snapshots - never the page texts.
// Run: node --test tests/model/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const html = readFileSync(path.join(root, 'sequence-v2.html'), 'utf8');
// the same files, in the same order, as sequence-v2.html (minus app.js, which needs a page)
const FILES = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map((m) => m[1]).filter((f) => f !== 'js/seq/app.js');

function load(files) {
  const ctx = { structuredClone, console };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  for (const f of files) vm.runInContext(readFileSync(path.join(root, f), 'utf8'), ctx, { filename: f });
  return ctx.PW;
}
const PW = load(FILES);
// objects made inside the vm context have other prototypes: compare their JSON form
const plain = (x) => (x === undefined ? x : JSON.parse(JSON.stringify(x)));
const same = (a, b, msg) => assert.deepEqual(plain(a), plain(b), msg);
const R = PW.RedisV2;
const WAIT = PW.C.lockWaitMs;
const LEASE = PW.C.lockLeaseMs;
const NAME = 'parking:lock:2026-12-04:15';
const N = R.fairNames(NAME);

test('the page loads the three new v2 files, in an order where each finds what it extends', () => {
  const at = (f) => FILES.indexOf(f);
  for (const f of ['js/seq/v2-redis.js', 'js/seq/v2-demos.js', 'js/seq/v2-focus.js']) assert.ok(at(f) > 0, `${f} is loaded`);
  assert.ok(at('js/seq/chapters.js') < at('js/seq/v2-demos.js'), 'demos extend the chapters');
  assert.ok(at('js/seq/v2-redis.js') < at('js/seq/v2-demos.js'));
  assert.ok(at('js/seq/diagram.js') < at('js/seq/v2-focus.js'), 'focus wraps the diagram renderer');
  const orig = readFileSync(path.join(root, 'sequence.html'), 'utf8');
  assert.ok(!/v2-/.test(orig), 'the original page loads no v2 file');
});

test('GCP values the demos are built on: wait 10 s, lease 20 s, 10 permits, permit wait 3 s and lease 15 s', () => {
  assert.equal(WAIT, 10000);
  assert.equal(LEASE, 20000);
  assert.equal(PW.C.permits.gcp, 10);
  assert.equal(PW.C.permitWaitMs, 3000);
  assert.equal(PW.C.permitLeaseMs, 15000);
  assert.equal(PW.C.reloadLeaseMs, 10000);
  assert.equal(R.LATCH_MS, (500 + 100) * 3, 'unlock latch PX = (timeout + retryDelay) × retryAttempts');
});

test('fair lock: score = PTTL + wait + now for the first waiter, previous score + wait for the next', () => {
  const S = R.create(0);
  assert.equal(R.fairTryLock(S, NAME, 'bob', WAIT, LEASE).kind, 'acquired');
  S.t = 1000;
  const a = R.fairTryLock(S, NAME, 'alice', WAIT, LEASE);
  assert.equal(a.kind, 'queued');
  assert.equal(a.ret, LEASE - 1000, 'ttl = PTTL of the lock');
  assert.equal(a.score, (LEASE - 1000) + WAIT + 1000);
  S.t = 5000;
  const c = R.fairTryLock(S, NAME, 'carol', WAIT, LEASE);
  assert.equal(c.ret, a.score - 5000, 'ttl = score of the last waiter − now');
  assert.equal(c.score, a.score + WAIT);
  same(R.get(S, N.queue).v, ['alice', 'carol']);
  // already queued: Redisson answers the holder's PTTL, the score is unchanged
  S.t = 6000;
  const again = R.fairTryLock(S, NAME, 'alice', WAIT, LEASE);
  assert.equal(again.kind, 'still-queued');
  assert.equal(again.ret, LEASE - 6000);
  assert.equal(R.get(S, N.timeout).v.alice, a.score);
});

test('fair lock: acquiring lowers every remaining waiter by the wait; giving up lowers only those behind', () => {
  const S = R.create(0);
  R.fairTryLock(S, NAME, 'bob', WAIT, LEASE);
  for (const [t, who] of [[1000, 'alice'], [2000, 'carol'], [3000, 'dan']]) { S.t = t; R.fairTryLock(S, NAME, who, WAIT, LEASE); }
  const before = { ...R.get(S, N.timeout).v };
  // Carol (the middle one) gives up: only Dan moves
  S.t = 4000;
  const f = R.fairAcquireFailed(S, NAME, 'carol', WAIT);
  same(Object.keys(f.lowered), ['dan']);
  const z = R.get(S, N.timeout).v;
  assert.equal(z.alice, before.alice, 'the waiter ahead keeps its score');
  assert.equal(z.dan, before.dan - WAIT);
  assert.ok(!('carol' in z));
  same(R.get(S, N.queue).v, ['alice', 'dan']);
  // the last one gives up: nobody moves
  const g = R.fairAcquireFailed(S, NAME, 'dan', WAIT);
  same(Object.keys(g.lowered), []);
  // Bob unlocks, Alice acquires: no one left, and the LIST and ZSET keys disappear
  R.fairUnlock(S, NAME, 'bob', LEASE, 'q1', R.LATCH_MS);
  assert.equal(R.fairTryLock(S, NAME, 'alice', WAIT, LEASE).kind, 'acquired');
  assert.ok(!R.exists(S, N.queue) && !R.exists(S, N.timeout), 'empty LIST and ZSET are deleted');
});

test('fair lock: stale cleanup only from the head of the line, only when its score has passed', () => {
  const S = R.create(0);
  R.fairTryLock(S, NAME, 'bob', WAIT, LEASE);
  S.t = 1000; R.fairTryLock(S, NAME, 'alice', WAIT, LEASE);
  S.t = 2000; R.fairTryLock(S, NAME, 'carol', WAIT, LEASE);
  R.get(S, N.timeout).v.carol = 5000; // a passed score behind a live head is not touched
  S.t = 10000;
  const u = R.fairUnlock(S, NAME, 'bob', LEASE, 'q1', R.LATCH_MS);
  same(u.stale, []);
  same(R.get(S, N.queue).v, ['alice', 'carol']);
  // past Alice's score: both are dropped by the next script, head first
  S.t = 31000;
  const d = R.fairTryLock(S, NAME, 'dan', WAIT, LEASE);
  same(d.stale, ['alice', 'carol']);
  assert.equal(d.kind, 'acquired');
});

test('fair lock: unlock publishes 0 to the head waiter\'s own channel; not the owner -> nil, nothing sent', () => {
  const S = R.create(0);
  R.fairTryLock(S, NAME, 'bob', WAIT, LEASE);
  S.t = 1000; R.fairTryLock(S, NAME, 'alice', WAIT, LEASE);
  R.subscribe(S, R.ownChannel(NAME, 'alice'), 'A');
  const wrong = R.fairUnlock(S, NAME, 'eve', LEASE, 'q0', R.LATCH_MS);
  assert.equal(wrong.ret, null, 'IllegalMonitorStateException in Redisson');
  assert.equal(wrong.pubs.length, 0);
  const u = R.fairUnlock(S, NAME, 'bob', LEASE, 'q1', R.LATCH_MS);
  assert.equal(u.kind, 'released');
  same(u.pubs.map((p) => [p.channel, p.message]), [[`${N.channel}:alice`, '0']]);
  same(u.pubs[0].receivers, ['A']);
  assert.equal(Object.keys(S.keys).filter((k) => k.startsWith('redisson_unlock_latch')).length, 0, 'the latch is never left behind');
  // lock already gone (lease ended): the script still tells the head and answers 1, no exception
  const S2 = R.create(0);
  R.fairTryLock(S2, NAME, 'bob', WAIT, LEASE);
  S2.t = 12000; R.fairTryLock(S2, NAME, 'alice', WAIT, LEASE);
  R.expire(S2, 20000); S2.t = 20000;
  const late = R.fairUnlock(S2, NAME, 'bob', LEASE, 'q2', R.LATCH_MS);
  assert.equal(late.kind, 'absent');
  assert.equal(late.pubs[0].channel, `${N.channel}:alice`);
});

test('reload lock: tryLock(0) is one attempt - no queue, no timeout set, no subscription; unlock publishes to the plain channel', () => {
  const name = 'parking:reservations:2026-12-04:reload';
  const S = R.create(0);
  assert.equal(R.plainTryLockNoWait(S, name, 'A', PW.C.reloadLeaseMs).ok, true);
  S.t = 3000;
  const b = R.plainTryLockNoWait(S, name, 'B', PW.C.reloadLeaseMs);
  assert.equal(b.ok, false);
  assert.equal(b.subscribed, false);
  assert.equal(b.ret, PW.C.reloadLeaseMs - 3000, 'answers the holder\'s PTTL');
  same(Object.keys(S.keys), [name], 'only the lock hash exists');
  same(S.subs, {});
  const u = R.plainUnlock(S, name, 'A', PW.C.reloadLeaseMs, 'q', R.LATCH_MS);
  same(u.pubs.map((p) => [p.channel, p.message, p.receivers.length]), [[`redisson_lock__channel:{${name}}`, '0', 0]]);
});

test('permits: counter + every ZSET entry (ended ones included) = 10; reclaim is lazy and limited to the ids asked for', () => {
  const name = 'parking:permits:reservation:10';
  const NS = R.semNames(name);
  const S = R.create(0);
  const total = () => Number(R.get(S, NS.value).v) + Object.keys((R.get(S, NS.timeout) || { v: {} }).v).length;
  assert.equal(R.semTrySetPermits(S, name, 10).ret, true);
  assert.equal(R.semTrySetPermits(S, name, 10).ret, false, 'a second trySetPermits changes nothing');
  for (let i = 0; i < 10; i++) { S.t = i * 100; assert.ok(Array.isArray(R.semTryAcquire(S, name, [`p${i}`], PW.C.permitLeaseMs).ret)); assert.equal(total(), 10); }
  S.t = 2000;
  const none = R.semTryAcquire(S, name, ['p10'], PW.C.permitLeaseMs);
  same(none.ret, { nearest: PW.C.permitLeaseMs }, 'none free: the nearest lease end');
  // three leases end; nothing changes until someone acquires (lazy) - and then only one is reclaimed
  S.t = 15250;
  assert.equal(R.get(S, NS.value).v, '0');
  assert.equal(total(), 10);
  const got = R.semTryAcquire(S, name, ['p11'], PW.C.permitLeaseMs);
  same(got.reclaimed, ['p0'], 'LIMIT 0 1: one ended permit per permit asked for');
  assert.equal(total(), 10);
  // releasing an ended (not yet reclaimed) permit answers false, but still counts it back
  const rel = R.semTryRelease(S, name, 'p1');
  assert.equal(rel.ret, false);
  assert.equal(rel.counted, true);
  assert.equal(total(), 10);
  // releasing a live one answers true and publishes the new value
  const live = R.semTryRelease(S, name, 'p11');
  assert.equal(live.ret, true);
  same(live.pubs.map((p) => p.channel), [NS.channel]);
  assert.equal(total(), 10);
});

// ------------------------------------------------------------------------------------------- the demos
const demo = (id) => PW.SeqDemos.model(id);
const keysOf = (fr) => Object.keys(fr.after.keys);

test('every demo: before = the previous step\'s after, inside a track; time never goes back', () => {
  for (const id of PW.SeqDemos.ids) {
    const m = demo(id);
    assert.ok(m.frames.length >= 8, `${id} has steps`);
    for (let i = 1; i < m.frames.length; i++) {
      const a = m.frames[i - 1];
      const b = m.frames[i];
      if (a.track !== b.track) continue;
      same(b.start ? b.after : b.before, a.after, `${id} step ${i + 1}: starts where the previous ended`);
      assert.ok(b.t >= a.t, `${id} step ${i + 1}: time ${b.t} after ${a.t}`);
    }
  }
});

test('fair demo, main track: the 12 steps and their values come from the 3B queue-order run', () => {
  const m = demo('demo-fair');
  const main = m.frames.filter((f) => f.track === m.frames[0].track);
  assert.equal(main.length, 12);
  const run = PW.SeqDemos.fifoRun();
  // the shared simulation's own snapshots
  const sc = PW.seqScenario('fifo');
  const w = sc.setup();
  const t0 = w.t;
  const sched = PW.Sched(w, sc.specs(w));
  const zs = {};
  let until = null;
  for (let s = sched.next(); s; s = sched.next()) {
    const k = w.redis.keys[NAME];
    if (!k) continue;
    if (until == null && k.holderUntil) until = k.holderUntil - t0;
    for (const q of k.queue) if (!(q.label in zs)) zs[q.label] = q.zscore - t0;
  }
  const lock = main.find((f) => R.exists(f.after, N.lock));
  assert.equal(lock.after.keys[N.lock].at, until, 'Bob\'s lease end = the simulation\'s');
  const queued = main.find((f) => (R.get(f.after, N.queue) || { v: [] }).v.length === 2);
  const owner = (label) => Object.keys(m.byOwner).find((o) => m.byOwner[o].label === label);
  assert.equal(queued.after.keys[N.timeout].v[owner('Alice')], zs.Alice, 'Alice\'s score');
  assert.equal(queued.after.keys[N.timeout].v[owner('Carol')], zs.Carol, 'Carol\'s score');
  assert.equal(zs.Alice, run.t.bob + LEASE + WAIT);
  assert.equal(zs.Carol, zs.Alice + WAIT);
  // Alice acquires: Carol's score drops by the wait
  const aliceOn = main.find((f) => (R.get(f.after, N.lock) || { v: {} }).v[owner('Alice')] && !(R.get(f.before, N.lock) || { v: {} }).v[owner('Alice')]);
  assert.equal(aliceOn.after.keys[N.timeout].v[owner('Carol')], zs.Carol - WAIT);
  // the two messages, to the right channel each, and only on unlock steps
  const pubs = main.filter((f) => f.pub);
  same(pubs.map((f) => f.pub.channel), [R.ownChannel(NAME, owner('Alice')), R.ownChannel(NAME, owner('Carol'))]);
  for (const f of pubs) assert.equal(f.pub.message, '0');
  // at the end: Carol holds the lock; the LIST and ZSET are gone
  const end = main[main.length - 1].after;
  same(Object.keys(end.keys[N.lock].v), [owner('Carol')]);
  assert.ok(!R.exists(end, N.queue) && !R.exists(end, N.timeout));
});

test('fair demo, extra cases: give-up lowers only followers, a lease end sends nothing, a late unlock is refused, a stale head is cleaned', () => {
  const m = demo('demo-fair');
  const owner = (label) => Object.keys(m.byOwner).find((o) => m.byOwner[o].label === label);
  const track = (k) => m.frames.filter((f) => f.track === k);
  const tracks = [...new Set(m.frames.map((f) => f.track))];
  assert.equal(tracks.length, 4);
  // timeout: Alice gives up at 11 s; Carol 40 s -> 30 s
  const to = track(tracks[1]);
  const giveUp = to.find((f) => R.get(f.before, N.timeout) && owner('Alice') in R.get(f.before, N.timeout).v && !(R.get(f.after, N.timeout) || { v: {} }).v[owner('Alice')]);
  assert.equal(giveUp.before.keys[N.timeout].v[owner('Carol')] - giveUp.after.keys[N.timeout].v[owner('Carol')], WAIT);
  // lease: Alice arrives at 12 s, so her score is lease end + wait = 30 s; the lease ending publishes nothing
  const le = track(tracks[2]);
  const aliceQ = le.find((f) => (R.get(f.after, N.timeout) || { v: {} }).v[owner('Alice')] != null);
  assert.equal(aliceQ.t, 12000);
  assert.equal(aliceQ.after.keys[N.timeout].v[owner('Alice')], LEASE + WAIT);
  const ended = le.find((f) => R.exists(f.before, N.lock) && !R.exists(f.after, N.lock) && f.t === LEASE);
  assert.ok(ended && !ended.pub, 'a lease that ends sends no message');
  assert.ok(le.some((f) => /IllegalMonitorState|refused/i.test(`${f.title} ${f.why} ${f.call} ${(f.cmds || []).join(" ")}`)), 'Bob\'s late unlock is refused');
  // stale: the crashed waiter's entry goes only once its score has passed, when the next script runs
  const st = track(tracks[3]);
  const cleaned = st.find((f) => R.get(f.before, N.queue) && R.get(f.before, N.queue).v.includes(owner('Alice')) && !(R.get(f.after, N.queue) || { v: [] }).v.includes(owner('Alice')));
  assert.ok(cleaned.t >= cleaned.before.keys[N.timeout].v[owner('Alice')], 'removed only after its score');
  const deadPub = st.find((f) => f.pub);
  assert.ok(deadPub && deadPub.pub.receivers.length === 0, 'the message to the crashed waiter reaches nobody');
});

test('reload demo: never a LIST, a ZSET or a subscription; the unlock message has no receivers', () => {
  const m = demo('demo-reload');
  for (const f of m.frames) {
    for (const k of keysOf(f)) assert.ok(!/redisson_lock_(queue|timeout)/.test(k), `${f.tag}: no waiting line (${k})`);
    assert.ok(!Object.keys(f.after.subs).some((c) => c.includes(m.name)), `${f.tag}: nobody subscribes to the reload lock`);
    if (f.pub) assert.equal(f.pub.receivers.length, 0);
  }
  assert.ok(m.frames.some((f) => f.pub), 'the unlock still publishes');
});

test('permits demo: the invariant holds on every step; one waiter is woken by a release; Dan gets no permit', () => {
  const m = demo('demo-permits');
  for (const f of m.frames) {
    const v = R.get(f.after, m.names.value);
    if (!v) continue;
    const listed = Object.keys((R.get(f.after, m.names.timeout) || { v: {} }).v).length;
    assert.equal(Number(v.v) + listed, PW.C.permits.gcp, `${f.track} ${f.tag}: free + listed = 10`);
  }
  for (const id of Object.keys(m.byId)) assert.match(id, /^[0-9a-f]{32}$/, 'permit ids are 16 random bytes');
  assert.ok(m.frames.some((f) => f.pub && f.pub.channel === m.names.channel && f.pub.receivers.length > 0), 'a release wakes a waiter');
  const lazy = m.frames.filter((f) => f.track !== m.frames[0].track);
  const z = (f) => (R.get(f.after, m.names.timeout) || { v: {} }).v;
  assert.ok(lazy.some((f) => Object.values(z(f)).some((at) => at <= f.t)), 'an ended permit is still listed until someone acquires');
});

test('cache demo: field formats are the simulation\'s (s: vehicle:user:plate3, v: space:user:reservation:price)', () => {
  const m = demo('demo-cache');
  const sc = PW.seqScenario('fifo');
  const w = sc.setup();
  const hash = Object.values(w.redis.keys).find((k) => k.fields);
  const shape = (x) => x.replace(/\d+/g, '9');
  const worldS = new Set(Object.entries(hash.fields).filter(([f]) => f.startsWith('s:')).map(([, v]) => shape(v)));
  const worldV = new Set(Object.entries(hash.fields).filter(([f]) => f.startsWith('v:')).map(([, v]) => shape(v)));
  let n = 0;
  for (const f of m.frames) {
    const k = R.get(f.after, m.name);
    if (!k) continue;
    for (const [field, v] of Object.entries(k.v)) {
      if (field.startsWith('s:')) { assert.ok(worldS.has(shape(v)), `${field}=${v}`); n++; }
      if (field.startsWith('v:')) { assert.ok(worldV.has(shape(v)), `${field}=${v}`); n++; }
    }
  }
  assert.ok(n > 0);
  assert.ok(m.frames.some((f) => R.get(f.after, m.name) && R.get(f.after, m.name).v.final === '1'), 'sold out writes final=1');
});

// ------------------------------------------------------------------------------------------- focus
function play(id) {
  const sc = PW.seqScenario(id);
  const w = sc.setup();
  const sched = PW.Sched(w, sc.specs(w));
  const steps = [];
  const snaps = [PW.clone(w)];
  for (let s = sched.next(); s; s = sched.next()) { steps.push(s); snaps.push(PW.clone(w)); }
  return { steps, snaps };
}
function groups(steps) {
  // the page's grouping (PW.seq.groups) is in app.js; the last step of every press is enough here
  const out = [];
  let cur = [];
  steps.forEach((s, i) => { cur.push(i); if (!steps[i + 1] || !steps[i + 1].with) { out.push(cur); cur = []; } });
  return out;
}

test('focus: on every press of every scenario, the active participant is the actor and waiting requests are the queued ones', () => {
  const endpoint = (s, id) => (id === 'browser' ? `b${s.req.user}` : id);
  for (const sc of PW.SeqScenarios) {
    const { steps, snaps } = play(sc.id);
    for (const g of groups(steps)) {
      const cur = g[g.length - 1];
      const F = PW.SeqFocus.states(steps, snaps, g, cur, {});
      for (const i of g) assert.equal(F.parts[endpoint(steps[i], steps[i].actor)].state, 'active', `${sc.id} #${cur + 1}: actor ${steps[i].actor}`);
      const snap = snaps[cur + 1];
      const queued = new Set(Object.values(snap.redis.keys).filter((k) => k.type === 'fairlock').flatMap((k) => k.queue.map((q) => q.id)));
      for (const e of F.reqs) {
        if (e.state === 'waiting') assert.ok(queued.has(e.id), `${sc.id} #${cur + 1}: ${e.label} waits in a queue`);
        if (queued.has(e.id) && !e.now) assert.ok(['waiting', 'notified'].includes(e.state), `${sc.id} #${cur + 1}: queued ${e.label} shown as ${e.state}`);
      }
    }
  }
});

test('focus: at the end every request shows its answer; a 4xx/5xx is failed on the browser, finished on the server', () => {
  for (const sc of PW.SeqScenarios) {
    const { steps, snaps } = play(sc.id);
    const last = steps.length - 1;
    const F = PW.SeqFocus.states(steps, snaps, [], last, { overview: true });
    for (const e of F.reqs) {
      if (!e.answer) continue;
      const ok = e.answer.status < 400;
      assert.equal(e.state, ok ? 'done' : 'failed', `${sc.id}: ${e.label} ${e.answer.status}`);
      const chip = (id) => F.parts[id].chips.find((c) => c.user === e.user);
      assert.equal(chip(`b${e.user}`).state, ok ? 'done' : 'failed');
      assert.equal(chip(e.inst).state, 'done', 'the server finished its work');
    }
  }
});

test('focus: the crashed holder (lock timeout) is listed as crashed on its server', () => {
  const { steps, snaps } = play('locktimeout');
  const F = PW.SeqFocus.states(steps, snaps, [0], 0, {});
  assert.ok(F.crashed.length >= 1);
  const c = F.crashed[0];
  assert.equal(F.parts[c.who.inst].state === 'crashed' || F.parts[c.who.inst].state === 'active' || F.parts[c.who.inst].state === 'involved', true);
  assert.ok(F.parts[c.who.inst].chips.some((x) => x.state === 'crashed'));
});

// ------------------------------------------------------------------------------------------- chapters
test('chapter 2 has 10 slides: each demo right after the structure slide it explains', () => {
  const ids = PW.seqChapter('structures').slides.map((s) => s.id);
  assert.equal(ids.length, 10);
  assert.equal(ids[ids.indexOf('rcache') + 1], 'demo-cache');
  assert.equal(ids[ids.indexOf('rlock') + 1], 'demo-fair');
  assert.equal(ids[ids.indexOf('rlock') + 2], 'demo-reload');
  assert.equal(ids[ids.indexOf('rsem') + 1], 'demo-permits');
  const menus = PW.seqChapter('structures').slides.map((s) => s.menu);
  menus.forEach((m, i) => assert.ok(m.startsWith(`${i + 1}. `), `menu ${i + 1}: ${m}`));
});

test('step texts: "<deadline>" is shown as the cleanup time, and losers run "no booking transaction"', () => {
  for (const id of ['fifo', 'same', 'taken']) {
    const { steps } = play(id);
    for (const s of steps) {
      for (const r of s.redis || []) assert.ok(!r.includes('<deadline>'), r);
      for (const k of ['title', 'say', 'note']) if (s[k]) assert.ok(!/\bno transaction\b|without a transaction/i.test(s[k]), s[k]);
    }
  }
});

// ------------------------------------------------------------------------------------------- final refinement
// Oracles: each step's own HTTP answer (result.status or the status line in step.http), the snapshots, and the
// original page's simulation (sequence.html's files) - never v2's own output.
const ORIG = load([...readFileSync(path.join(root, 'sequence.html'), 'utf8').matchAll(/<script src="([^"]+)"><\/script>/g)].map((m) => m[1]).filter((f) => f !== 'js/seq/app.js'));
function playWith(P, id) {
  const sc = P.seqScenario(id);
  const w = sc.setup();
  const sched = P.Sched(w, sc.specs(w));
  const steps = [];
  for (let s = sched.next(); s; s = sched.next()) steps.push(s);
  return steps;
}
/** The HTTP status a step sends to the browser, read independently of v2-focus. */
const httpOf = (s) => {
  if (s.ph !== 'answer' || !(s.moves || []).some((m) => m.to === 'browser' && m.kind === 'resp')) return null;
  const m = /(?:^HTTP |^)(\d{3})/.exec(s.http || '');
  return m ? Number(m[1]) : null;
};
/** A copy of the player's presentation grouping (js/seq/app.js groups(), plain mode). */
function plainGroups(steps) {
  const STAGE = { request: 'ask', memory: 'check', cache: 'check', reload: 'db', fallback: 'db', lock: 'lock', recheck: 'prep', tx: 'tx', write: 'finish', unlock: 'finish', answer: 'answer' };
  const stageOf = (s) => (s.ph === 'permit' ? (s.result === 'granted' ? 'prep' : 'finish') : STAGE[s.ph] || s.ph);
  const OUT = new Set(['reject', 'rollback', 'commit', 'warn', 'wait']);
  const RES = new Set(['queued', 'acquired', 'compete', 'decided', 'taken', 'timeout', 'replay']);
  const out = [];
  let g = null;
  steps.forEach((s, i) => {
    if (s.tier === 'tech') return;
    const stage = stageOf(s);
    const same = g && (g.req === s.req.id || (stage === 'ask' && g.stage === 'ask'));
    if (g && !g.closed && same && g.stage === stage) g.idx.push(i);
    else out.push((g = { req: s.req.id, stage, idx: [i] }));
    g.closed = OUT.has(s.outcome) || RES.has(s.result);
  });
  return out.map((x) => x.idx);
}

test('focus: every answered request is done or failed from its answer on, on every step (3A 200 in step.http, 3B result.status)', () => {
  let checked3a = 0;
  for (const sc of PW.SeqScenarios) {
    const { steps, snaps } = play(sc.id);
    const answerAt = {};
    steps.forEach((s, i) => { const st = httpOf(s); if (st != null) answerAt[s.req.id] = { i, st }; });
    for (let cur = 0; cur < steps.length; cur++) {
      const F = PW.SeqFocus.states(steps, snaps, [cur], cur, {});
      for (const e of F.reqs) {
        const a = answerAt[e.id];
        if (!a || a.i > cur || e.now) continue;
        const want = a.st < 400 ? 'done' : 'failed';
        assert.equal(e.state, want, `${sc.id} step ${cur + 1}: ${e.label} answered ${a.st} but shown ${e.state}`);
        assert.ok(e.short.includes(String(a.st)), `${sc.id}: ${e.label} chip names ${a.st}`);
        if (sc.ch === '3a') checked3a++;
      }
    }
    const F = PW.SeqFocus.states(steps, snaps, [], steps.length - 1, { overview: true });
    for (const e of F.reqs) assert.ok(['done', 'failed'].includes(e.state), `${sc.id}: ${e.label} still ${e.state} at the end`);
  }
  assert.ok(checked3a > 20, 'board (3A) answers were checked');
});

test('focus: lock-line waiting, permit waiting and notified are told apart, from the steps and snapshots', () => {
  // joining a lock line in this press: the request acts, but its chip says waiting #n (the snapshot's queue)
  const fifo = play('fifo');
  let joins = 0;
  fifo.steps.forEach((s, i) => {
    if (s.result !== 'queued') return;
    const F = PW.SeqFocus.states(fifo.steps, fifo.snaps, [i], i, {});
    const e = F.reqs.find((x) => x.id === s.req.id);
    assert.equal(e.wait, 'lock');
    assert.equal(F.parts[s.req.inst].chips.find((c) => c.user === s.req.user).state, 'waiting');
    joins++;
  });
  assert.equal(joins, 2, 'Alice and Carol join the line');
  // the unlock press: the head of the line is notified, the one behind still waits
  const u = fifo.steps.findIndex((s) => s.branch === 'r.unlock' && s.result === 'released' && s.req.label === 'Bob');
  const F = PW.SeqFocus.states(fifo.steps, fifo.snaps, [u], u, {});
  const by = (l) => F.reqs.find((e) => e.label === l);
  assert.equal(by('Alice').state, 'notified');
  assert.equal(by('Carol').state, 'waiting');
  // permits: the step that is the 3 s wait for a permit (no permit came) shows a permit wait, nothing else does
  const pm = play('permits');
  const marked = [];
  pm.steps.forEach((s, i) => {
    const G = PW.SeqFocus.states(pm.steps, pm.snaps, [i], i, {});
    for (const e of G.reqs) if (e.wait === 'permit') marked.push(i);
  });
  const waitSteps = pm.steps.map((s, i) => (s.ph === 'permit' && s.dt === PW.C.permitWaitMs ? i : -1)).filter((i) => i >= 0);
  same(marked, waitSteps, 'permit wait exactly on the waiting step');
  assert.equal(waitSteps.length, 1);
});

test('focus: an infrastructure fault stays flagged while the failed component is involved in the press', () => {
  const FAULT = { redisdown3a: ['redis', (w) => !w.redis.up], redisdown: ['redis', (w) => !w.redis.up], oom3a: ['redis', (w) => w.redis.oom], oom: ['redis', (w) => w.redis.oom], diskfull: ['pg', (w) => w.pg.diskFull] };
  for (const [id, [part, isDown]] of Object.entries(FAULT)) {
    const { steps, snaps } = play(id);
    let involved = 0;
    steps.forEach((s, i) => {
      const F = PW.SeqFocus.states(steps, snaps, [i], i, {});
      const p = F.parts[part];
      if (isDown(snaps[i + 1])) assert.ok(p && p.fault, `${id} step ${i + 1}: ${part} fault shown`);
      else assert.ok(!p || !p.fault, `${id} step ${i + 1}: no fault`);
      if (p && p.fault && p.state === 'involved') involved++;
    });
    assert.ok(involved > 0, `${id}: the fault is still flagged on a press that involves ${part}`);
  }
});

/** The read-only car check (findDayStatus SELECT to PostgreSQL) of a scenario, found from its SQL and arrow. */
const carCheckAt = (steps) => steps.findIndex((s) => (s.sql || []).some((q) => /VehicleDayStatus/.test(q)) && (s.moves || []).some((m) => m.to === 'pg'));

test('plain mode hides the read-only car check after "already taken": exactly the SELECT and its 409 verdict, in same / fifo / taken only', () => {
  const HIDDEN = ['same', 'fifo', 'taken'];
  for (const sc of PW.SeqScenarios) {
    const steps = playWith(PW, sc.id);
    const hidden = steps.map((s, i) => (s.hiddenInPlain === 'car-check' ? i : -1)).filter((i) => i >= 0);
    if (!HIDDEN.includes(sc.id)) { assert.deepEqual(hidden, [], `${sc.id}: nothing hidden`); continue; }
    const check = carCheckAt(steps);
    assert.ok(check > 0, sc.id);
    // the decision right before (same request), the SELECT, then the r.db "space taken" verdict
    const mine = steps.map((s, i) => (s.req.id === steps[check].req.id ? i : -1)).filter((i) => i >= 0);
    const k = mine.indexOf(check);
    const [dec, verdict, answer] = [steps[mine[k - 1]], steps[mine[k + 1]], steps[mine[k + 2]]];
    assert.deepEqual(hidden, [check, mine[k + 1]], `${sc.id}: the SELECT and its verdict`);
    assert.ok(dec.branch === 'r.facts' && dec.result === 'taken' && dec.tier !== 'tech', `${sc.id}: the decision stays visible with its own result`);
    assert.ok(verdict.branch === 'r.db' && verdict.outcome === 'reject' && verdict.result === 'taken', `${sc.id}: the hidden verdict says the same (space taken)`);
    assert.equal(steps[check].tier, 'tech');
    assert.equal(verdict.tier, 'tech');
    assert.ok(answer.ph === 'answer' && httpOf(answer) === 409 && answer.tier !== 'tech', `${sc.id}: the 409 answer stays visible`);
    assert.match(dec.say || dec.title, /^Space \d+ is already taken\. No booking transaction needed\.$/);
    // plain presses: the decision ends its press, the next visible press is the 409 answer
    const gs = plainGroups(steps);
    const gd = gs.findIndex((g) => g.includes(steps.indexOf(dec)));
    assert.equal(gs[gd][gs[gd].length - 1], steps.indexOf(dec), `${sc.id}: the decision ends its press`);
    assert.deepEqual(gs[gd + 1], [steps.indexOf(answer)], `${sc.id}: then the 409 answer`);
    assert.ok(!gs.flat().some((i) => hidden.includes(i)), `${sc.id}: no plain press holds a hidden step`);
    assert.equal(gs.length, plainGroups(playWith(ORIG, sc.id)).length - 1, `${sc.id}: one press fewer than the original page`);
  }
});

test('v2 changes no step, actor, arrow, SQL, HTTP or outcome (only wording, the cleanup-time label, and the car check hidden from plain mode)', () => {
  const pick = (s) => ({ req: s.req.id, actor: s.actor, ph: s.ph, branch: s.branch || null, result: typeof s.result === 'string' ? s.result : null, outcome: s.outcome || null, http: s.http || null, sql: s.sql || [],
    tier: s.hiddenInPlain === 'car-check' ? 'car-check' : s.tier || null,
    moves: (s.moves || []).map((m) => [m.from, m.to, m.kind, m.label, m.plain || null, m.back || null]), dt: s.dt });
  for (const sc of ORIG.SeqScenarios) {
    const a = playWith(ORIG, sc.id).map(pick);
    const b = playWith(PW, sc.id).map(pick);
    if (sc.id === 'busy') { assert.ok(b.length > a.length, 'busy: the one added request'); continue; }
    // the only allowed difference: the two car-check steps are technical-layer steps in v2 (they had no tier)
    b.forEach((x, i) => { if (x.tier === 'car-check') { assert.equal(a[i].tier, null, `${sc.id} #${i}: had no tier`); x.tier = null; } });
    same(b, a, sc.id);
  }
});

test('hiding the car check changes no snapshot: the world after every step equals the original page\'s (same, fifo, taken)', () => {
  const snaps = (P, id) => {
    const sc = P.seqScenario(id);
    const w = sc.setup();
    const sched = P.Sched(w, sc.specs(w));
    const out = [P.clone(w)];
    for (let s = sched.next(); s; s = sched.next()) out.push(P.clone(w));
    return out;
  };
  for (const id of ['same', 'fifo', 'taken']) {
    const a = snaps(ORIG, id);
    const b = snaps(PW, id);
    assert.equal(b.length, a.length, id);
    b.forEach((x, i) => same(x, a[i], `${id}: snapshot ${i}`));
  }
});

test('demos: Pub/Sub activity is read from the steps - SUBSCRIBE / UNSUBSCRIBE from the listeners before and after, PUBLISH from the step\'s message', () => {
  let subs = 0;
  let pubs = 0;
  for (const id of PW.SeqDemos.ids) {
    const m = PW.SeqDemos.model(id);
    m.frames.forEach((f, i) => {
      const at = `${id} #${i + 1} (${f.title})`;
      const b = f.before.subs || {};
      const a = f.after.subs || {};
      // independent count of listener changes
      const added = Object.entries(a).flatMap(([ch, l]) => l.filter((x) => !(b[ch] || []).includes(x)).map((x) => `${ch}|${x}`));
      const removed = Object.entries(b).flatMap(([ch, l]) => l.filter((x) => !(a[ch] || []).includes(x)).map((x) => `${ch}|${x}`));
      same(f.chan.sub.map(([c, x]) => `${c}|${x}`), added, `${at}: SUBSCRIBE`);
      same(f.chan.unsub.map(([c, x]) => `${c}|${x}`), removed, `${at}: UNSUBSCRIBE`);
      assert.equal(f.chan.pub, f.pub || null, `${at}: PUBLISH is the step's own message`);
      assert.equal(f.chan.any, added.length + removed.length > 0 || !!f.pub, at);
      // a message reaches exactly the servers listening on that channel when it is sent
      if (f.pub) for (const x of f.pub.receivers) assert.ok((b[f.pub.channel] || []).includes(x), `${at}: receiver ${x} was listening on that channel`);
      if (f.start) assert.equal(f.chan.sub.length + f.chan.unsub.length, 0, `${at}: a start frame shows no change`);
      subs += added.length;
      pubs += f.pub ? 1 : 0;
    });
    if (m.kind === 'cache') assert.ok(m.frames.every((f) => !f.chan.any), 'the cache demo uses no channel');
  }
  // fair lock: Alice and Carol (main), Alice (lease end), Carol (stale head); permits: Carol. Messages: fair 4, reload 1, permits 3
  assert.ok(subs === 5 && pubs === 8, `${subs} subscriptions, ${pubs} messages across the demos`);
  // the fair-lock message frame: a message to Alice's own channel, received by her server only (it hands over nothing)
  const fair = PW.SeqDemos.model('demo-fair');
  const msg = fair.frames.find((f) => f.tag === 'Message to Alice');
  assert.ok(msg.chan.pub && msg.chan.pub.receivers.length === 1 && msg.chan.sub.length === 0, 'Message to Alice');
  same(msg.before.keys, msg.after.keys, 'the message itself changes no key (no ownership moves)');
});

test('demos: before is the store right after the previous step (or the empty store of a new example)', () => {
  for (const id of PW.SeqDemos.ids) {
    const m = PW.SeqDemos.model(id);
    m.frames.forEach((f, i) => {
      if (f.start) { same(f.before.keys, f.after.keys, `${id} #${i + 1}: a start frame shows no change`); return; }
      const prev = m.frames[i - 1];
      const empty = JSON.stringify(f.before.keys) === '{}';
      if (prev && (prev.track === f.track || !empty)) same(f.before.keys, prev.after.keys, `${id} #${i + 1} (${f.tag}): before = previous after`);
      else assert.ok(empty, `${id} #${i + 1}: a new example starts empty`);
    });
  }
});

test('demos: times are shown only where they explain something; the acting caller comes from the steps', () => {
  for (const id of PW.SeqDemos.ids) {
    const m = PW.SeqDemos.model(id);
    m.frames.forEach((f, i) => {
      const prev = m.frames[i - 1] && m.frames[i - 1].track === f.track ? m.frames[i - 1] : null;
      // a key that disappears without a command deleting it has expired: that step must show its time
      const expired = prev && Object.keys(f.before.keys).some((k) => !f.after.keys[k]) && !(f.cmds || []).some((c) => /DEL|LPOP|ZREM|LREM/.test(c));
      if (expired) assert.ok(f.timed, `${id} #${i + 1} (${f.tag}): an expiry is timed`);
      // a caller that gives up or answers 503 after waiting: timed
      const gaveUp = (f.callers || []).some((c) => c.st === 'fail' && /gave up|gives up/.test(c.text) && !(prev && (prev.callers || []).some((p) => p.p.label === c.p.label && p.st === 'fail')));
      if (gaveUp) assert.ok(f.timed, `${id} #${i + 1} (${f.tag}): giving up is timed`);
      // every caller whose state changed on this step is marked acting (unless the step names its actor)
      if (prev && !f.by) for (const c of f.callers || []) {
        const p = (prev.callers || []).find((x) => x.p.label === c.p.label);
        if (c.st !== 'none' && p && p.st !== c.st) assert.ok(f.acting.includes(c.p.label), `${id} #${i + 1}: ${c.p.label} acts`);
      }
      for (const a of f.acting) assert.ok((f.callers || []).some((c) => c.p.label === a), `${id} #${i + 1}: ${a} is a caller`);
    });
    if (m.kind === 'fair') assert.ok(m.frames.filter((f) => f.track === 'main').every((f) => !f.timed), 'normal fair-lock operations show no clock');
  }
  const fair = PW.SeqDemos.model('demo-fair');
  const msg = fair.frames.find((f) => f.tag === 'Message to Alice');
  same(msg.acting, ['Alice'], 'the message frame highlights its receiver');
  assert.equal(msg.callers.find((c) => c.p.label === 'Alice').st, 'notified');
});

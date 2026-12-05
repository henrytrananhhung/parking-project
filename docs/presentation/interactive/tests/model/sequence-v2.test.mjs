// Model tests for the improved sequence page (sequence-v2.html): the extra "busy" request and the panel events.
// Oracles come from the backend rules (ReservationStateCache.databaseOccupancy / reload, SpaceLocks, DbPermits) and
// the Redisson 4.8 sources (fair-lock unlock publishes 0 to the next waiter's channel), never from the page texts.
// Run: node --test tests/model/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const BASE = ['js/core/pw.js', 'js/model/constants.js', 'js/model/stores.js', 'js/model/world.js', 'js/model/flows.js', 'js/model/sched.js', 'js/model/scenarios.js', 'js/seq/scenarios.js'];
const V2 = [...BASE, 'js/seq/v2-scenarios.js', 'js/seq/state.js', 'js/seq/v2-state.js'];

function load(files) {
  const ctx = { structuredClone, console };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  for (const f of files) vm.runInContext(readFileSync(path.join(root, f), 'utf8'), ctx, { filename: f });
  return ctx.PW;
}
const PW = load(V2);

/** Runs a scenario the way the page does: every step, with the world snapshot before and after each one. */
function play(id, pw = PW) {
  const sc = pw.seqScenario(id);
  const w = sc.setup();
  const specs = sc.specs(w);
  const w0 = pw.clone(w);
  const sched = pw.Sched(w, specs);
  const steps = [];
  const snaps = [w0];
  for (let s = sched.next(); s; s = sched.next()) {
    steps.push(s);
    snaps.push(pw.clone(w));
  }
  const evs = pw.SeqViz.events(steps, snaps, steps.map((_, i) => i));
  return { sc, w, w0, steps, snaps, evs };
}
const kinds = (evs) => evs.map((e) => e.kind);

test('busy: the third request finds the local copy older than 1 s and queries PostgreSQL again', () => {
  const { w, w0, steps, evs } = play('busy');
  const fb = steps.filter((s) => s.branch === 'd.fallback');
  assert.equal(fb.map((s) => s.result).join(), 'query,memo,query');
  assert.equal(fb.map((s) => s.req.inst).join(), 'A,A,A', 'one server: one local copy');
  const local = evs.filter((e) => e.kind.startsWith('local-'));
  assert.equal(kinds(local).join(), 'local-query,local-reuse,local-query');
  assert.equal(local[0].age, null, '1st: no local copy');
  assert.ok(local[1].age > 0 && local[1].age < PW.C.dbFallbackTtlMs, `2nd reuses a copy under 1 s (${local[1].age} ms)`);
  assert.ok(local[2].age >= PW.C.dbFallbackTtlMs, `3rd finds it over 1 s (${local[2].age} ms)`);
  // the reload lock stays with server B and Redis stays stale the whole time
  assert.equal(steps.filter((s) => s.branch === 'd.reloadLock').map((s) => s.result).join(), 'no,no,no');
  assert.equal(steps.filter((s) => s.branch === 'd.fresh').map((s) => s.result).join(), 'no,no,no');
  const date = PW.World.targetDate(w0);
  const lock = w.redis.keys[PW.Redis.reloadName(date)];
  assert.ok(lock && lock.holder.inst === 'B' && lock.expireAt > w.t, 'reload lock still held by B at the end');
  assert.ok(w.t - Number(w.redis.keys[PW.Redis.hashName(date)].fields.complete) >= PW.C.cacheRefreshMs, 'cache still stale');
  assert.equal(steps.filter((s) => s.branch === 'd.reload').length, 0, 'nobody reloads');
  assert.equal(w.browser.board.spaces.filter((s) => !s.reserved).length, 57);
});

test('the original page keeps the two-request busy scenario (v2-scenarios.js is loaded only by sequence-v2.html)', () => {
  const orig = load(BASE);
  const sc = orig.seqScenario('busy');
  const w = sc.setup();
  assert.equal(sc.specs(w).length, 2);
  assert.equal(PW.seqScenario('busy').specs(PW.seqScenario('busy').setup()).length, 3);
});

test('fair lock: every unlock with a waiter sends 0 to the first waiter\'s own channel; that waiter then wakes', () => {
  const { steps, snaps, evs } = play('fifo');
  const unlocks = evs.filter((e) => e.kind === 'lock-unlock');
  const sent = unlocks.filter((e) => e.pub);
  assert.equal(sent.map((e) => `${e.req.label}->${e.pub.to.label}`).join(), 'Bob->Alice,Alice->Carol');
  for (const e of sent) {
    const before = snaps[e.step];
    const name = PW.Redis.lockName(PW.World.targetDate(before), 15);
    assert.equal(before.redis.keys[name].queue[0].id, e.pub.to.id, 'recipient = queue head before the unlock');
    assert.equal(e.pub.channel, `redisson_lock__channel:{${name}}:${PW.SeqState.owner(e.pub.to)}`);
    assert.equal(e.pub.message, '0', 'LockPubSub.UNLOCK_MESSAGE');
    const woke = evs.find((x) => x.kind === 'lock-woken' && x.req.id === e.pub.to.id);
    assert.ok(woke && woke.step > e.step, `${e.pub.to.label} wakes after the message`);
  }
  assert.ok(!unlocks[unlocks.length - 1].pub, 'the last unlock has nobody to notify');
  assert.equal(kinds(evs.filter((e) => e.kind === 'lock-queued')).length, 2);
  assert.equal(evs.filter((e) => e.kind === 'lock-queued').map((e) => e.pos).join(), '1,2');
  assert.ok(steps.length > 0);
});

test('fair lock: the ZSET score is a cleanup time, not the caller\'s 10 s deadline', () => {
  const { steps, snaps } = play('fifo');
  const i = steps.findIndex((s) => s.branch === 'r.lock' && s.result === 'queued' && s.req.label === 'Carol');
  const w = PW.clone(snaps[i + 1]);
  const ctx = PW.SeqState.context(PW.seqScenario('fifo'), steps, snaps[0]);
  const lock = PW.SeqViz.items(ctx, w).list.find((it) => it.id === 'lock15');
  const [alice, carol] = lock.viz.queue;
  const k = w.redis.keys[PW.Redis.lockName(ctx.date, 15)];
  assert.equal(carol.left, k.queue[1].deadline - w.t, 'shown wait = the caller\'s own deadline');
  assert.ok(carol.left <= PW.C.lockWaitMs);
  assert.ok(k.queue[1].zscore - w.t > carol.left, 'the score lies later than the caller gives up');
  assert.equal(k.queue[1].zscore, k.queue[0].zscore + PW.C.lockWaitMs, 'score = waiter ahead + 10 s');
  assert.equal(k.queue[0].zscore, k.holderUntil + PW.C.lockWaitMs, 'first waiter: holder\'s lease end + 10 s');
  assert.ok(lock.tech.some((x) => x.includes(String(k.queue[1].zscore)) && x.includes('cleanup time')));
  assert.ok(lock.tech.some((x) => x.startsWith('next unlock would PUBLISH 0 to redisson_lock__channel:')), 'the channel for the next message is labelled as future');
  assert.ok(alice.left > 0);
});

test('lock timeout: Alice leaves the line; the crashed holder\'s lease ends without a message; Bob takes the lock', () => {
  const { evs } = play('locktimeout');
  const to = evs.find((e) => e.kind === 'lock-timeout');
  assert.equal(to.req.label, 'Alice');
  const lease = evs.find((e) => e.kind === 'lock-lease');
  assert.equal(lease.req.label, 'Bob');
  assert.ok(lease.from.crashed, 'the lease that ended was the crashed holder\'s');
  assert.ok(!evs.some((e) => e.pub && e.step < lease.step), 'no message before Bob takes the lock');
});

test('permits: granted and released with the same id; all busy -> none after the 3 s wait', () => {
  const ok = play('success').evs;
  const g = ok.find((e) => e.kind === 'permit-granted');
  const r = ok.find((e) => e.kind === 'permit-released');
  assert.ok(g && r && g.id && g.id === r.id, 'tryRelease returns the permit tryAcquire got');
  assert.equal(r.tone, 'ok');
  const busy = play('permits').evs;
  assert.ok(busy.some((e) => e.kind === 'permit-none'));
  assert.ok(!busy.some((e) => e.kind === 'permit-granted'));
  const { steps, snaps } = play('success');
  const owners = PW.SeqViz.permitOwners(steps, snaps, steps.findIndex((s) => s.branch === 'r.permit'));
  assert.equal(Object.values(owners).map((q) => q.label).join(), 'Alice');
  assert.equal(Object.keys(PW.SeqViz.permitOwners(steps, snaps, steps.length - 1)).length, 0, 'returned at the end');
});

test('cache write lost: PostgreSQL refuses the double booking; the repair takes and releases the reload lock in 3B', () => {
  const { sc, steps, snaps, evs } = play('lost');
  const conflict = evs.find((e) => e.kind === 'pg-conflict');
  assert.ok(conflict && conflict.tech.includes('uk_reservations_space_date'));
  const order = kinds(evs.filter((e) => ['pg-conflict', 'cache-repair', 'reload-acquired', 'cache-written', 'reload-released'].includes(e.kind)));
  assert.equal(order.join(), 'pg-conflict,cache-repair,reload-acquired,cache-written,reload-released');
  const ctx = PW.SeqState.context(sc, steps, snaps[0]);
  assert.ok(ctx.reloads);
  const during = PW.clone(snaps[evs.find((e) => e.kind === 'reload-acquired').step + 1]);
  const reload = PW.SeqViz.items(ctx, during).list.find((it) => it.id === 'reload');
  assert.ok(reload && reload.viz.holder && reload.viz.holder.label === 'Alice', 'reload lock shown in 3B while Alice repairs');
  assert.ok(!PW.SeqViz.items(PW.SeqState.context(PW.seqScenario('success'), play('success').steps, snaps[0]), PW.clone(snaps[0])).list.some((it) => it.id === 'reload'), 'not shown when no repair happens');
});

test('identities: every request and lock holder has its own lock owner (client:thread) in every scenario', () => {
  for (const sc of PW.SeqScenarios) {
    const { steps, snaps } = play(sc.id);
    const who = new Map(steps.map((s) => [s.req.id, s.req]));
    for (const w of snaps) for (const k of Object.values(w.redis.keys)) if (k.holder) who.set(k.holder.id, k.holder);
    const owners = [...who.values()].map((x) => PW.SeqViz.ident(x).owner);
    assert.equal(new Set(owners).size, owners.length, `${sc.id}: ${owners.join(' ')}`);
    for (const x of who.values()) {
      const d = PW.SeqViz.ident(x);
      assert.equal(d.owner, `${d.client}:${d.thread}`);
      assert.ok(/^\d+$/.test(d.thread), `${sc.id}: thread id`);
    }
  }
});

test('events never change the snapshots they read', () => {
  for (const id of ['fifo', 'lost', 'busy', 'locktimeout']) {
    const { steps, snaps } = play(id);
    const before = JSON.stringify(snaps);
    PW.SeqViz.events(steps, snaps, steps.map((_, i) => i));
    PW.SeqViz.permitOwners(steps, snaps, steps.length - 1);
    assert.equal(JSON.stringify(snaps), before, id);
  }
});

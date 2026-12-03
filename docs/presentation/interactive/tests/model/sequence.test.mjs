// Model tests for the sequence-diagram scenarios (js/seq/scenarios.js on top of js/model).
// Oracles come from the backend rules (ReservationService, SpaceLocks, DbPermits, GlobalExceptionHandler and the
// integration tests named in each case), never from the page's own texts.
// Run: node --test tests/model/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const FILES = ['js/core/pw.js', 'js/model/constants.js', 'js/model/stores.js', 'js/model/world.js', 'js/model/flows.js', 'js/model/sched.js', 'js/model/scenarios.js', 'js/seq/scenarios.js'];

function load() {
  const ctx = { structuredClone, console };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  for (const f of FILES) vm.runInContext(readFileSync(path.join(root, f), 'utf8'), ctx, { filename: f });
  return ctx.PW;
}
const PW = load();

function run(id) {
  const sc = PW.seqScenario(id);
  assert.ok(sc, id);
  const w = sc.setup();
  const { steps, results } = PW.runSilently(w, sc.specs(w));
  return { w, steps, results };
}
const of = (steps, user) => steps.filter((s) => s.req.user === user);
/** Statements one request sent to PostgreSQL (BEGIN/COMMIT/ROLLBACK excluded). */
const stmts = (steps) => steps.flatMap((s) => s.sql || []).filter((q) => !['BEGIN', 'COMMIT', 'ROLLBACK'].includes(q)).length;
const balance = (w, user) => w.pg.wallets.find((x) => x.user_id === user).balance_cents;
const permitsFree = (w) => {
  const k = Object.entries(w.redis.keys).find(([name]) => name.startsWith('parking:permits:reservation:'));
  return k ? k[1].available : null;
};
const lockKeys = (w) => Object.keys(w.redis.keys).filter((n) => n.startsWith('parking:lock:'));

test('every sequence scenario runs to the end, with a known result and phase on every step', () => {
  for (const sc of PW.SeqScenarios) {
    const w = sc.setup();
    const { steps, results } = PW.runSilently(w, sc.specs(w));
    assert.ok(steps.length > 3, `${sc.id}: steps`);
    assert.ok(results.every((r) => r != null), `${sc.id}: every request answered`);
    assert.ok(steps.every((s) => s.ph), `${sc.id}: phase on every step`);
    assert.ok(['main', 'adv'].includes(sc.group) && ['3a', '3b'].includes(sc.ch), sc.id);
    assert.ok(sc.evidence.length > 0, `${sc.id}: evidence`);
  }
  assert.equal(PW.SeqScenarios.filter((s) => s.untested).map((s) => s.id).sort().join(), 'diskfull,oom,oom3a');
});

test('FIFO: the line follows Redis order, not click order; Bob rolls back, Alice wins, Carol is refused without a transaction', () => {
  const { w, steps, results } = run('fifo');
  // Alice clicked first (t) but her request is 9 ms slower; Bob (t+5) reaches Redis first.
  const order = steps.filter((s) => s.branch === 'r.lock').map((s) => `${s.req.user}:${s.result}`);
  assert.equal(order.slice(0, 3).join(), '2:acquired,1:queued,3:queued');
  assert.ok(order.indexOf('1:acquired') < order.indexOf('3:acquired'), 'Alice is woken before Carol');
  const [alice, bob, carol] = results;
  assert.equal(bob.status, 409);
  assert.equal(bob.code, 'INSUFFICIENT_BALANCE');
  assert.ok(of(steps, 2).some((s) => (s.sql || []).includes('ROLLBACK')), 'Bob rolled back');
  assert.equal(balance(w, 2), 600, 'Bob not charged');
  assert.equal(alice.status, 201);
  assert.equal(balance(w, 1), 1500, 'Alice charged once');
  assert.equal(carol.status, 409);
  assert.equal(carol.code, 'SPACE_ALREADY_RESERVED');
  const carolAfterWake = of(steps, 3).slice(of(steps, 3).findIndex((s) => s.branch === 'r.lock' && s.result === 'acquired'));
  assert.ok(!carolAfterWake.some((s) => s.branch === 'r.tx' || (s.sql || []).includes('BEGIN')), 'Carol: no transaction after waking');
  assert.ok(stmts(carolAfterWake) <= 1, 'Carol: at most the one read-only car lookup');
  assert.equal(balance(w, 3), 3000, 'Carol not charged');
  assert.equal(w.pg.reservations.filter((r) => r.space_id === 15).length, 1);
  assert.equal(lockKeys(w).length, 0, 'lock released and queue gone');
});

test('different spaces: two locks, no waiting, both 201, every permit returned', () => {
  const { w, steps, results } = run('parallel');
  assert.equal(results.map((r) => r.status).join(), '201,201');
  assert.ok(!steps.some((s) => s.branch === 'r.lock' && s.result === 'queued'), 'nobody waits');
  assert.equal(permitsFree(w), PW.C.permits[w.profile]);
  assert.equal(w.pg.reservations.filter((r) => [15, 16].includes(r.space_id)).map((r) => r.space_id).sort().join(), '15,16');
});

test('all permits busy: 503 with Retry-After, no SQL, the space lock released (DbPermits)', () => {
  const { w, steps, results } = run('permits');
  assert.equal(results[0].status, 503);
  assert.ok(results[0].retryAfter);
  assert.equal(stmts(steps), 0);
  assert.equal(w.pg.txs.length, 0);
  assert.equal(lockKeys(w).length, 0);
});

test('lock wait timeout: 503 after 10 s in line, nothing written; Bob gets 201 once the crashed lease ends', () => {
  const { w, steps, results } = run('locktimeout');
  const [alice, bob] = results;
  assert.equal(alice.status, 503);
  const gaveUp = of(steps, 1).find((s) => s.result === 'timeout');
  const queued = of(steps, 1).find((s) => s.branch === 'r.lock' && s.result === 'queued');
  assert.ok(gaveUp && queued);
  assert.ok(gaveUp.t - queued.t >= PW.C.lockWaitMs - 1, `waited ${gaveUp.t - queued.t} ms`);
  assert.equal(stmts(of(steps, 1)), 0);
  assert.equal(balance(w, 1), 2500);
  assert.equal(bob.status, 201, 'lease expiry frees the lock (not the space)');
  assert.ok(of(steps, 2).some((s) => /lease has ended/i.test(s.title || '')));
});

test('Redis memory full (untested): reserve fails closed with 503 before any SQL; the lock never queues', () => {
  const { w, steps, results } = run('oom');
  assert.equal(results[0].status, 503);
  assert.equal(stmts(steps), 0);
  assert.equal(w.pg.txs.length, 0);
  assert.ok(!steps.some((s) => s.result === 'queued'));
  assert.equal(lockKeys(w).length, 0, 'no lock key left in Redis');
  assert.ok(steps.filter((s) => s.ph === 'lock' && s.outcome === 'warn').length >= 1, 'one retry');
});

test('Redis memory full on the board (untested): falls back to PostgreSQL and still answers', () => {
  const { results, steps } = run('oom3a');
  assert.equal(results[0].spaces.length, 80);
  assert.ok(steps.some((s) => s.ph === 'fallback' && (s.sql || []).some((q) => /ReservationEntity/.test(q))), 'PostgreSQL read');
});

test('PostgreSQL disk full (untested): rollback, no charge, no row, 500', () => {
  const { w, steps, results } = run('diskfull');
  const seeded = PW.seqScenario('diskfull').setup().pg.ledger.length;
  assert.equal(results[0].status, 500);
  assert.ok(steps.some((s) => (s.sql || []).includes('ROLLBACK')));
  assert.equal(balance(w, 1), 2500);
  assert.equal(w.pg.reservations.filter((r) => r.space_id === 15).length, 0);
  assert.equal(w.pg.ledger.length, seeded, 'no new payment record');
  assert.equal(lockKeys(w).length, 0);
});

test('a successful reservation writes exactly one row, one charge and one payment record', () => {
  const { w, results } = run('success');
  assert.equal(results[0].status, 201);
  assert.equal(balance(w, 1), 1500);
  assert.equal(w.pg.ledger.filter((l) => l.type === 'RESERVATION' && l.user_id === 1).length, 1);
  assert.equal(permitsFree(w), PW.C.permits[w.profile]);
  const cache = Object.entries(w.redis.keys).find(([n]) => n.startsWith('parking:reservations:') && !n.endsWith(':reload'));
  assert.ok(cache && cache[1].fields['s:15'], 'cache entry written');
});

test('space already taken: Redis is trusted, PostgreSQL only resolves the vehicle (wording as agreed)', () => {
  for (const id of ['same', 'fifo', 'taken']) {
    const { steps } = run(id);
    const sp = id === 'taken' ? 22 : 15;
    const decided = steps.find((s) => s.title === `Space ${sp} is already taken. No booking transaction needed.`);
    assert.ok(decided, `${id}: decision title`);
    assert.equal(decided.note, 'Redis confirms the space is taken. PostgreSQL checks whether the vehicle already has another reservation to determine the correct business error.');
    const read = steps.find((s) => (s.sql || []).some((q) => /VehicleDayStatus/.test(q)));
    assert.ok(read, `${id}: the vehicle read`);
    assert.equal(read.moves[0].plain, "Check vehicle's reservation status");
    assert.ok(/not checked again/.test(read.note), `${id}: says the space is not rechecked`);
    assert.ok(!steps.some((s) => /One read decides|But by this car/.test(`${s.title} ${s.say || ''}`)), `${id}: old wording gone`);
  }
});

test('no 3A sequence scenario opens with "15 seconds later" (each caption stands alone)', () => {
  for (const sc of PW.SeqScenarios.filter((s) => s.ch === '3a')) {
    const { steps } = run(sc.id);
    assert.ok(!steps.some((s) => s.tier !== 'tech' && /seconds later/.test(s.say || s.title)), sc.id);
  }
});

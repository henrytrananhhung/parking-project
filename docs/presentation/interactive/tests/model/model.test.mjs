// Model tests: `node --test tests/model` (no dependencies). The expected outcomes are taken from the real tests on
// develop (QueryCountIT, ReservationCoordinationIT, ReservationIdempotencyIT, RedisUnavailableIT, ...), written here
// independently of the simulation code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const FILES = ['js/core/pw.js', 'js/model/constants.js', 'js/model/stores.js', 'js/model/world.js', 'js/model/flows.js', 'js/model/sched.js', 'js/model/scenarios.js'];

function load() {
  const ctx = { structuredClone, console };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  for (const f of FILES) vm.runInContext(readFileSync(path.join(root, f), 'utf8'), ctx, { filename: f });
  return ctx.PW;
}

/** Statements sent to PostgreSQL by a list of steps (each SQL text counts once; BEGIN/COMMIT/ROLLBACK excluded). */
const statements = (steps) => steps.flatMap((s) => s.sql || []).filter((q) => !['BEGIN', 'COMMIT', 'ROLLBACK'].includes(q)).length;

const lastResponse = (steps) => [...steps].reverse().find((s) => s.moves && s.moves.some((m) => m.kind === 'resp' && /POST|20[01]|4\d\d|503/.test(m.label)));

function reserveOnce(PW, w, user, inst, spaceId, vehicleId, extra = {}) {
  const req = PW.makeReq(user, inst, { spaceId, vehicleId, noBrowser: true, ...extra });
  const holder = {};
  const flow = function* (ww, r) {
    try {
      holder.result = { status: 201, body: yield* PW.Flows.reserve(ww, r) };
    } catch (e) {
      holder.result = PW.Flows.toHttp(e);
    }
  };
  const { steps } = PW.runSilently(w, [{ req, flow }]);
  return { steps, res: holder.result };
}

test('every scenario runs to the end without an error', () => {
  const PW = load();
  for (const sc of PW.Scenarios) {
    const w = sc.setup();
    const specs = sc.specs ? sc.specs(w) : PW.reserveSpecs(w, sc, sc.suggest);
    const { steps } = PW.runSilently(w, specs);
    assert.ok(steps.length > 3, `${sc.id}: steps`);
  }
});

test('QueryCountIT.reservationIssuesOnlyTheStatementsItNeeds', () => {
  const PW = load();
  const w = PW.World.create();
  // new = 4 statements (vehicle SELECT, INSERT, conditional UPDATE, ledger INSERT)
  let r = reserveOnce(PW, w, 1, 'A', 15, 7);
  assert.equal(r.res.status, 201);
  assert.equal(statements(r.steps), 4);
  // retry = 0
  r = reserveOnce(PW, w, 1, 'A', 15, 7);
  assert.equal(r.res.status, 201);
  assert.equal(statements(r.steps), 0);
  // same vehicle, other space = 0, VEHICLE_ALREADY_RESERVED
  r = reserveOnce(PW, w, 1, 'A', 16, 7);
  assert.equal(r.res.code, 'VEHICLE_ALREADY_RESERVED');
  assert.equal(statements(r.steps), 0);
  // space taken by another user's vehicle = 1 read
  r = reserveOnce(PW, w, 2, 'B', 15, 11);
  assert.equal(r.res.code, 'SPACE_ALREADY_RESERVED');
  assert.equal(statements(r.steps), 1);
  // insufficient balance = 3 statements, then rollback; no charge, no ledger row
  w.pg.wallets.find((x) => x.user_id === 3).balance_cents = 0;
  const ledgerBefore = w.pg.ledger.length;
  r = reserveOnce(PW, w, 3, 'C', 16, 12);
  assert.equal(r.res.code, 'INSUFFICIENT_BALANCE');
  assert.equal(statements(r.steps), 3);
  assert.ok(r.steps.some((s) => s.outcome === 'rollback'));
  assert.equal(w.pg.ledger.length, ledgerBefore);
  assert.ok(!w.pg.reservations.some((x) => x.space_id === 16));
});

test('a successful reservation is charged exactly once and written to the cache before unlock', () => {
  const PW = load();
  const w = PW.World.create();
  const { steps, res } = reserveOnce(PW, w, 1, 'A', 15, 7);
  assert.equal(res.status, 201);
  assert.equal(w.pg.wallets.find((x) => x.user_id === 1).balance_cents, 1500);
  assert.equal(w.pg.ledger.filter((l) => l.user_id === 1 && l.type === 'RESERVATION').length, 1);
  const order = steps.map((s) => s.branch && `${s.branch}:${s.result}`).filter(Boolean);
  const i = (k) => order.indexOf(k);
  assert.ok(i('r.lock:acquired') < i('r.permit:granted'));
  assert.ok(i('r.permit:granted') < i('r.tx:commit'));
  assert.ok(i('r.tx:commit') < i('r.cache:written'));
  assert.ok(i('r.cache:written') < i('r.unlock:released'));
  const fields = w.redis.keys[PW.Redis.hashName('2026-12-04')].fields;
  assert.equal(fields['s:15'], '7:1:345');
  assert.match(fields['v:7'], /^15:1:\d+:1000$/);
  assert.equal(Object.keys(w.redis.keys).filter((k) => k.startsWith('parking:lock:')).length, 0, 'lock released');
  const sem = w.redis.keys[PW.Redis.semName(10)];
  assert.equal(sem.available, 10, 'permit returned');
});

test('dashboard: 1 statement when not cached, 0 when fresh, 0 when sold out (QueryCountIT)', () => {
  const PW = load();
  const w = PW.World.create();
  w.redis.keys = {};
  const poll = () => {
    const req = PW.makeReq(1, 'A');
    return PW.runSilently(w, [{ req, flow: (ww, r) => PW.Flows.dashboard(ww, r) }]).steps;
  };
  assert.equal(statements(poll()), 1, 'not cached');
  assert.equal(statements(poll()), 0, 'cached');
  PW.World.fillAllSpaces(w);
  w.redis.keys[PW.Redis.hashName('2026-12-04')].fields.complete = '0'; // force one reload: it sees the date sold out
  assert.equal(statements(poll()), 1, 'reload that discovers sold out');
  assert.equal(statements(poll()), 0, 'sold out (memory)');
  assert.ok(w.inst.A.finalDays['2026-12-04']);
});

test('FIFO handoff: the waiter behind a success is answered without a transaction (ReservationCoordinationIT)', () => {
  const PW = load();
  const sc = PW.scenario('same');
  const w = sc.setup();
  const specs = PW.reserveSpecs(w, sc, 15);
  const { steps } = PW.runSilently(w, specs);
  const alice = steps.filter((s) => s.req.user === 1);
  const bob = steps.filter((s) => s.req.user === 2);
  assert.ok(alice.some((s) => s.branch === 'r.lock' && s.result === 'queued'), 'Alice queued');
  assert.ok(bob.some((s) => s.result === 'commit'), 'Bob committed');
  assert.ok(!alice.some((s) => s.branch === 'r.tx'), 'Alice ran no transaction');
  assert.ok(alice.some((s) => s.branch === 'r.recheck' && s.result === 'decided'));
  // Alice's answer comes after Bob's unlock, and after her own unlock.
  const unlockBob = steps.findIndex((s) => s.req.user === 2 && s.branch === 'r.unlock');
  const wake = steps.findIndex((s) => s.req.user === 1 && s.branch === 'r.lock' && s.result === 'acquired');
  assert.ok(unlockBob < wake);
  assert.equal(w.pg.reservations.filter((r) => r.space_id === 15).length, 1);
  assert.equal(w.pg.wallets.find((x) => x.user_id === 1).balance_cents, 2500, 'Alice not charged');
  assert.equal(w.browser.message.text, 'This parking space is already reserved for that date.');
});

test('lost cache write is repaired from PostgreSQL (ReservationCoordinationIT.lostCacheWriteIsRepairedFromPostgreSql)', () => {
  const PW = load();
  const sc = PW.scenario('lost');
  const w = sc.setup();
  const h = PW.Redis.hashName('2026-12-04');
  assert.equal(w.redis.keys[h].fields['s:33'], undefined, 'write lost');
  assert.ok(w.pg.reservations.some((r) => r.space_id === 33 && r.user_id === 2), 'but committed');
  const { steps } = PW.runSilently(w, PW.reserveSpecs(w, sc, 33));
  assert.ok(steps.some((s) => s.branch === 'r.repair'));
  assert.ok(w.redis.keys[h].fields['s:33'], 'repaired by reload');
  assert.equal(w.pg.wallets.find((x) => x.user_id === 1).balance_cents, 2500);
  assert.equal(w.browser.message.text, 'This parking space is already reserved for that date.');
});

test('Redis down: reservation 503 + Retry-After, nothing written; the board still works (RedisUnavailableIT)', () => {
  const PW = load();
  const sc = PW.scenario('reserve-redisdown');
  const w = sc.setup();
  const before = w.pg.reservations.length;
  const { steps } = PW.runSilently(w, PW.reserveSpecs(w, sc, 15));
  const resp = steps.find((s) => s.http && s.http.startsWith('HTTP 503'));
  assert.ok(resp && /Retry-After: 1/.test(resp.http));
  assert.equal(w.pg.reservations.length, before);
  assert.ok(!steps.some((s) => s.branch === 'r.tx'), 'no transaction');
  assert.equal(w.browser.board.spaces.length, 80, 'board from PostgreSQL');
});

test('window closed: 409 with no Redis and no SQL for the server request', () => {
  const PW = load();
  const sc = PW.scenario('closed');
  const w = sc.setup();
  const { steps } = PW.runSilently(w, PW.reserveSpecs(w, sc, 15));
  const server = steps.filter((s) => s.actor === 'A');
  assert.ok(steps.some((s) => s.http && s.http.includes('RESERVATION_CLOSED')));
  assert.equal(server.flatMap((s) => s.redis).length, 0);
  assert.equal(server.flatMap((s) => s.sql).length, 0);
});

test('three instances: A reloads, B falls back to PostgreSQL, C reads the fresh copy', () => {
  const PW = load();
  const sc = PW.scenario('instances');
  const w = sc.setup();
  const { steps } = PW.runSilently(w, sc.specs(w));
  const by = (inst) => steps.filter((s) => s.req.inst === inst && s.branch);
  assert.ok(by('A').some((s) => s.branch === 'd.reload'));
  assert.ok(by('B').some((s) => s.branch === 'd.reloadLock' && s.result === 'no'));
  assert.ok(by('B').some((s) => s.branch === 'd.fallback' && s.result === 'query'));
  assert.ok(by('C').some((s) => s.branch === 'd.fresh' && s.result === 'yes'));
});

test('stale cache is never served: reload first', () => {
  const PW = load();
  const sc = PW.scenario('stale');
  const w = sc.setup();
  const { steps } = PW.runSilently(w, sc.specs(w));
  assert.ok(steps.some((s) => s.branch === 'd.fresh' && s.result === 'no'));
  assert.ok(steps.some((s) => s.branch === 'd.reload'));
});

test('deterministic: the same scenario gives the same steps twice', () => {
  const PW = load();
  const run = () => {
    const sc = PW.scenario('same');
    const w = sc.setup();
    return PW.runSilently(w, PW.reserveSpecs(w, sc, 15)).steps.map((s) => `${s.req.label}|${s.title}|${s.t}`);
  };
  const a = run();
  const b = run();
  assert.deepEqual(a.map((x) => x.split('|').slice(0, 2).join('|')), b.map((x) => x.split('|').slice(0, 2).join('|')));
});

test('story metadata: every step has a known phase; presentation mode hides only plumbing, never an outcome', () => {
  const PW = load();
  const READ = ['request', 'memory', 'cache', 'reload', 'fallback', 'answer'];
  const WRITE = ['request', 'cache', 'lock', 'recheck', 'permit', 'tx', 'write', 'unlock', 'answer'];
  for (const sc of PW.Scenarios) {
    const w = sc.setup();
    const specs = sc.specs ? sc.specs(w) : PW.reserveSpecs(w, sc, sc.suggest);
    const { steps } = PW.runSilently(w, specs);
    const known = sc.chapter === '3a' ? READ : WRITE;
    for (const s of steps) {
      assert.ok(s.ph && (known.includes(s.ph) || READ.includes(s.ph)), `${sc.id}: "${s.title}" has phase ${s.ph}`);
      assert.ok(s.tier === undefined || s.tier === 'tech', `${sc.id}: "${s.title}" tier ${s.tier}`);
      // Failures, rollbacks, waits and commits are always part of the story.
      if (['reject', 'rollback', 'wait', 'commit'].includes(s.outcome)) assert.notEqual(s.tier, 'tech', `${sc.id}: "${s.title}" is hidden`);
    }
    assert.ok(steps.some((s) => s.tier !== 'tech'), `${sc.id}: no story steps`);
    assert.ok(steps.some((s) => s.tier === 'tech') || sc.id === 'closed', `${sc.id}: no technical steps`);
    assert.ok(sc.takeaway && sc.takeaway.length > 20, `${sc.id}: takeaway`);
  }
});

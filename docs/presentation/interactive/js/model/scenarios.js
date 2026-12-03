/*
 * Scenario presets for chapters 3A and 3B. A scenario prepares the shared world (setup changes are made with the
 * same flows, run silently) and names the requests to present. Evidence labels say what backs each scenario.
 */
(function (g) {
  'use strict';
  const PW = g.PW;
  const W = PW.World;
  const F = PW.Flows;
  const R = PW.Redis;
  const T = PW.time;

  const CONFIRM_MS = 1200; // illustrative: the time a person takes to read the confirm dialog
  PW.CONFIRM_MS = CONFIRM_MS;
  let reqSeq = 0;
  const req = (user, inst, extra = {}) => ({ id: `r${++reqSeq}`, user, inst, label: W.person(user).name, ...extra });
  PW.makeReq = req;

  const silentLoad = (w, inst = 'A') => PW.runSilently(w, [{ req: req(1, inst), flow: F.pageLoad }]);
  const at = (w, ms) => {
    w.t += ms;
  };
  const date = (w) => W.targetDate(w);

  const V = (text) => ({ kind: 'verified', text });
  const I = (text) => ({ kind: 'impl', text });
  const X = (text) => ({ kind: 'illustrative', text });
  const SIM = X('Timings are simulated, not measured');

  const S = [];
  PW.Scenarios = S;
  PW.scenario = (id) => S.find((s) => s.id === id);

  // ------------------------------------------------------------------------------------------- 3A dashboard read
  S.push({
    id: 'load', takeaway: 'A fresh shared cache answers the board with no database query at all.', ch: '3a', title: 'Open the page', blurb: 'Four requests at once, then the board from a fresh cache.',
    evidence: [V('QueryCountIT.dashboardIsOneQueryWhenNotCachedAndNoneOnceCached (cached board: 0 statements)'), V('PoolExhaustionIT.cachedDashboardAnswersWithoutTakingAConnection'), SIM],
    setup: () => W.create(),
    specs: (w) => [{ req: req(1, 'A'), flow: F.pageLoad }],
  });
  S.push({
    id: 'empty', takeaway: 'An empty cache is refilled from PostgreSQL once; the next requests read the new copy.', ch: '3a', title: 'Cache empty', blurb: 'Redis restarted (no persistence): the first board request reloads.',
    evidence: [V('QueryCountIT: board not cached = 1 statement'), V('ReservationCoordinationIT.answersAreTheSameWithAnEmptyAWarmAndASoldOutCache'), I('Redis runs without persistence (docker-compose.yml, Memorystore setup)'), SIM],
    setup: () => {
      const w = W.create();
      silentLoad(w);
      at(w, 15_000);
      w.redis.keys = {};
      return w;
    },
    specs: () => [{ req: req(1, 'A'), flow: F.poll }],
  });
  S.push({
    id: 'stale', takeaway: 'A stale copy is never shown: the instance reloads it from PostgreSQL first.', ch: '3a', title: 'Cache stale', blurb: 'The last full reload was 75 s ago: reload before answering.',
    evidence: [I('ReservationStateCache.occupancy + isFresh (60 s cache-refresh-interval)'), SIM],
    setup: () => {
      const w = W.create();
      silentLoad(w);
      at(w, 15_000);
      w.redis.keys[R.hashName(date(w))].fields.complete = String(w.t - 75_000);
      return w;
    },
    specs: () => [{ req: req(1, 'A'), flow: F.poll }],
  });
  S.push({
    id: 'busy', takeaway: 'Only one instance reloads. The others ask PostgreSQL once and reuse that answer for a second.', ch: '3a', title: 'Stale, another instance reloading', blurb: 'Instance B holds the reload lock: A asks PostgreSQL, then reuses that answer.',
    evidence: [I('ReservationStateCache.reload (tryLock 0) + databaseOccupancy (1 s memo)'), X('Instance B\'s reload is shown in progress, not run'), SIM],
    setup: () => {
      const w = W.create();
      silentLoad(w);
      at(w, 15_000);
      w.redis.keys[R.hashName(date(w))].fields.complete = String(w.t - 75_000);
      w.redis.keys[R.reloadName(date(w))] = { type: 'lock', holder: { id: 'rB', label: 'Bob', inst: 'B' }, expireAt: w.t + 9_600 };
      return w;
    },
    specs: (w) => [
      { req: req(1, 'A'), flow: F.poll },
      { req: req(3, 'A'), flow: (ww, r) => F.poll(ww, r, { compact: true }), at: w.t + 400 },
    ],
  });
  S.push({
    id: 'soldout', takeaway: 'When all 80 are taken the answer can never change, so each instance keeps it in memory.', ch: '3a', title: 'Sold out', blurb: 'All 80 taken: checked once, then answered from instance memory.',
    evidence: [V('QueryCountIT: sold out = 0 statements'), V('ReservationCoordinationIT.soldOutDateIsTrustedOnlyWhenItsSnapshotIsComplete'), SIM],
    setup: () => {
      const w = W.create();
      W.fillAllSpaces(w);
      W.writeFullCache(w, date(w), w.t - 5_000);
      w.redis.keys[R.hashName(date(w))].fields.final = '1';
      silentLoad(w, 'B'); // Alice's first page load landed on instance B
      at(w, 15_000);
      return w;
    },
    specs: (w) => [
      { req: req(1, 'A'), flow: F.poll },
      { req: req(1, 'A'), flow: F.poll, at: w.t + 15_000 },
    ],
  });
  S.push({
    id: 'redisdown', takeaway: 'Without Redis the board still works, from PostgreSQL, at most one query per second per instance.', ch: '3a', title: 'Redis unavailable', blurb: 'The board falls back to PostgreSQL, at most once per second per instance.',
    evidence: [V('RedisUnavailableIT.apiAnswers503ForReservationsButStillServesDepositsAndTheDashboard'), I('databaseOccupancy 1 s memo'), SIM],
    setup: () => {
      const w = W.create();
      silentLoad(w);
      at(w, 15_000);
      w.redis.up = false;
      return w;
    },
    specs: (w) => [
      { req: req(1, 'A'), flow: F.poll },
      { req: req(3, 'A'), flow: (ww, r) => F.poll(ww, r, { compact: true }), at: w.t + 400 },
    ],
  });
  S.push({
    id: 'instances', takeaway: 'Three instances share one cache: one reloads, one asks PostgreSQL, one reads the new copy.', ch: '3a', title: 'Three instances', blurb: 'Stale cache, three users on three instances: one reloads, one asks PostgreSQL, one reads the new copy.',
    evidence: [I('Shared Redis cache, per-instance memory, reload lock'), X('Request routing to instances is illustrative'), SIM],
    setup: () => {
      const w = W.create();
      silentLoad(w);
      at(w, 15_000);
      w.redis.keys[R.hashName(date(w))].fields.complete = String(w.t - 75_000);
      return w;
    },
    specs: (w) => [
      { req: req(1, 'A'), flow: F.poll },
      { req: req(2, 'B'), flow: (ww, r) => F.poll(ww, r, { compact: true }), at: w.t + 2 },
      { req: req(3, 'C'), flow: (ww, r) => F.poll(ww, r, { compact: true }), at: w.t + 60 },
    ],
  });

  // ------------------------------------------------------------------------------------------- 3B reservation write
  const base3b = (mut) => {
    const w = W.create();
    if (mut) mut(w);
    silentLoad(w);
    at(w, 2_000);
    return w;
  };
  const serverOnly = (w, user, inst, spaceId, vehicleId) =>
    PW.runSilently(w, [{ req: req(user, inst, { spaceId, vehicleId, noBrowser: true }), flow: F.reserveClick }]);

  S.push({
    id: 'happy', takeaway: 'Lock, permit and one transaction: the space and the money move together, or not at all.', ch: '3b', title: 'Reserve a free space', blurb: 'Lock, permit, one transaction, cache update, unlock.', suggest: 15,
    evidence: [V('QueryCountIT.reservationIssuesOnlyTheStatementsItNeeds (new = 4 statements)'), V('ReservationServiceTest: runs under the space lock and a permit, and is cached'), SIM],
    setup: () => base3b(),
  });
  S.push({
    id: 'low', takeaway: 'The debit only happens if the money is there; otherwise the whole transaction is undone.', ch: '3b', title: 'Not enough money', blurb: 'The conditional debit changes 0 rows: everything rolls back.', suggest: 15,
    evidence: [V('QueryCountIT: insufficient balance = 3 statements, then rollback'), V('ReservationConcurrencyIT.failedReservationsRollBackCompletely'), SIM],
    setup: () => base3b((w) => {
      w.pg.wallets.find((x) => x.user_id === 1).balance_cents = 600;
    }),
  });
  S.push({
    id: 'taken', takeaway: 'The screen can be up to 15 s old. The server checks the facts and refuses without a transaction.', ch: '3b', title: 'Free on screen, taken in fact', blurb: 'Bob reserved space 22 after Alice\'s last refresh.', suggest: 22,
    evidence: [V('QueryCountIT: space taken = 1 read, no transaction'), I('The page refreshes the board every 15 s (dashboard.ts:6)'), SIM],
    setup: () => {
      const w = base3b();
      serverOnly(w, 2, 'B', 22, 11);
      at(w, 3_000);
      return w;
    },
  });
  S.push({
    id: 'same', takeaway: 'One lock per space, in arrival order. The second in line is told "taken" without touching the money.', ch: '3b', title: 'Same space, same moment', blurb: 'Bob\'s request reaches Redis 2 ms earlier: Alice waits in line, then loses without a transaction.', suggest: 15,
    evidence: [V('ReservationCoordinationIT.waitersBehindASuccessfulReservationAreRejectedWithoutATransaction'), V('ConcurrencyControlIT: the lock is FIFO across instances'), SIM],
    setup: () => base3b(),
    rivals: (w, t0, space) => [{ req: req(2, 'B', { spaceId: space, vehicleId: 11 }), flow: F.reserveClick, at: t0 + CONFIRM_MS - 2 }],
  });
  S.push({
    id: 'retry', takeaway: 'Repeating the same request returns the original reservation. Nobody is charged twice.', ch: '3b', title: 'Retry after a lost answer', blurb: 'The reservation succeeded but the answer never arrived. The same POST again.', suggest: 15, retry: true,
    evidence: [V('ReservationIdempotencyIT.retryAfterSuccessReturnsTheOriginalReservationAndChargesOnce'), V('QueryCountIT: retry = 0 statements'), SIM],
    setup: () => {
      const w = base3b();
      serverOnly(w, 1, 'A', 15, 7);
      at(w, 1_500);
      return w;
    },
  });
  S.push({
    id: 'lost', takeaway: 'If the cache missed a reservation, PostgreSQL still refuses the double booking, and the cache is repaired.', ch: '3b', title: 'Lost cache write', blurb: 'Bob\'s reservation of space 33 committed, but its cache write failed.', suggest: 33,
    evidence: [V('ReservationCoordinationIT.lostCacheWriteIsRepairedFromPostgreSql (the test deletes the fields)'), X('The failed write is injected here'), SIM],
    setup: () => {
      const w = base3b();
      w.redis.failWrites = 1;
      serverOnly(w, 2, 'B', 33, 11);
      at(w, 3_000);
      return w;
    },
  });
  S.push({
    id: 'reserve-redisdown', takeaway: 'No coordination, no reservation: it fails closed before PostgreSQL is touched. Retrying is safe.', ch: '3b', title: 'Redis unavailable', blurb: 'Reservations fail closed with 503 before touching PostgreSQL.', suggest: 15,
    evidence: [V('RedisUnavailableIT.reservationsFailClosedWithoutTouchingPostgreSqlWhileDepositsKeepWorking'), V('GlobalExceptionHandlerTest: 503 + Retry-After'), SIM],
    setup: () => {
      const w = base3b();
      w.redis.up = false;
      return w;
    },
  });
  S.push({
    id: 'closed', takeaway: 'Before 20:00 the server refuses at once, with no Redis and no database work.', ch: '3b', title: 'Before 20:00', blurb: 'The page refuses; a request that skips the page gets 409 with no I/O.', suggest: 15, direct: true,
    evidence: [V('ReservationWindowIT / ReservationWindowTest: closed before 20:00'), V('PoolExhaustionIT.closedWindowIsAnsweredWithoutWaitingForAConnection'), I('The page uses the open flag of its last poll (dashboard.ts:99)'), SIM],
    setup: () => {
      const w = W.create({ t: T.ict(2026, 12, 3, 19, 59, 50) });
      silentLoad(w);
      at(w, 4_000);
      return w;
    },
  });

  /** The specs for a reservation started by clicking `space` in the replica. */
  PW.reserveSpecs = (w, scenario, space) => {
    const b = w.browser;
    const vehicleId = b.selectedVehicleId || 7;
    const t0 = w.t;
    const own = { req: req(1, 'A', { spaceId: space, vehicleId, retry: !!(scenario && scenario.retry), direct: !!(scenario && scenario.direct) }), flow: F.reserveClick, at: t0 };
    const rivals = scenario && scenario.rivals ? scenario.rivals(w, t0, space) : [];
    return [own, ...rivals];
  };
})(globalThis);

/*
 * Scenarios of the sequence-diagram page. Each one is a world (from the walkthrough's tested setups, sometimes with
 * one injected condition) plus the requests to run. All behaviour comes from js/model (flows, stores, scheduler):
 * this file only composes it. The two wrapper flows below add the HTTP request and answer around the server code.
 */
(function (g) {
  'use strict';
  const PW = g.PW;
  const F = PW.Flows;
  const R = PW.Redis;
  const C = PW.C;
  const W = PW.World;
  const S = F.S;
  const base = (id) => PW.scenario(id).setup();
  const req = (user, inst, extra) => PW.makeReq(user, inst, extra);

  const V = (text) => ({ kind: 'verified', text });
  const I = (text) => ({ kind: 'impl', text });
  const U = (text) => ({ kind: 'untested', text });
  const SIM = { kind: 'sim', text: 'Times are simulated (illustrative), not measured' };

  /** POST /api/reservations → ReservationService.reserve → GlobalExceptionHandler → answer. */
  function* reserveFlow(w, r) {
    const I0 = r.inst;
    yield S({
      title: `${r.label} asks to reserve space ${r.spaceId}`,
      note: r.delay ? `${r.label} clicked first, but this request needs ${r.delay} ms longer to reach the server.` : `The request lands on server instance ${I0}.`,
      actor: 'browser', http: `POST /api/reservations  {"spaceId": ${r.spaceId}, "vehicleId": ${r.vehicleId}}   Authorization: Bearer <JWT>`,
      method: 'DashboardPage.reserve(space) → api.reserve(spaceId, vehicleId)', src: 'frontend/src/app/dashboard/dashboard.ts:93-114',
      moves: [{ from: 'browser', to: I0, label: 'POST /api/reservations', kind: 'req', plain: `reserve space ${r.spaceId}` }],
      dt: C.net.http + (r.delay || 0), ph: 'request',
    });
    let res;
    try {
      const body = yield* F.reserve(w, r);
      res = { status: 201, body, replay: !!body.replay };
    } catch (e) {
      res = F.toHttp(e);
    }
    const ok = res.status === 201;
    yield S({
      title: ok ? (res.replay ? `201 again: ${r.label} gets the original reservation, charged once` : `201 Created: space ${r.spaceId} is ${r.label}'s`)
        : res.status === 503 ? '503: busy, try again in 1 second. Nothing was written'
          : res.status === 500 ? '500: the server reports an error. Nothing was charged'
            : `${res.status}: ${res.detail}`,
      note: res.untested ? 'Expected from reading the code; this case has not been tested.' : null,
      actor: I0,
      http: ok
        ? `HTTP 201  {"id": ${res.body.id}, "spaceId": ${r.spaceId}, "date": "${res.body.date}", "plate": "${res.body.plate}", "priceCents": ${res.body.priceCents}}`
        : `HTTP ${res.status}${res.retryAfter ? '  Retry-After: 1' : ''}  {"code": "${res.code}", "detail": "${res.detail}"}`,
      moves: [{ from: I0, to: 'browser', label: ok ? '201 Created' : `${res.status} ${res.code}`, kind: 'resp', fail: !ok,
        plain: ok ? (res.replay ? 'yours already (201)' : 'reserved (201)') : res.status === 503 ? 'try again (503)' : res.status === 500 ? 'error (500)' : res.code === 'INSUFFICIENT_BALANCE' ? 'not enough money (409)' : 'taken (409)' }],
      outcome: ok ? 'ok' : 'reject', dt: C.net.http, ph: 'answer', pr: String(res.status), result: res,
    });
    return res;
  }

  /** GET /api/spaces (the 15 s board refresh) → dashboard → occupancy. The model's first caption ("15 seconds
   *  later…") follows on from the walkthrough's page load; here it gets a standalone one. Nothing else changes. */
  function* boardFlow(w, r, inner) {
    const g2 = (inner || F.poll)(w, r);
    let v = g2.next();
    let first = true;
    while (!v.done) {
      const y = v.value;
      if (first && y && y.title) {
        first = false;
        y.say = `${r.label}'s page asks the server for the parking board`;
        y.sayNote = `An open page does this when it loads and then every 15 seconds. This request lands on server ${r.inst}.`;
      }
      v = g2.next(yield y);
    }
    return v.value;
  }

  const reserveSpec = (user, inst, spaceId, vehicleId, at, extra) => ({ req: req(user, inst, { spaceId, vehicleId, ...extra }), flow: reserveFlow, at });
  const boardSpec = (user, inst, at) => ({ req: req(user, inst), flow: boardFlow, at });
  /** The walkthrough's own board specs, each request opened with the same standalone caption. */
  const boardSpecsOf = (id, w) => PW.scenario(id).specs(w).map((sp) => ({ ...sp, flow: (ww, r) => boardFlow(ww, r, sp.flow) }));

  /** Every database permit held by other requests, for longer than the 3 s wait. */
  function fillPermits(w, ms) {
    const n = C.permits[w.profile];
    const name = R.semName(n);
    const k = w.redis.keys[name] || (w.redis.keys[name] = { type: 'semaphore', size: n, available: n, permits: {} });
    while (Object.keys(k.permits).length < n) {
      w.seq.permit += 1;
      k.permits[(0x9e3779b1 * w.seq.permit >>> 0).toString(16).padStart(8, '0')] = w.t + ms;
    }
    k.available = 0;
  }

  const L = [];
  PW.SeqScenarios = L;
  PW.seqScenario = (id) => L.find((s) => s.id === id);

  // ===================================================================================== 3A Reading spaces
  L.push({
    id: 'hit', ch: '3a', group: 'main', title: 'Cache hit',
    blurb: 'The shared cache is fresh, so the board comes from Redis with no database query.',
    evidence: [V('QueryCountIT: 0 statements once cached'), V('PoolExhaustionIT.cachedDashboardAnswersWithoutTakingAConnection'), SIM],
    setup: () => base('load'), specs: (w) => [boardSpec(1, 'A', w.t)],
  });
  L.push({
    id: 'miss', ch: '3a', group: 'main', title: 'Cache miss',
    blurb: 'The cache key is gone (it expired, or Redis restarted without persistence): one server refills it from PostgreSQL.',
    evidence: [V('QueryCountIT: board not cached = 1 statement'), V('ReservationCoordinationIT.answersAreTheSameWithAnEmptyAWarmAndASoldOutCache'), SIM],
    setup: () => base('empty'), specs: (w) => [boardSpec(1, 'A', w.t)],
  });
  L.push({
    id: 'stale', ch: '3a', group: 'main', title: 'Stale cache, then refresh',
    blurb: 'The last full refresh was 75 s ago (over 60 s): the server refreshes the cache before answering. A stale copy is never shown.',
    evidence: [I('ReservationStateCache.occupancy / isFresh / reload'), SIM],
    setup: () => base('stale'), specs: (w) => [boardSpec(1, 'A', w.t)],
  });
  L.push({
    id: 'busy', ch: '3a', group: 'adv', title: 'Refresh already running elsewhere',
    blurb: 'Another server holds the refresh lock: this one asks PostgreSQL once and reuses that answer for 1 second.',
    evidence: [I('ReservationStateCache.reload (tryLock 0 s) / databaseOccupancy (1 s memo)'), SIM],
    setup: () => base('busy'), specs: (w) => [boardSpec(1, 'A', w.t), boardSpec(3, 'A', w.t + 400)],
  });
  L.push({
    id: 'instances', ch: '3a', group: 'adv', title: 'Three servers at once',
    blurb: 'Stale cache, three users on three servers: one refreshes, one asks PostgreSQL, one reads the new copy.',
    evidence: [I('One refresh lock per date; the others never wait for it'), SIM],
    setup: () => base('instances'), specs: (w) => boardSpecsOf('instances', w),
  });
  L.push({
    id: 'soldout', ch: '3a', group: 'adv', title: 'Sold out: kept in server memory',
    blurb: 'All 80 spaces are taken. The answer can never change, so the server keeps it and later skips Redis.',
    evidence: [V('QueryCountIT: sold out = 0 statements'), V('ReservationCoordinationIT.soldOutDateIsTrustedOnlyWhenItsSnapshotIsComplete'), SIM],
    setup: () => base('soldout'), specs: (w) => boardSpecsOf('soldout', w),
  });
  L.push({
    id: 'redisdown3a', ch: '3a', group: 'adv', title: 'Redis unavailable',
    blurb: 'Redis does not answer: the board comes from PostgreSQL, at most one query per second per server.',
    evidence: [V('RedisUnavailableIT: the dashboard keeps working'), SIM],
    setup: () => base('redisdown'), specs: (w) => [boardSpec(1, 'A', w.t)],
  });
  L.push({
    id: 'oom3a', ch: '3a', group: 'adv', title: 'Redis memory full',
    blurb: 'Redis is full and refuses writes (noeviction). Reading still works; the refresh is refused, so the board comes from PostgreSQL.',
    evidence: [U('Not tested against a full Redis: expected from the code (RedisException → PostgreSQL) and Redis OOM rules'), SIM],
    untested: true,
    setup: () => {
      const w = base('stale');
      w.redis.oom = true;
      return w;
    },
    specs: (w) => [boardSpec(1, 'A', w.t)],
  });

  // ===================================================================================== 3B Reserving a space
  L.push({
    id: 'success', ch: '3b', group: 'main', title: 'Successful reservation',
    blurb: 'Cache check, lock, check again, permit, one transaction, cache update, unlock.',
    evidence: [V('QueryCountIT.reservationIssuesOnlyTheStatementsItNeeds (4 statements)'), V('ReservationServiceTest'), SIM],
    setup: () => base('happy'), specs: (w) => [reserveSpec(1, 'A', 15, 7, w.t)],
  });
  L.push({
    id: 'same', ch: '3b', group: 'main', title: 'Same space, same moment',
    blurb: 'Bob\'s request reaches Redis 2 ms before Alice\'s. Alice waits in line, then hears "taken" without a transaction.',
    evidence: [V('ReservationCoordinationIT.waitersBehindASuccessfulReservationAreRejectedWithoutATransaction'), V('ConcurrencyControlIT'), SIM],
    setup: () => base('happy'), specs: (w) => [reserveSpec(2, 'B', 15, 11, w.t), reserveSpec(1, 'A', 15, 7, w.t + 2)],
  });
  L.push({
    id: 'fifo', ch: '3b', group: 'main', title: 'Queue order (FIFO)',
    blurb: 'Alice clicks first, but Bob\'s request reaches Redis first. The line follows Redis order: Bob, Alice, Carol. Bob cannot pay, so Alice, next in line, wins.',
    evidence: [V('ConcurrencyControlIT.spaceLockGrantsWaitersInArrivalOrderAcrossInstances'), I('Order = when each lock request ran in Redis (RPUSH), not when the user clicked'), SIM],
    setup: () => {
      const w = base('happy');
      w.pg.wallets.find((x) => x.user_id === 2).balance_cents = 600;
      return w;
    },
    specs: (w) => [
      reserveSpec(1, 'A', 15, 7, w.t, { delay: 9 }),
      reserveSpec(2, 'B', 15, 11, w.t + 5),
      reserveSpec(3, 'C', 15, 12, w.t + 12),
    ],
  });
  L.push({
    id: 'parallel', ch: '3b', group: 'main', title: 'Different spaces, same moment',
    blurb: 'Alice wants 15 and Bob wants 16: two different locks, so neither waits. Both take a database permit.',
    evidence: [I('One lock per (date, space): SpaceLocks.lockName'), V('ConcurrencyControlIT'), SIM],
    setup: () => base('happy'), specs: (w) => [reserveSpec(1, 'A', 15, 7, w.t), reserveSpec(2, 'B', 16, 11, w.t + 1)],
  });
  L.push({
    id: 'permits', ch: '3b', group: 'main', title: 'All database permits busy',
    blurb: 'All 10 permits are in use by other reservations for longer than the 3 s wait: the request gives up with 503 before touching PostgreSQL.',
    evidence: [I('DbPermits.callWithPermit: tryAcquire(3 s) → trySetPermits → tryAcquire(0) → 503'), SIM],
    setup: () => {
      const w = base('happy');
      fillPermits(w, 12_000);
      return w;
    },
    specs: (w) => [reserveSpec(1, 'A', 15, 7, w.t)],
  });

  L.push({
    id: 'low', ch: '3b', group: 'adv', title: 'Not enough money',
    blurb: 'The conditional debit changes 0 rows: the transaction rolls back and the space stays free.',
    evidence: [V('QueryCountIT: 3 statements, then rollback'), V('ReservationConcurrencyIT.failedReservationsRollBackCompletely'), SIM],
    setup: () => base('low'), specs: (w) => [reserveSpec(1, 'A', 15, 7, w.t)],
  });
  L.push({
    id: 'locktimeout', ch: '3b', group: 'adv', title: 'Lock wait timeout (holder crashed)',
    blurb: 'A crashed server still holds space 15\'s lock (20 s lease). Alice waits 10 s, then gets 503. When the lease ends, Bob gets the lock, and PostgreSQL still decides the space.',
    evidence: [V('ConcurrencyControlIT.lockWaitIsBoundedAndATimedOutWaiterLeavesTheQueue'), I('SpaceLocks: wait 10 s, lease 20 s, no watchdog'), U('The crash is injected; this exact case is not covered by a test'), SIM],
    setup: () => {
      const w = base('happy');
      const name = R.lockName(W.targetDate(w), 15);
      w.redis.keys[name] = { type: 'fairlock', holder: { id: 'crashed', label: 'Dan', inst: 'C', crashed: true }, holderUntil: w.t + 18_000, expireAt: null, queue: [] };
      return w;
    },
    specs: (w) => [reserveSpec(1, 'A', 15, 7, w.t), reserveSpec(2, 'B', 15, 11, w.t + 19_000)],
  });
  L.push({
    id: 'lost', ch: '3b', group: 'adv', title: 'Cache write lost',
    blurb: 'Bob\'s reservation of 33 committed, but its cache write failed. PostgreSQL still refuses Alice\'s double booking, and the cache is repaired.',
    evidence: [V('ReservationCoordinationIT.lostCacheWriteIsRepairedFromPostgreSql'), I('The failed write is injected here'), SIM],
    setup: () => base('lost'), specs: (w) => [reserveSpec(1, 'A', 33, 7, w.t)],
  });
  L.push({
    id: 'redisdown', ch: '3b', group: 'adv', title: 'Redis unavailable',
    blurb: 'No coordination, no reservation: 503 before PostgreSQL is touched. Retrying is safe.',
    evidence: [V('RedisUnavailableIT.reservationsFailClosedWithoutTouchingPostgreSqlWhileDepositsKeepWorking'), V('GlobalExceptionHandlerTest'), SIM],
    setup: () => base('reserve-redisdown'), specs: (w) => [reserveSpec(1, 'A', 15, 7, w.t)],
  });
  L.push({
    id: 'oom', ch: '3b', group: 'adv', title: 'Redis memory full',
    blurb: 'Redis is full and refuses writes. The cache read works, but the lock needs a write: refused twice, then 503. Nothing reaches PostgreSQL.',
    evidence: [U('Not tested against a full Redis: expected from SpaceLocks (one retry) and Redis OOM rules'), SIM],
    untested: true,
    setup: () => {
      const w = base('happy');
      w.redis.oom = true;
      return w;
    },
    specs: (w) => [reserveSpec(1, 'A', 15, 7, w.t)],
  });
  L.push({
    id: 'diskfull', ch: '3b', group: 'adv', title: 'PostgreSQL disk full',
    blurb: 'The INSERT cannot be written. The transaction rolls back, the permit and lock are released, nothing is charged. The answer is expected to be 500.',
    evidence: [U('Not tested: SQLSTATE 53100 is not mapped by GlobalExceptionHandler, so Spring answers 500 (from reading Spring 7.1 / Hibernate)'), SIM],
    untested: true,
    setup: () => {
      const w = base('happy');
      w.pg.diskFull = true;
      return w;
    },
    specs: (w) => [reserveSpec(1, 'A', 15, 7, w.t)],
  });
  L.push({
    id: 'retry', ch: '3b', group: 'adv', title: 'Retry after a lost answer',
    blurb: 'The reservation worked but the answer was lost. The same request again returns the original reservation, charged once.',
    evidence: [V('ReservationIdempotencyIT.retryAfterSuccessReturnsTheOriginalReservationAndChargesOnce'), V('QueryCountIT: 0 statements'), SIM],
    setup: () => base('retry'), specs: (w) => [reserveSpec(1, 'A', 15, 7, w.t, { retry: true })],
  });
  L.push({
    id: 'taken', ch: '3b', group: 'adv', title: 'Free on screen, taken in fact',
    blurb: 'Bob took space 22 after Alice\'s last board refresh. The server checks and refuses without a transaction.',
    evidence: [V('QueryCountIT: space taken = 1 read, no transaction'), SIM],
    setup: () => base('taken'), specs: (w) => [reserveSpec(1, 'A', 22, 7, w.t)],
  });

  PW.SeqFlows = { reserveFlow, boardFlow };
})(globalThis);

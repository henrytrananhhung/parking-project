/*
 * The application's behaviour as generator functions that mirror the Java/TypeScript methods branch for branch.
 * Each `yield S({...})` is one presentable step; the state change it describes has already happened when it is
 * yielded. Exceptions mirror the Java ones (BusinessException, CapacityExceededException, RedisException) and
 * try/finally blocks mirror the real ones (lock and permit always released).
 */
(function (g) {
  'use strict';
  const PW = g.PW;
  const C = PW.C;
  const T = PW.time;
  const R = PW.Redis;
  const P = PW.Pg;
  const W = PW.World;
  const SRC = C.src;
  const SQL = C.sql;
  const NET = C.net;

  const F = (PW.Flows = {});

  class BusinessError extends Error {
    constructor(code) {
      super(code);
      this.kind = 'biz';
      this.code = code;
    }
  }
  class CapacityError extends Error {
    constructor(what) {
      super(`capacity exceeded: ${what}`);
      this.kind = 'capacity';
    }
  }
  F.BusinessError = BusinessError;
  F.CapacityError = CapacityError;
  F.WAIT = (name, until) => ({ wait: name, until });

  function S(o) {
    return Object.assign({ dt: 0, moves: [], redis: [], sql: [], focus: {} }, o);
  }

  /**
   * Re-yields the steps of a delegated flow with some presentation fields set (phase, tier). Only metadata changes:
   * state, order and results are exactly those of the wrapped flow. keep(step, key) leaves a field as it is.
   */
  function* retag(gen, props, keep) {
    let r = gen.next();
    for (;;) {
      if (r.done) return r.value;
      const v = r.value;
      if (v && !v.wait) for (const [k, val] of Object.entries(props)) if (!(keep && keep(v, k))) v[k] = val;
      r = gen.next(yield v);
    }
  }
  F.retag = retag;
  F.S = S;
  const sec = (ms) => T.dur(ms);
  const money = PW.money;

  // ============================================================================================ HTTP mapping
  /** GlobalExceptionHandler: business codes keep their status; Redis and capacity errors become 503 + Retry-After. */
  F.toHttp = function toHttp(e) {
    if (e.kind === 'biz') {
      const [status, detail] = C.errors[e.code];
      return { status, code: e.code, detail };
    }
    if (e.kind === 'redis' || e.kind === 'capacity') {
      const [status, detail] = C.errors.TEMPORARILY_UNAVAILABLE;
      return { status, code: 'TEMPORARILY_UNAVAILABLE', detail, retryAfter: C.retryAfterSeconds };
    }
    // Not handled by GlobalExceptionHandler (e.g. SQLSTATE 53100 disk_full becomes a generic JpaSystemException):
    // Spring's default error answer. From reading the code (Spring 7.1 / Hibernate translation); not tested.
    if (e.kind === 'pg') return { status: 500, code: 'INTERNAL_SERVER_ERROR', detail: 'Internal Server Error', untested: true };
    throw e;
  };

  // ============================================================================================ dashboard()
  /** ReservationService.dashboard(userId): the board for tomorrow. Not transactional. */
  F.dashboard = function* dashboard(w, req, opt = {}) {
    const I = req.inst;
    if (!opt.compact) {
      yield S({
        title: 'The board request reaches the dashboard method', tier: 'tech', ph: 'request',
        note: 'The user id comes from the token; nothing else is looked up yet.',
        actor: I, method: 'ReservationController.spaces(jwt) → reservationService.dashboard(CurrentUser.id(jwt))', src: SRC.ctrlSpaces,
      });
    }
    const date = W.targetDate(w);
    if (!opt.compact) {
      yield S({
        title: `Which day? Tomorrow in Vietnam time: ${T.shortDate(date)}`, tier: 'tech', ph: 'request',
        note: 'Worked out on the server from its clock. No input or output.',
        actor: I, method: 'window.targetDate()  // now(Asia/Ho_Chi_Minh).toLocalDate().plusDays(1)', src: SRC.targetDate,
      });
    }
    const rows = yield* F.occupancy(w, req, date);
    const spaces = rows.map((r) => ({
      id: r.spaceId,
      reserved: r.plate != null,
      plateSuffix: r.plate != null ? PW.suffix(r.plate) : null,
      mine: r.plate != null && r.userId != null && r.userId === req.user,
    }));
    if (!opt.compact) {
      const mine = spaces.filter((s) => s.mine).length;
      yield S({
        title: `80 rows: taken or free, last 3 plate characters, and "mine"`, tier: 'tech', ph: 'answer',
        note: mine ? `${mine} of them belong to ${req.label}.` : `"Mine" is the only part that depends on who is asking.`,
        actor: I, method: 'occupancyOf(holders) → ReservationMapper.toSpaceStatus(row, userId)', src: SRC.mapper,
        focus: { mem: ['knownSpaces'] },
      });
    }
    return { date, open: W.isOpen(w), opensAt: C.openTime, timezone: C.timezone, spaces };
  };

  /** ReservationStateCache.occupancy(date). */
  F.occupancy = function* occupancy(w, req, date) {
    const I = req.inst;
    const inst = w.inst[I];
    const name = R.hashName(date);
    const day = inst.finalDays[date];
    if (day) {
      yield S({
        title: 'Sold out: this instance answers from its own memory',
        note: 'No Redis, no database. Once all 80 spaces are taken, the answer can never change.',
        actor: I, method: 'finalDays.get(date)  // sold-out snapshot', src: SRC.occupancy,
        focus: { mem: ['finalDays'] }, branch: 'd.memory', result: 'yes', outcome: 'ok', ph: 'memory', pr: 'sold-out copy',
      });
      return W.occupancyOf(day.bySpace);
    }
    yield S({
      title: 'No sold-out copy in this instance\'s memory: ask Redis',
      actor: I, method: 'finalDays.get(date) == null', src: SRC.occupancy,
      focus: { mem: ['finalDays'] }, branch: 'd.memory', result: 'no', tier: 'tech', ph: 'memory', pr: 'no copy',
    });
    try {
      const fields = R.hgetall(w, name);
      const n = Object.keys(fields).length;
      const spacesKnown = Object.keys(fields).filter((f) => f.startsWith('s:')).length;
      yield S({
        title: n ? 'Read the shared reservation cache in Redis' : 'Read the shared reservation cache: nothing there',
        note: n ? `${spacesKnown} taken spaces are recorded in it.` : 'The key does not exist.',
        actor: I, method: 'hash(date).readAllMap()', src: SRC.occupancy,
        redis: [`HGETALL ${name}`],
        moves: [{ from: I, to: 'redis', label: 'HGETALL', kind: 'redis', back: n ? `${n} fields` : 'empty' }],
        focus: { redis: [name], fields: ['complete', 'final'] }, branch: 'd.redis', result: 'yes', dt: NET.redis, ph: 'cache', pr: n ? `${spacesKnown} spaces` : 'empty',
      });
      if ('final' in fields) {
        const snap = W.snapshotFromHash(fields);
        yield S({
          title: snap ? 'Marked sold out, and every space has a matching pair: trust it' : 'Marked sold out, but the pairs do not all match: do not trust it',
          note: 'Only a complete, consistent copy may be kept as final.',
          actor: I, method: 'DaySnapshot.fromHash(fields, knownSpaces()) → keepIfFinal', src: SRC.soldOut,
          focus: { redis: [name], fields: ['final'] }, branch: 'd.final', result: snap ? 'yes' : 'no', ph: 'cache', pr: snap ? 'sold out' : 'incomplete',
        });
        if (snap) {
          inst.finalDays = { [date]: snap };
          yield S({
            title: 'Keep the sold-out snapshot in this instance\'s memory',
            note: 'The next board request on this instance needs no Redis at all.',
            actor: I, method: 'finalDays.put(date, snapshot)', src: SRC.occupancy, focus: { mem: ['finalDays'] }, outcome: 'ok', ph: 'memory', pr: 'kept',
          });
          return W.occupancyOf(snap.bySpace);
        }
      }
      const complete = fields.complete != null ? Number(fields.complete) : null;
      const age = complete == null ? null : w.t - complete;
      if (complete != null && age < C.cacheRefreshMs) {
        yield S({
          title: `Fresh: the last full reload was ${sec(age)} ago, under 60 s`,
          note: 'So the copy is trusted as it is. No database query.',
          actor: I, method: `isFresh(complete)  // now − ${complete} < 60 000 ms`, src: SRC.isFresh,
          focus: { redis: [name], fields: ['complete'] }, branch: 'd.fresh', result: 'yes', outcome: 'ok', ph: 'cache', pr: 'fresh',
        });
        return W.occupancyOf(W.holdersFromHash(fields));
      }
      yield S({
        title: complete == null ? 'No reload stamp: this copy cannot be trusted' : `Stale: the last full reload was ${sec(age)} ago`,
        note: complete == null
          ? 'Without a reload stamp nobody knows how complete this copy is. Copy the reservations from PostgreSQL first.'
          : 'Over 60 s since the last full copy: a reservation whose cache write failed could be missing. A stale copy is never shown; copy it again from PostgreSQL first.',
        actor: I, method: 'isFresh(complete) == false → reload(date)', src: SRC.isFresh,
        focus: { redis: [name], fields: ['complete'] }, branch: 'd.fresh', result: 'no', outcome: 'warn', ph: 'cache', pr: complete == null ? 'no stamp' : 'stale',
      });
      const rows = yield* F.reload(w, req, date);
      if (rows) return W.occupancyOf(W.snapshotHolders(rows));
    } catch (e) {
      if (e.kind !== 'redis') throw e;
      if (e.oom) {
        yield S({
          title: 'Redis is full: it refuses the reload lock, so use PostgreSQL instead',
          note: 'A full Redis still answers reads but refuses writes. The board keeps working.',
          actor: I, method: 'reload(date): tryLock → RedisOutOfMemoryException → catch (RedisException) → databaseOccupancy(date)', src: SRC.occupancy,
          redis: [`EVAL tryLock ${R.reloadName(date)} (wait 0, lease 10 s)  → ${e.message}`],
          moves: [{ from: I, to: 'redis', label: 'LOCK', kind: 'redis', fail: true }],
          branch: 'd.redis', result: 'full', outcome: 'warn', dt: NET.redis, ph: 'reload', pr: 'refused (full)',
        });
        return yield* F.databaseOccupancy(w, req, date);
      }
      yield S({
        title: 'Redis does not answer: use PostgreSQL instead',
        note: 'The board keeps working without Redis. (Reservations would stop: they fail closed.)',
        actor: I, method: 'catch (RedisException e) → databaseOccupancy(date)', src: SRC.occupancy,
        redis: [`HGETALL ${name}  → ${e.message}`],
        moves: [{ from: I, to: 'redis', label: 'HGETALL', kind: 'redis', fail: true }],
        branch: 'd.redis', result: 'no', outcome: 'warn', dt: 500, ph: 'cache', pr: 'unreachable',
      });
    }
    return yield* F.databaseOccupancy(w, req, date);
  };

  W.snapshotHolders = (rows) => {
    const out = {};
    for (const r of rows) out[r.spaceId] = { vehicleId: r.vehicleId, userId: r.userId, plateSuffix: PW.suffix(r.plate) };
    return out;
  };

  /** ReservationStateCache.reload(date): one instance at a time, merge-only. Returns rows, or null if busy. */
  F.reload = function* reload(w, req, date) {
    const I = req.inst;
    const lockName = R.reloadName(date);
    const name = R.hashName(date);
    const got = R.tryLockNow(w, lockName, req, C.reloadLeaseMs);
    if (!got) {
      const holder = R.get(w, lockName).holder;
      yield S({
        title: `Instance ${holder.inst} is already reloading: do not wait for it`,
        note: 'The refresh lock stops two servers rewriting the cache at once. It is tried once, never waited for: this server answers from PostgreSQL instead.',
        actor: I, method: 'tryLock(0, 10 s) == false → Optional.empty()', src: SRC.reload,
        redis: [`EVAL tryLock ${lockName} (wait 0, lease 10 s)  → held by instance ${holder.inst}`],
        moves: [{ from: I, to: 'redis', label: 'LOCK?', kind: 'redis', back: 'busy' }],
        focus: { redis: [lockName] }, branch: 'd.reloadLock', result: 'no', outcome: 'warn', dt: NET.redis, ph: 'reload', pr: `busy (${holder.inst})`,
      });
      return null;
    }
    yield S({
      title: 'Take the reload lock: only one instance reloads at a time',
      note: 'So two servers never rewrite the cache at the same time. It is never waited for, and it ends by itself after 10 s.',
      actor: I, method: 'redisson.getLock(":reload").tryLock(0, 10 s, ms)', src: SRC.reload,
      redis: [`EVAL tryLock ${lockName} (wait 0, lease 10 s)  → acquired`],
      moves: [{ from: I, to: 'redis', label: 'LOCK', kind: 'redis', back: 'ok' }],
      focus: { redis: [lockName] }, branch: 'd.reloadLock', result: 'yes', dt: NET.redis, ph: 'reload', pr: 'locked',
    });
    try {
      const rows = P.confirmedOn(w, date);
      yield S({
        title: `Read every reservation for ${T.shortDate(date)} from PostgreSQL`,
        note: `Redis has no complete, fresh copy, so copy the committed reservations from PostgreSQL, the source of truth. One read-only query: ${rows.length} rows.`,
        actor: I, method: 'reservations.findConfirmedOn(date)', src: SRC.reload,
        sql: [SQL.findConfirmedOn],
        moves: [{ from: I, to: 'pg', label: 'SELECT', kind: 'sql', back: `${rows.length} rows` }],
        focus: { pg: ['reservations'] }, branch: 'd.reload', result: 'yes', dt: NET.sqlWide, ph: 'reload', pr: `${rows.length} rows`,
      });
      const finalDay = W.snapshotFromRows(w, rows);
      const fields = {};
      for (const r of rows) {
        W.rememberOwner(w, I, r.vehicleId, r.userId, r.plate);
        fields[`s:${r.spaceId}`] = W.holderValue(r.vehicleId, r.userId, r.plate);
        fields[`v:${r.vehicleId}`] = W.reservationValue(r.spaceId, r.userId, r.reservationId, r.priceCents);
      }
      fields.complete = String(w.t);
      if (finalDay) fields.final = '1';
      R.hmset(w, name, fields);
      R.pexpireat(w, name, P.expiryOf(date));
      yield S({
        title: finalDay ? 'Write them into Redis, marked sold out' : 'Write them into Redis with a new reload stamp',
        note: 'Entries are added or overwritten, never removed (reservations are never cancelled). The key expires 3 days after that date, 00:00 UTC.',
        actor: I, method: 'hash.putAll(fields); hash.expire(expiryOf(date))', src: SRC.reload,
        redis: [
          `HMSET ${name} (${rows.length * 2} s:/v: fields + complete=${w.t}${finalDay ? ' + final=1' : ''})`,
          `PEXPIREAT ${name} ${P.expiryOf(date)}  (${T.iso(P.expiryOf(date))})`,
        ],
        moves: [{ from: I, to: 'redis', label: 'HMSET', kind: 'redis', back: 'OK' }],
        focus: { redis: [name], fields: ['complete', 'final'] }, outcome: 'ok', dt: NET.redis, ph: 'reload', pr: 'written',
      });
      if (finalDay) {
        w.inst[I].finalDays = { [date]: finalDay };
        yield S({
          title: 'Sold out: keep the full answer in this instance\'s memory',
          actor: I, method: 'keepIfFinal(date, finalDay)', src: SRC.reload, focus: { mem: ['finalDays'] }, ph: 'reload',
        });
      }
      return rows;
    } finally {
      let released = true;
      try {
        R.unlock(w, lockName, req);
      } catch (e) {
        released = false;
      }
      yield S({
        title: released ? 'Release the reload lock' : 'Could not release the reload lock: its 10 s lease ends it',
        actor: I, method: 'unlockQuietly(lock)', src: SRC.reload,
        redis: [`EVAL unlock ${lockName}${released ? '' : '  → error'}`],
        moves: [{ from: I, to: 'redis', label: 'UNLOCK', kind: 'redis', fail: !released }],
        focus: { redis: [lockName] }, dt: NET.redis, ph: 'reload', pr: released ? 'done' : 'lease ends it',
      });
    }
  };

  /** ReservationStateCache.databaseOccupancy(date): at most one query per second per instance. */
  F.databaseOccupancy = function* databaseOccupancy(w, req, date) {
    const I = req.inst;
    const inst = w.inst[I];
    const memo = inst.memo;
    if (memo && memo.date === date && w.t - memo.at < C.dbFallbackTtlMs) {
      yield S({
        title: `Reuse this instance's database answer from ${sec(w.t - memo.at)} ago`,
        note: 'Kept for 1 second, so a crowd of board requests costs at most one query per second on this instance.',
        actor: I, method: 'databaseFallback.isFreshFor(date)', src: SRC.dbFallback,
        focus: { mem: ['memo'] }, branch: 'd.fallback', result: 'memo', outcome: 'ok', ph: 'fallback', pr: 'reused',
      });
      return memo.rows;
    }
    const rows = P.occupancy(w, date);
    inst.memo = { date, rows, at: w.t };
    yield S({
      title: 'Ask PostgreSQL directly: one query for all 80 spaces',
      note: 'No usable copy in Redis right now. Instead of waiting or showing an old copy, read the board from PostgreSQL; this instance reuses the answer for 1 second.',
      actor: I, method: 'parkingSpaces.findOccupancy(date)  // memoised 1 s', src: SRC.dbFallback,
      sql: [SQL.findOccupancy],
      moves: [{ from: I, to: 'pg', label: 'SELECT', kind: 'sql', back: '80 rows' }],
      focus: { pg: ['reservations'], mem: ['memo'] }, branch: 'd.fallback', result: 'query', outcome: 'ok', dt: NET.sqlWide, ph: 'fallback', pr: '1 query',
    });
    return rows;
  };

  // ============================================================================================ browser: page load and polling
  const API4 = ['GET /api/wallet', 'GET /api/vehicles', 'GET /api/spaces', 'GET /api/reservations/me'];

  function applyBoard(w, resp) {
    const b = w.browser;
    const before = b.board ? b.board.spaces : null;
    b.board = resp;
    b.lastPollAt = w.t;
    if (!before) return resp.spaces.map((s) => s.id);
    const changed = [];
    resp.spaces.forEach((s, i) => {
      const o = before[i];
      if (!o || o.reserved !== s.reserved || o.mine !== s.mine) changed.push(s.id);
    });
    return changed;
  }

  /** Angular DashboardPage constructor → refreshAll() (forkJoin of 4 GETs) → setInterval(refreshSpaces, 15 s). */
  F.pageLoad = function* pageLoad(w, req) {
    const I = req.inst;
    const b = w.browser;
    Object.assign(b, { board: null, balanceCents: null, vehicles: [], reservations: [], message: null, confirm: null, busy: false });
    yield S({
      title: `${req.label} opens the parking page`,
      note: 'Angular creates the dashboard component, which calls refreshAll() at once.',
      actor: 'browser', method: 'new DashboardPage() → this.refreshAll()', src: SRC.ngCtor,
      focus: { replica: 'loading' }, tier: 'tech', ph: 'request',
    });
    yield S({
      title: 'Four requests leave at the same time',
      note: 'forkJoin waits for all four answers before the page shows anything.',
      actor: 'browser', method: 'forkJoin({ wallet, vehicles, board: spaces(), reservations: myReservations() })', src: SRC.ngRefreshAll,
      http: API4.join('   ') + '   Authorization: Bearer <JWT>',
      moves: API4.map((l) => ({ from: 'browser', to: I, label: l.replace('GET ', ''), kind: 'req', minor: l !== 'GET /api/spaces' })),
      dt: NET.http, ph: 'request',
      say: `${req.label} opens the page: it asks the server for the board`,
      sayNote: 'Three small reads (wallet, cars, reservations) go along. The board is the one that matters here.',
    });
    yield S({
      title: `Each request carries ${req.label}'s token: a signature check identifies user ${req.user}`,
      note: 'No database or Redis is needed to know who is asking.',
      actor: I, method: `HS256 JWT check (Spring Security) → CurrentUser.id(jwt) = Long.parseLong(sub) = ${req.user}`, src: SRC.currentUser, tier: 'tech', ph: 'request',
    });
    const balance = P.walletBalance(w, req.user);
    const vehicles = P.vehiclesOf(w, req.user);
    const mine = P.myReservations(w, req.user);
    yield S({
      title: 'Wallet, vehicles and my reservations: one query each', tier: 'tech', ph: 'request',
      note: 'These three requests go straight to PostgreSQL. They never touch Redis.',
      actor: I, method: 'walletService.balanceCents · vehicleService.list · reservationService.myReservations', src: SRC.walletCtrl,
      sql: [SQL.walletBalance, SQL.vehiclesOf, SQL.myReservations],
      moves: [
        { from: I, to: 'pg', label: 'wallet', kind: 'sql', back: money(balance) },
        { from: I, to: 'pg', label: 'vehicles', kind: 'sql', back: `${vehicles.length} cars` },
        { from: I, to: 'pg', label: 'reservations', kind: 'sql', back: `${mine.length} rows` },
      ],
      focus: { pg: ['wallets'] }, dt: NET.sql,
    });
    const resp = yield* F.dashboard(w, req);
    yield S({
      title: 'All four answers travel back', say: 'The board travels back to the page', ph: 'answer',
      actor: I, http: '200 OK ×4 (JSON)',
      moves: [
        { from: I, to: 'browser', label: money(balance), kind: 'resp', minor: true },
        { from: I, to: 'browser', label: `${vehicles.length} vehicles`, kind: 'resp', minor: true },
        { from: I, to: 'browser', label: '80 spaces', kind: 'resp' },
        { from: I, to: 'browser', label: `${mine.length} reservations`, kind: 'resp', minor: true },
      ],
      dt: NET.http,
    });
    b.balanceCents = balance;
    b.vehicles = vehicles;
    if (b.selectedVehicleId == null && vehicles.length) b.selectedVehicleId = vehicles[0].id;
    b.reservations = mine;
    const changed = applyBoard(w, resp);
    const free = resp.spaces.filter((s) => !s.reserved).length;
    yield S({
      title: `The page draws the board: ${free} of 80 available`,
      note: 'Green is free, red is someone else\'s, blue is mine. The browser counts the free spaces itself.',
      actor: 'browser', method: 'availableCount = board().spaces.filter(s => !s.reserved).length', src: SRC.ngAvailable,
      focus: { replica: 'grid', changed }, outcome: 'ok', ph: 'answer', pr: `${free} free`,
    });
    yield S({
      title: 'From now on, only the board refreshes: every 15 seconds', ph: 'answer',
      note: 'Wallet, vehicles and reservations reload only after an action.',
      actor: 'browser', method: 'setInterval(() => this.refreshSpaces(), REFRESH_MS = 15_000)', src: SRC.ngCtor,
      focus: { replica: 'poll' },
    });
  };

  /** refreshSpaces(): GET /api/spaces only. Other users' polls run the same server path but do not change Alice's page. */
  F.poll = function* poll(w, req, opt = {}) {
    const I = req.inst;
    const own = req.user === w.browser.user;
    yield S({
      title: own ? `15 seconds later, ${req.label}'s page refreshes the board` : `${req.label}'s page refreshes the board`,
      note: own ? 'Only GET /api/spaces. The JWT is checked as before.' : `This request lands on instance ${I}.`,
      actor: 'browser', method: 'refreshSpaces() → api.spaces()', src: SRC.ngRefreshSpaces,
      http: 'GET /api/spaces   Authorization: Bearer <JWT>',
      moves: [{ from: 'browser', to: I, label: `${own ? '' : req.label + ' · '}GET /api/spaces`, kind: 'req' }],
      focus: own ? { replica: 'poll' } : {}, dt: NET.http, ph: 'request',
    });
    const resp = yield* F.dashboard(w, req, { compact: !!opt.compact });
    yield S({
      title: 'The answer travels back', ph: 'answer',
      actor: I, http: '200 OK  { date, open, opensAt, timezone, spaces[80] }',
      moves: [{ from: I, to: 'browser', label: `${own ? '' : req.label + ' · '}80 spaces`, kind: 'resp' }],
      dt: NET.http,
    });
    if (own) {
      const changed = applyBoard(w, resp);
      yield S({
        title: changed.length ? `The board updates: ${changed.length === 1 ? 'space ' + changed[0] : changed.length + ' spaces'} changed` : 'The board redraws: nothing changed',
        note: changed.length ? 'Only the board signal is replaced. Wallet and lists stay as they were.' : null,
        actor: 'browser', method: 'board.set(board)', src: SRC.ngRefreshSpaces,
        focus: { replica: 'grid', changed }, outcome: 'ok', ph: 'answer', pr: `${resp.spaces.filter((s) => !s.reserved).length} free`,
      });
    }
    return resp;
  };

  /** refreshAll() after a reservation attempt: the same four requests, the board in compact form. */
  F.refreshAll = function* refreshAll(w, req) {
    const I = req.inst;
    const b = w.browser;
    yield S({
      title: 'The page reloads everything: the same four requests',
      say: 'The page refreshes its wallet, board and lists',
      note: 'After success and after an error alike.',
      actor: 'browser', method: 'refreshAll() → forkJoin(4 requests)', src: SRC.ngReserve,
      moves: API4.map((l) => ({ from: 'browser', to: I, label: l.replace('GET ', ''), kind: 'req', minor: l !== 'GET /api/spaces' && l !== 'GET /api/wallet' })), dt: NET.http, ph: 'answer',
    });
    const balance = P.walletBalance(w, req.user);
    const vehicles = P.vehiclesOf(w, req.user);
    const mine = P.myReservations(w, req.user);
    yield S({
      title: 'Wallet, vehicles and reservations from PostgreSQL', tier: 'tech', ph: 'answer',
      actor: I, sql: [SQL.walletBalance, SQL.vehiclesOf, SQL.myReservations],
      moves: [
        { from: I, to: 'pg', label: 'wallet', kind: 'sql', back: money(balance) },
        { from: I, to: 'pg', label: 'vehicles', kind: 'sql' },
        { from: I, to: 'pg', label: 'reservations', kind: 'sql', back: `${mine.length} rows` },
      ],
      focus: { pg: ['wallets'] }, dt: NET.sql,
    });
    // The board read after a reservation repeats chapter 3A: technical layer only, unless it had to fall back.
    const resp = yield* retag(F.dashboard(w, req, { compact: true }), { ph: 'answer', tier: 'tech' }, (v, k) => k === 'tier' && v.outcome === 'warn');
    yield S({
      title: 'Four answers back', tier: 'tech', ph: 'answer',
      actor: I, http: '200 OK ×4',
      moves: [
        { from: I, to: 'browser', label: money(balance), kind: 'resp' },
        { from: I, to: 'browser', label: '80 spaces', kind: 'resp' },
        { from: I, to: 'browser', label: `${mine.length} reservations`, kind: 'resp' },
      ],
      dt: NET.http,
    });
    const before = b.balanceCents;
    b.balanceCents = balance;
    b.vehicles = vehicles;
    b.reservations = mine;
    const changed = applyBoard(w, resp);
    yield S({
      title: balance !== before ? `Wallet ${money(before)} → ${money(balance)}. The board and the list update` : `Nothing was charged: the wallet still shows ${money(balance)}`,
      actor: 'browser', method: 'balanceCents.set · board.set · reservations.set', src: SRC.ngRefreshAll,
      focus: { replica: 'grid', changed, wallet: balance !== before }, outcome: 'ok', ph: 'answer', pr: money(balance),
    });
  };

  // ============================================================================================ reserve()
  /** Angular DashboardPage.reserve(space) → POST /api/reservations → result message → refreshAll(). */
  F.reserveClick = function* reserveClick(w, req) {
    const I = req.inst;
    const b = w.browser;
    const own = req.user === b.user && !req.noBrowser;
    const sp = req.spaceId;
    const vehicle = P.vehicle(w, req.vehicleId);
    if (own && !req.retry) {
      yield S({
        title: `${req.label} clicks space ${sp}`,
        note: 'The page saw it as free at its last refresh.',
        actor: 'browser', method: 'DashboardPage.reserve(space)', src: SRC.ngReserve, focus: { replica: { cell: sp } }, ph: 'request', pr: `space ${sp}`,
      });
      if (!b.board.open) {
        b.message = { kind: 'error', text: `Reservations for ${b.board.date} open at ${b.board.opensAt} (${b.board.timezone}).` };
        yield S({
          title: 'The page says no before sending anything',
          note: 'It uses the "open" flag from its last board refresh, so it learns about 20:00 on its next poll (up to 15 s later).',
          actor: 'browser', method: 'if (!board.open) this.fail(…)', src: SRC.ngReserve,
          focus: { replica: 'message' }, outcome: 'reject', branch: 'r.client', result: 'closed', ph: 'request', pr: 'page refuses',
        });
        if (!req.direct) return;
        yield S({
          title: 'A request that skips the page (an old tab, a script) still meets the server\'s own check',
          actor: 'browser', http: `POST /api/reservations  {"spaceId": ${sp}, "vehicleId": ${req.vehicleId}}`,
          moves: [{ from: 'browser', to: I, label: 'POST /api/reservations', kind: 'req' }], dt: NET.http, ph: 'request',
        });
        const res = yield* serverReserve(w, req);
        yield S({
          title: `${res.status} ${res.code}: answered with no Redis and no database`,
          actor: I, http: `HTTP ${res.status}  {"code": "${res.code}", "detail": "${res.detail}"}`,
          moves: [{ from: I, to: 'browser', label: `${res.status} ${res.code}`, kind: 'resp', fail: true }],
          outcome: 'reject', dt: NET.http, ph: 'answer', pr: `${res.status}`,
        });
        return;
      }
      b.confirm = { text: `Reserve space ${sp} on ${b.board.date} for ${vehicle.plate}? $10.00 will be deducted.` };
      yield S({
        title: 'The browser asks for confirmation',
        actor: 'browser', method: 'confirm(`Reserve space … $10.00 will be deducted.`)', src: SRC.ngReserve, focus: { replica: 'confirm' }, ph: 'request',
        dt: PW.CONFIRM_MS || 1200,
      });
      b.confirm = null;
      b.busy = true;
      b.message = null;
    }
    yield S({
      title: req.retry
        ? `The same request is sent again (the first answer was lost)`
        : own ? `${req.label} confirms: the request leaves` : `${req.label} reserves space ${sp} from another browser`,
      note: own ? `Space ${sp}, car ${vehicle.plate}. The date is never sent: the server decides it.` : `Request lands on instance ${I}.`,
      actor: 'browser', http: `POST /api/reservations  {"spaceId": ${sp}, "vehicleId": ${req.vehicleId}}   Authorization: Bearer <JWT>`,
      moves: [{ from: 'browser', to: I, label: `${own ? '' : req.label + ' · '}POST /api/reservations`, kind: 'req' }],
      focus: own ? { replica: { cell: sp } } : {}, dt: NET.http, ph: 'request', pr: own ? 'POST sent' : `space ${sp}`,
    });
    const res = yield* serverReserve(w, req);
    const label = res.status === 201 ? `201 · space ${sp}` : `${res.status} ${res.code}`;
    yield S({
      title: res.status === 201
        ? (res.replay ? '201 Created again: the original reservation, charged once' : `201 Created: space ${sp} is ${own ? req.label + '\'s' : req.label + '\'s'}`)
        : `${res.status}: ${res.detail}`,
      note: res.retryAfter ? `With "Retry-After: ${res.retryAfter}". Nothing was written, so a retry is safe.` : null,
      actor: I,
      http: res.status === 201
        ? `HTTP 201  {"id": ${res.body.id}, "spaceId": ${sp}, "date": "${res.body.date}", "plate": "${res.body.plate}", "priceCents": ${res.body.priceCents}}`
        : `HTTP ${res.status}${res.retryAfter ? '  Retry-After: 1' : ''}  {"code": "${res.code}", "detail": "${res.detail}"}`,
      moves: [{ from: I, to: 'browser', label: `${own ? '' : req.label + ' · '}${label}`, kind: 'resp', fail: res.status !== 201 }],
      outcome: res.status === 201 ? 'ok' : 'reject', dt: NET.http, ph: 'answer', pr: `${res.status}`,
    });
    if (!own) return res;
    b.busy = false;
    b.message = res.status === 201
      ? { kind: 'success', text: `Space ${res.body.spaceId} reserved for ${res.body.plate} on ${res.body.date}. ${money(res.body.priceCents)} deducted.` }
      : { kind: 'error', text: res.detail };
    yield S({
      title: res.status === 201 ? 'The page shows the success message' : 'The page shows the server\'s message',
      actor: 'browser', method: res.status === 201 ? 'this.ok(…)' : 'this.fail(err) → errorMessage(err)  // ProblemDetail "detail"', src: SRC.ngReserve,
      focus: { replica: 'message' }, ph: 'answer',
    });
    yield* F.refreshAll(w, req);
    return res;
  };

  /** Token check, then ReservationService.reserve, mapped to HTTP by GlobalExceptionHandler. */
  function* serverReserve(w, req) {
    yield S({
      title: `Token checked: user ${req.user}`,
      actor: req.inst, method: 'ReservationController.reserve → reservationService.reserve(CurrentUser.id(jwt), vehicleId, spaceId)', src: SRC.ctrlReserve, tier: 'tech', ph: 'request',
    });
    try {
      const r = yield* F.reserve(w, req);
      return { status: 201, body: r, replay: !!r.replay };
    } catch (e) {
      return F.toHttp(e);
    }
  }

  /** ReservationService.reserve(userId, vehicleId, spaceId). */
  F.reserve = function* reserve(w, req) {
    const I = req.inst;
    const inst = w.inst[I];
    const sp = req.spaceId;
    // 1. Window: no I/O.
    if (!W.isOpen(w)) {
      yield S({
        title: `Window check: it is ${T.clock(w.t)}, before 20:00`,
        note: 'Answered at once: no Redis, no database, no connection taken.',
        actor: I, method: 'window.requireOpen() → BusinessException(RESERVATION_CLOSED)', src: SRC.requireOpen,
        branch: 'r.window', result: 'no', outcome: 'reject', ph: 'request', pr: 'closed',
      });
      throw new BusinessError('RESERVATION_CLOSED');
    }
    const date = W.targetDate(w);
    yield S({
      title: `Window open (${T.clock(w.t)} ≥ 20:00): booking for ${T.shortDate(date)}`,
      note: 'The first check, and it needs no input or output.',
      actor: I, method: 'LocalDate date = window.requireOpen()', src: SRC.requireOpen, branch: 'r.window', result: 'yes', tier: 'tech', ph: 'request',
    });
    // 2. Known space: no I/O.
    if (!inst.knownSpaces || sp < 1 || sp > C.spaces) {
      yield S({ title: `Space ${sp} does not exist`, actor: I, method: 'isKnownSpace == false', src: SRC.knownSpace, branch: 'r.known', result: 'no', outcome: 'reject', ph: 'request' });
      throw new BusinessError('SPACE_NOT_FOUND');
    }
    yield S({
      title: `Space ${sp} exists: the list was loaded when the instance started`,
      note: 'So unknown numbers never create Redis keys.',
      actor: I, method: 'stateCache.isKnownSpace(spaceId)', src: SRC.knownSpace, focus: { mem: ['knownSpaces'] }, branch: 'r.known', result: 'yes', tier: 'tech', ph: 'request',
    });
    // 3. Committed facts first.
    const facts = yield* F.lookup(w, req, date, 'first');
    const decided = yield* F.answerFromCommittedFacts(w, req, facts, date);
    if (decided) return decided;
    yield S({
      title: 'Nothing committed decides this yet: compete for the space',
      note: 'No entry in Redis means "unknown", not "free". Only a PostgreSQL transaction can claim the space, so line up for its lock first.',
      actor: I, method: 'answerFromCommittedFacts(...) → Optional.empty()', src: SRC.committedFacts, branch: 'r.facts', result: 'compete', ph: 'cache', pr: 'undecided',
    });
    // 4. The space's queue.
    let attempt;
    try {
      attempt = yield* F.callWithLock(w, req, date, sp, function* locked() {
        const again = yield* F.lookup(w, req, date, 'recheck');
        if (again.space || again.vehicle) {
          yield S({
            title: 'Someone committed while we waited: no transaction needed',
            note: 'The answer is given after the lock is released, so the next in line does not wait for it.',
            actor: I, method: 'facts.decidable() → LockedAttempt.decidedBy(facts)', src: SRC.lockedSection, branch: 'r.recheck', result: 'decided', ph: 'recheck', pr: 'decided',
          });
          return { facts: again };
        }
        yield S({
          title: 'Still not decided: go to the database',
          actor: I, method: 'LockedAttempt.reserved(bookWithPermit(…))', src: SRC.lockedSection, branch: 'r.recheck', result: 'book', tier: 'tech', ph: 'recheck', pr: 'undecided',
        });
        return { reservation: yield* F.bookWithPermit(w, req, date) };
      });
    } catch (e) {
      if (e.kind === 'biz' && e.code === 'SPACE_ALREADY_RESERVED') {
        yield S({
          title: 'PostgreSQL knew something the cache did not: reload the cache',
          note: 'The cache had lost this reservation. After the reload, the next requests are answered without a transaction.',
          actor: I, method: 'catch SPACE_ALREADY_RESERVED → reloadQuietly(date)', src: SRC.lostWriteReload, branch: 'r.repair', result: 'reload', outcome: 'warn', ph: 'write', pr: 'repair',
        });
        try {
          yield* retag(F.reload(w, req, date), { ph: 'write' });
        } catch (e2) {
          if (e2.kind !== 'redis') throw e2;
          yield S({ title: 'The reload failed too; a later request will retry it', actor: I, method: 'reloadQuietly: catch (RedisException)', src: SRC.lostWriteReload, outcome: 'warn', ph: 'write' });
        }
      }
      throw e;
    }
    if (attempt.reservation) return attempt.reservation;
    return yield* F.answerFromCommittedFacts(w, req, attempt.facts, date, true);
  };

  /** ReservationStateCache.lookup(date, space, vehicle). */
  F.lookup = function* lookup(w, req, date, phase) {
    const I = req.inst;
    const inst = w.inst[I];
    const sp = req.spaceId;
    const veh = req.vehicleId;
    const day = inst.finalDays[date];
    const recheck = phase === 'recheck';
    const ph = recheck ? 'recheck' : 'cache';
    if (day) {
      yield S({
        title: recheck ? 'Check again, from the sold-out snapshot in memory' : 'Sold out: look it up in this instance\'s memory',
        actor: I, method: 'finalDays.get(date).facts(space, vehicle)', src: SRC.lookup, focus: { mem: ['finalDays'] }, ph, pr: 'memory',
        branch: recheck ? 'r.recheck' : 'r.lookup', result: 'memory',
      });
      return { space: day.bySpace[sp] || null, vehicle: day.byVehicle[veh] || null, dayFinal: true };
    }
    const name = R.hashName(date);
    const fs = [`s:${sp}`, `v:${veh}`, 'final'];
    let found;
    try {
      found = R.hmget(w, name, fs);
    } catch (e) {
      yield S({
        title: 'Redis does not answer: stop here (fail closed)',
        note: 'Without coordination no reservation may reach the database. Nothing has been written.',
        actor: I, method: 'hash(date).getAll(…) → RedisException', src: SRC.lookup,
        redis: [`HMGET ${name} ${fs.join(' ')}  → ${e.message}`],
        moves: [{ from: I, to: 'redis', label: 'HMGET', kind: 'redis', fail: true }],
        branch: recheck ? 'r.recheck' : 'r.lookup', result: 'down', outcome: 'reject', dt: 500, ph, pr: 'unreachable',
      });
      throw e;
    }
    const space = W.parseHolder(found[`s:${sp}`]);
    const vehicle = W.parseReservation(found[`v:${veh}`]);
    const said = [
      space ? `space ${sp} taken (…${space.plateSuffix})` : `space ${sp}: no entry`,
      vehicle ? `this car holds space ${vehicle.spaceId}` : 'car: no entry',
    ].join(' · ');
    yield S({
      title: recheck ? 'Holding the lock, ask the cache again' : `Ask the cache what is already decided for space ${sp} and this car`,
      note: recheck ? `Someone may have won while we waited. Cache: ${said}.` : `Cache: ${said}.`,
      actor: I, method: 'stateCache.lookup(date, spaceId, vehicleId)', src: SRC.lookup,
      redis: [`HMGET ${name} ${fs.join(' ')}`],
      moves: [{ from: I, to: 'redis', label: 'HMGET', kind: 'redis', back: space || vehicle ? 'found' : 'no entry' }],
      focus: { redis: [name], fields: [`s:${sp}`, `v:${veh}`] }, branch: recheck ? 'r.recheck' : 'r.lookup', result: space || vehicle ? 'found' : 'none', ph, pr: space ? 'taken' : vehicle ? 'car known' : 'no entry',
      dt: NET.redis,
    });
    if ('final' in found) {
      const all = R.hgetall(w, name);
      const snap = W.snapshotFromHash(all);
      if (snap) {
        inst.finalDays = { [date]: snap };
        yield S({
          title: 'The date is marked sold out and the copy is complete: keep it in memory',
          actor: I, method: 'keepIfFinal(date, DaySnapshot.fromHash(hash.readAllMap()))', src: SRC.lookup,
          redis: [`HGETALL ${name}`], moves: [{ from: I, to: 'redis', label: 'HGETALL', kind: 'redis' }], focus: { mem: ['finalDays'] }, dt: NET.redis, ph,
        });
        return { space: snap.bySpace[sp] || null, vehicle: snap.byVehicle[veh] || null, dayFinal: true };
      }
    }
    return { space, vehicle, dayFinal: false };
  };

  /** ReservationService.answerFromCommittedFacts: same answers, same order of checks as the transaction. */
  F.answerFromCommittedFacts = function* answerFromCommittedFacts(w, req, facts, date, afterUnlock) {
    const I = req.inst;
    const inst = w.inst[I];
    const uid = req.user;
    const sp = req.spaceId;
    const veh = req.vehicleId;
    const where = afterUnlock ? 'after the lock is released' : 'from the cache';
    const ph = afterUnlock ? 'answer' : 'cache';
    const held = facts.vehicle;
    if (held) {
      if (held.userId !== uid) {
        yield S({ title: `This car belongs to someone else (${where})`, actor: I, method: 'VEHICLE_NOT_FOUND', src: SRC.committedFacts, branch: 'r.facts', result: 'reject', outcome: 'reject', ph, pr: 'not your car' });
        throw new BusinessError('VEHICLE_NOT_FOUND');
      }
      if (held.spaceId !== sp) {
        yield S({ title: `This car already holds space ${held.spaceId} tomorrow (${where})`, note: 'One space per car per day.', actor: I, method: 'held.spaceId != spaceId → VEHICLE_ALREADY_RESERVED', src: SRC.committedFacts, branch: 'r.facts', result: 'reject', outcome: 'reject', ph, pr: 'car has a space' });
        throw new BusinessError('VEHICLE_ALREADY_RESERVED');
      }
      const owner = inst.owners[veh];
      if (owner) {
        yield S({
          title: 'Same car, same space, same user: it is a repeat',
          note: 'Return the original reservation and charge nothing. No transaction.',
          actor: I, method: 'return new ReservationResponse(held.reservationId(), …)  // idempotent replay', src: SRC.committedFacts,
          branch: 'r.facts', result: 'replay', outcome: 'ok', ph, pr: 'repeat',
        });
        return { id: held.reservationId, spaceId: sp, date, plate: owner.plate, priceCents: held.priceCents, replay: true };
      }
      return yield* F.answerFromDatabase(w, req, date, ph, 'car');
    }
    if (!facts.space) return null;
    const owner = inst.owners[veh];
    if (owner && owner.userId !== uid) {
      yield S({ title: `This car belongs to someone else (${where})`, actor: I, method: 'owner.userId != userId → VEHICLE_NOT_FOUND', src: SRC.committedFacts, branch: 'r.facts', result: 'reject', outcome: 'reject', ph, pr: 'not your car' });
      throw new BusinessError('VEHICLE_NOT_FOUND');
    }
    if (owner && facts.dayFinal) {
      yield S({ title: 'Sold out, and this car is not in the snapshot: the space is taken', actor: I, method: 'facts.dayFinal() → SPACE_ALREADY_RESERVED', src: SRC.committedFacts, branch: 'r.facts', result: 'reject', outcome: 'reject', ph, pr: 'taken' });
      throw new BusinessError('SPACE_ALREADY_RESERVED');
    }
    yield S({
      title: `Space ${sp} is already taken. No booking transaction needed.`,
      note: 'Redis confirms the space is taken. PostgreSQL checks whether the vehicle already has another reservation to determine the correct business error.',
      actor: I, method: 'answerFromDatabase(userId, vehicleId, spaceId, date)', src: SRC.committedFacts, branch: 'r.facts', result: 'taken', ph, pr: 'taken: whose?',
    });
    return yield* F.answerFromDatabase(w, req, date, ph, 'space');
  };

  /** ReservationService.answerFromDatabase: one read-only query instead of a claim attempt. It reads only what the
   *  cache does not hold (this car's owner and reservation that day), never the space again: a committed fact in the
   *  cache never becomes false. `why`: 'space' (Redis says the space is taken) or 'car' (Redis says this car holds a
   *  space, but this instance does not know the car's owner). */
  F.answerFromDatabase = function* answerFromDatabase(w, req, date, ph = 'cache', why = 'space') {
    const I = req.inst;
    const uid = req.user;
    const sp = req.spaceId;
    const st = P.dayStatus(w, req.vehicleId, date);
    yield S({
      title: 'Check the vehicle\'s reservation status in PostgreSQL',
      note: why === 'car'
        ? 'Redis says this car already holds a space that day. This read adds the car\'s owner, to tell a repeat from someone else\'s car.'
        : `Space ${sp} is not checked again: Redis already knows it is taken. This reads only the car: its owner and any reservation it has that day.`,
      actor: I, method: 'vehicles.findDayStatus(vehicleId, date)', src: SRC.fromDatabase,
      sql: [SQL.findDayStatus],
      moves: [{ from: I, to: 'pg', label: 'SELECT', kind: 'sql', plain: 'Check vehicle\'s reservation status', back: st && st.reservationId ? `space ${st.reservationSpaceId}` : 'no reservation' }],
      focus: { pg: ['reservations'] }, dt: NET.sql, ph, pr: '1 read',
    });
    if (!st) throw new BusinessError('VEHICLE_NOT_FOUND');
    W.rememberOwner(w, I, req.vehicleId, st.ownerId, st.plate);
    if (st.ownerId !== uid) throw new BusinessError('VEHICLE_NOT_FOUND');
    if (st.reservationId == null) {
      yield S({ title: `This car has no reservation that day, so space ${sp} is someone else's: 409`, note: 'No booking transaction was run, and nothing was charged.', actor: I, method: 'SPACE_ALREADY_RESERVED', src: SRC.fromDatabase, outcome: 'reject', branch: 'r.db', result: 'taken', ph, pr: 'taken' });
      throw new BusinessError('SPACE_ALREADY_RESERVED');
    }
    if (st.reservationSpaceId !== sp || st.reservationUserId !== uid) {
      yield S({ title: `This car already holds space ${st.reservationSpaceId}`, actor: I, method: 'VEHICLE_ALREADY_RESERVED', src: SRC.fromDatabase, outcome: 'reject', branch: 'r.db', result: 'car', ph, pr: 'car has a space' });
      throw new BusinessError('VEHICLE_ALREADY_RESERVED');
    }
    yield S({ title: 'It is this car\'s own reservation: a repeat, charged once', actor: I, method: 'replay', src: SRC.fromDatabase, outcome: 'ok', branch: 'r.db', result: 'replay', ph, pr: 'repeat' });
    return { id: st.reservationId, spaceId: sp, date, plate: st.plate, priceCents: st.priceCents, replay: true };
  };

  /** SpaceLocks.callWithLock: fair lock per (date, space), wait ≤ 10 s, lease 20 s, always released. */
  F.callWithLock = function* callWithLock(w, req, date, sp, work) {
    const I = req.inst;
    const name = R.lockName(date, sp);
    let got;
    try {
      got = R.fairTry(w, name, req, C.lockWaitMs, C.lockLeaseMs);
    } catch (e) {
      if (e.kind !== 'redis') throw e;
      // SpaceLocks.acquire: an error is ambiguous (the request may have been queued), so it retries once.
      yield S({
        title: e.oom ? 'Redis is full and refuses the lock: try once more' : 'Redis did not answer the lock request: try once more',
        note: 'The first attempt might have been queued before the error, so the same request retries once.',
        actor: I, method: 'catch (RedisException) → ambiguousRetries++; tryLock(remaining wait, 20 s, ms)', src: SRC.callWithLock,
        redis: [`EVAL fair-lock acquire ${name}  → ${e.message}`],
        moves: [{ from: I, to: 'redis', label: 'LOCK', kind: 'redis', fail: true }],
        branch: 'r.lock', result: 'error', outcome: 'warn', dt: NET.redis, ph: 'lock', pr: e.oom ? 'refused (full)' : 'no answer',
      });
      try {
        got = R.fairTry(w, name, req, C.lockWaitMs, C.lockLeaseMs);
      } catch (e2) {
        if (e2.kind !== 'redis') throw e2;
        yield S({
          title: e2.oom ? 'Refused again: fail closed with 503' : 'No answer again: fail closed with 503',
          note: 'Nothing was written to Redis or PostgreSQL, so retrying later is safe.',
          actor: I, method: 'RedisException → GlobalExceptionHandler: 503 + Retry-After: 1', src: SRC.callWithLock,
          redis: [`EVAL fair-lock acquire ${name}  → ${e2.message}`],
          moves: [{ from: I, to: 'redis', label: 'LOCK', kind: 'redis', fail: true }],
          branch: 'r.lock', result: 'error', outcome: 'reject', dt: NET.redis, ph: 'lock', pr: 'failed',
        });
        throw e2;
      }
    }
    if (got === 'acquired') {
      const k0 = R.get(w, name);
      const afterLease = !!(k0 && k0.leaseEnded);
      if (k0) k0.leaseEnded = false;
      yield S({
        title: afterLease ? `The old holder's lease has ended: ${req.label} takes space ${sp}'s lock` : `Take space ${sp}'s lock: nobody is waiting`,
        note: afterLease ? 'The lease freed the lock, not the space. PostgreSQL still decides whether the space is free.'
          : 'One lock per space and date. Requests for other spaces never wait for it.',
        actor: I, method: 'redisson.getFairLock(name).tryLock(10 s, 20 s, ms)', src: SRC.callWithLock,
        redis: [`EVAL fair-lock acquire ${name} (wait ≤ 10 s, lease 20 s)  → acquired`],
        moves: [{ from: I, to: 'redis', label: 'LOCK', kind: 'redis', back: 'acquired' }],
        focus: { redis: [name] }, branch: 'r.lock', result: 'acquired', dt: NET.redis, ph: 'lock', pr: 'acquired',
      });
    } else {
      const k = R.get(w, name);
      const pos = k.queue.length;
      yield S({
        title: `Space ${sp} is busy: ${req.label} waits in line (position ${pos})`,
        note: `${k.holder.label}'s request holds the lock. The line lives in Redis, shared by every instance.`,
        actor: I, method: 'tryLock(10 s, 20 s, ms)  // queued', src: SRC.lockAcquire,
        redis: [
          `EVAL fair-lock acquire ${name}  → queued`,
          `  RPUSH redisson_lock_queue:{${name}} <client>:<thread>`,
          `  ZADD redisson_lock_timeout:{${name}} <deadline> <client>:<thread>`,
          `  SUBSCRIBE redisson_lock__channel:{${name}}:<client>:<thread>`,
        ],
        moves: [{ from: I, to: 'redis', label: 'LOCK', kind: 'redis', back: 'queued' }],
        focus: { redis: [name] }, branch: 'r.lock', result: 'queued', outcome: 'wait', dt: NET.redis, ph: 'lock', pr: `waiting, #${pos}`,
      });
      const resumed = yield F.WAIT(name, w.t + C.lockWaitMs);
      if (resumed === 'timeout') {
        R.fairLeave(w, name, req);
        yield S({
          title: `${req.label} waited 10 s without reaching the front: give up with 503`,
          note: 'Redisson takes the request out of the line. Nothing was written, so a retry is safe.',
          actor: I, method: 'tryLock(10 s, 20 s, ms) == false → CapacityExceededException("space lock")', src: SRC.callWithLock,
          redis: [`EVAL (tryLock timed out) LREM redisson_lock_queue:{${name}} <client>:<thread>; ZREM redisson_lock_timeout:{${name}} <client>:<thread>`],
          moves: [{ from: I, to: 'redis', label: 'LEAVE', kind: 'redis' }],
          branch: 'r.lock', result: 'timeout', outcome: 'reject', dt: NET.redis, ph: 'lock', pr: 'timed out',
        });
        throw new CapacityError('space lock');
      }
      R.fairTakeAfterWake(w, name, req, C.lockLeaseMs);
      yield S({
        title: `${req.label}'s turn: a message on this request's own channel wakes it`,
        actor: I, method: 'tryLock(...)  // woken, acquired', src: SRC.lockAcquire,
        redis: [`(PUBLISH redisson_lock__channel:{${name}}:<client>:<thread>)`, `EVAL fair-lock acquire ${name}  → acquired`],
        moves: [{ from: 'redis', to: I, label: 'wake-up', kind: 'redis' }],
        focus: { redis: [name] }, branch: 'r.lock', result: 'acquired', dt: NET.redis, ph: 'lock', pr: 'acquired',
      });
    }
    try {
      return yield* work();
    } finally {
      let r = null;
      let ok = true;
      try {
        r = R.fairUnlock(w, name, req);
      } catch (e) {
        ok = false;
      }
      const next = r && r.next;
      yield S({
        title: !ok ? `Could not release space ${sp}'s lock: its 20 s lease ends it`
          : next ? `Release the lock: ${next.label} is next in line` : `Release space ${sp}'s lock`,
        note: !ok ? 'The lock expiring frees the lock only. Whether the space is free is still decided by PostgreSQL.' : null,
        actor: I, method: 'unlockQuietly(lock)  // finally', src: SRC.unlock,
        redis: [`EVAL fair-lock unlock ${name}${next ? `  + PUBLISH to ${next.label}'s channel` : ''}${ok ? '' : '  → error'}`],
        moves: [{ from: I, to: 'redis', label: 'UNLOCK', kind: 'redis', fail: !ok }],
        focus: { redis: [name] }, branch: 'r.unlock', result: ok ? 'released' : 'lease', dt: NET.redis, ph: 'unlock', pr: ok ? (next ? `next: ${next.label}` : 'released') : 'lease ends it',
      });
    }
  };

  /** ReservationService.bookWithPermit: transaction under a permit, then the cache write (still holding the lock). */
  F.bookWithPermit = function* bookWithPermit(w, req, date) {
    const r = yield* F.callWithPermit(w, req, () => F.book(w, req, date));
    yield* F.recordConfirmed(w, req, date, r);
    return r;
  };

  /** DbPermits.callWithPermit: one global RPermitExpirableSemaphore, wait ≤ 3 s, lease 15 s. */
  F.callWithPermit = function* callWithPermit(w, req, work) {
    const I = req.inst;
    const n = C.permits[w.profile];
    const name = R.semName(n);
    let id = R.semAcquire(w, name, C.permitLeaseMs);
    if (!id) {
      R.semInit(w, name, n); // trySetPermits: re-creates a semaphore lost with Redis data (no-op otherwise)
      id = R.semAcquire(w, name, C.permitLeaseMs);
      yield S({
        title: 'No permit after waiting: re-create the counter if it was lost, try once more',
        actor: I, method: 'semaphore.trySetPermits(permits); tryAcquire(0, …)', src: SRC.callWithPermit,
        redis: [`SETNX-style trySetPermits ${name} ${n}`], dt: C.permitWaitMs, outcome: id ? null : 'reject', ph: 'permit', pr: id ? 're-created' : 'none free',
      });
      if (!id) throw new CapacityError('reservation permit');
    }
    const k = R.get(w, name);
    yield S({
      title: `Take 1 of ${n} database permits: ${k.available} left for everyone`,
      note: 'Caps how many reservation transactions run at once, across all instances, so scaling out does not overload PostgreSQL.',
      actor: I, method: 'semaphore.tryAcquire(3 s, 15 s, ms)', src: SRC.callWithPermit,
      redis: [`EVAL permit acquire ${name} (wait ≤ 3 s, lease 15 s)  → ${id}`, `  ZADD {${name}}:timeout ${w.t + C.permitLeaseMs} ${id}`],
      moves: [{ from: I, to: 'redis', label: 'PERMIT', kind: 'redis', back: 'granted' }],
      focus: { redis: [name] }, branch: 'r.permit', result: 'granted', dt: NET.redis, ph: 'permit', pr: `${k.available} of ${n} left`,
    });
    try {
      return yield* work();
    } finally {
      let ok = true;
      try {
        ok = R.semRelease(w, name, id);
      } catch (e) {
        ok = false;
      }
      yield S({
        title: ok ? 'Give the permit back' : 'Could not give the permit back: its 15 s lease ends it',
        actor: I, method: 'semaphore.tryRelease(permitId)  // finally', src: SRC.permitRelease,
        redis: [`EVAL permit release ${name} ${id}`],
        moves: [{ from: I, to: 'redis', label: 'PERMIT ↩', kind: 'redis', fail: !ok }],
        focus: { redis: [name] }, dt: NET.redis, ph: 'permit', pr: ok ? 'returned' : 'lease ends it',
      });
    }
  };

  /** ReservationBookingService.book: one transaction; any failure rolls everything back. */
  F.book = function* book(w, req, date) {
    const I = req.inst;
    const uid = req.user;
    const sp = req.spaceId;
    const veh = req.vehicleId;
    const tx = P.begin(w, req);
    yield S({
      title: 'Open one database transaction',
      note: 'Everything inside succeeds together or not at all.',
      actor: I, method: '@Transactional ReservationBookingService.book(…)', src: SRC.book, sql: ['BEGIN'],
      moves: [{ from: I, to: 'pg', label: 'BEGIN', kind: 'sql' }], focus: { tx: tx.id }, branch: 'r.tx', result: 'begin', dt: NET.sql, ph: 'tx', pr: 'open',
    });
    try {
      const vehicle = P.findVehicle(w, veh, uid);
      P.stmt(tx, 'select', 'SELECT vehicles');
      yield S({
        title: vehicle ? `Car ${vehicle.plate} belongs to ${req.label}` : 'This car is not this user\'s',
        actor: I, method: 'vehicles.findByIdAndUserId(vehicleId, userId)', src: SRC.book, sql: [SQL.findByIdAndUserId],
        moves: [{ from: I, to: 'pg', label: 'SELECT', kind: 'sql', back: vehicle ? 'owner ok' : 'none' }],
        focus: { tx: tx.id }, outcome: vehicle ? null : 'reject', dt: NET.sql, ph: 'tx', tier: vehicle ? 'tech' : undefined,
      });
      if (!vehicle) throw new BusinessError('VEHICLE_NOT_FOUND');
      let id;
      try {
        id = P.insertIfFree(w, tx, { spaceId: sp, vehicleId: veh, userId: uid, date, priceCents: C.priceCents });
      } catch (e) {
        if (e.kind === 'pg') {
          yield S({
            title: `Claim space ${sp}: PostgreSQL cannot write, the disk is full`,
            note: 'The INSERT fails, so the transaction cannot go on.',
            actor: I, method: `reservations.insertIfFree(…)  → SQLSTATE ${e.sqlState}: ${e.message}`, src: SRC.book, sql: [SQL.insertIfFree],
            moves: [{ from: I, to: 'pg', label: 'INSERT', kind: 'sql', fail: true }],
            focus: { tx: tx.id }, outcome: 'reject', dt: NET.sql, ph: 'tx', pr: 'disk full',
          });
        }
        throw e;
      }
      yield S({
        title: id ? `Claim space ${sp}: row inserted` : `Claim space ${sp}: a committed row already holds it`,
        note: id ? 'Not visible to anyone else until commit.' : 'No row came back: a committed reservation already has this space, or this car, for that day (two unique rules). The next read tells which.',
        actor: I, method: 'reservations.insertIfFree(…)', src: SRC.book, sql: [SQL.insertIfFree],
        moves: [{ from: I, to: 'pg', label: 'INSERT', kind: 'sql', back: id ? `id ${id}` : '0 rows' }],
        focus: { tx: tx.id, pg: ['reservations'], constraints: id ? ['uk_reservations_space_date', 'uk_reservations_vehicle_date'] : [tx.conflict] },
        outcome: id ? null : 'warn', dt: NET.sql, ph: 'tx', pr: id ? 'space claimed' : 'conflict',
      });
      if (!id) {
        const r = yield* replayOrReject(w, req, tx, date, vehicle.plate);
        P.commit(w, tx);
        return r;
      }
      const before = P.walletBalance(w, uid);
      const n = P.debitIfSufficient(w, tx, uid, C.priceCents);
      yield S({
        title: n ? `Pay $10.00: ${money(before)} → ${money(before - C.priceCents)}` : `Pay $10.00: only ${money(before)} in the wallet, so 0 rows change`,
        note: n ? 'One conditional UPDATE: it can never take the balance below zero.' : 'The WHERE clause refuses the debit.',
        actor: I, method: 'wallets.debitIfSufficient(userId, 1000)', src: SRC.book, sql: [SQL.debit],
        moves: [{ from: I, to: 'pg', label: 'UPDATE', kind: 'sql', back: n ? '1 row' : '0 rows' }],
        focus: { tx: tx.id, pg: ['wallets'], constraints: ['debit_where'] }, outcome: n ? null : 'reject', dt: NET.sql, ph: 'tx', pr: n ? 'paid' : 'not enough',
      });
      if (!n) throw new BusinessError('INSUFFICIENT_BALANCE');
      P.insertLedger(w, tx, uid, C.priceCents, id);
      yield S({
        title: 'Record the payment in the ledger',
        actor: I, method: 'ledger.save(WalletTransactionEntity.reservationCharge(…))', src: SRC.book, sql: [SQL.ledger],
        moves: [{ from: I, to: 'pg', label: 'INSERT', kind: 'sql', back: 'ok' }],
        focus: { tx: tx.id, pg: ['ledger'] }, dt: NET.sql, ph: 'tx',
      });
      P.commit(w, tx);
      yield S({
        title: 'Commit: the reservation and the payment are now permanent',
        note: 'An after-commit listener only writes a log line.',
        actor: I, method: 'COMMIT  (ReservationConfirmedListener @ AFTER_COMMIT: log only)', src: SRC.listener, sql: ['COMMIT'],
        moves: [{ from: I, to: 'pg', label: 'COMMIT', kind: 'sql', back: 'ok' }],
        focus: { tx: tx.id, pg: ['reservations', 'wallets', 'ledger'] }, branch: 'r.tx', result: 'commit', outcome: 'commit', dt: NET.sql, ph: 'tx', pr: 'committed',
      });
      return { id, spaceId: sp, date, plate: vehicle.plate, priceCents: C.priceCents };
    } catch (e) {
      if (tx.state === 'open') {
        P.rollback(w, tx);
        yield S({
          title: 'Roll back: the claim and any payment are undone',
          note: 'Nothing from this transaction stays. The wallet is untouched.',
          actor: I, method: e.kind === 'biz' ? 'ROLLBACK  (BusinessException leaves @Transactional)' : 'ROLLBACK  (the exception leaves @Transactional)', src: SRC.book, sql: ['ROLLBACK'],
          moves: [{ from: I, to: 'pg', label: 'ROLLBACK', kind: 'sql', fail: true }],
          focus: { tx: tx.id, pg: ['reservations', 'wallets'] }, branch: 'r.tx', result: 'rollback', outcome: 'rollback', dt: NET.sql, ph: 'tx', pr: 'rolled back',
        });
      }
      throw e;
    }
  };

  function* replayOrReject(w, req, tx, date, plate) {
    const I = req.inst;
    const existing = P.byVehicleDate(w, req.vehicleId, date);
    P.stmt(tx, 'select', 'SELECT reservations');
    yield S({
      title: existing ? 'Does this car already hold a reservation? Yes' : 'Does this car already hold a reservation? No: the space is someone else\'s',
      note: 'The INSERT does not say which rule it hit. Reading this car\'s reservation decides the answer: a repeat of its own booking, another space (409), or none, so the space is taken (409).',
      actor: I, method: 'reservations.findByVehicleIdAndReservationDate(vehicleId, date)', src: SRC.replayOrReject, sql: [SQL.findByVehicleAndDate],
      moves: [{ from: I, to: 'pg', label: 'SELECT', kind: 'sql', back: existing ? `space ${existing.space_id}` : 'none' }],
      focus: { tx: tx.id, pg: ['reservations'] }, dt: NET.sql, ph: 'tx',
    });
    if (!existing) {
      P.rollback(w, tx);
      yield S({
        title: 'Roll back (nothing was written): space taken',
        actor: I, method: 'BusinessException(SPACE_ALREADY_RESERVED) → ROLLBACK', src: SRC.replayOrReject, sql: ['ROLLBACK'],
        moves: [{ from: I, to: 'pg', label: 'ROLLBACK', kind: 'sql', fail: true }],
        focus: { tx: tx.id }, branch: 'r.tx', result: 'rollback', outcome: 'rollback', dt: NET.sql, ph: 'tx', pr: 'rolled back',
      });
      throw new BusinessError('SPACE_ALREADY_RESERVED');
    }
    if (existing.space_id !== req.spaceId || existing.user_id !== req.user) throw new BusinessError('VEHICLE_ALREADY_RESERVED');
    return { id: existing.id, spaceId: req.spaceId, date, plate, priceCents: existing.price_cents, replay: true };
  }

  /** ReservationStateCache.recordConfirmed: best effort, after commit, before the lock is released. */
  F.recordConfirmed = function* recordConfirmed(w, req, date, r) {
    const I = req.inst;
    W.rememberOwner(w, I, req.vehicleId, req.user, r.plate);
    const name = R.hashName(date);
    const sF = `s:${r.spaceId}`;
    const vF = `v:${req.vehicleId}`;
    const sV = W.holderValue(req.vehicleId, req.user, r.plate);
    const vV = W.reservationValue(r.spaceId, req.user, r.id, r.priceCents);
    try {
      R.hmset(w, name, { [sF]: sV, [vF]: vV });
      R.pexpireat(w, name, P.expiryOf(date));
      const len = R.hlen(w, name);
      yield S({
        title: 'Tell the cache, still holding the lock',
        note: 'Anyone queued for this space now gets the answer without a transaction.',
        actor: I, method: 'stateCache.recordConfirmed(date, vehicleId, userId, reservation)', src: SRC.recordConfirmed,
        redis: [`HMSET ${name} ${sF} ${sV} ${vF} ${vV}`, `PEXPIREAT ${name} ${P.expiryOf(date)}`, `HLEN ${name}  → ${len}`],
        moves: [{ from: I, to: 'redis', label: 'HMSET', kind: 'redis', back: 'OK' }],
        focus: { redis: [name], fields: [sF, vF] }, branch: 'r.cache', result: 'written', outcome: 'ok', dt: NET.redis, ph: 'write', pr: 'written',
      });
      if (len >= 2 * C.spaces) {
        yield S({ title: 'The cache looks full: reload to confirm the date is sold out', actor: I, method: 'hash.size() >= 2 * spaces → reload(date)', src: SRC.recordConfirmed, ph: 'write' });
        yield* retag(F.reload(w, req, date), { ph: 'write' });
      }
    } catch (e) {
      if (e.kind !== 'redis') throw e;
      yield S({
        title: 'The cache write failed. The reservation still stands',
        note: 'Only a warning is logged. A missing entry just means more work for the database later.',
        actor: I, method: 'log.warn("Reservation {} committed but not cached")', src: SRC.recordConfirmed,
        redis: [`HMSET ${name} ${sF} … ${vF} …  → ${e.message}`],
        moves: [{ from: I, to: 'redis', label: 'HMSET', kind: 'redis', fail: true }],
        branch: 'r.cache', result: 'failed', outcome: 'warn', dt: NET.redis, ph: 'write', pr: 'failed',
      });
    }
  };
})(globalThis);

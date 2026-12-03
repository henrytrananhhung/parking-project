/*
 * App-focused stores: only the Redis keys and PostgreSQL rows this application uses, with the rules the code
 * relies on. Not a general Redis or PostgreSQL emulator.
 */
(function (g) {
  'use strict';
  const PW = g.PW;
  const T = PW.time;

  // ------------------------------------------------------------------------------------------------ errors
  /** org.redisson.client.RedisException: Redis unreachable (or a write refused). */
  class RedisError extends Error {
    constructor(message) {
      super(message || 'RedisConnectionException: Unable to connect to Redis server');
      this.kind = 'redis';
    }
  }
  PW.RedisError = RedisError;

  /**
   * Redis memory full with maxmemory-policy noeviction (Memorystore): commands that need memory are refused with
   * "OOM command not allowed when used memory > 'maxmemory'" (Redisson: RedisOutOfMemoryException, a
   * RedisException). Reads and deletes still work; a Lua script is refused at its first write that needs memory.
   * Injected only (`w.redis.oom`); never tested against a real full Redis.
   */
  class RedisOomError extends RedisError {
    constructor() {
      super("RedisOutOfMemoryException: OOM command not allowed when used memory > 'maxmemory'");
      this.oom = true;
    }
  }
  PW.RedisOomError = RedisOomError;

  /** A PostgreSQL error that Spring does not map to 503 (e.g. SQLSTATE 53100 disk_full). Injected only. */
  class PgError extends Error {
    constructor(sqlState, message) {
      super(message);
      this.kind = 'pg';
      this.sqlState = sqlState;
    }
  }
  PW.PgError = PgError;

  // ------------------------------------------------------------------------------------------------ Redis
  const R = (PW.Redis = {});
  R.hashName = (date) => `parking:reservations:${date}`;
  R.reloadName = (date) => `parking:reservations:${date}:reload`;
  R.lockName = (date, space) => `parking:lock:${date}:${space}`; // SpaceLocks.lockName
  R.semName = (permits) => `parking:permits:reservation:${permits}`; // DbPermits.semaphoreName

  function up(w) {
    if (!w.redis.up) throw new RedisError();
  }
  /** A command that needs memory (denyoom): refused while Redis is full. */
  function mem(w) {
    up(w);
    if (w.redis.oom) throw new RedisOomError();
  }
  function purge(w) {
    for (const [k, v] of Object.entries(w.redis.keys)) {
      if (v.expireAt != null && v.expireAt <= w.t) delete w.redis.keys[k];
    }
  }
  R.purge = purge;
  R.get = (w, name) => {
    purge(w);
    return w.redis.keys[name];
  };

  // HASH (StringCodec): the reservation cache.
  R.hgetall = (w, name) => {
    up(w);
    const k = R.get(w, name);
    return k ? { ...k.fields } : {};
  };
  R.hmget = (w, name, fields) => {
    up(w);
    const k = R.get(w, name);
    const out = {};
    if (k) for (const f of fields) if (f in k.fields) out[f] = k.fields[f];
    return out;
  };
  R.hmset = (w, name, values) => {
    mem(w);
    if (w.redis.failWrites > 0) {
      w.redis.failWrites -= 1;
      throw new RedisError('RedisException: write refused (simulated failure)');
    }
    let k = R.get(w, name);
    if (!k) k = w.redis.keys[name] = { type: 'hash', fields: {}, expireAt: null };
    Object.assign(k.fields, values);
  };
  R.pexpireat = (w, name, at) => {
    up(w);
    const k = R.get(w, name);
    if (k) k.expireAt = at;
  };
  R.hlen = (w, name) => {
    up(w);
    const k = R.get(w, name);
    return k ? Object.keys(k.fields).length : 0;
  };

  // Plain RLock (reload lock): tryLock(0, lease) never waits.
  R.tryLockNow = (w, name, req, leaseMs) => {
    up(w);
    const k = R.get(w, name);
    if (k) return false;
    mem(w); // hset of the lock hash
    w.redis.keys[name] = { type: 'lock', holder: who(req), expireAt: w.t + leaseMs };
    return true;
  };
  R.unlock = (w, name, req) => {
    up(w);
    const k = R.get(w, name);
    if (!k || k.holder.id !== req.id) return false; // IllegalMonitorStateException: lease already expired
    delete w.redis.keys[name];
    return true;
  };

  // Fair lock (Redisson RedissonFairLock): holder + FIFO queue (redisson_lock_queue) + deadlines (redisson_lock_timeout).
  function who(req) {
    return { id: req.id, label: req.label, inst: req.inst };
  }
  /** What the acquire script does first: drop an expired lease (the lock key's PEXPIRE) and stale queue heads. */
  function fairClean(w, k) {
    if (k.holder && k.holderUntil != null && k.holderUntil <= w.t) {
      k.holder = null; // the lease ended: the lock key expired in Redis. The space itself is still decided by PostgreSQL.
      k.holderUntil = null;
      k.leaseEnded = true;
    }
    while (k.queue.length && k.queue[0].zscore <= w.t) k.queue.shift();
  }
  R.fairTry = (w, name, req, waitMs, leaseMs) => {
    up(w);
    let k = R.get(w, name);
    if (!k) k = w.redis.keys[name] = { type: 'fairlock', holder: null, expireAt: null, queue: [] };
    fairClean(w, k);
    try {
      mem(w); // the script writes either way: HSET (acquire) or RPUSH + ZADD (queue)
    } catch (e) {
      if (!k.holder && k.queue.length === 0) delete w.redis.keys[name]; // nothing was stored in Redis
      throw e;
    }
    if (!k.holder && k.queue.length === 0) {
      k.holder = who(req);
      k.expireAt = null; // the lock key's own TTL is the lease; kept on holderUntil so an empty queue entry survives
      k.holderUntil = w.t + leaseMs;
      return 'acquired';
    }
    // redisson_lock_timeout score: (previous waiter's score, or the lock's expiry) + wait.
    const last = k.queue[k.queue.length - 1];
    const zscore = (last ? last.zscore : (k.holderUntil || w.t)) + waitMs;
    k.queue.push({ ...who(req), deadline: w.t + waitMs, zscore, wait: waitMs });
    return 'queued';
  };
  /** tryLock gave up after its wait: Redisson removes the entry from the queue and the timeout set. */
  R.fairLeave = (w, name, req) => {
    up(w);
    const k = R.get(w, name);
    if (!k) return;
    k.queue = k.queue.filter((q) => q.id !== req.id);
    if (!k.holder && !k.queue.length) delete w.redis.keys[name];
  };
  /** Called by a woken waiter: it is at the head of the queue and the lock is free. */
  R.fairTakeAfterWake = (w, name, req, leaseMs) => {
    mem(w);
    const k = R.get(w, name);
    const me = k.queue.find((q) => q.id === req.id);
    k.queue = k.queue.filter((q) => q.id !== req.id);
    // The acquire script lowers every remaining waiter's timeout by the wait time (ZINCRBY -wait).
    if (me) for (const q of k.queue) q.zscore -= me.wait;
    k.holder = who(req);
    k.holderUntil = w.t + leaseMs;
  };
  /** Unlock: deletes the holder and publishes to the next waiter's own channel. Returns that waiter, if any. */
  R.fairUnlock = (w, name, req) => {
    up(w);
    const k = R.get(w, name);
    if (!k || !k.holder || k.holder.id !== req.id) return { released: false, next: null };
    k.holder = null;
    k.holderUntil = null;
    const next = k.queue[0] || null;
    if (next) (w.wakes = w.wakes || []).push(next.id);
    else delete w.redis.keys[name];
    return { released: true, next };
  };

  // RPermitExpirableSemaphore: a STRING counter + a ZSET of permitId -> lease expiry ({name}:timeout).
  R.semInit = (w, name, permits) => {
    up(w);
    if (!R.get(w, name)) mem(w); // SET only when missing
    if (!R.get(w, name)) w.redis.keys[name] = { type: 'semaphore', size: permits, available: permits, permits: {} };
  };
  R.semAcquire = (w, name, leaseMs) => {
    up(w);
    const k = R.get(w, name);
    if (!k) return null; // lost with Redis data: no permits at all
    for (const [id, until] of Object.entries(k.permits)) {
      if (until <= w.t) {
        delete k.permits[id]; // expired leases are reclaimed inside the acquire script
        k.available += 1;
      }
    }
    if (k.available < 1) return null;
    mem(w); // DECRBY + ZADD
    k.available -= 1;
    w.seq.permit += 1;
    const id = (0x9e3779b1 * w.seq.permit >>> 0).toString(16).padStart(8, '0');
    k.permits[id] = w.t + leaseMs;
    return id;
  };
  R.semRelease = (w, name, id) => {
    up(w);
    const k = R.get(w, name);
    if (!k || !(id in k.permits)) return false; // expired or lost: release ignored
    delete k.permits[id];
    k.available += 1;
    return true;
  };

  // ------------------------------------------------------------------------------------------------ PostgreSQL
  const P = (PW.Pg = {});
  const visible = (row, tx) => row.tx == null || (tx && row.tx === tx.id);

  P.begin = (w, req) => {
    w.seq.tx += 1;
    const tx = { id: w.seq.tx, req: req.id, label: req.label, state: 'open', stmts: [], undo: [] };
    w.pg.txs.push(tx);
    w.pg.txs = w.pg.txs.slice(-3);
    return tx;
  };
  P.stmt = (tx, kind, text) => tx.stmts.push({ kind, text });
  P.commit = (w, tx) => {
    for (const t of ['reservations', 'ledger']) for (const r of w.pg[t]) if (r.tx === tx.id) r.tx = null;
    for (const wl of w.pg.wallets) if (wl.tx === tx.id) wl.tx = null;
    tx.state = 'committed';
  };
  P.rollback = (w, tx) => {
    for (const u of tx.undo.reverse()) {
      if (u.op === 'deleteRow') {
        const t = w.pg[u.table];
        const i = t.findIndex((r) => r.id === u.id);
        if (i >= 0) t.splice(i, 1);
      } else if (u.op === 'restoreWallet') {
        const wl = w.pg.wallets.find((x) => x.user_id === u.user);
        wl.balance_cents = u.balance;
        wl.version = u.version;
        wl.tx = null;
      }
    }
    tx.undo = [];
    tx.state = 'rolled back';
  };

  P.user = (w, id) => w.pg.users.find((u) => u.id === id);
  P.walletBalance = (w, userId) => w.pg.wallets.find((x) => x.user_id === userId).balance_cents;
  P.vehiclesOf = (w, userId) =>
    w.pg.vehicles.filter((v) => v.user_id === userId).sort((a, b) => a.id - b.id).map((v) => ({ id: v.id, plate: v.plate }));
  P.vehicle = (w, id) => w.pg.vehicles.find((v) => v.id === id);
  P.findVehicle = (w, vehicleId, userId) => w.pg.vehicles.find((v) => v.id === vehicleId && v.user_id === userId) || null;
  P.myReservations = (w, userId) =>
    w.pg.reservations
      .filter((r) => visible(r) && r.user_id === userId)
      .sort((a, b) => (a.reservation_date < b.reservation_date ? 1 : a.reservation_date > b.reservation_date ? -1 : a.space_id - b.space_id))
      .map((r) => ({ id: r.id, spaceId: r.space_id, date: r.reservation_date, plate: P.vehicle(w, r.vehicle_id).plate, priceCents: r.price_cents }));
  /** findConfirmedOn: committed reservations of a date. */
  P.confirmedOn = (w, date) =>
    w.pg.reservations
      .filter((r) => visible(r) && r.reservation_date === date)
      .map((r) => ({ reservationId: r.id, spaceId: r.space_id, vehicleId: r.vehicle_id, userId: r.user_id, plate: P.vehicle(w, r.vehicle_id).plate, priceCents: r.price_cents }));
  /** findOccupancy: every space with its reservation (LEFT JOIN), ordered by space id. */
  P.occupancy = (w, date) => {
    const bySpace = {};
    for (const r of P.confirmedOn(w, date)) bySpace[r.spaceId] = r;
    const rows = [];
    for (let s = 1; s <= w.pg.spaces; s++) {
      const r = bySpace[s];
      rows.push({ spaceId: s, plate: r ? r.plate : null, userId: r ? r.userId : null });
    }
    return rows;
  };
  /** findDayStatus: a vehicle's owner and its reservation on a date (LEFT JOIN), or null if the vehicle is unknown. */
  P.dayStatus = (w, vehicleId, date) => {
    const v = P.vehicle(w, vehicleId);
    if (!v) return null;
    const r = w.pg.reservations.find((x) => visible(x) && x.vehicle_id === vehicleId && x.reservation_date === date);
    return {
      ownerId: v.user_id, plate: v.plate,
      reservationId: r ? r.id : null, reservationSpaceId: r ? r.space_id : null, reservationUserId: r ? r.user_id : null,
      priceCents: r ? r.price_cents : null,
    };
  };
  P.byVehicleDate = (w, vehicleId, date) =>
    w.pg.reservations.find((x) => visible(x) && x.vehicle_id === vehicleId && x.reservation_date === date) || null;

  /** INSERT … ON CONFLICT DO NOTHING RETURNING id: null when a unique constraint already holds a row. */
  P.insertIfFree = (w, tx, { spaceId, vehicleId, userId, date, priceCents }) => {
    if (w.pg.diskFull) throw new PgError('53100', 'could not extend file "base/16384/16450": No space left on device');
    const clash = w.pg.reservations.find(
      (r) => r.reservation_date === date && (r.space_id === spaceId || r.vehicle_id === vehicleId),
    );
    P.stmt(tx, 'insert', `INSERT reservations space ${spaceId}`);
    if (clash) {
      tx.conflict = clash.space_id === spaceId ? 'uk_reservations_space_date' : 'uk_reservations_vehicle_date';
      return null;
    }
    w.seq.reservation += 1;
    const id = w.seq.reservation;
    w.pg.reservations.push({ id, space_id: spaceId, vehicle_id: vehicleId, user_id: userId, reservation_date: date, price_cents: priceCents, created_at: w.t, tx: tx.id });
    tx.undo.push({ op: 'deleteRow', table: 'reservations', id });
    return id;
  };
  /** Conditional debit: 1 row when the balance covers the amount, else 0 (nothing changes). */
  P.debitIfSufficient = (w, tx, userId, amount) => {
    const wl = w.pg.wallets.find((x) => x.user_id === userId);
    P.stmt(tx, 'update', 'UPDATE wallets');
    if (!wl || wl.balance_cents < amount) return 0;
    tx.undo.push({ op: 'restoreWallet', user: userId, balance: wl.balance_cents, version: wl.version });
    wl.balance_cents -= amount;
    wl.version += 1;
    wl.tx = tx.id;
    return 1;
  };
  P.insertLedger = (w, tx, userId, amount, reservationId) => {
    w.seq.ledger += 1;
    const id = w.seq.ledger;
    w.pg.ledger.push({ id, user_id: userId, type: 'RESERVATION', amount_cents: -amount, reservation_id: reservationId, created_at: w.t, tx: tx.id });
    tx.undo.push({ op: 'deleteRow', table: 'ledger', id });
    P.stmt(tx, 'insert', 'INSERT wallet_transactions');
    return id;
  };

  P.expiryOf = (date) => T.utcMidnight(T.plusDays(date, 3));
})(globalThis);

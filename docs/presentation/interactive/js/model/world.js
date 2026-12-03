/*
 * The one shared world: PostgreSQL rows, Redis keys, per-instance memory and what Alice's browser shows.
 * All data is illustrative (fictional users and plates); the rules are the application's.
 */
(function (g) {
  'use strict';
  const PW = g.PW;
  const C = PW.C;
  const T = PW.time;
  const R = PW.Redis;

  const W = (PW.World = {});

  // Fictional people. Plates are stored normalised (VehicleService.normalizePlate: "51F-123.45" -> "51F12345").
  const PEOPLE = [
    { id: 1, username: 'alice', name: 'Alice', balance: 2500, vehicles: [[7, '51F12345'], [8, '29A88812']] },
    { id: 2, username: 'bob', name: 'Bob', balance: 4000, vehicles: [[11, '43C55501']] },
    { id: 3, username: 'carol', name: 'Carol', balance: 3000, vehicles: [[12, '30G24680']] },
  ];
  // Other drivers who already hold a space for tomorrow (23 spaces taken at 20:00:03).
  const TAKEN = [2, 5, 9, 12, 13, 18, 21, 24, 27, 30, 36, 38, 41, 44, 47, 52, 56, 60, 63, 67, 71, 75, 78];
  const PLATES = ['51G10234', '30E55821', '43A90117', '29C31408', '51K77263', '30H12096', '92A44570', '51F80932',
    '43B26615', '30F99048', '51H33721', '29D60584', '51A48197', '30K75302', '43C11869', '51D52640', '29B87013',
    '30G36458', '51E21976', '43D68305', '30A94127', '51B15560', '29E73839'];
  const FILLER_PLATES = (i) => `5${i % 10}X${String(10000 + i * 37).slice(-5)}`;

  /** Encodings of ReservationStateCache (StringCodec "a:b:c" strings). */
  W.holderValue = (vehicleId, userId, plate) => `${vehicleId}:${userId}:${PW.suffix(plate)}`;
  W.reservationValue = (spaceId, userId, reservationId, priceCents) => `${spaceId}:${userId}:${reservationId}:${priceCents}`;
  W.parseHolder = (v) => {
    const p = v == null ? [] : String(v).split(':');
    if (p.length < 3) return null;
    return { vehicleId: +p[0], userId: +p[1], plateSuffix: p.slice(2).join(':') };
  };
  W.parseReservation = (v) => {
    const p = v == null ? [] : String(v).split(':');
    if (p.length !== 4) return null;
    return { spaceId: +p[0], userId: +p[1], reservationId: +p[2], priceCents: +p[3] };
  };

  W.targetDate = (w) => T.plusDays(T.localDate(w.t), 1);
  W.isOpen = (w) => {
    const p = T.parts(w.t);
    const [oh, om] = C.openTime.split(':').map(Number);
    return p.h * 60 + p.mi >= oh * 60 + om;
  };
  W.person = (userId) => PEOPLE.find((p) => p.id === userId);
  W.nameOf = (w, userId) => {
    const p = W.person(userId);
    if (p) return p.name;
    const u = w.pg.users.find((x) => x.id === userId);
    return u ? u.username : `user ${userId}`;
  };

  /**
   * A fresh world at 20:00:03 on 3 Dec 2026 (booking for 4 Dec). 23 spaces taken by other drivers; the shared cache
   * was reloaded 12 s ago; three Cloud Run instances, each started earlier (spaces and owners preloaded).
   */
  W.create = function create(opts = {}) {
    const t = opts.t != null ? opts.t : T.ict(2026, 12, 3, 20, 0, 3, 0);
    const w = {
      t,
      profile: opts.profile || 'gcp',
      seq: { reservation: 500, ledger: 900, tx: 0, permit: 0 },
      pg: { spaces: C.spaces, users: [], wallets: [], vehicles: [], reservations: [], ledger: [], txs: [] },
      redis: { up: true, failWrites: 0, keys: {} },
      inst: {},
      browser: { user: 1, board: null, balanceCents: null, vehicles: [], reservations: [], selectedVehicleId: null, busy: false, message: null, confirm: null, lastPollAt: null, pending: null },
      wakes: [],
      log: [],
    };
    const date = W.targetDate(w);
    for (const p of PEOPLE) {
      w.pg.users.push({ id: p.id, username: p.username });
      w.pg.wallets.push({ id: p.id, user_id: p.id, balance_cents: p.balance, version: 3, tx: null });
      for (const [vid, plate] of p.vehicles) w.pg.vehicles.push({ id: vid, user_id: p.id, plate });
    }
    TAKEN.forEach((space, i) => {
      const uid = 100 + i;
      const vid = 200 + i;
      w.pg.users.push({ id: uid, username: `driver${uid}` });
      w.pg.wallets.push({ id: uid, user_id: uid, balance_cents: 2000, version: 2, tx: null });
      w.pg.vehicles.push({ id: vid, user_id: uid, plate: PLATES[i] });
      w.seq.reservation += 1;
      w.pg.reservations.push({ id: w.seq.reservation, space_id: space, vehicle_id: vid, user_id: uid, reservation_date: date, price_cents: C.priceCents, created_at: t - 2500 + i * 90, tx: null });
      w.seq.ledger += 1;
      w.pg.ledger.push({ id: w.seq.ledger, user_id: uid, type: 'RESERVATION', amount_cents: -C.priceCents, reservation_id: w.seq.reservation, created_at: t - 2500 + i * 90, tx: null });
    });
    // Alice's earlier deposits (ledger history).
    w.seq.ledger += 1;
    w.pg.ledger.push({ id: w.seq.ledger, user_id: 1, type: 'DEPOSIT', amount_cents: 2500, reservation_id: null, created_at: t - 3_600_000, tx: null });

    for (const id of ['A', 'B', 'C']) {
      w.inst[id] = { id, knownSpaces: true, owners: {}, finalDays: {}, memo: null, semInit: true };
      W.preloadOwners(w, id);
    }
    // Shared cache: a full reload 12 s ago.
    W.writeFullCache(w, date, t - 12_000);
    // Semaphore created at startup (DbPermits.initializeAtStartup).
    const n = C.permits[w.profile];
    w.redis.keys[R.semName(n)] = { type: 'semaphore', size: n, available: n, permits: {} };
    return w;
  };

  /** What a reload writes: every committed reservation as s:/v: pairs plus the complete stamp. */
  W.writeFullCache = (w, date, completeAt) => {
    const fields = {};
    for (const r of PW.Pg.confirmedOn(w, date)) {
      fields[`s:${r.spaceId}`] = W.holderValue(r.vehicleId, r.userId, r.plate);
      fields[`v:${r.vehicleId}`] = W.reservationValue(r.spaceId, r.userId, r.reservationId, r.priceCents);
    }
    fields.complete = String(completeAt);
    w.redis.keys[R.hashName(date)] = { type: 'hash', fields, expireAt: PW.Pg.expiryOf(date) };
  };

  /** ReservationStateCache.preloadOwners at startup: vehicle -> owner and plate (never stale). */
  W.preloadOwners = (w, instId) => {
    const inst = w.inst[instId];
    for (const v of w.pg.vehicles) inst.owners[v.id] = { userId: v.user_id, plate: v.plate };
  };
  W.rememberOwner = (w, instId, vehicleId, userId, plate) => {
    const inst = w.inst[instId];
    if (Object.keys(inst.owners).length >= C.ownerCacheSize && !(vehicleId in inst.owners)) inst.owners = {};
    inst.owners[vehicleId] = { userId, plate };
  };

  /** Fill every free space with other drivers (for the sold-out scenario). */
  W.fillAllSpaces = (w) => {
    const date = W.targetDate(w);
    const taken = new Set(PW.Pg.confirmedOn(w, date).map((r) => r.spaceId));
    let i = 0;
    for (let s = 1; s <= C.spaces; s++) {
      if (taken.has(s)) continue;
      i += 1;
      const uid = 300 + i;
      const vid = 400 + i;
      w.pg.users.push({ id: uid, username: `driver${uid}` });
      w.pg.wallets.push({ id: uid, user_id: uid, balance_cents: 1500, version: 2, tx: null });
      w.pg.vehicles.push({ id: vid, user_id: uid, plate: FILLER_PLATES(i) });
      w.seq.reservation += 1;
      w.pg.reservations.push({ id: w.seq.reservation, space_id: s, vehicle_id: vid, user_id: uid, reservation_date: date, price_cents: C.priceCents, created_at: w.t - 1000 + i, tx: null });
      for (const id of Object.keys(w.inst)) W.rememberOwner(w, id, vid, uid, FILLER_PLATES(i));
    }
  };

  // ---- Sold-out snapshot (ReservationStateCache.DaySnapshot): trusted only if it covers every space consistently.
  W.snapshotFromRows = (w, rows) => {
    const bySpace = {};
    const byVehicle = {};
    for (const r of rows) {
      bySpace[r.spaceId] = { vehicleId: r.vehicleId, userId: r.userId, plateSuffix: PW.suffix(r.plate) };
      byVehicle[r.vehicleId] = { spaceId: r.spaceId, userId: r.userId, reservationId: r.reservationId, priceCents: r.priceCents };
    }
    return W.completeSnapshot(bySpace, byVehicle);
  };
  W.snapshotFromHash = (fields) => {
    const bySpace = {};
    const byVehicle = {};
    for (const [f, v] of Object.entries(fields)) {
      if (f.startsWith('s:')) {
        const h = W.parseHolder(v);
        if (h) bySpace[+f.slice(2)] = h;
      } else if (f.startsWith('v:')) {
        const r = W.parseReservation(v);
        if (!r) return null;
        byVehicle[+f.slice(2)] = r;
      }
    }
    return W.completeSnapshot(bySpace, byVehicle);
  };
  W.completeSnapshot = (bySpace, byVehicle) => {
    const n = C.spaces;
    if (Object.keys(bySpace).length !== n || Object.keys(byVehicle).length !== n) return null;
    for (let s = 1; s <= n; s++) {
      const h = bySpace[s];
      if (!h) return null;
      const held = byVehicle[h.vehicleId];
      if (!held || held.spaceId !== s || held.userId !== h.userId) return null;
    }
    return { bySpace, byVehicle };
  };

  /** holdersBySpace: the s:* fields of the hash. */
  W.holdersFromHash = (fields) => {
    const out = {};
    for (const [f, v] of Object.entries(fields)) {
      if (!f.startsWith('s:')) continue;
      const h = W.parseHolder(v);
      if (h) out[+f.slice(2)] = h;
    }
    return out;
  };
  /** occupancyOf: one row per known space (80), plate suffix and user for the reserved ones. */
  W.occupancyOf = (holders) => {
    const rows = [];
    for (let s = 1; s <= C.spaces; s++) {
      const h = holders[s];
      rows.push(h ? { spaceId: s, plate: h.plateSuffix, userId: h.userId } : { spaceId: s, plate: null, userId: null });
    }
    return rows;
  };
})(globalThis);

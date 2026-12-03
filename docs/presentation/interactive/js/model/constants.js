/*
 * Every number and text the simulation uses, with where it comes from (develop @ 99f1c7b).
 * Values are code/config defaults; the permit count has two labelled profiles (code default 4, GCP deploy 10).
 */
(function (g) {
  'use strict';
  const PW = g.PW;
  const B = 'backend/src/main/java/com/parking/';
  const N = 'frontend/src/app/';

  PW.C = {
    spaces: 80,
    priceCents: 1000, // application.yaml parking.reservation.price-cents
    openTime: '20:00', // application.yaml:53
    timezone: 'Asia/Ho_Chi_Minh', // application.yaml:55
    cacheRefreshMs: 60_000, // parking.concurrency.cache-refresh-interval (application.yaml:92)
    reloadLeaseMs: 10_000, // ReservationStateCache.RELOAD_LEASE (:74)
    dbFallbackTtlMs: 1_000, // ReservationStateCache.DATABASE_FALLBACK_TTL (:75)
    lockWaitMs: 10_000, // space-lock.wait-timeout (application.yaml:82)
    lockLeaseMs: 20_000, // space-lock.lease (application.yaml:83)
    permitWaitMs: 3_000, // reservation-permits.wait-timeout (application.yaml:89)
    permitLeaseMs: 15_000, // reservation-permits.lease (application.yaml:90)
    permits: { local: 4, gcp: 10 }, // application.yaml:88 / deploy-cloud-run.ps1:39
    ownerCacheSize: 100_000, // owner-cache-size (application.yaml:94)
    pollMs: 15_000, // dashboard.ts:6 REFRESH_MS
    retryAfterSeconds: 1, // GlobalExceptionHandler.RETRY_AFTER_SECONDS (:33)
    // Simulated durations (illustrative, not measured): one-way network browser <-> Cloud Run, Redis, SQL.
    net: { http: 18, redis: 1, sql: 2, sqlWide: 4 },

    errors: {
      // exception/ErrorCode.java
      RESERVATION_CLOSED: [409, 'Reservations for tomorrow are not open yet.'],
      SPACE_NOT_FOUND: [404, 'Parking space not found.'],
      SPACE_ALREADY_RESERVED: [409, 'This parking space is already reserved for that date.'],
      VEHICLE_ALREADY_RESERVED: [409, 'This vehicle already has a reservation for that date.'],
      VEHICLE_NOT_FOUND: [404, 'Vehicle not found.'],
      INSUFFICIENT_BALANCE: [409, 'Insufficient balance. A reservation costs $10.'],
      TEMPORARILY_UNAVAILABLE: [503, 'The service is busy. Please try again in a moment.'],
    },

    // Query text as written in the repositories (JPQL or native SQL).
    sql: {
      walletBalance: 'SELECT w.balanceCents FROM WalletEntity w WHERE w.user.id = :userId',
      vehiclesOf: 'findByUserIdOrderById(userId)  -- SELECT … FROM vehicles WHERE user_id = ? ORDER BY id',
      myReservations:
        'SELECT r FROM ReservationEntity r JOIN FETCH r.vehicle WHERE r.user.id = :userId ORDER BY r.reservationDate DESC, r.space.id',
      findConfirmedOn:
        'SELECT new ConfirmedReservation(r.id, r.space.id, r.vehicle.id, r.user.id, v.plate, r.priceCents) FROM ReservationEntity r JOIN r.vehicle v WHERE r.reservationDate = :date',
      findOccupancy:
        'SELECT new SpaceOccupancy(s.id, v.plate, r.user.id) FROM ParkingSpaceEntity s LEFT JOIN ReservationEntity r ON r.space = s AND r.reservationDate = :date LEFT JOIN r.vehicle v ORDER BY s.id',
      findDayStatus:
        'SELECT new VehicleDayStatus(v.user.id, v.plate, r.id, r.space.id, r.user.id, r.priceCents) FROM VehicleEntity v LEFT JOIN ReservationEntity r ON r.vehicle = v AND r.reservationDate = :date WHERE v.id = :vehicleId',
      findByIdAndUserId: 'findByIdAndUserId(vehicleId, userId)  -- SELECT … FROM vehicles WHERE id = ? AND user_id = ?',
      insertIfFree:
        'INSERT INTO reservations (space_id, vehicle_id, user_id, reservation_date, price_cents) VALUES (:spaceId, :vehicleId, :userId, :date, :priceCents) ON CONFLICT DO NOTHING RETURNING id',
      findByVehicleAndDate: 'findByVehicleIdAndReservationDate(vehicleId, date)  -- SELECT … FROM reservations WHERE vehicle_id = ? AND reservation_date = ?',
      debit:
        'UPDATE WalletEntity w SET w.balanceCents = w.balanceCents - :amount, w.updatedAt = instant, w.version = w.version + 1 WHERE w.user.id = :userId AND w.balanceCents >= :amount',
      ledger:
        "INSERT INTO wallet_transactions (user_id, type, amount_cents, reservation_id, …) VALUES (:userId, 'RESERVATION', -1000, :reservationId, …)  -- Hibernate save()",
    },

    constraints: {
      uk_reservations_space_date: 'UNIQUE (space_id, reservation_date)',
      uk_reservations_vehicle_date: 'UNIQUE (vehicle_id, reservation_date)',
      ck_wallets_balance_non_negative: 'CHECK (balance_cents >= 0)',
      debit_where: 'WHERE balance_cents >= :amount (conditional debit)',
    },

    src: {
      ngRefreshMs: N + 'dashboard/dashboard.ts:6',
      ngCtor: N + 'dashboard/dashboard.ts:36-40',
      ngRefreshAll: N + 'dashboard/dashboard.ts:42-57',
      ngRefreshSpaces: N + 'dashboard/dashboard.ts:59-61',
      ngReserve: N + 'dashboard/dashboard.ts:93-114',
      ngAvailable: N + 'dashboard/dashboard.ts:33',
      ngTemplate: N + 'dashboard/dashboard.html:85-101',
      ngInterceptor: N + 'auth.ts:53-58',
      ngError: N + 'api.ts:86-95',
      security: B + 'config/SecurityConfig.java:41-45',
      currentUser: B + 'security/CurrentUser.java:11-13',
      ctrlSpaces: B + 'controller/ReservationController.java:39-41',
      ctrlReserve: B + 'controller/ReservationController.java:45-47',
      walletCtrl: B + 'controller/WalletController.java:35-38',
      dashboard: B + 'service/ReservationService.java:248-254',
      targetDate: B + 'service/ReservationWindow.java:39-41',
      requireOpen: B + 'service/ReservationWindow.java:44-50',
      reserve: B + 'service/ReservationService.java:104-140',
      knownSpace: B + 'service/ReservationService.java:110-112',
      lockedSection: B + 'service/ReservationService.java:120-124',
      lostWriteReload: B + 'service/ReservationService.java:125-131',
      afterUnlock: B + 'service/ReservationService.java:136-139',
      committedFacts: B + 'service/ReservationService.java:164-195',
      fromDatabase: B + 'service/ReservationService.java:207-222',
      bookWithPermit: B + 'service/ReservationService.java:225-233',
      book: B + 'service/ReservationBookingService.java:61-84',
      replayOrReject: B + 'service/ReservationBookingService.java:103-110',
      lookup: B + 'concurrency/ReservationStateCache.java:166-182',
      recordConfirmed: B + 'concurrency/ReservationStateCache.java:189-206',
      occupancy: B + 'concurrency/ReservationStateCache.java:213-237',
      reload: B + 'concurrency/ReservationStateCache.java:246-272',
      isFresh: B + 'concurrency/ReservationStateCache.java:342-351',
      occupancyOf: B + 'concurrency/ReservationStateCache.java:353-362',
      dbFallback: B + 'concurrency/ReservationStateCache.java:379-396',
      soldOut: B + 'concurrency/ReservationStateCache.java:489-510',
      expiry: B + 'concurrency/ReservationStateCache.java:416-418',
      mapper: B + 'mapper/ReservationMapper.java:13-18',
      callWithLock: B + 'concurrency/SpaceLocks.java:73-83',
      lockAcquire: B + 'concurrency/SpaceLocks.java:89-114',
      unlock: B + 'concurrency/SpaceLocks.java:116-126',
      callWithPermit: B + 'concurrency/DbPermits.java:78-103',
      permitRelease: B + 'concurrency/DbPermits.java:148-157',
      handler: B + 'exception/GlobalExceptionHandler.java:60-88',
      errorCode: B + 'exception/ErrorCode.java:7-21',
      listener: B + 'event/ReservationConfirmedListener.java:15-19',
    },
  };
})(globalThis);

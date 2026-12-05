# Fidelity: how the walkthrough maps to the code

Source of truth: `develop` @ 99f1c7b, Flyway V1–V4. Paths are relative to the repository root.
Every value the model uses is listed with its source in `js/model/constants.js`; every step carries the `file:line`
of the code it shows (visible with `T`, and in the drawer's Step detail with `D`).

## Evidence labels

| Label | Meaning |
|---|---|
| Verified by test | A named unit or integration test asserts this behaviour (all names below were checked to exist) |
| From implementation | Read from the code; no test asserts this exact behaviour |
| Simulated time / illustrative | Durations, people, instance routing or an injected failure are made up for the demonstration |

## Chapter 3A: reading the board

| Scenario | What happens (model) | Code | Evidence |
|---|---|---|---|
| Open the page | Constructor → `refreshAll()` → `forkJoin` of 4 GETs → JWT → `CurrentUser.id` → 3 single SELECTs + `dashboard()` → `occupancy()`: HGETALL, fresh → no SQL → mapper → 4 JSON answers → grid → `setInterval(15 s)` on `/api/spaces` only | `dashboard.ts:36-40, 42-57, 6`; `CurrentUser.java:11-13`; `ReservationService.java:248-254`; `ReservationStateCache.java:213-237, 342-351`; `ReservationMapper.java:13-18` | Verified: `QueryCountIT.dashboardIsOneQueryWhenNotCachedAndNoneOnceCached`, `PoolExhaustionIT.cachedDashboardAnswersWithoutTakingAConnection` |
| Cache empty | HGETALL empty → reload: `tryLock(0, 10 s)` → `findConfirmedOn` → HMSET + `complete` → PEXPIREAT (date + 3 d, 00:00 UTC) → unlock | `ReservationStateCache.java:246-272, 416-418` | Verified: `QueryCountIT` (1 statement), `ReservationCoordinationIT.answersAreTheSameWithAnEmptyAWarmAndASoldOutCache`; From implementation: Redis has no persistence |
| Cache stale | `complete` 75 s old (> 60 s) → reload, never served stale | `ReservationStateCache.java:213-237, 342-351` | From implementation |
| Another instance reloading | Reload lock held by B → `databaseOccupancy`: one `findOccupancy`, memoised 1 s; Carol 400 ms later on A reuses the memo (0 SQL) | `ReservationStateCache.java:379-396` | From implementation; B's reload is shown in progress (illustrative) |
| Sold out | All 80 taken → `final=1` and complete pair check → kept in instance memory → next poll: no Redis, no SQL | `ReservationStateCache.java:489-510` | Verified: `QueryCountIT` (0 statements), `ReservationCoordinationIT.soldOutDateIsTrustedOnlyWhenItsSnapshotIsComplete` |
| Redis unavailable | HGETALL throws → `databaseOccupancy` (1 s memo) | `ReservationStateCache.java:213-237, 379-396` | Verified: `RedisUnavailableIT.apiAnswers503ForReservationsButStillServesDepositsAndTheDashboard` |
| Three instances | Stale cache; A reloads, B (2 ms later) finds the reload lock busy → PostgreSQL, C (60 ms later) reads the new copy | as above | From implementation; routing illustrative |

## Chapter 3B: reserving a space

| Scenario | What happens (model) | Code | Evidence |
|---|---|---|---|
| Reserve a free space | Click → `board.open` check → `confirm()` → POST → `requireOpen` (no I/O) → `isKnownSpace` (no I/O) → HMGET → facts undecided → fair lock (wait ≤ 10 s, lease 20 s) → HMGET again → permit (wait ≤ 3 s, lease 15 s) → BEGIN, SELECT vehicle, INSERT … ON CONFLICT DO NOTHING RETURNING id, conditional UPDATE, ledger INSERT, COMMIT → permit released → HMSET `s:`/`v:` (best effort) → unlock → 201 → message → `refreshAll()` | `dashboard.ts:93-114`; `ReservationService.java:104-140, 164-195, 225-233`; `SpaceLocks.java:73-83, 116-126`; `DbPermits.java:78-103, 148-157`; `ReservationBookingService.java:61-84`; `ReservationStateCache.java:166-182, 189-206` | Verified: `QueryCountIT.reservationIssuesOnlyTheStatementsItNeeds` (4 statements), `ReservationServiceTest` |
| Not enough money | Same until the debit: UPDATE changes 0 rows → `INSUFFICIENT_BALANCE` → ROLLBACK (the INSERT disappears) → 409, no ledger row | `ReservationBookingService.java:61-84` | Verified: `QueryCountIT` (3 statements then rollback), `ReservationConcurrencyIT.failedReservationsRollBackCompletely` |
| Free on screen, taken in fact | Bob took 22 after Alice's last poll; HMGET shows `s:22` held, vehicle unknown → one `findDayStatus` → 409 `SPACE_ALREADY_RESERVED`, no lock, no transaction | `ReservationService.java:164-195, 207-222` | Verified: `QueryCountIT` (1 read) |
| Same space, same moment | Bob's request reaches Redis 2 ms earlier → Bob holds the lock, Alice queued; Bob commits, writes the cache, unlocks → Alice woken → HMGET under the lock says taken → unlock → one `findDayStatus` → 409, no transaction, no charge | `SpaceLocks.java:89-114`; `ReservationService.java:120-124, 136-139` | Verified: `ReservationCoordinationIT.waitersBehindASuccessfulReservationAreRejectedWithoutATransaction`, `ConcurrencyControlIT` (FIFO across instances) |
| Retry after a lost answer | Same POST again (network-level retry): HMGET finds `v:7` → replay → 201 with the original reservation, 0 statements, no second charge | `ReservationService.java:164-195` | Verified: `ReservationIdempotencyIT.retryAfterSuccessReturnsTheOriginalReservationAndChargesOnce`, `QueryCountIT` (0 statements) |
| Lost cache write | Bob's commit on 33 succeeded but the cache write failed (injected). Alice: cache says free → lock → permit → INSERT conflicts → `replayOrReject` → ROLLBACK → 409 → after unlock `reloadQuietly` repairs the cache | `ReservationBookingService.java:103-110`; `ReservationService.java:125-131`; `ReservationStateCache.java:246-272` | Verified: `ReservationCoordinationIT.lostCacheWriteIsRepairedFromPostgreSql` (the test deletes the fields; here the write fails) |
| Redis unavailable | HMGET throws → 503 `TEMPORARILY_UNAVAILABLE` + `Retry-After: 1`, PostgreSQL untouched; the page's refresh then reads the board from PostgreSQL | `GlobalExceptionHandler`; `ReservationService.java:104-140` | Verified: `RedisUnavailableIT.reservationsFailClosedWithoutTouchingPostgreSqlWhileDepositsKeepWorking`, `GlobalExceptionHandlerTest` |
| Before 20:00 | The page refuses (its last poll said closed); a request that skips the page gets 409 `RESERVATION_CLOSED` from `requireOpen`, no Redis, no SQL | `dashboard.ts:99`; `ReservationWindow.java:44-50` | Verified: `ReservationWindowIT`, `ReservationWindowTest`, `PoolExhaustionIT.closedWindowIsAnsweredWithoutWaitingForAConnection` |

## Story steps and technical steps (presentation layer only)

Every step carries a phase (`ph`: request, memory, cache, reload, fallback, answer for reads; request, cache, lock,
recheck, permit, tx, write, unlock, answer for writes) and plumbing steps carry `tier: 'tech'` (JWT and
`CurrentUser.id`, `targetDate`, the wallet / vehicles / me SELECTs, the mapper, `requireOpen` / `isKnownSpace` when
they pass, the token step). In presentation mode those steps still run, in order, inside the same scheduler; they are
applied silently before the next story step, so the world is identical in both modes (checked: stepping = jumping in
both modes, exact Previous in both, T mid-scenario changes nothing, story steps are an ordered subset). Failures,
rollbacks, waits and commits are never hidden. A phase that a request never entered while a later one ran is shown
as **skipped**, never as done. The only new step is a technical one in `dashboard()`: "No sold-out copy in this
instance's memory" (`d.memory` = no), which makes the `finalDays` check visible; it changes no state.

**Sequence page: groups for Next (presentation only).** The page shows the same story steps as rows. Next moves by
group: consecutive story steps of one request in the same stage (check / lock / prepare / transaction / clean-up /
answer), or consecutive "request sent" steps of different users. Grouping never reorders steps, never runs or skips
anything, and never puts a decision (`outcome` reject, rollback, commit, warn, wait; `result` queued, acquired,
compete, decided, taken, timeout, replay) anywhere but at a group's end, so the caption, which tells the group's
last step, always names the decision. Every arrow in the group stays drawn and highlighted. The technical layer keeps
one step per press. Checked in `run_sequence_tests.py` for every scenario. The 3A board request gets a standalone
first caption on this page only ("Alice's page asks the server for the parking board"); the model text is unchanged.

## Deliberate simplifications

- **Network and database timings** are fixed illustrative values (`net` in constants.js), shown as "simulated".
- **Permit count** is the value the deploy script sets for Cloud Run (`deploy-cloud-run.ps1`, `-ReservationPermits 10`; the `gcp` profile does not set it). The code default is `application.yaml:88` (4); both values are in constants.js.
- **Fair lock internals** are modelled as holder + queue + lease, with each waiter's `redisson_lock_timeout` score
  (previous score, or the lock's remaining lease, + wait), the clean-up of stale queue heads, and lease expiry. The
  Redisson client ids shown in the technical layer (`5d1c9a0e-…:72`) are illustrative, not real UUIDs.
- **The ambiguous-lock retry** (one retry on an unclear Redis error) is played on the sequence page (Redis OOM).
  **Semaphore re-creation** after Redis data loss is still not played.
- **Redisson's early permit hand-over** (a released permit wakes a waiter through `redisson_sc:{name}`) is not
  modelled. The "permits busy" scenario therefore uses holders that outlast the 3 s wait.
- **HLEN ≥ 160 → reload → `final`** is modelled; it shows up only in the sold-out scenario.
- **The uncommitted-INSERT wait** (same vehicle on two spaces) is not modelled yet (chapter 4).

## Findings while building (code, docs and UI)

1. The page learns that the window opened only on its next poll, so for up to 15 s after 20:00 it can still refuse
   clicks with "open at 20:00" (`dashboard.ts:99` uses `board.open` from the last poll).
2. On a replayed 201 (a retry after success) the page still says "$10.00 deducted", although nothing new was charged
   (`dashboard.ts:111` builds the text from the response).
3. `ReservationStateCache.isFresh` uses `System.currentTimeMillis()`, not the injected `Clock`.
4. `docs/design/reservation-flow.md` shows one fair-lock channel; Redisson 4.8 uses one channel per waiter.
5. `reservation-flow.md` and the cache javadoc say "one HSET"; Redisson `putAll` sends HMSET (same atomicity).
6. `application.yaml:63` comment says deposits answer 503 without Redis; deposits never use Redis (`RedisUnavailableIT`).
7. `application-test.yaml:7-8` comment says "10 s production default"; the real connect timeout is 3000 ms.
8. `architecture.md:116` (now [docs/design/architecture.md](../../design/architecture.md)) said permits default 4 without noting that GCP runs 10 (live key `…:reservation:10`). Corrected 5 Dec 2026: the document's configuration table now lists both.
9. `demo-guide.md:52` (now `docs/presentation/checkpoint-1/demo-guide.md`) calls reserved spaces "grey"; they are red (`#c2463d`).

10. PostgreSQL disk full (SQLSTATE 53100) is expected to answer **500**, not 503. Hibernate raises
    `GenericJDBCException`; Spring's `HibernateExceptionTranslator` gives it no specific `DataAccessException`, and
    `GlobalExceptionHandler` maps only `CannotCreateTransaction`, `TransientDataAccess`, `DataAccessResourceFailure`,
    capacity and Redis errors to 503. The transaction still rolls back, so nothing is charged. From reading
    Spring ORM 7.1.0 / Hibernate. Not tested.

None of these were changed (out of scope for this round).

## Sequence diagram page: scenario → code → evidence

Every scenario runs the same `js/model` flows as the walkthrough. `js/seq/scenarios.js` only picks a tested world
and, for some cases, adds one condition (a crashed holder, full permits, `redis.oom`, `pg.diskFull`).

| Diagram | Scenario | Code path | Evidence |
|---|---|---|---|
| 3A | Cache hit | `ReservationStateCache.occupancy` → HGETALL, fresh (< 60 s) | tested (`QueryCountIT`: 0 statements) |
| 3A | Cache miss | reload lock `tryLock(0, 10 s)` → one SELECT → HMSET + `complete`, PEXPIREAT day + 3 d | tested (`QueryCountIT`: 1 statement) |
| 3A | Stale cache, then refresh | `complete` older than 60 s → reload before answering | from the code (no backend test found) |
| 3A | Refresh already running | reload lock busy → `databaseOccupancy`, kept 1 s in memory | from the code |
| 3A | Three servers at once | A reloads, B falls back to PostgreSQL, C reads the new copy | from the code |
| 3A | Sold out | HLEN ≥ 160 → `final` → kept in server memory | tested (`QueryCountIT`: 0 statements; `ReservationCoordinationIT`) |
| 3A | Redis unavailable | `RedisException` → `databaseOccupancy` | tested (`RedisUnavailableIT`) |
| 3A | Redis memory full | reload lock refused (OOM) → `databaseOccupancy` | **untested** |
| 3B | Successful reservation | HMGET → fair lock → HMGET → permit → BEGIN, 4 statements, COMMIT → permit back → HMSET → unlock → 201 | tested (`QueryCountIT`, `ReservationCoordinationIT`) |
| 3B | Same space, same moment | the second request waits, wakes, finds `s:15` in the cache, no transaction → 409 | tested (`ReservationCoordinationIT`) |
| 3B | Queue order (FIFO) | the line follows the order in which Redis ran the lock scripts (RPUSH), **not** click order or HTTP arrival order | tested (`ConcurrencyControlIT.spaceLockGrantsWaitersInArrivalOrderAcrossInstances`: arrival = arrival at the lock in Redis); click-order difference from the code |
| 3B | Different spaces | two lock keys, no waiting, two permits | from the code |
| 3B | All permits busy | `tryAcquire(3 s, 15 s)` → `trySetPermits` → `tryAcquire(0)` → 503, no SQL | from the code |
| 3B | Not enough money | conditional UPDATE changes 0 rows → ROLLBACK → 409 | tested (`QueryCountIT`, `ReservationServiceTest`) |
| 3B | Lock wait timeout | crashed holder; the waiter leaves after 10 s → 503; the lease (20 s) frees the lock, never the space | tested (`ConcurrencyControlIT.lockWaitIsBoundedAndATimedOutWaiterLeavesTheQueue`); the crashed-holder lease from the code |
| 3B | Cache write lost | the unique key refuses the double booking; the cache is repaired from PostgreSQL | tested (`ReservationCoordinationIT`) |
| 3B | Redis unavailable | 503 before PostgreSQL | tested (`RedisUnavailableIT`) |
| 3B | Redis memory full | HMGET works; the lock script is refused, retried once, 503; no key left | **untested** |
| 3B | PostgreSQL disk full | INSERT fails (53100) → ROLLBACK → permit and lock released → 500 (finding 10) | **untested** |
| 3B | Retry after a lost answer | `v:<vehicle>` in the cache → the original reservation again, charged once | tested (`ReservationIdempotencyIT`) |
| 3B | Free on screen, taken in fact | the board is up to 15 s old; the server decides → 409 | from the code |

All times on this page are simulated (illustrative), not measured.

## Sequence page chapters 1-2: fact → source

Values on the slides come from the model's 3B "Reserve a free space" run (`PW.runSilently`), so they are the same
numbers the diagram shows. Labels on each slide say which facts are tested, from the code, or example values.

| Slide | Fact | Source |
|---|---|---|
| 1.1, 2.1 | `parking:reservations:<date>` hash; `s:<space>` = car:user:last 3 of plate, `v:<car>` = space:user:reservation:price, `complete`, `final` | `ReservationStateCache` (fields 52-60) |
| 1.2 | expires the date + 3 days, 00:00 UTC; no timer: older than 60 s or no `complete` stamp → rebuilt on the next board read; never invalidated (no cancellations, cars never change owner); a missing entry means "unknown" | `ReservationStateCache` 342-351, 416-418, javadoc; `application.yml` 92 |
| 1.2 | other rebuilds: hash ≥ 2 × 80 fields; PostgreSQL refused a space the cache missed | `ReservationStateCache.recordConfirmed`, `ReservationService` (reloadQuietly) |
| 1.3, 2.2 | `parking:lock:<date>:<space>`, fair lock, wait 10 s, lease 20 s; queue LIST, timeout ZSET, one channel per waiter | `SpaceLocks`; Redisson 4.8 `RedissonFairLock` |
| 2.2 | waiter deadline = previous waiter's deadline (or the lock's remaining lease) + 10 s; all deadlines drop 10 s when a waiter takes the lock; dead waiters removed when their deadline passes | Redisson 4.8 `RedissonFairLock` Lua scripts (checked in the sources jar) |
| 1.4 | `parking:reservations:<date>:reload`, tryLock(0, 10 s): only one instance rewrites the cache; the others read PostgreSQL once and reuse it for 1 s (it does not stop all PostgreSQL reads) | `ReservationStateCache` reload, `databaseOccupancy` memo |
| 1.5, 2.3 | `parking:permits:reservation:<n>`, shared by every instance; n = 10 on GCP (`deploy-cloud-run.ps1` ReservationPermits 10), 4 by default; wait 3 s then 503; each permit expires after 15 s and is reclaimed on the next acquire; the key never expires | `DbPermits` + javadoc; Redisson 4.8 `RedissonPermitExpirableSemaphore` |
| 2.4 | six tables, keys, foreign keys, indexes | `V1__schema.sql` … `V4__entity_id_and_version.sql` |
| 2.5 | `uk_reservations_space_date`, `uk_reservations_vehicle_date`, `ck_wallets_balance_non_negative`, conditional debit, one transaction; an INSERT conflict can be either unique rule, so the car's reservation is read to choose the answer | V1 schema; `ReservationService.reserve` / `answerFromDatabase`; tested (`ReservationCoordinationIT`) |
| 2.6 | PostgreSQL decides and keeps; Redis copies after the commit and coordinates; Redis lost → rebuilt, reservations fail closed (503) | `ReservationStateCache` javadoc; scenarios `redisdown`, `oom` |

**Wording rule (all scenarios).** A fact present in Redis is trusted; PostgreSQL is asked only for what Redis does not
know. On the same-space path the read checks the car, never the space again: "Space 15 is already taken. No booking
transaction needed." / "Check vehicle's reservation status."

## Sequence page v2 (added 5 Dec 2026)

`dist/parking-sequence-diagram-v2.html` presents the same scenarios as the original page, with a visual state panel,
participant highlighting and four chapter 2 Redis demos. It adds no new fact about the system:
- The scenario outcomes, statement counts and wording still come from the sections above (the same `js/model` flows).
- The extra busy request (`js/seq/v2-scenarios.js`) is an added step in a tested world, not a new code path.
- `js/seq/v2-redis.js` models the Redisson 4.8.0 lock and permit scripts at key level. It is a model for teaching, checked
  by `tests/model/sequence-v2-demos.test.mjs`; the Redis behaviour itself is not re-tested against a real server.
- Presentation groups differ from the original page: FIFO is 39 story steps → 26 presses (original: 41 → 27).
- v2 tests: `tests/model/sequence-v2.test.mjs`, `tests/model/sequence-v2-demos.test.mjs` and
  `tests/browser/run_sequence_v2_tests.py` (results in `test-output/sequence-v2/report.md`).

## How this is checked

- `tests/model/model.test.mjs`: statement counts per path (oracles taken from `QueryCountIT`), charge-once ordering
  (lock < permit < commit < cache write < unlock), FIFO handoff, lost-write repair, Redis down → 503, closed window
  → no I/O, three instances, stale never served, determinism, story metadata (every step has a phase; failures,
  rollbacks, waits and commits are never hidden).
- `tests/browser/run_browser_tests.py`: every scenario's end state (HTTP status, wallets, rows, ledger, rollbacks,
  locks and permits released, grid classes), the outcome card and the phase states per scenario, stepping = jumping
  and exact "Previous" in both modes, T keeps the world, story steps in execution order, the 3A → 3B shared world,
  vehicle choice, keyboard, fullscreen, no clipped text in 24 states at 1920 × 1080 and 1366 × 768, reduced motion,
  zero console errors, zero network requests; on both `index.html` and the single-file build.
- `tests/model/sequence.test.mjs`: every sequence scenario ends with an answer; FIFO (Redis order, not click order;
  Bob rolls back, Alice wins, Carol refused without a transaction); different spaces; permits busy → 503 with no SQL;
  lock wait timeout → 503, then 201 after the lease ends; OOM (reserve 503 with no SQL and no key left; board falls back
  to PostgreSQL); disk full (rollback, no charge, 500); success writes one row, one charge, one payment record.
- `tests/browser/run_sequence_tests.py`: every scenario's end state, the Main/Advanced menu with untested labels,
  exact Next/Previous, Reset, Autoplay, Overview, the T toggle (state kept, raw keys only in technical mode), the
  panel (diagram ~75 %), keyboard, fullscreen; the landing page and four tabs; chapter slide counts and controls;
  technical words only in the technical layer; key examples and Alice's values equal to the 3B success run; the
  agreed same-space wording; no clipped text on any slide and any step in both modes at 1920 × 1080 and
  1366 × 768: CSS overflow and ellipsis, every SVG label shows its full text, no two SVG labels overlap, the closed
  menu shows its whole choice, slide text stays inside the slide, ER labels never cover a table; zero console
  errors, zero network requests; on both `sequence.html` and the single file.
- `tests/browser/run_browser_tests.py` (walkthrough) walks every step of every scenario in both modes at both sizes
  and counts ellipsis and line clamp as clipped.

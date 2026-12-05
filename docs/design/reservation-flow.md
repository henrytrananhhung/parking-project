# Reservation flow: Redis and PostgreSQL design

How a reservation request works in the current code (as of 5 Dec 2026, Flyway V1–V4), and why it is built this way. It covers three things: the **sequence diagrams**, the **Redis key design**, and the **real Redis and PostgreSQL data structures**. It also explains FIFO, cache consistency and what happens when storage runs out.

**The rule behind the whole design:** PostgreSQL decides who gets a space and who pays. Redis only puts requests for a space in order, limits how many reservation transactions run at once, and caches reservations that are already committed. If Redis is unreachable, reservations fail closed (503) and never reach PostgreSQL uncoordinated.

Example values used below: the race opens at 20:00 on 2026-12-02 (Asia/Ho_Chi_Minh), so the target date is **2026-12-03**. Alice (user 15) reserves **space 7** with vehicle 42, plate `51A12345`. The price is $10 (1000 cents). All ids are illustrative.

**Verified vs. untested.** Unless a statement is marked *untested* or *estimate*, it comes from the current code, the integration tests named in the text, the local V4 database schema (`\d`), or the Redisson 4.8.0 sources.

---

## 1. Sequence diagrams

### 1a. Successful reservation (`POST /api/reservations`)

[`ReservationService.reserve`](../../backend/src/main/java/com/parking/service/ReservationService.java#L104) runs **outside** any transaction (`propagation = NEVER`), so no database connection is held while a request waits in Redis.

```mermaid
sequenceDiagram
    autonumber
    participant C as Client (Alice)
    participant S as ReservationService<br/>(any Cloud Run instance)
    participant M as Instance memory
    participant R as Redis
    participant P as PostgreSQL

    C->>S: POST /api/reservations {vehicleId 42, spaceId 7}
    S->>S: window open? (clock only, no I/O)
    S->>M: space 7 exists? (ids loaded once at startup)
    S->>R: HMGET parking:reservations:2026-12-03 s:7 v:42 final
    R-->>S: all empty, nothing known: must compete
    S->>R: fair lock parking:lock:2026-12-03:7 (wait ≤ 10 s, lease 20 s)
    R-->>S: granted (FIFO, see section 4)
    S->>R: HMGET again under the lock (someone may have won while we waited)
    R-->>S: still empty
    S->>R: permit from parking:permits:reservation:10 (wait ≤ 3 s, lease 15 s)
    R-->>S: permitId
    S->>P: BEGIN
    S->>P: SELECT vehicle 42 WHERE user_id = 15 (ownership)
    S->>P: INSERT INTO reservations ... ON CONFLICT DO NOTHING RETURNING id
    P-->>S: id 1001 (space claimed)
    S->>P: UPDATE wallets SET balance_cents = balance_cents - 1000<br/>WHERE user_id = 15 AND balance_cents >= 1000
    P-->>S: 1 row
    S->>P: INSERT INTO wallet_transactions (RESERVATION, -1000, reservation 1001)
    S->>P: COMMIT
    S->>R: release permit
    S->>R: HSET s:7 and v:42 (one command), EXPIREAT 2026-12-06 00:00 UTC
    S->>R: unlock, which wakes the next waiter for space 7
    S-->>C: 201 Created {id 1001, space 7, 2026-12-03, plate, 1000}
```

Order matters in three places:
- **Recheck under the lock (step 8).** A request that waited behind a winner sees the winner's cache entry and is answered without a transaction.
- **Cache write before unlock (step 21).** If the cache write succeeds, the next waiter sees this reservation under the lock and needs no transaction. If the write fails, the waiter runs a transaction and PostgreSQL rejects it (section 5).
- **Permit released before the cache write (step 20).** A permit is held only for the transaction itself.

### 1b. The other outcomes

```mermaid
sequenceDiagram
    autonumber
    participant C as Client
    participant S as ReservationService
    participant R as Redis
    participant P as PostgreSQL

    C->>S: POST /api/reservations
    alt before 20:00
        S-->>C: 409 RESERVATION_CLOSED (no Redis, no SQL)
    else unknown space id
        S-->>C: 404 SPACE_NOT_FOUND (no Redis key is created)
    else cache already decides (space or vehicle known reserved)
        S->>R: HMGET
        S-->>C: 409 SPACE / VEHICLE_ALREADY_RESERVED,<br/>or 201 replay of the caller's own reservation (0 SQL)
    else space reserved, vehicle state unknown
        S->>P: one read-only SELECT (findDayStatus), no lock, no permit
        S-->>C: same answer the transaction would give
    else lock not granted within 10 s, or permit not within 3 s
        S-->>C: 503 + Retry-After: 1 (nothing written, safe to retry)
    else Redis unreachable
        S-->>C: 503 + Retry-After: 1 (fail closed, before any SQL)
    else balance too low
        S->>P: INSERT ok, UPDATE wallets matches 0 rows, ROLLBACK
        Note over P: the space is free again
        S->>R: release permit, unlock (the next waiter gets its turn)
        S-->>C: 409 INSUFFICIENT_BALANCE
    end
```

All requests use the same order of checks as the transaction, so an answer from the cache is always the answer the transaction would have given.

---

## 2. Redis key design

### The keys we name

| Purpose | Key (example) | Redis type | Granularity | Lifetime |
|---|---|---|---|---|
| Space lock + FIFO queue | `parking:lock:2026-12-03:7` | HASH (Redisson fair lock) | one per **(date, space)** | lease **20 s** (PEXPIRE) while held, deleted on unlock |
| Reservation permits | `parking:permits:reservation:10` | STRING counter (Redisson semaphore) | **one global key**, shared by all instances, all spaces and all dates. **No date in the key** | **no TTL** (a permanent key of a few bytes); each permit has a **15 s** lease |
| Committed reservations | `parking:reservations:2026-12-03` | HASH | one per **target date** | `EXPIREAT` date + 3 days, 00:00 UTC (here 2026-12-06T00:00Z) |
| Cache reload guard | `parking:reservations:2026-12-03:reload` | HASH (Redisson lock) | one per date | lease **10 s**, `tryLock(0)` (never waits) |

Code: [`SpaceLocks.lockName`](../../backend/src/main/java/com/parking/concurrency/SpaceLocks.java#L85), [`DbPermits.semaphoreName`](../../backend/src/main/java/com/parking/concurrency/DbPermits.java#L124), [`ReservationStateCache`](../../backend/src/main/java/com/parking/concurrency/ReservationStateCache.java#L69). Settings: `parking.concurrency.*` in [`application.yaml`](../../backend/src/main/resources/application.yaml#L76).

### Naming rules

- **`parking:` prefix, `:` separators.** Our keys are easy to find with `SCAN parking:*`, and they cannot collide with Redisson's internal keys (section 3).
- **Target date in the lock and cache keys** (not in the semaphore key). Each day's race uses fresh lock and cache keys and never shares state with another date.
- **Permit count in the semaphore name** (`…:10`). Redisson's `trySetPermits` does nothing on an existing semaphore, so changing the size gives it a new key. Every instance must use the same value. GCP deploys with **10** ([`deploy-cloud-run.ps1`](../../infra/gcp/deploy-cloud-run.ps1#L39)); the local default is **4** (`application.yaml`).
- **Values are short `a:b:c` strings, not JSON** (StringCodec). They are small and readable in `redis-cli`. A value that does not parse is treated as "unknown", never as a fact.

### Why this granularity

- **Lock per (date, space).** Only requests for the *same* space wait for each other. The 80 spaces have 80 independent queues, so 1,000 users spread over 80 spaces do not form one long line.
- **One global semaphore, shared by all spaces.** Different spaces have independent locks but **share** this one permit pool. It caps the number of **reservation transactions running at the same time** across all instances (10 on GCP), so adding Cloud Run instances does not raise that number. It is **not** a limit on total database load or throughput. Deposits, login, vehicle pages, cache reloads and the read-only `findDayStatus` take no permit; only each instance's HikariCP pool (10 connections) limits them. It also does not cap how many reservation transactions run per second, only how many run at once.
- **One hash per date for the cache.** One `HMGET` answers "is space 7 taken?" and "does vehicle 42 already hold a space?" in one round trip. One `HSET` writes both entries of a reservation atomically. One `HGETALL` (at most 162 fields) serves the whole dashboard.

### Why these timeouts and TTLs

| Setting | Value | Reason |
|---|---|---|
| Lock wait | 10 s | Measured locally: the queue of one space drains in about 3 ms per waiter, so 1,000 waiters on one space need about 3 s. A 3 s wait gave 53% 503s in that test; 10 s gives about 3× headroom. |
| Lock lease | 20 s | Limits how long a crashed holder can block a space. It is a soft limit (see section 4). |
| Permit wait / lease | 3 s / 15 s | Bounded wait (503 instead of piling up). The lease returns the permits of a crashed instance. |
| Cache key TTL | date + 3 days | The cache stays useful around the date, then Redis drops it. Redis 7.2 has no per-field TTL (`HEXPIRE` arrived in 7.4), so the TTL is on the whole hash. |
| Dashboard freshness | 60 s (`cache-refresh-interval`) | When a dashboard request finds the hash's last reload older than 60 s, that request reloads it from PostgreSQL. So a reservation whose cache write failed appears on the dashboard within about 60 s (section 5). |

**Effective values on GCP.** [`deploy-cloud-run.ps1`](../../infra/gcp/deploy-cloud-run.ps1#L130) overrides only two concurrency-related settings: the permit count (`PARKING_CONCURRENCY_RESERVATIONPERMITS_PERMITS`, default 10) and the pool size (`DB_POOL_SIZE`, default 10). [`application-gcp.yaml`](../../backend/src/main/resources/application-gcp.yaml) sets no timeouts. So on GCP the lock wait/lease (10 s / 20 s), permit wait/lease (3 s / 15 s), connection wait (3 s) and cache refresh (60 s) are the `application.yaml` defaults shown above. This is checked in the repository only. The env vars of the live revision were not checked, and the script's `-ExtraEnv` parameter could add overrides.

---

## 3. The actual data structures

### Redis: our cache hash

```text
> HGETALL parking:reservations:2026-12-03          # TRUNCATED: a sold-out date holds 80 s: and 80 v: fields
 s:7       "42:15:345"          # space 7  -> vehicleId:userId:plate suffix
 v:42      "7:15:1001:1000"     # vehicle 42 -> spaceId:userId:reservationId:priceCents
 s:12      "57:23:908"
 v:57      "12:23:1002:1000"
 ...                            # 156 more s:/v: fields (spaces 1-80) omitted
 complete  "1796216405000"      # epoch ms of the last full reload from PostgreSQL
 final     "1"                  # only present once every space is reserved (sold out)
> TTL parking:reservations:2026-12-03
 (seconds until 2026-12-06T00:00:00Z)
```

- Each reservation has two fields. `s:{spaceId}` serves the dashboard and the "space taken" check. `v:{vehicleId}` serves the "vehicle already has a space" check and replays. Both are written by **one** `HSET`, so they are either both present or both absent.
- Only the last 3 characters of the plate are stored. That is all the dashboard shows.

### Redis: keys created by Redisson for the lock and the semaphore

The lock and the semaphore are Redisson objects. Redisson adds companion keys that wrap the base name in `{…}`, a Redis Cluster hash tag that keeps them in one slot. Our Memorystore is a single node, so the tag changes nothing for us.

```text
# Space lock while Alice holds it and Bob and Carol wait
> HGETALL parking:lock:2026-12-03:7
 "<clientUUID>:<threadId>"  "1"                          # holder id -> hold count
> PTTL parking:lock:2026-12-03:7
 19850                                                   # lease left (ms)
> LRANGE redisson_lock_queue:{parking:lock:2026-12-03:7} 0 -1
 "<uuid-B>:<thread>"  "<uuid-C>:<thread>"                # FIFO queue: Bob, then Carol
> ZRANGE redisson_lock_timeout:{parking:lock:2026-12-03:7} 0 -1 WITHSCORES
 "<uuid-B>:<thread>"  1796216415000                      # deadline of each waiter (ms)
 "<uuid-C>:<thread>"  1796216415003
# wake-up channel: redisson_lock__channel:{parking:lock:2026-12-03:7}

# Global semaphore with 10 permits, 3 in use (no date, no TTL)
> GET parking:permits:reservation:10
 "7"                                                     # free permits
> ZRANGE {parking:permits:reservation:10}:timeout 0 -1 WITHSCORES
 "a1b2…"  1796216420000                                  # permitId -> lease expiry (ms)
# wake-up channel: redisson_sc:{parking:permits:reservation:10}
```

- The holder id is `{Redisson client UUID}:{thread id}`. Requests run on Java virtual threads, so every request has its own id.
- The queue and deadline keys have **no TTL**. Redis deletes them when they become empty. A waiter that died without leaving stays in them until its deadline has passed **and** another request touches that lock.
- Expired permits come back lazily: the next acquire on the semaphore moves them from the `:timeout` ZSET back to the counter.

### Instance memory (not Redis)

| What | Why |
|---|---|
| Known space ids (1–80) | Unknown ids are rejected without creating Redis keys. |
| Vehicle → owner + plate (up to 100,000; preloaded at startup, cleared when full) | Vehicles never change owner, so this never goes stale. It lets the cache answer "not your vehicle" and replays without SQL. |
| Snapshot of a sold-out date | Once all 80 spaces are reserved, no new reservation can ever be added for that date, so the instance answers from memory with no Redis call. |
| Dashboard fallback result (1 s) | When Redis is down, the dashboard reads PostgreSQL at most once per second per instance. |

### PostgreSQL: tables, keys and relationships

Schema from Flyway V1–V4 (the current code), checked against the local database (`\d`). A later money-correctness migration (V5) exists on a separate branch and is not described here.

```mermaid
erDiagram
    users ||--o{ vehicles : owns
    users ||--o| wallets : "has"
    users ||--o{ reservations : makes
    users ||--o{ wallet_transactions : "ledger of"
    vehicles ||--o{ reservations : "is booked in"
    parking_spaces ||--o{ reservations : "is booked as"
    reservations |o--o{ wallet_transactions : "is charged by"

    users {
        bigint id PK
        varchar username UK
        text password_cipher
    }
    vehicles {
        bigint id PK
        bigint user_id FK
        varchar plate UK
    }
    wallets {
        bigint id PK
        bigint user_id FK, UK
        bigint balance_cents "CHECK >= 0"
    }
    parking_spaces {
        bigint id PK "1-80"
    }
    reservations {
        bigint id PK
        bigint space_id FK "UK with date"
        bigint vehicle_id FK "UK with date"
        bigint user_id FK
        date reservation_date
        bigint price_cents
    }
    wallet_transactions {
        bigint id PK
        bigint user_id FK
        varchar type "DEPOSIT or RESERVATION"
        bigint amount_cents
        bigint reservation_id FK "nullable"
        uuid idempotency_key "nullable"
    }
```

All six tables, with every column. Unless marked **null**, every column is `NOT NULL`.

| Table | Columns (type, default) | Primary key | Foreign keys |
|---|---|---|---|
| `users` | `id` bigint (sequence) · `username` varchar(50) · `password_cipher` text (KMS ciphertext of the BCrypt hash) · `created_at` timestamptz = now() · `version` bigint = 0 | `users_pkey (id)` | none |
| `vehicles` | `id` bigint (sequence) · `user_id` bigint · `plate` varchar(20), normalized · `created_at` timestamptz = now() · `version` bigint = 0 | `vehicles_pkey (id)` | `vehicles_user_id_fkey: user_id → users.id` |
| `wallets` | `user_id` bigint · `balance_cents` bigint = 0 · `updated_at` timestamptz = now() · `version` bigint = 0 · `id` bigint (sequence, added by V4) | `wallets_pkey (id)` | `wallets_user_id_fkey: user_id → users.id` |
| `parking_spaces` | `id` bigint (identity, seeded 1–80 by V2) · `version` bigint = 0 | `parking_spaces_pkey (id)` | none |
| `reservations` | `id` bigint (sequence) · `space_id` bigint · `vehicle_id` bigint · `user_id` bigint · `reservation_date` date · `price_cents` bigint · `created_at` timestamptz = now() · `version` bigint = 0 | `reservations_pkey (id)` | `reservations_space_id_fkey: space_id → parking_spaces.id`, `reservations_vehicle_id_fkey: vehicle_id → vehicles.id`, `reservations_user_id_fkey: user_id → users.id` |
| `wallet_transactions` | `id` bigint (sequence) · `user_id` bigint · `type` varchar(20) · `amount_cents` bigint · `reservation_id` bigint **null** · `created_at` timestamptz = now() · `idempotency_key` uuid **null** · `version` bigint = 0 | `wallet_transactions_pkey (id)` | `wallet_transactions_user_id_fkey: user_id → users.id`, `wallet_transactions_reservation_id_fkey: reservation_id → reservations.id` |

`version` (V4) is for optimistic locking. Balances change only through the two conditional `UPDATE`s in `WalletRepository`, and both also increment `version`.

### PostgreSQL: constraints and indexes, and what each one does

| Constraint / index | Definition | Job in the reservation flow |
|---|---|---|
| `uk_reservations_space_date` | UNIQUE (space_id, reservation_date) | **One car per space per day.** Picks the winner: the losing `INSERT … ON CONFLICT DO NOTHING` returns no id. |
| `uk_reservations_vehicle_date` | UNIQUE (vehicle_id, reservation_date) | **One space per car per day.** Also the index behind the replay lookup and `findDayStatus`. |
| `ck_wallets_balance_non_negative` | CHECK (balance_cents >= 0) | Last line of defence. The debit is already conditional: `UPDATE … WHERE balance_cents >= 1000`. |
| `uk_wallets_user_id` | UNIQUE (user_id) | One wallet per user. The index used by the debit. |
| `uk_vehicles_plate` | UNIQUE (plate) | A plate is registered once. |
| `uk_users_username` | UNIQUE (username) | Login. |
| `ck_wallet_transactions_type` | CHECK type IN ('DEPOSIT','RESERVATION') | Ledger row kinds. |
| `uk_wallet_transactions_user_idempotency_key` | UNIQUE (user_id, idempotency_key) | Deposit retries are applied once. Reservation charges keep `NULL`, and NULLs never conflict. |
| `ck_wallet_transactions_deposit_has_key` | CHECK (type <> 'DEPOSIT' OR idempotency_key IS NOT NULL) NOT VALID | New deposits must carry a key; older rows are not checked. |
| `idx_vehicles_user_id`, `idx_reservations_user_id`, `idx_wallet_transactions_user_id` | btree (user_id) | "My vehicles / reservations / ledger" pages. |
| `reservations_space_id_fkey` | FK space_id → parking_spaces | A claim on an unknown space fails here and becomes `SPACE_NOT_FOUND` (normally caught earlier, from memory). |

Two details:
- An `INSERT … ON CONFLICT` that meets an *uncommitted* conflicting row **waits** for that transaction to finish. "No id returned" therefore always means that a **committed** reservation holds the slot.
- The cache reload query (`WHERE reservation_date = ?`) has no index that starts with the date. At 80 rows per date this does not matter today.

### Example rows after Alice's reservation

```text
reservations         id=1001 space_id=7 vehicle_id=42 user_id=15 reservation_date=2026-12-03 price_cents=1000 version=0
wallets              user_id=15 balance_cents 5000 -> 4000, version +1
wallet_transactions  id=3301 user_id=15 type=RESERVATION amount_cents=-1000 reservation_id=1001 idempotency_key=NULL
```

All three rows are written in one transaction, so a failed reservation never costs money.

---

## 4. FIFO: three users, one space

Alice, Bob and Carol all click space 7 at 20:00:00. Alice's balance is too low; Bob and Carol can pay. Their requests land on two different instances.

```mermaid
sequenceDiagram
    autonumber
    participant A as Alice (instance 1)
    participant B as Bob (instance 2)
    participant C as Carol (instance 1)
    participant R as Redis
    participant P as PostgreSQL

    Note over A,C: all three: HMGET finds nothing for space 7, so all must compete
    A->>R: tryLock parking:lock:2026-12-03:7
    R-->>A: granted (queue was empty)
    B->>R: tryLock
    R-->>B: busy, RPUSH Bob to the queue
    C->>R: tryLock
    R-->>C: busy, RPUSH Carol to the queue
    Note over R: queue = [Bob, Carol]
    A->>P: INSERT reservation (ok), UPDATE wallet: 0 rows, ROLLBACK
    A->>R: unlock + publish
    A-->>A: 409 INSUFFICIENT_BALANCE
    R-->>B: Bob is head of the queue: granted
    B->>R: HMGET under the lock: space 7 still free (Alice never committed)
    B->>P: INSERT, UPDATE wallet, ledger, COMMIT
    B->>R: HSET s:7 and v:… then unlock + publish
    B-->>B: 201 Created
    R-->>C: Carol is head of the queue: granted
    C->>R: HMGET under the lock: s:7 is taken
    C->>R: unlock
    C-->>C: 409 SPACE_ALREADY_RESERVED (no transaction, no SQL)
```

**How Redis keeps the order.** The fair lock is a Lua script, so Redis runs each attempt atomically. A request that finds the lock busy is appended to the queue list (`RPUSH`) and given a deadline in the deadline ZSET. The lock is granted only when it is free **and** the request is at the head of the queue. On unlock, Redisson publishes on the lock's channel. The waiters wake up, but only the head can take the lock.

**FIFO decides the order of turns, not the outcome.** Reaching the head of the queue gives a waiter the **chance** to reserve, not a guaranteed reservation. Under the lock it still rechecks the cache, and its transaction can still fail: the space was taken, the vehicle already holds a space, or the balance is too low.

**What is guaranteed** (verified by [`ReservationCoordinationIT`](../../backend/src/integrationTest/java/com/parking/service/ReservationCoordinationIT.java#L59))
- **Turns are FIFO per (date, space), across all instances**, in the order Redis received the requests (`waitersAreServedInArrivalOrderUntilOneCanPay`).
- **One reservation transaction per space at a time**, as long as the lease holds.
- **A pending reservation never blocks the line.** If the holder fails (no money), the next waiter gets its turn at the space, which is still free (`nextInLineGetsTheSpaceWhenTheHolderCannotPay`).
- **Waiters behind a winner cost no transaction**, as long as the winner's cache write succeeded. They see the cache entry under the lock (`waitersBehindASuccessfulReservationAreRejectedWithoutATransaction`). If that write failed, each of them runs a transaction that PostgreSQL rejects (section 5).

**What is not guaranteed**
- **Click order.** The order starts when the request reaches Redis. Network, load balancer and instance scheduling come first.
- **Order across spaces.** Each space has its own queue. All spaces share the one semaphore, which is not FIFO. At most one request per space holds the lock, so permits are only contested between different spaces.
- **A place for a waiter that gives up.** After 10 s the waiter gets a 503 and Redisson removes it from the queue.
- **Exclusive access after a lease expires.** If a holder is slower than 20 s, the next waiter may start. The unique constraints in PostgreSQL still allow only one reservation.
- **One vehicle trying two spaces at once.** That takes two different locks; `uk_reservations_vehicle_date` lets only one succeed.

---

## 5. Cache consistency with PostgreSQL

**Rules**
1. **Only committed facts are cached.** The cache is written after `COMMIT`, never before. It can be *behind* PostgreSQL, but never *ahead* of it.
2. **Facts never become false.** Reservations are never cancelled and vehicles never change owner. So there is **no invalidation**; entries only leave by TTL.
3. **A missing entry means "unknown", never "free".** The request then competes under the lock, and PostgreSQL decides.
4. **The one exception: sold out.** When one PostgreSQL read shows all 80 spaces reserved, the unique (space, date) constraint guarantees that nothing can be added. The date is marked `final`, and absence becomes a fact. It is trusted only if every space has a matching pair of `s:` and `v:` entries.

**Reads and writes**

| Operation | When | What |
|---|---|---|
| Read: `lookup` | every reservation, before and under the lock | `HMGET s:{space} v:{vehicle} final` (or memory if sold out) |
| Read: `occupancy` | `GET /api/spaces` | memory if sold out, else `HGETALL` if `complete` is less than 60 s old, else a reload |
| Write: `recordConfirmed` | after each commit, still under the space lock | `HSET` both fields + `EXPIREAT`. Best effort: never fails the request. |
| Write: `reload` | see below | `SELECT` all reservations of the date, then `HSET` (merge, never deletes). Guarded by the `…:reload` lock so only one instance reloads at a time. |

The hash is reloaded from PostgreSQL in three cases:
- The dashboard finds `complete` older than 60 s.
- PostgreSQL rejects a claim that the cache said was free (the lost write below).
- The hash looks full (≥ 160 fields), to confirm a sell-out.

**When the cache write fails after a successful commit**

```mermaid
sequenceDiagram
    autonumber
    participant A as Alice
    participant D as Dan (later)
    participant S as ReservationService
    participant R as Redis
    participant P as PostgreSQL

    S->>P: Alice's transaction COMMIT (space 7 is hers, $10 paid)
    S-xR: HSET s:7 / v:42 fails (timeout, OOM, ...)
    S->>S: log WARN "committed but not cached"
    S-->>A: 201 Created (the money and the space are already correct)
    D->>S: reserve space 7
    S->>R: HMGET: s:7 missing, so unknown (not free)
    S->>R: fair lock, then permit
    S->>P: INSERT ... ON CONFLICT DO NOTHING
    P-->>S: no id (Alice's committed row wins), ROLLBACK, nothing written
    S->>R: reload 2026-12-03 from PostgreSQL (rewrites s:7 and v:42)
    S-->>D: 409 SPACE_ALREADY_RESERVED
    Note over S,R: if the reload succeeds, the next requests for space 7 are answered from the cache again
```

A lost write costs **extra transactions, never a wrong answer or a double booking**. Usually that is one extra transaction, because the first conflict reloads the cache. The repair is best effort (`reloadQuietly` ignores its own errors, and a reload is skipped while another instance holds the reload lock). If it keeps failing, for example while Redis refuses writes, **every** later request for that space runs a transaction, one at a time under the lock, and PostgreSQL rejects each one. Verified by `lostCacheWriteIsRepairedFromPostgreSql` (single failure, then repair). `answersAreTheSameWithAnEmptyAWarmAndASoldOutCache` checks that answers are the same with an empty cache, a warm cache and a sold-out cache. Repeated repair failures are *untested*.

**Known limit: manual deletes in PostgreSQL.** Deleting reservations by hand (test cleanup) breaks rule 2 and leaves stale entries, so Redis and instance memory must be cleaned too.

**Never flush Redis or delete coordination keys while reservations may be running.**
- Deleting a held `parking:lock:*` key lets the next request start on that space while the holder is still working. The FIFO order is lost; PostgreSQL still prevents a double booking.
- Deleting `parking:permits:*` makes the next request re-create the semaphore with all permits while the old holders still run, so up to twice the budget can run.

**Controlled maintenance** (runbook: [README, Smoke-test cleanup](../../README.md#smoke-test-cleanup)):
1. Do it outside the reservation window (20:00–24:00 business time), when no reservation can be in progress.
2. Fix the rows in PostgreSQL first.
3. Then delete only the affected `parking:reservations:{date}` keys. On GCP, never `FLUSHDB`, and never touch `parking:lock:*` or `parking:permits:*`. Locally, `FLUSHDB` is allowed only while every app instance is stopped.
4. Restart the instances (a new revision on GCP) to clear the sold-out snapshots and the vehicle-owner cache in memory. The cache then reloads from PostgreSQL on demand.

---

## 6. When Redis or PostgreSQL runs out of storage

These are failure scenarios that **have not been tested** end to end. The statements below come from configuration and library code; each is marked with its source.

**Redis** (Memorystore Basic 1 GB on GCP, 256 MB locally; `maxmemory-policy noeviction`, no persistence; see [`docker-compose.yml`](../../docker-compose.yml) and `setup-redis-and-cloud-sql.ps1`)
- **Why `noeviction`.** Lock and permit keys have TTLs. An evicting policy such as Memorystore's default `volatile-lru` could silently delete a held lock and let two requests in. With `noeviction`, Redis refuses new writes instead.
- **What the user sees** (from the code: Redisson maps the `OOM` error to `RedisOutOfMemoryException`, a `RedisException`, and [`GlobalExceptionHandler`](../../backend/src/main/java/com/parking/exception/GlobalExceptionHandler.java#L71) answers **503 + Retry-After**). A reservation that cannot queue for the lock **fails closed before any SQL**. Requests that the cache can already answer still get their answer, because reads are allowed.
- **A full Redis right after a commit** is the "cache write fails" case in section 5. The reservation stands, and the cache is repaired later.
- **Release can fail too.** If unlocking or releasing a permit fails, the lease frees it (lock ≤ 20 s, permit ≤ 15 s).
- **Not affected.** Deposits, login and vehicles never use Redis. The dashboard falls back to PostgreSQL (at most 1 query per second per instance).
- **Memory does not always recover on its own.** Cache hashes expire with their date, and held locks expire with their lease. The semaphore keys have **no TTL**, and stale lock-queue entries stay until that lock is touched again. Our data is small (*estimate, not measured*: about 160 short fields per date, plus one queue entry per waiting request), far below 1 GB. If Redis fills anyway, someone has to act. Find the large keys, or move to a larger tier. Delete or flush only as the controlled maintenance in section 5 describes: outside the reservation window, and never `parking:lock:*` or `parking:permits:*` while reservations may be running. Cache data can always be rebuilt from PostgreSQL. The monitoring dashboard has a "Redis memory used (% of maxmemory)" chart.

**PostgreSQL** (Cloud SQL, 10 GB SSD; about 103 MiB used on 26 Nov 2026 per [m3-gcp-setup.md](../operations/m3-gcp-setup.md), a 32 MB database on 2 Dec per [cost-optimization.md §3](../operations/cost-optimization.md): measured at different times, not reconciled)
- **No half-done reservation.** A write that fails on a full disk aborts the transaction. The space claim, the debit and the ledger row roll back together, so no one gets a space without paying or pays without a space.
- **HTTP status: untested.** From reading the library code, Hibernate has no mapping for SQLSTATE `53100` (disk full). A failing statement inside the transaction would become `JpaSystemException` (500). A failure at `COMMIT` would likely be translated to `DataAccessResourceFailureException` (503).
- **Growing the disk.** `gcloud sql instances patch parking-db --storage-size=20` grows it without a restart (a disk can never shrink). `setup-foundation.sh` does not turn off Cloud SQL's automatic storage increase, which is on by default. The live setting has not been checked: `gcloud sql instances describe parking-db --format="value(settings.storageAutoResize)"`.

---

## 7. Code map

| File | Role |
|---|---|
| [`ReservationService.java`](../../backend/src/main/java/com/parking/service/ReservationService.java) | The coordination: window, cache answer, lock, permit, cache write |
| [`ReservationBookingService.java`](../../backend/src/main/java/com/parking/service/ReservationBookingService.java) | The one transaction: claim, debit, ledger |
| [`SpaceLocks.java`](../../backend/src/main/java/com/parking/concurrency/SpaceLocks.java) | Fair lock per (date, space) |
| [`DbPermits.java`](../../backend/src/main/java/com/parking/concurrency/DbPermits.java) | Global semaphore for reservation transactions |
| [`ReservationStateCache.java`](../../backend/src/main/java/com/parking/concurrency/ReservationStateCache.java) | Cache hash, reload, sold-out snapshot, owner cache |
| [`ReservationRepository.java`](../../backend/src/main/java/com/parking/repository/ReservationRepository.java), [`WalletRepository.java`](../../backend/src/main/java/com/parking/repository/WalletRepository.java) | `INSERT … ON CONFLICT`, conditional debit |
| [`application.yaml`](../../backend/src/main/resources/application.yaml) | `parking.concurrency.*` (waits, leases, permits), `parking.redis.*` |
| [`V1__schema.sql`](../../backend/src/main/resources/db/migration/V1__schema.sql) … [`V4__entity_id_and_version.sql`](../../backend/src/main/resources/db/migration/V4__entity_id_and_version.sql) | Schema |
| [`ReservationCoordinationIT.java`](../../backend/src/integrationTest/java/com/parking/service/ReservationCoordinationIT.java) | FIFO, handoff, lost cache write, cache equivalence tests |

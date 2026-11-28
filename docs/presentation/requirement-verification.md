# Requirement verification

Each requirement, how the system meets it, and the evidence. Status: **Met**, **Met (pending confirmation)** when a mentor decision is open, or **Not met**. Failed thresholds are listed, not hidden.

Evidence sources:
- **Tests:** `backend/build/test-results/`, re-run on 2026-11-28 with `gradlew test integrationTest --rerun`: 79 unit + 75 integration tests, 0 failures.
- **Load runs:** copies of the result files are in [evidence/](evidence/). The originals in `infra/load-test/*/results/` are git-ignored.
- **Live smoke test:** 26/26 checks after the M3 deploy on 2026-11-27 (docs/ai-log.md).

## Business requirements

| # | Requirement | How it is met | Evidence | Status |
|---|---|---|---|---|
| R1 | 80 parking spaces, numbered 1–80 | Flyway `V2` seeds spaces 1–80 (`generate_series(1,80)`); `GET /api/spaces` returns all 80 | Smoke check "80-space dashboard"; race board check "spaces 1-80 each once" ([evidence/race-1000-min4.report.txt](evidence/race-1000-min4.report.txt)) | Met |
| R2 | Each space costs $10 per day | Price 1000 cents; the debit happens in the booking transaction | Smoke check "exactly $10 deducted"; audit rule "reservations not charged exactly once at their price" = 0 in every audited run | Met |
| R3 | Payment deducted immediately; insufficient balance fails the booking | Conditional `UPDATE wallets … WHERE balance_cents >= 1000` in the same transaction as the claim; 0 rows → `409 INSUFFICIENT_BALANCE`, full rollback | `ReservationConcurrencyIT`: $30 balance, 10 attempts → exactly 3 succeed, balance $0, never negative; smoke "V2→S2 INSUFFICIENT_BALANCE, balance unchanged, S2 free"; Demo 1 step 7 | Met |
| R4 | No space booked twice on the same day | `UNIQUE (space_id, reservation_date)` (V1) + `INSERT … ON CONFLICT DO NOTHING` | `ReservationConcurrencyIT`: 20 users on one space → exactly 1 winner, 1 charge; `ApiHttpIT`: 100 users over HTTP → one 201; audit "spaces booked twice" = 0 in every audited GCP run, the local best run and both Demo 2 rehearsals | Met |
| R5 | Each vehicle reserves at most one space per day | `UNIQUE (vehicle_id, reservation_date)` (V1) | `ReservationConcurrencyIT`: one vehicle racing for 10 spaces → 1 reservation, 1 charge; audit "vehicles holding more than one space" = 0 in every audited run | Met |
| R6 | First come, first served, decided by the backend | Redis fair lock per (date, space) (`SpaceLocks`, Redisson `RFairLock`): FIFO in the order Redis receives lock requests, across instances. The client never supplies the date or order | `ConcurrencyControlIT` (lock order across instances, 300 waiters); `ReservationCoordinationIT` (FIFO handoff when the holder cannot pay). Limits documented in docs/architecture.md, "Ordering guarantees": no order before the request reaches Redis, no global order across spaces | Met, within documented limits |
| R7 | Booking opens at 20:00 for the following day | `ReservationWindow`: open from `RESERVATION_OPEN_TIME` (20:00) to midnight in `RESERVATION_TIMEZONE` (Asia/Ho_Chi_Minh); target date = tomorrow, set by the server; checked before any database work | `ReservationWindowTest` (edges at 20:00 and midnight, timezone), `ReservationWindowIT` (real 20:00 rule with a movable clock). The live demo runs the `demo` profile (opens at 00:00); there is no API override | Met (pending confirmation B: timezone and window) |
| R8 | Status display: all 80 spaces, availability, last 3 characters of the reserved plate | `GET /api/spaces` → `{id, reserved, plateSuffix, mine}`; `ReservationMapper.plateSuffix` = last 3 characters; Angular grid refreshes every 15 s | Smoke "S1 shows reserved / mine / plate suffix"; GCP race check "each suffix = last 3 characters of its holder plate"; Demo 1 | Met |
| R9 | Deposits by text input; no withdrawals | `POST /api/wallet/deposits` with an amount of $0.01–$1,000 (2 decimals); no withdrawal endpoint exists | `WalletServiceTest` (limits, key rules); smoke "invalid deposit", "$15 deposit"; Demo 1 step 3 | Met |
| R10 | Register license plates | `POST /api/vehicles`; plate normalized (`51f-123.45` → `51F12345`) and globally unique | `VehicleServiceTest`; smoke "duplicate (normalized) plate" | Met |
| R11 | 1,000 concurrent users competing at 20:00 | Coordination + constraints above; Cloud Run autoscaling | **GCP race** (`race-1000-min4`, 27 Nov): 1,000 racers → 80 won, 920 lost, 0 unexpected, 0% failed requests, audit 0 violations, board checks OK; **but reserve p95 4,988 ms > 2,000 ms threshold → benchmark FAILED**. **Local** (Demo 2 rehearsal, 28 Nov, 10 permits as on GCP): 1,000 users, 80 won, 0 failed requests, reserve p95 1.40 s, all thresholds passed. The cause of the GCP race latency is not proven (no server-side or load-generator metrics were recorded); hypotheses in mentor-qa.md Q22 | Correctness met; **GCP latency target not met** |

## Architecture and non-functional requirements

| # | Requirement | How it is met | Evidence | Status |
|---|---|---|---|---|
| N1 | Prevent double booking with database-level locking or optimistic locking | Unique constraints + `ON CONFLICT` decide the winner; single-statement conditional balance updates; `@Version` on every entity (V4) | R4, R5; `WalletRepositoryIT` (version increments); `ArchitectureTest` (entity rules) | Met |
| N2 | Distributed locking with Redis if horizontally scaled ("Lua script delete check preferred") | Redisson fair lock and permit-expirable semaphore. Redisson runs lock and unlock as Lua scripts that check the owner before deleting (library behaviour, not custom code) | `ConcurrencyControlIT`, `ReservationCoordinationIT` | Met |
| N3 | Idempotency for safe retries | Reservations: natural key (vehicle + date + space); a retry returns the original reservation with 201 and no charge. Deposits: required `Idempotency-Key` UUID, `UNIQUE (user_id, idempotency_key)` (V3) | `ReservationIdempotencyIT`, `ApiHttpIT`; smoke checks deposit and reservation retries; first Demo 2 rehearsal: 1 network error retried safely | Met |
| N4 | Autoscale for the 20:00 spike | Cloud Run min/max instances (min 4 / max 10 for the load tests), concurrency 200 per instance | v7: instances 4 → 7 → 4 ([evidence/gcp-1500-180s-min4-v7.monitoring.txt](evidence/gcp-1500-180s-min4-v7.monitoring.txt)). Caveat: the scale-out came after the opening burst, so the burst itself was served by the 4 warm instances (opening-minute server p95 1,164 ms; concurrency p99 190 of 200 in the scale-up minute). Pre-warming before 20:00 is the open fix | Met for sustained load; burst not covered |
| N5 | Database capacity when scaling out | Pool 10 per instance; budget `max × pool × 2 + 10 = 210 ≤ 300` enforced by `deploy-cloud-run.ps1`; global permit budget of 10 booking transactions | v7: Cloud SQL peak 74 connections, CPU 22%; Redis 0 rejected connections | Met |
| N6 | Performance target: 1,500 req/s for 180 s; per endpoint p95 < 1 s and p99 < 2 s; dropped ≤ 0.1%; no unexpected failures (load-test thresholds, `shared/sustained-load-workload.js`) | Same architecture; pool 10 / permits 10 taken from the best local run (a short 10 s run that itself failed thresholds: a starting point, not a proof) | **No 1,500 req/s run passed every threshold.** Best (`min4-v2`, 27 Nov): 1,497.3 req/s, reserve p95 338 ms, 0 errors, failed only on 293 dropped (limit 270). Latest (`min4-v7`, 28 Nov): 1,483.6 req/s (98.9%, below the 99% bar proposed in the report), reserve p95 1,252 ms, spaces p95 1,824 ms, deposit p95 1,305 ms, 925 dropped, 1,269 requests without an answer (1,265 of them k6 30 s timeouts): latency, dropped and failure thresholds **FAILED**. v4 and v5 (28 Nov 07:07 and 07:18) also failed and ended without an audit or report. Cloud Run's server-side p95 was 10–24 ms in the two steady minutes (p99 ≤ 63 ms) but 1,164 ms in the opening minute; the opening-phase reserve p95 was ~2.3 s in both v2 and v7. Steady-state gap: likely the client network (v7 link 247 Mbit/s and 11% TCP retransmits vs 1,513 Mbit/s and 1.5% in v2), not proven. Note: spaces sell out within seconds, so only 116 of 188,418 booking requests created a booking; the rest were "already taken" answers. 500 req/s for 10 s passed every threshold | **Not met** |
| N7 | Passwords encrypted ("AES/RSA") | `stored = KMS.encrypt(BCrypt(password), aad = "parking-user:" + username)` with Cloud KMS (AES-256-GCM); local AES-GCM outside GCP | `LocalAesPasswordCipherTest`, `AuthServiceTest`; live startup log "Cloud KMS cipher initialised" | Met (pending confirmation A) |
| N8 | Secure deployment | Private IPs only for Cloud SQL and Memorystore; Cloud SQL `ENCRYPTED_ONLY` via the Java Connector; secrets in Secret Manager; least-privilege runtime account; no secrets in logs; fail-fast without KMS key or JWT secret | Phase 1 verification: live logs scanned, 0 JWTs, 0 hashes, 0 passwords (docs/phase1-status.md). Known gap: Redis has AUTH but no TLS (decision 35) | Met, with a known gap |
| N9 | One-command deployment with a test gate | `infra/gcp/deploy-cloud-run.ps1` runs checks, unit and integration tests, then deploys. The smoke test and any rollback are separate manual steps | docs/decisions.md 19, 34, 36; README "Deployment" steps 4–5 | Met |
| N10 | Architecture documentation and AI usage log | docs/architecture.md, docs/decisions.md (36 decisions + 5 pending), docs/ai-log.md | — | Met; note: the header of docs/architecture.md still says M3 is "local only", which is out of date |

## Open decisions (mentor)

From docs/decisions.md, "Pending mentor confirmation". Each is implemented with a default and isolated.

| | Question | Current behaviour |
|---|---|---|
| A | Is BCrypt + KMS encryption of the hash "passwords encrypted with AES/RSA"? | Yes, as implemented (N7) |
| B | Booking window and timezone | 20:00 Asia/Ho_Chi_Minh, for tomorrow, until midnight |
| C | Strict arrival order or database competition? | Resolved by M3: FIFO per space |
| D | One user, several cars, same day? | Allowed (the limit is per vehicle) |
| E | Cancellation and refunds? | Not supported |

## What is not covered

- **High availability:** Cloud SQL is zonal, Memorystore is Basic tier (no replica), automated backups are off (one manual `pre-m3` backup and deletion protection).
- **Rate limiting:** there is no per-user limit.
- **Registration bursts:** 1,000 registrations within 10 s against one small local instance gave 755 of 1,001 answers as 503 (open investigation in infra/load-test/README.md). Registration is not part of the 20:00 race; on GCP, 5,000 users were registered 50 at a time without a failure.
- **Frontend tests:** none, by design (README).

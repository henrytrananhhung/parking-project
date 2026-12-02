# Cost optimization

The single place for the infrastructure cost work on GCP: what was measured, what changed, why, what it cost in performance, and how to undo it. Other documents only state the current configuration and link here.

**Status (2 Dec 2026):**
- Cloud SQL sized down to `db-custom-1-3840` (decision 39 in [decisions.md](decisions.md)).
- Redis unchanged.
- Cloud Run optimization and the combined validation are pending (sections 11 and 12).

Labels: **[M]** measured (result file or GCP read), **[D]** Google documentation or price catalog, **[E]** estimate.

**Evidence location.** The run results and the detailed change log are **local-only evidence**. They live under `infra/load-test/vm-gcp/results/`, which git ignores, so they are not in the repository:

| Evidence (local only) | Content |
|---|---|
| `infra/load-test/vm-gcp/results/sql-downgrade/change-log.md` | every change with time, command, result and rollback |
| `.../sql-downgrade/summary.md` | before/after comparison |
| `.../sql-downgrade/memory-and-swap-findings.md` | raw memory and swap samples |
| `.../sql-downgrade/original/` | configuration captured before any change (Cloud Run, Cloud SQL, Redis, VMs, `pg_settings`, data state) |
| `.../sql-downgrade/ds-a1-sus-1/`, `ds-a1-race-1/`, `ds-a1-spike-1/`, `ds-a1-spike-2/` | the validation runs (copies of the files in `results/` and `results/prepared-spike/`) |
| `infra/load-test/vm-gcp/results/vm-1500-180s-min3.*`, `demo-race-1.*`, `prepared-spike/conc200-n2s8.*` | the historical baselines (unchanged). Committed copies of the first two exist in `infra/load-test/vm-gcp/results-backup-20261202-1603/`; `conc200-n2s8` exists locally only |

## 1. Objective and requirements

Find the **cheapest configuration that still meets the business requirements**. The fastest configuration is not the goal.

Mandatory, never traded:
- about 1,500 requests/s sustained for 180 s (70% reservations, 20% parking-space reads, 10% deposits);
- 1,000 users competing at the same moment, with **exactly 80** successful reservations;
- no double booking, no wrong wallet deduction, no PostgreSQL/Redis inconsistency;
- FCFS per space unchanged;
- no significant increase in technical errors;
- no database instability, connection exhaustion or OOM.

Acceptable trade-offs: higher CPU or memory use with headroom, and somewhat higher latency. Every regression is reported.

## 2. Original configuration and cost (captured 2 Dec 2026, 12:15 UTC)

| Resource | Configuration |
|---|---|
| Cloud SQL `parking-db` | Enterprise `db-custom-2-7680` (2 vCPU, 7.5 GB), zonal, PostgreSQL 17.11, 10 GB PD-SSD, `max_connections` 300, automated backups off; `shared_buffers` 2,480 MB, `work_mem` 4 MB |
| Cloud Run `parking-reservation` | 2 vCPU / 2 GiB, concurrency 200, min 3 / max 10, CPU throttling on, `DB_POOL_SIZE` 10, 10 reservation permits |
| Memorystore `parking-redis` | Basic 1 GB, Redis 7.2, `noeviction` |
| VMs | `lt-k6` (load generator) n2-standard-4; `parking-bastion` e2-micro |

List prices, asia-southeast1, Cloud Billing Catalog, read 2 Dec 2026 [D]:
- Cloud SQL zonal vCPU $0.0578/h, RAM $0.0098/GiB-h, SSD $0.238/GiB-month, backups $0.112/GiB-month;
- Memorystore Basic M1 $0.065/GiB-h.

All monthly figures assume 730 h.

| Cost item | Monthly |
|---|---|
| Cloud SQL machine (compute): 2 × $0.0578 + 7.5 × $0.0098 = $0.1891/h | $138.04 |
| Cloud SQL storage 10 GiB SSD + one on-demand backup (~0.2 GiB [E]) | $2.38 + ~$0.02 |
| **Cloud SQL total** | **$140.44** |
| Memorystore Basic 1 GB | $47.45 |
| Cloud Run idle minimum instances (request-based billing) [E] | ~$37 per instance; ~$111 at min 3 |

## 3. Utilization on `db-custom-2-7680` (all load tests 26 Nov – 2 Dec)

Sources: Cloud Monitoring (1-minute values), Cloud Logging, all run reports.

| Resource | Finding |
|---|---|
| CPU | max **25%** (1-min) in any run; races ≤ 7.2%; steady state ~20%, which is the deposits [M]. A one-minute value can hide saturation lasting a few seconds. |
| Transactions | ~150–185/s steady = the 10% deposits; ≤ 317/s in the opening minute. After the lot is sold out, reservations use no SQL [M]. |
| Memory | peak 3,825 MiB = 51%; idle ~3,550 MiB. Most of it is `shared_buffers` (default 33% of RAM [D]); each connection adds ~2.5 MiB [M]. The database is 32 MB. No swap, no OOM. |
| Connections | always 10 × instances (the Hikari pool is filled at start); peak 102 incl. admin; 0 refusals [M]. The deploy budget is 10 instances × 10 × 2 + 10 = 210. |
| Pool timeouts | 474 HikariCP 3 s acquisition timeouts across all runs, all in the opening seconds, while database CPU was low [M]. The cause is **not proven** (connection hold time on busy instances, statement latency, or both). |
| Disk | reads ≈ 0; writes hit a **~300 ops/s ceiling** in every steady minute [M], matching the 10 GB SSD's 30 IOPS/GB [D]. This depends on disk size, not machine tier. Latency still fine. |

## 4. Cloud SQL investigation and decision

| Machine | Machine compute | Cloud SQL total (+ storage, backup) | Saving | Verdict |
|---|---|---|---|---|
| `db-custom-2-7680` (before) | $138.04 | $140.44 | – | – |
| `db-custom-2-3840` | $111.22 | $113.62 | $26.82 (19%) | fallback, not needed |
| **`db-custom-1-3840`** | **$69.02** | **$71.42** | **$69.02 (49%)** | **chosen** |
| `db-g1-small` (shared core, 1.7 GB) | $35.77 | $38.17 | – | rejected: no SLA; 1.7 GB cannot hold the 210-connection budget beside its buffers; it swapped in this project's history |

1 vCPU / 3.75 GB is the smallest dedicated-core machine [D].

**`max_connections` stays 300.**
- Measured use is ≤ 102. The deploy budget is 210, and `deploy-cloud-run.ps1` refuses to deploy below that.
- 3.75 GB fits 300 slots by estimate: idle ~1 GiB + ~2.5 MiB per connection. Changing to 250 was considered and dropped.

**Method:** only the machine tier changed. Application, Cloud Run, Redis, pool, permits and disk stayed the same. Test procedure:
1. cleanup + fresh seed (5,000 users);
2. sustained, then race, then prepared spike, matching each baseline's load generator and starting data;
3. every run with its correctness audit.

**Resize** on 2 Dec 2026, 12:20:11–12:24:51 UTC:
- one restart; the app reconnected without action (health UP at 12:25:08);
- `shared_buffers` 2,480 → 1,222 MB, `effective_cache_size` 2,976 → 1,467 MB, set by Cloud SQL;
- `work_mem` 4 MB, `maintenance_work_mem` 64 MB and `max_connections` 300 unchanged.

**Decision (2 Dec 2026):** keep `db-custom-1-3840` with `max_connections=300`. Decision 39.

## 5. Before and after

| Test | Metric | Before (`db-custom-2-7680`) | After (`db-custom-1-3840`) |
|---|---|---|---|
| Sustained 1,500 req/s × 180 s (`vm-1500-180s-min3` → `ds-a1-sus-1`, n2-standard-4) | throughput, full 180 s | 99.96% | 99.97% |
| | dropped · errors · Hikari timeouts | 0 · 0 · 0 | 0 · 0 · 0 |
| | p95 reserve/spaces/deposit | 25 / 21 / 46 ms | 25 / 25 / 44 ms |
| | p99 reserve/spaces/deposit | 1,225 / 1,129 / 1,320 ms | 1,330 / 1,309 / 1,329 ms |
| | SQL CPU max · connections max | 22% · 42 | 34% · 62 |
| Race, 1,000 users (`demo-race-1` → `ds-a1-race-1`, n2-standard-4) | won · lot full · technical errors | 80 · 920 · 0 | 80 · 920 · 0 |
| | completion | 4.87 s | 6.90 s |
| | first-click p95 / p99 | 4,669 / 4,759 ms | 6,390 / 6,492 ms |
| | lost their place (503) · Hikari timeouts | 0 · 0 | 0 · 0 |
| | won by the first request received (informational) | 26 of 80 | 21 of 80 |
| | SQL CPU max · connections max | 7.1% · 90 | 13% · 100 |
| Prepared spike 1,500 req/s × 180 s (`conc200-n2s8` → `ds-a1-spike-1` and `ds-a1-spike-2`, n2-standard-8) | throughput full 180 s / opening 0–10 s / steady | 99.9% / 97.9% / 100.0% | 99.8% / 95.9% / 100.0% · 99.8% / 95.7% / 100.0% |
| | dropped iterations | 273 | 564 · 571 |
| | technical errors (all Hikari timeouts, first ~3 s) | 10 | 14 · 24 |
| | p99 reserve/spaces/deposit | 2,361 / 2,262 / 3,580 ms | 2,666 / 2,512 / 3,550 · 2,431 / 2,354 / 3,507 ms |
| | steady p99 reserve/spaces/deposit | 29 / 28 / 45 ms | 31 / 31 / 49 · 34 / 32 / 48 ms |
| | SQL CPU max · connections max | 23% · 62 | 32% · 62 · 31% · 73 |

**Correctness:** every run's audit was CONSISTENT:
- no space or vehicle booked twice;
- every charge exactly once;
- balance = ledger;
- 0 Redis↔PostgreSQL contradictions;
- FCFS integration tests PASS;
- demo data unchanged.

**All business and correctness requirements passed.**

## 6. Accepted regressions (provisional)

These were accepted on 2 Dec 2026 and are re-checked in the combined validation (section 12):
- **Race completion +42%** (4.87 → 6.90 s); first-click p99 +36%.
  - Still exactly 80 winners and 0 errors.
  - Caveat: the new race ran on instances 2 minutes old (the reset replaced them), while the baseline ran on hours-old instances. The two effects are not separated.
- **Spike opening:** dropped iterations about doubled (273 → 564 / 571); technical errors 10 → 14 / 24; opening throughput 97.9% → ~95.8%.
  - The two downgraded runs agree, so this is a **real regression, not noise**. There is only one baseline run on this load generator.
  - All of it falls in the first seconds; the steady state is unchanged.
- **Latency:** p99 +9–16% in the sustained test; +3–13% across the spike runs.
- **Database CPU** about doubled relative to capacity, but stayed ≤ 34% (1-minute values).

## 7. Memory and swap findings

**Memory:**
- idle 966–1,045 MiB of a 3,667 MiB quota (27–28%);
- peak during the tests 1,218 MiB (33%);
- no OOM; 0 "too many clients".

**Swap — a planned criterion was not met.** The validation plan required "pages swapped out = 0".
- Measured from the resize to 14:07 UTC: **129 pages swapped out, 8 swapped in** (≈ 516 KiB / 32 KiB if pages are 4 KiB; the metric reports no unit).
- Swap in use (`bytes_used`) was 0 in all 103 samples.
- Every swap-out came in a minute when about 30 or more connections closed: revision replacements, and scale-in after the opening. This is a correlation, not a proven cause.
- The 7.5 GB tier never swapped.
- The user accepted this as a **provisional exception**.

**Open observation: a single 76% memory sample.**
- At 12:51:00 UTC, during a reset that replaced the instances, `memory/usage` was 2,789 MiB and `memory/utilization` 0.761.
- In the same sample, `memory/components` showed 82% free and `memory/total_usage` showed 504 MiB.
- It happened once, together with a 29-page swap-out. Before and after, all values were ≤ 0.332.
- The cause is **unexplained**. It is **not** treated as a measurement error. If it was real, the headroom at that moment was about 24%.
- Watch it in the combined validation (section 12).

## 8. Redis review: unchanged

- Memorystore `parking-redis`, Basic 1 GB, costs $47.45/month [D].
- Measured: memory ≤ 13.5 MB (1.3%), CPU ≤ 0.013 cores, ≤ 773 commands/s (1-minute averages), ≤ 385 clients, 0 rejected connections [M].
- It is heavily underused, but **1 GB Basic is the smallest Memorystore for Redis instance** [D], so there is no cheaper tier of the same product.
- The only cheaper path found is Memorystore for Valkey `shared-core-nano` (~$23/month at the us-west8 price; Singapore price not verified). That is a migration, not a downgrade: different product, Private Service Connect networking, a different authentication model, shared core.
- Not worth the risk for ~$20–25/month. Redis stays as is.

## 9. Savings

| Scope | Before | After | Monthly saving | Annual saving | % |
|---|---|---|---|---|---|
| Cloud SQL machine (compute only) | $138.04 | $69.02 | $69.02 | $828.24 | 50.0% |
| Cloud SQL total (machine + 10 GiB SSD + backup) | $140.44 | $71.42 | **$69.02** | **$828.24** | **49.1%** |
| Project standing cost, Cloud Run min 3 [E] | ~$310 | ~$241 | ~$69 | ~$828 | ~22% |
| Project standing cost, Cloud Run min 1 [E] | ~$236 | ~$167 | ~$69 | ~$828 | ~29% |

The project-level figures [E] also include:
- Redis $47.45;
- ~$37 per idle Cloud Run minimum instance;
- bastion ~$8;
- load-generator disk ~$3.

Small services are not itemized. The load-generator VM costs ~$0.24/h (n2-standard-4) while running.

## 10. Change history and rollback

**Cloud SQL resize (2 Dec 2026, UTC):**
- resized at 12:20–12:25;
- test data: cleanup + seed, three lot resets;
- Cloud Run minimum: 3 → 1 → 3, set by the existing cleanup and reset scripts;
- load-generator VM: resized to n2-standard-8 for the spike tests and back;
- repeat spike run by the user 13:28–14:00;
- every step with commands and results in the local `change-log.md`.

**Irreversible:** the cleanup deleted the previous load-test batch (5,000 test users, 85,357 ledger rows). Test data only; the new seed replaced it. Demo data was never touched.

**Rollback of this cost optimization** (back to `db-custom-2-7680`):
1. Outside 20:00–24:00 local time:
   ```powershell
   gcloud sql instances patch parking-db --tier=db-custom-2-7680 --project parking-project-demo-2026
   ```
   One restart, ~5 min; database calls answer 503 meanwhile. Flags, disk and data are kept.
2. Verify:
   ```powershell
   gcloud sql instances describe parking-db --project parking-project-demo-2026 --format="value(settings.tier,state,settings.databaseFlags)"
   ```
   Expected: `db-custom-2-7680 RUNNABLE max_connections=300`. Also check that `<service URL>/actuator/health` returns `UP`.
3. Set `$TargetTier` in `infra/gcp/setup-redis-and-cloud-sql.ps1` back to `'db-custom-2-7680'`, and update the docs that link here.

Not the same thing: the **M3 rollback** in [m3-gcp-setup.md](m3-gcp-setup.md) (step 2, and the rollback summary) goes back to the pre-M3 `db-g1-small`. It undoes M3 as a whole, not this optimization.

**Still to restore after the repeat spike:** the stopped VM `lt-k6` is still n2-standard-8. Run `.\infra\load-test\vm-gcp\vm-load-test.ps1 resize -MachineType n2-standard-4`.

## 11. Pending: Cloud Run optimization

Not started; it is a separate investigation. Scope to define, then record here:
- minimum instances (min 3 idle ≈ $111/month [E]);
- instance size;
- concurrency (a 2 Dec one-run study found 300 much worse than 200 at the opening);
- CPU allocation;
- cost per test hour.

Same rules as above: the business requirements in section 1 are mandatory, and every regression is reported.

## 12. Pending: combined validation

After the Cloud Run changes, run race, sustained and prepared spike once more on the final configuration, with matching baselines and starting data. Then decide whether the provisional items become final or need action:
- the race and spike-opening regressions (section 6);
- the swap-out activity;
- the 76% memory sample (section 7).

Watch Cloud SQL `memory/usage`, `memory/utilization` and the swap counters around every revision replacement and connection drop.

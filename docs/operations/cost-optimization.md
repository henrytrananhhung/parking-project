# Cost optimization

The single place for the infrastructure cost work on GCP: what was measured, what changed, why, what it cost in performance, and how to undo it. Other documents only state the current configuration and link here.

**This document is the single source of truth for all optimization experiments.**
- Update it after every experiment: the experiment register (section 11), the section of that experiment, costs (section 17), open issues (section 18) and the status below.
- The final cost-performance report will be generated from this document once all experiments are finished. It has not been generated yet. (The mentor deck in `docs/presentation/cost-optimization/` summarises the work up to 3 Dec 2026; it is not that final report.)

**Status (last updated 3 Dec 2026, 12:36 UTC; live values not rechecked since):**
- Cloud SQL sized down to `db-custom-1-3840`, **adopted** (decision 39 in [decisions.md](../design/decisions.md)).
- Redis unchanged (section 8).
- Cloud Run:
  - concurrency 300: rejected;
  - min 2 (T0, T1, T2): rejected;
  - **2 vCPU / 1.5 GiB: feasible with performance trade-offs, not currently adopted** (section 15).
- **Live config = original Cloud Run settings**, as last verified on 3 Dec 2026 (section 16).
- Next candidate: scheduled minimum instances (section 19). Not started; it needs approval.
- 3 Dec 12:21 UTC: Video 04 recorded. It re-ran the Video 03 test on the smaller Cloud SQL (section 5.1, appendix slide A14).

Labels: **[M]** measured (result file or GCP read), **[D]** Google documentation, price catalog or code fact, **[E]** estimate, **[H]** hypothesis, **[–]** missing data.

## 0. How to resume this investigation (after `/compact` or in a new session)

1. Read the status above, the experiment register (section 11), the current deployment (section 16) and the open issues (section 18).
2. **Before any GCP action, re-verify the live state read-only.** Compare `gcloud run services describe parking-reservation --format=export` with the reference export `infra/load-test/vm-gcp/results/min2-study/original-service.yaml`. Expected differences: the nonce and `LOADTEST_RESET` only. Also check the VM state and the Cloud SQL tier.
3. **Working rules** (set by the user, still in force):
   - no cleanup, seed, deploy, infrastructure change, extra test, code change, commit or push without explicit approval; read-only checks are fine;
   - acceptance thresholds are fixed before a run and never loosened afterwards;
   - earlier verdicts are never changed retroactively;
   - the load generator `lt-k6` is always **n2-standard-8**, and is stopped after the tests;
   - restore the original configuration after an experiment unless the user approves keeping it;
   - on a critical failure, restore and stop the VM;
   - preserve all evidence; check that demo data is unchanged;
   - do not test 1 GiB memory or less than 2 vCPU.
4. Procedures and commands for running an experiment: section 20.

**Evidence location.** The run results and the detailed change log are **local-only evidence**. They live under `infra/load-test/vm-gcp/results/`, which git ignores, so they are not in the repository:

| Evidence (local only) | Content |
|---|---|
| `infra/load-test/vm-gcp/results/sql-downgrade/change-log.md` | every change with time, command, result and rollback |
| `.../sql-downgrade/summary.md` | before/after comparison |
| `.../sql-downgrade/memory-and-swap-findings.md` | raw memory and swap samples |
| `.../sql-downgrade/original/` | configuration captured before any change (Cloud Run, Cloud SQL, Redis, VMs, `pg_settings`, data state) |
| `.../sql-downgrade/ds-a1-sus-1/`, `ds-a1-race-1/`, `ds-a1-spike-1/`, `ds-a1-spike-2/` | the validation runs (copies of the files in `results/` and `results/prepared-spike/`) |
| `infra/load-test/vm-gcp/results/vm-1500-180s-min3.*`, `demo-race-1.*`, `prepared-spike/conc200-n2s8.*` | the historical baselines (unchanged). Committed copies of the first two exist in `docs/presentation/evidence/load-test-backups/20261202-1603/vm-gcp/`; `conc200-n2s8` exists locally only |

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

**Two kinds of criteria (kept apart in every verdict since 3 Dec 2026):**

1. **Original project requirements** (CLAUDE.md):
   - 80 spaces at $10/day;
   - 1,000 concurrent users at 8 PM;
   - first come, first served, controlled by the backend;
   - one space per vehicle per day;
   - immediate payment, and an insufficient balance fails the reservation;
   - status display, deposits, idempotency.

   These set **no latency or throughput target**.
2. **Our additional optimization thresholds** (fixed, never loosened). They protect performance relative to the validated baseline. Section 12 has the full list.

Each result is also compared with the **2 GiB / min 3 baseline** (section 13) to report regressions.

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
| Transactions | ~150–185/s steady = the 10% deposits; ≤ 317/s in the opening minute *(correction, 3 Dec 2026: the raw peak was 398/s in `gcp-1500-180s-min4-v2`, an earlier 2 vCPU run; the original value is kept as written)*. After the lot is sold out, reservations use no SQL [M]. |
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

### 5.1 Video 04: the Video 03 test re-run on `db-custom-1-3840` (3 Dec 2026)

**Purpose:** a short supporting video for the cost presentation, `docs/presentation/demo/04-sql-downgrade-comparison.mp4` (1:53).

**Same test as Video 03:**
- command `vm-spike-test.ps1 run-prepared` (20 s read-only preparation, then 1,500 req/s × 180 s, 70/20/10, 4,000 VUs);
- same Cloud Run image and settings;
- same recorder (`record-03-performance-demo.ps1 -Name vm-spike-sqldown-video04`).

**Two approved exceptions to the working rules in section 0:**
- the load generator was **n2-standard-4**, to match Video 03; it was restored to n2-standard-8 and stopped afterwards;
- cleanup + fresh seed (5,000 users, 5,000 ledger rows), to match Video 03's starting data.

One run each, not a new baseline. Run 12:21:56–12:30:16 UTC, revision 00065-bhk.

| Metric | Before: Video 03 `vm-spike-video03`, 1 Dec, `db-custom-2-7680` | After: `vm-spike-sqldown-video04`, 3 Dec, `db-custom-1-3840` |
|---|---|---|
| Throughput full 180 s / opening 0-10 s / steady | 99.4 / 89.0 / 100.0% | 99.9 / 97.8 / 100.0% |
| Sent · dropped | 268,394 · 1,607 | 269,715 · 286 |
| Technical errors (all no-response; 0 × 503/429) | 12 (0.004%) | 6 (0.002%) |
| p99 reserve / board / deposit | 1,385 / 1,257 / 1,383 ms | 909 / 727 / 771 ms |
| p99 after the first 10 s | 21 / 21 / 37 ms | 36 / 33 / 50 ms |
| Cloud SQL CPU max (1-minute) | 21% of 2 vCPU | 36% of 1 vCPU |
| Cloud SQL memory max · connections max | 3,741 of 7,441 MiB (50%) · 60 | 1,203 of 3,667 MiB (33%) · 80 |
| Swap pages out in the run minutes | 0 | 0 |
| Audit · demo data | CONSISTENT · unchanged | CONSISTENT · unchanged |

**Differences in test conditions** (disclosed in the video and on appendix slide A14):
- instances up in the minute before the window: 3 (1 active / 2 idle) before, **4 (2 active / 2 idle)** after (min 3 in both; after this run's reset Cloud Run reported 4);
- reset to test start: 14 min before, 8 min after.

So the better opening of this run is **not** evidence that the smaller database is faster. The regression evidence stays the n2-standard-8 spikes in section 5. This run shows the smaller machine handling the Video 03 workload with correct data.

**Missing metric:** the Monitoring dashboard has no Cloud SQL memory panel, so memory comes from the Monitoring API (`sql-metrics.json`).

**Recording note:** the first Console capture after the run was distorted, because the headed Chrome window was taller than the screen, so the same range was re-recorded with the tool's existing `--headless` option (a read-only capture).

**Evidence:**
- `docs/presentation/demo/raw/vm-spike-sqldown-video04/` (sql-config, preflight, reset, run, console clips, verify, `sql-metrics.json`, session logs, results);
- `infra/load-test/vm-gcp/results/prepared-spike/vm-spike-sqldown-video04.*`;
- renderer `docs/presentation/demo/tools/video04.py`, wrapper `record-04-sql-downgrade.ps1`.

## 6. Accepted regressions (provisional)

These were accepted on 2 Dec 2026 and are re-checked in the combined validation (section 18):
- **Race completion +42%** (4.87 → 6.90 s); first-click p99 +36%.
  - Still exactly 80 winners and 0 errors.
  - Caveat: the new race ran on instances 2 minutes old (the reset replaced them), while the baseline ran on hours-old instances. The two effects are not separated.
- **Spike opening:** dropped iterations about doubled (273 → 564 / 571); technical errors 10 → 14 / 24; opening throughput 97.9% → ~95.8%.
  - The two downgraded runs agree, so this is a **real regression, not noise**. There is only one baseline run on this load generator.
  - All of it falls in the first seconds; the steady state is unchanged.
- **Latency:** reserve and spaces p99 +9–16% in the sustained test (deposit +1%); +3–13% across the spike runs (deposit −2% to −1%). Computed from the §5 table.
- **Database CPU** about doubled relative to capacity, but stayed ≤ 34% in these runs (1-minute values); the Video 04 re-run reached 36% (§5.1).

## 7. Memory and swap findings

**Memory:**
- idle 966–1,045 MiB of a 3,667 MiB quota (26–28%);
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
- Watch it in the combined validation (section 18).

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

Small services are not itemized. The load-generator VM `lt-k6` costs ~$0.48/h while running as n2-standard-8 (its current shape, section 16); it was ~$0.24/h as n2-standard-4.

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

**Load generator size:** the user later decided that `lt-k6` stays **n2-standard-8** for all tests, so it is no longer resized back to n2-standard-4. The race and sustained baselines from 2 Dec ran on n2-standard-4. Their criteria are absolute, so a larger generator cannot hide a server-side regression [H].

## 11. Experiment register

One row per experiment. Status values: **Adopted**, **Rejected**, **Feasible with performance trade-offs, not currently adopted**, **Not tested (reason)**, **Pending**.

| # | Date | Change (everything else = baseline) | Monthly saving | Original requirements | Our thresholds | Status | Section |
|---|---|---|---|---|---|---|---|
| E1 | 2 Dec | Cloud SQL `db-custom-2-7680` → `db-custom-1-3840` | **$69.02** | met | met; race and opening regressions accepted provisionally | **Adopted** (decision 39) | 4-7 |
| E2 | 2 Dec | Redis review | – | – | – | **Not changed**: 1 GB Basic is the smallest tier | 8 |
| E3 | 2 Dec | Cloud Run concurrency 200 → 300 (old SQL tier, 1 run) | – (aim: fewer instances) | met (audit consistent) | much worse opening | **Rejected** | 14.1 |
| E4 (T0) | 2 Dec | min 3 → 2 | $36.79 | met | FAIL (5 criteria) | **Rejected** | 14.2 |
| E5 (T1) | 3 Dec | min 2 + pool 10 → 14 | $36.79 | met | FAIL (3 criteria) | **Rejected** | 14.2 |
| E6 (T2) | 3 Dec | min 2 + pool 14 + concurrency 250 | $36.79 | met | FAIL (4 criteria) | **Rejected** | 14.2 |
| – | 3 Dec | Warm-up and semaphore tuning for min 2 | – | – | – | **Not tested**: the evidence does not support them | 14.3 |
| E7 (T3) | 3 Dec | memory 2 GiB → 1.5 GiB + explicit G1 | **$13.80** (~$5 with scheduling) | **met** in all 4 runs | spike FAIL ×2, race PASS, sustained FAIL | **Feasible with performance trade-offs, not currently adopted** | 15 |
| – | 3 Dec | 1 GiB memory; 1 vCPU | $27.59 each | – | – | **Not tested**: 1 GiB too close to measured peaks (OOM-kill risk); 1 vCPU below min 2's already-failing capacity | 15.1 |
| V4 | 3 Dec | Video 04: the Video 03 test re-run on `db-custom-1-3840` (presentation evidence, 1 run, n2-standard-4) | – | met | – (no thresholds; comparison with Video 03) | **Recorded** | 5.1 |
| E8 | – | Scheduled minimum instances (min 3 around 8 PM, min 1 otherwise) | ≈ $70.5 [E] | – | – | **Pending** (not started; needs approval) | 19 |

## 12. Acceptance thresholds (fixed; never loosened)

**Every run (correctness):**
- money and booking audit CONSISTENT (no double or duplicate booking, every charge exactly once, balance = ledger);
- exactly 80 reservations;
- 0 Redis↔PostgreSQL contradictions;
- demo data UNCHANGED;
- no OOM, no database instability, no capacity exhaustion (0 × 429).

**Prepared spike** (20 s read-only preparation, then 1,500/s × 180 s, 4,000 VUs; added for the Cloud Run study):

| Criterion | Threshold |
|---|---|
| Overall throughput (180 s) | ≥ 99% |
| Opening throughput (0-10 s) | ≥ 90% |
| Steady throughput (10-180 s) | ≥ 99.9% |
| Dropped iterations | ≤ 1,000 |
| Technical failures | ≤ 0.05% |
| Steady p99 per endpoint (reserve, spaces, deposit) | ≤ 100 ms |

**1,000-user race:**
- completion ≤ 10 s;
- 80 won / 920 rejected as "lot full";
- 0 technical errors (first attempt and final reported separately);
- the report's sections A + B + E PASS.

**Sustained 1,500/s × 180 s** (`sustained-load.js`, 4,000 VUs; the k6 benchmark thresholds):
- average throughput ≥ 99% of the target;
- p95 < 1,000 ms and p99 < 2,000 ms per endpoint;
- dropped iterations ≤ 270;
- 0 technical failures expected (baseline 0).

**Memory** (added for E7, fixed before the runs):
- container memory bucket max ≤ 85% of the limit in every minute;
- 0 `OutOfMemoryError` or "Memory limit" lines;
- no unexpected restarts;
- GC pauses reported, not gated.

## 13. Validated baseline (2 vCPU / 2 GiB, min 3, concurrency 200, pool 10, permits 10, `db-custom-1-3840`)

| Run (rev) | Generator | Result |
|---|---|---|
| `ds-a1-sus-1` (00042) | n2-standard-4 | throughput 99.97%; dropped 0; errors 0; p50 9/9/16, p95 25/25/44, p99 1,330/1,309/1,329 ms; opening p99 2,300/1,650/2,743; steady p99 32/33/49; memory 45%; peak 4 instances |
| `ds-a1-race-1` (00043) | n2-standard-4 | PASS: 6.90 s; 80/920; 0 errors; first-click p50/p95/p99 3,338/6,390/6,492 ms; memory 44% |
| `ds-a1-spike-1` (00044) | n2-standard-8 | opening 95.9%; dropped 564; 14 Hikari 503s; steady p99 31/31/49; CPU p99 48/60%; peak 3 |
| `ds-a1-spike-2` (00045) | n2-standard-8 | opening 95.7%; dropped 571; 24 Hikari 503s; steady p99 34/32/48; CPU p99 49/63%; peak 7 |
| `conc200-n2s8` (old SQL tier) | n2-standard-8 | opening 97.9%; dropped 273; 10 Hikari 503s |

- Opening completions by 1 / 3 / 5 / 10 s: spike-1 158 / 1,106 / 3,078 / 14,392; spike-2 156 / 814 / 3,273 / 14,355.
- Memory history: idle 26-30% of 2 GiB; load peaks 42-50% (≤ 1,024 MiB); historical max 62% (1,270 MiB) on an older image (rev 00014).
- G1 does not give memory back, so a peak persists for hours after load [M].

## 14. Cloud Run: concurrency and minimum instances

### 14.1 E3: concurrency 300 vs 200 (2 Dec, n = 1 each, old SQL tier, n2-standard-8)
- Runs: `conc300-n2s8` vs `conc200-n2s8`.
- 300 compared with 200:
  - opening throughput 1,069.5/s vs 1,468.8/s;
  - dropped 1,796 vs 273;
  - 503s 401 vs 10;
  - opening reserve p99 16,348 vs 4,983 ms;
  - peak instances 5 vs 4: it still scaled out.
- Audit consistent in both. Caveat: the 300 run used a larger ledger (58,680 vs 31,867 rows).
- **Rejected:** keep 200.

### 14.2 E4-E6: min 2 (2-3 Dec, prepared spike, n2-standard-8)
| | T0 `m2-spike-1` | T1 `m2p14-spike-1` | T2 `m2p14c250-spike-1` | min 3 spike-1 / -2 |
|---|---|---|---|---|
| Config | min 2, pool 10, conc 200 (rev 00047) | min 2, pool 14 (rev 00049-s5t) | min 2, pool 14, conc 250 (rev 00053-p7m) | baseline |
| Overall ≥ 99% | **98.7%** | 99.3% | **98.7%** | 99.8 / 99.8% |
| Opening ≥ 90% | **51.2%** | **62.6%** | **51.3%** | 95.9 / 95.7% |
| Dropped ≤ 1,000 | **3,531** | **1,786** | **3,578** | 564 / 571 |
| Hikari 503s | 80 (until +44 s) | 6 | 84 (waiting up to 176) | 14 / 24 |
| Steady p99 r/s/d ≤ 100 ms | **123/124/1,511** | 87/85/**453** | **176/176/1,929** | 31/31/49; 34/32/48 |
| Completed by 1/3/5/10 s | 77/559/1,676/7,678 | 140/681/2,186/9,397 | 99/604/1,892/7,692 | 158/1,106/3,078/14,392 |
| Backlog < 200 from second | 22 | 17 | 16 | 9 |
| Failed criteria | 5 | 3 | 4 | 0 |

**Root cause [M unless marked]:**
- Two instances have 2 × 200 admission slots.
- At the opening, each instance's 10-14 connections are held by reservation reads (until sell-out at +3-4 s), then deposits wait 1-3 s for a connection.
- New instances become ready only at +11-19 s.
- **About 470-480 requests/s per 2-vCPU instance at the opening**, so min 2 cannot reach 1,350/s.
- In the 2-s `pg_stat_activity` polls (T1, T2), 10-34 connections were idle in transaction, ≤ 5 active, 0 lock waits, with almost all waits `Client:ClientRead`. So the connection hold time is spent in the application, not in PostgreSQL.
- k6 waits of 15-20 s with a Cloud Run server p99 of about 2.7 s suggest a front-end queue before dispatch [H].
- **Concurrency 250 moved the waiting into the instances** (requests ≥ 3 s: 525 vs 193) and lowered throughput.
- **DB tier:** the downgrade has a small effect at min 3 (−13-18% completed by 5 s; the backlog still clears at second 9). There is no old-tier min 2 run, so amplification at min 2 cannot be excluded [H] (`min2-study/db-tier-analysis.md`).
- **Cost per event:** active cost about $0.08-0.10 per spike for min 2 vs $0.06-0.08 for min 3. Cost was not the problem; performance was.

### 14.3 Warm-up and semaphore review (3 Dec, read-only)
- The preparation phase reaches all instances, and the Hikari pools and Redis are initialized before the opening.
- Per-instance opening throughput is the same at min 3 and min 2, so **warm-up is not the cause** of the min 2 failure.
- Tuning the reservation semaphore is not supported by the evidence (the bottleneck is per-instance connection hold time). These tests were **not run**.
- The low-cost min 2 tuning options are exhausted. What remains is code-level changes (need approval) or scheduled capacity.

## 15. Cloud Run: E7, memory 2 GiB → 1.5 GiB (3 Dec)

**Classification: feasible with performance trade-offs, not currently adopted.**
- The original project requirements were met in all 4 runs.
- Our additional thresholds failed in 3 of 4 runs (both spikes and the sustained run). These verdicts stand and are never changed.
- The user decided not to reject 1.5 GiB on the spike results alone, because the original requirements set no steady-state p99.
- Recommendation of 3 Dec: keep 2 GiB, because the saving ($13.80/month) is small against the trade-offs. Not adopted; it can be revisited.

### 15.1 Why only 1.5 GiB (read-only review of memory history, 26 Nov - 3 Dec)
- **Java 21 GC choice [D]:** G1 is selected automatically only with ≥ 2 CPUs and ≥ ~1,792 MiB. Below that it falls back to SerialGC. So any smaller size needs `-XX:+UseG1GC`.
  - A Cloud Run `JAVA_TOOL_OPTIONS` value replaces the Dockerfile's `-XX:MaxRAMPercentage=75 -XX:+ExitOnOutOfMemoryError`, so those flags must be repeated.
- **Heap max at 75%:** 1,536 MiB at 2 GiB, 1,152 MiB at 1.5 GiB, 768 MiB at 1 GiB.
- Current-image peaks (≤ 1,024 MiB) are 67% of 1.5 GiB.
- **1 GiB not tested:** the 768 MiB heap is about the estimated need, and peaks of 1,024-1,270 MiB were seen.
- **1 vCPU not tested:** 3 × 1 vCPU is less than min 2 × 2 vCPU, which already failed.

### 15.2 Configuration tested
- Memory `1536Mi`.
- `JAVA_TOOL_OPTIONS=-XX:MaxRAMPercentage=75 -XX:+ExitOnOutOfMemoryError -XX:+UseG1GC -Xlog:gc,gc+init:stdout`.
- Everything else as the baseline.
- Every instance logged Using G1, Memory 1536M and Heap Max Capacity 1152M.

### 15.3 Results
| Run (rev) | Key numbers | 2 GiB baseline | Verdict (our thresholds) |
|---|---|---|---|
| `mem15-spike-1` (00056-n72) | overall 99.9%; opening 98.0%; dropped 257; 47 failures (34 Hikari 503s + 13 no-response 30 s timeouts); **steady p99 102/99/796**; memory 57% (876 MiB); GC max 86 ms; CPU p99 52/59% | spike-1/-2 | **FAIL** (steady p99) |
| `mem15-spike-2` (00059-rm5) | overall 99.4%; **opening 78.4%**; **dropped 1,626**; 47 Hikari 503s (0.018%); **steady p99 162/146/867**; memory 58% (891 MiB); CPU p99 56/66%; peak 6 | spike-1/-2 | **FAIL** (opening, dropped, steady p99) |
| `mem15-race-1` (00062-4s4) | **5.92 s**; 80/920 (all lot full); 0 errors (first attempt and final); first-click p50/p95/p99 2,992/5,691/5,784 ms; all attempts 2,495/5,680/5,779; board read 598/1,188/1,337; 490 req/s; instances 3/6/10; memory 55% | 6.90 s; 3,338/6,390/6,492 | **PASS** |
| `mem15-sus-1` (00063-wg6) | throughput 99.78% (PASS); **dropped 519** (474 + 45 in the opening); **19 Hikari 503s** (0.007%); p50 9/9/15; p95 162/120/559; **p99 2,897/2,590/3,869 ms**; opening p99 4,665/3,179/5,499; steady p99 54/50/78; memory 62-63%; peak 6 | 99.97%; 0 dropped; 0 errors; p99 ~1,330 | **FAIL** (k6 p99 < 2 s on all endpoints; dropped ≤ 270) |

- Correctness in every run: audit CONSISTENT, 80 reservations, demo data UNCHANGED; race DB/board/Redis checks PASS.
- Memory ≤ 85% in every run; 0 OOM.

### 15.4 Technical findings
- **Memory and GC are healthy [M]:**
  - container peak 63% (about 960 MiB); committed heap ≤ 570 MiB; heap after GC ≤ 177 MiB *(correction, 3 Dec 2026: the GC logs show 192 MiB in `mem15-spike-1`, load phases; the original value is kept as written)*; 0 full GCs; 0 evacuation failures;
  - GC pauses under load ≤ 97 ms; opening totals of 1.5-2.0 s over 3 instances in 10 s;
  - pauses of 1.3-9.2 s happen **only on idle, CPU-throttled instances** (request-based billing), outside the test windows or on instances serving 0 requests;
  - [–] there is no 2 GiB GC log to compare against.
- **Routing drop, 3 of 3 load runs at 1.5 GiB vs 0 of 3 at 2 GiB [M]:**
  - mid-run, Cloud Run silently stopped routing to one healthy min instance (spike-1 at +85 s, spike-2 at +66 s, sustained at about +70 s);
  - that instance's last requests took 1-7 ms; it logged no error, shutdown or memory-limit line;
  - a cold autoscaled (or replacement) instance took its third of the traffic, and its first few hundred requests were slow (up to 2.3 s);
  - this set the steady p99 in both spikes;
  - checked per 10-s slot from request logs (`routing-check-spikes.txt`, `rs-routing-sus.txt`);
  - the cause is not logged [–]; the link to 1.5 GiB is [H].
- **The opening is worse in 2 of 3 load runs [M]:**
  - spike-2: completions 140 / 1,029 / 2,614 / 11,757 by 1/3/5/10 s, against 158 / 1,106 / 3,078 / 14,392 for the baseline;
  - sustained: 647/s in the first 5 s vs 1,388/s; concurrency p99 205/200 vs 80; Hikari waiting 135;
  - spike-1 was better (98.0%);
  - the mechanism is the same as in all runs (app-side connection hold, `Client:ClientRead`, 0 lock waits);
  - why 1.5 GiB would worsen it is unproven [H]; GC is too small to explain it.
- **Start delay (new, n = 1) [M]:**
  - after a reset (06:28:40 UTC), 2 of 3 min instances failed to start: Cloud Run retried in pairs every ~60 s for 6 min;
  - the failed instances logged only "Starting new instance": no container output, no probe, no error;
  - the cause is unknown [–]. It matters for scheduled capacity.
- **Startup crawl (all configurations) [M]:** after the probe, `DemoDataSeeder` (advisory lock 7300421) and the owner preload crawl for 1-3 min on idle, throttled instances.

### 15.5 Trade-off summary
| | 1.5 GiB | 2 GiB |
|---|---|---|
| Idle cost, min 3 | $96.58/month | $110.38/month |
| Saving | **$13.80/month** (12.5%); ~$5 if scheduled capacity is adopted | – |
| Race (business moment) | 5.92 s, PASS | 6.90 s, PASS |
| Sustained opening | p99 3-5.5 s; 519 dropped; 19 503s | p99 1.6-2.7 s; 0; 0 |
| Steady state | p99 50-80 ms (sustained); 100-870 ms in the spikes, due to the routing drop | p99 31-49 ms |
| Platform anomalies | routing drop 3/3; one 6-min start delay | none seen |

**What would change the verdict:**
- An explanation of, or fix for, the routing drop;
- repeated runs showing the opening variance is not tied to 1.5 GiB;
- or a decision that the original requirements alone are the acceptance bar.

## 16. Current deployment (verified 3 Dec 2026, 12:36 UTC, after the Video 04 run)

*A dated snapshot, not a live reading: nothing was rechecked after 3 Dec 2026. The test-data tokens listed below expired on 4 Dec 00:09 UTC.*

| Resource | Live configuration | Decision |
|---|---|---|
| Cloud Run `parking-reservation` | rev **00065-bhk** (created by the Video 04 cleanup; same as 00064-q7r except `LOADTEST_RESET`): 2 vCPU / 2 GiB, concurrency 200, min 3 / max 10, CPU throttling on, startup CPU boost on, timeout 60 s, `DB_POOL_SIZE=10`, permits 10, no `JAVA_TOOL_OPTIONS`, image `sha256:90e76c…` | original (all Cloud Run candidates restored) |
| Cloud SQL `parking-db` | `db-custom-1-3840`, `max_connections=300`, 10 GB PD-SSD | **adopted** (E1); never roll back without a decision |
| Memorystore `parking-redis` | Basic 1 GB, Redis 7.2 | unchanged |
| VM `lt-k6` | **TERMINATED**, n2-standard-8 | keep 8; start only for tests |
| Test data | batch 20261203-120900 (5,000 users, seeded for Video 04); tokens valid until **4 Dec 00:09 UTC**; lot 2026-12-04 full (reset needed); demo data unchanged | after token expiry, cleanup + seed need approval |

Reference export: `infra/load-test/vm-gcp/results/min2-study/original-service.yaml`. Live revisions differ only in the nonce and `LOADTEST_RESET`.

## 17. Costs and savings (official Tier 2 prices, 730 h/month)

**Cloud Run prices [D]** (request-based billing, Tier 2):
- active: $0.0000336 per vCPU-s, $0.0000035 per GiB-s;
- idle minimum instance: $0.0000035 per vCPU-s and per GiB-s;
- requests: 2 M free, then $0.40 per million.
- So one idle 2 vCPU / 2 GiB instance costs $36.79/month. An active instance-hour costs $0.2671 vs $0.0504 idle.

| Configuration | Monthly | Saving vs original | Status |
|---|---|---|---|
| Cloud SQL `db-custom-2-7680` + storage | $140.44 | – | replaced |
| **Cloud SQL `db-custom-1-3840` + storage** | **$71.42** | **$69.02** | adopted |
| Cloud Run idle, min 3 × 2 vCPU / 2 GiB | $110.38 | – | live |
| Cloud Run idle, min 2 × 2/2 | $73.58 | $36.79 | rejected |
| Cloud Run idle, min 3 × 2 vCPU / 1.5 GiB | $96.58 | $13.80 | feasible, not adopted |
| Cloud Run idle, min 3 × 2 vCPU / 1 GiB, or × 1 vCPU / 2 GiB | $82.79 | $27.59 | not tested |
| Cloud Run scheduled: min 3 about 1 h around 8 PM, min 1 otherwise [E] | ≈ $39.9 | ≈ $70.5 | pending |
| Memorystore Basic 1 GB | $47.45 | – | unchanged |

- **Realized so far: $69.02/month** (Cloud SQL).
- Per stress event, active Cloud Run cost is about $0.06-0.10. It is negligible against idle cost.
- Load generator: about $0.48/h while running (n2-standard-8); disk ~$2-3/month while stopped.

### 17.1 Google Cloud Pricing Calculator verification (3 Dec 2026, 09:31-09:39 UTC)

The three core configurations were rebuilt in the public [Google Cloud Pricing Calculator](https://cloud.google.com/products/calculator): no sign-in, no billing account, public list prices. Every link was reopened in a clean browser (no cookies, no sign-in) and showed the same total.

**Identical assumptions in every estimate:**
- Singapore / `asia-southeast1`, 730 h/month, USD, no committed-use discounts.
- Cloud SQL for PostgreSQL: Enterprise, zonal (HA off), 1 instance, custom machine type, 10 GiB SSD, backup size 0.
- Memorystore for Redis: Basic, 1 GiB, 730 h.
- Cloud Run: Custom use case, Service, request-based billing ("charged only when processing requests"), 0 requests, 0 egress. Only idle minimum instances are priced.
- Not included, as in §2 and §17: bastion VM, `lt-k6` disk, network, requests, active Cloud Run during tests, Artifact Registry, Secret Manager, KMS, logging and free tiers.

**Calculator limits and workarounds:**
- **Min 3:** the minimum-instances list offers 0, 1, 2, 5… but not 3, so min 3 is entered as two Cloud Run lines (min 2 + min 1). Idle billing is per instance, so the price is the same: $73.58 + $36.79 = $110.38.
- **1.5 GiB:** the memory list offers 1 GiB and 2 GiB but not 1.5 GiB. Estimate C is a **pricing reference only, not a candidate** (1 GiB is not tested and not proposed). It differs from B only in Cloud Run memory. Idle memory is billed linearly per GiB-second (CSV SKU "Services Min Instance Memory Tier 2", quantity in GiB-s), so 1.5 GiB is the exact midpoint: B − (B − C) / 2. This figure is **derived**, not shown directly by the calculator.
- **Machine names:** the calculator labels our custom shapes with the names of predefined machines of the same size: `db-standard-2` (2 vCPU / 7.5 GB) and `db-lightweight-1` (1 vCPU / 3.75 GB). Both bill through the same zonal vCPU and RAM SKUs, so the price equals `db-custom-2-7680` and `db-custom-1-3840`.

| Estimate | Configuration | Official link | Monthly | Annual (calculator) |
|---|---|---|---|---|
| A Original | SQL 2 vCPU / 7.5 GB; Cloud Run 2 vCPU / 2 GiB × min 3; Redis Basic 1 GB | [estimate A](https://cloud.google.com/products/calculator/estimate-preview/CiQyOTlmYzNhNS02NWM5LTRjZjQtODgzMi1mNTc3NmI2YmE0N2QQAQ%3D%3D) | **$298.25** | $3,578.99 |
| B Current (adopted) | SQL 1 vCPU / 3.75 GB; Cloud Run 2 vCPU / 2 GiB × min 3; Redis Basic 1 GB | [estimate B](https://cloud.google.com/products/calculator/estimate-preview/CiQyMmE0MmExNC05ZjRjLTQ3MTYtOTU0Zi01ZTkxMTkyYzg0NTcQAQ%3D%3D) | **$229.23** | $2,750.73 |
| C Reference only | as B, Cloud Run 2 vCPU / **1 GiB** × min 3 | [estimate C](https://cloud.google.com/products/calculator/estimate-preview/CiQwYjgxMzYzMC1hNGFjLTQzMjgtOTc2NC0zZGY0YzcyZmE4MTEQAQ%3D%3D) | $201.63 | $2,419.60 |
| Optional 1.5 GiB (derived) | as B, Cloud Run 2 vCPU / **1.5 GiB** × min 3 | B − (B − C) / 2 | **$215.43** | $2,585.17 |

**Cost per service (calculator, monthly):**

| Service | A Original | B Current | C 1 GiB reference | Optional 1.5 GiB (derived) |
|---|---|---|---|---|
| Cloud SQL (compute + 10 GiB SSD) | $140.42 (138.04 + 2.38) | $71.40 (69.02 + 2.38) | $71.40 | $71.40 |
| Cloud Run idle, min 3 | $110.38 | $110.38 | $82.78 | $96.58 |
| Memorystore Redis Basic 1 GB | $47.45 | $47.45 | $47.45 | $47.45 |
| **Total** | **$298.25** | **$229.23** | $201.63 | **$215.43** |

**Unit prices in the calculator CSVs** (`price = total / quantity`) equal the Cloud Billing Catalog prices used in §2 and §17:
- Cloud SQL zonal vCPU: $0.0578/h;
- Cloud SQL zonal RAM: $0.0098/GiB-h;
- Cloud SQL SSD ("Zonal - Standard storage"): $0.238/GiB-month;
- Redis Basic M1: $0.065/GiB-h;
- Cloud Run idle minimum instance (Tier 2, request-based): $0.0000035 per vCPU-s and per GiB-s.

**Savings (calculator values; % rounded to 0.1 point):**

| Change | Monthly | Annual | Share of the service | Share of total | Status |
|---|---|---|---|---|---|
| Cloud SQL 2 vCPU / 7.5 GB → 1 vCPU / 3.75 GB (A → B) | **$69.02** | **$828.26** | 49.2% of Cloud SQL | 23.1% of A | adopted, realized |
| Cloud Run 2 GiB → 1.5 GiB (B → optional) | $13.80 | $165.56 | 12.5% of Cloud Run idle | 6.0% of B (4.6% of A) | potential, not adopted |
| Combined (A → optional) | $82.82 | $993.82 | – | 27.8% of A | potential, not confirmed |

**Comparison with our Cloud Billing Catalog calculation (§2, §9, §17):**

| Item | Catalog (this doc) | Calculator | Difference | Reason |
|---|---|---|---|---|
| Original total | $298.27 | $298.25 | −$0.02 | Backup: §2 adds one on-demand backup (~0.2 GiB [E] × $0.112 ≈ $0.02); the calculator estimates use backup size 0 |
| Current total | $229.25 | $229.23 | −$0.02 | Same backup item |
| Optional 1.5 GiB total | $215.45 | $215.43 (derived) | −$0.02 | Same backup item |
| Cloud SQL old / new | $140.44 / $71.42 | $140.42 / $71.40 | −$0.02 each | Same backup item; compute ($138.04 / $69.02) and storage ($2.38) are identical |
| Cloud Run idle min 3, 2 GiB | $110.38 | $110.38 | 0 | – |
| Cloud Run idle min 3, 1.5 GiB | $96.58 | $96.58 (derived) | 0 | – |
| Cloud Run idle min 3, 1 GiB | $82.79 | $82.78 | −$0.01 | Rounding: exactly 3 × $27.594 = $82.782; §17 subtracted the rounded $27.59 from the rounded $110.38 |
| Redis | $47.45 | $47.45 | 0 | – |
| Cloud SQL saving | $69.02 / $828.24 / 49.1% | $69.02 / $828.26 / 49.2% | +$0.02 per year; +0.1 point | Rounding: §9 multiplies the rounded monthly figure by 12 (exactly $69.0215 × 12 = $828.26); §9 divides by $140.44, which includes the backup (49.15% vs 49.14%) |
| 1.5 GiB saving | $13.80 | $13.80 | 0 | – |
| Combined saving | $82.82 / 27.8% | $82.82 / 27.8% | 0 | – |

**Conclusion:**
- The calculator confirms every unit price and every saving.
- The only differences are the ~$0.02 estimated backup, which the calculator does not include, and rounding of $0.01-0.02. No figure in §2, §9 or §17 is wrong.
- Both methods leave out the same items, listed above. A real bill can differ by those items and by any free-tier credit.

**Manual rebuild** (calculator → Add to estimate; enter values exactly as below):
1. **Cloud SQL:**
   - Service type PostgreSQL; Region Singapore (asia-southeast1); Advanced settings on; Edition Enterprise.
   - Number of instances 1; Total instance usage time 730 h; SQL instance type Custom machine type.
   - Machine: vCPUs 2, memory 7.5 GiB (A), or vCPUs 1, memory 3.75 GiB (B, C).
   - HA off; Extended Support off; Storage 10 GiB SSD; Backup size 0; CUD None.
2. **Memorystore:** Service type Memorystore for Redis; Region Singapore (asia-southeast1); Service tier Basic; Storage amount 1 GiB; Average hours 730; CUD None.
3. **Cloud Run** (add this twice, the first time with min 2 and the second time with min 1):
   - Use case Custom; Region asia-southeast1 (Singapore) - Tier 2; Resource type Service; Number of requests 0; Billing "Charged only when processing requests"; CUD None.
   - Advanced options on: Number of resources 1; CPU 2 vCPU; Memory 2 GiB (A, B) or 1 GiB (C); Minimum number of instances 2 (or 1); Network data transfer out 0 B.
   - The traffic-shape, execution-time and concurrency fields keep their defaults. With 0 requests they cost $0.00, as the breakdown shows.

**Evidence:** `docs/presentation/evidence/pricing-calculator/`:
- `estimate-{A,B,C}-breakdown.png`: the full cost breakdown page of each share link, opened without sign-in;
- `estimate-{A,B,C}-share-dialog.png`: the calculator's Share dialog with the total;
- `estimate-{A,B,C}.csv`: the calculator's own CSV export, with SKU IDs, quantities and prices;
- `calculator-results.json`: inputs, running totals, links and the reopen check;
- `capture_calculator.py`: the Playwright script that built the estimates (run with `docs/presentation/demo/.work/venv`).

## 18. Open issues and unresolved questions

| Issue | Status |
|---|---|
| Cloud SQL race (+42%) and spike-opening regressions | provisionally accepted (section 6); recheck in the combined validation |
| Cloud SQL swap-outs (129 pages out, 0 bytes in use) and the single 76% memory sample | provisional exception; unexplained (section 7) |
| Routing drop of a healthy min instance at 1.5 GiB (3/3) | cause not logged [–]; not seen at 2 GiB (0/3) |
| Min instances failing to start for 6 min after a revision change (seen once, at 1.5 GiB) | cause unknown [–]; relevant for scheduled capacity |
| Opening run-to-run variance (78-98% at identical settings) | unexplained [–] |
| App-side connection hold time at the opening (idle in transaction, `Client:ClientRead`) | the root bottleneck of every opening; cause between statements unproven [H] (CPU or scheduling on busy instances) |
| `DemoDataSeeder` advisory lock and preload crawl on idle, throttled instances (1-3 min) | known; a code change needs approval; relevant for pre-warm timing |
| Missing observability | Query Insights off; `pg_stat_statements` not created; `track_io_timing` off; no Hikari metrics; no per-second DB CPU; no 2 GiB GC log |
| Combined validation on the final configuration | pending, after the last Cloud Run experiment: re-run race, sustained and prepared spike, and decide the provisional items |

## 19. Next candidate: scheduled minimum instances (not started)
- **Idea:** min 3 around 8 PM, min 1 otherwise, saving ≈ $70.5/month [E].
- **Must account for:**
  - instance lead time: new instances take 10-19 s, and a 6-min start delay was seen once;
  - the `DemoDataSeeder` and preload crawl of 1-3 min on idle, throttled instances;
  - Redisson initialization completing only on the first request;
  - the scheduler's own reliability.
- Needs a design, acceptance thresholds fixed in advance, and user approval.

## 20. Procedures and evidence

**Commands used** (project `parking-project-demo-2026`, region `asia-southeast1`):
- Apply 1.5 GiB:
  ```
  gcloud run services update parking-reservation --region asia-southeast1 --project parking-project-demo-2026 --memory 1536Mi --update-env-vars "^@^JAVA_TOOL_OPTIONS=-XX:MaxRAMPercentage=75 -XX:+ExitOnOutOfMemoryError -XX:+UseG1GC -Xlog:gc,gc+init:stdout" --quiet
  ```
- Restore the original:
  ```
  gcloud run services update parking-reservation --region asia-southeast1 --project parking-project-demo-2026 --memory 2Gi --remove-env-vars JAVA_TOOL_OPTIONS --quiet
  ```
  Then compare the export with `original-service.yaml`.
- Min, pool and concurrency rollback: `gcloud run services update parking-reservation --region asia-southeast1 --project parking-project-demo-2026 --update-env-vars DB_POOL_SIZE=10 --concurrency 200 --min 3`.
- VM: `.\infra\load-test\vm-gcp\vm-load-test.ps1 start | stop | status`. Check with `gcloud compute instances describe lt-k6 --zone asia-southeast1-c`.
- Reset: `vm-load-test.ps1 reset -MinInstances 3`. It removes and refunds load-test reservations, clears the Redis key, creates a new revision and checks demo data.
- Race: `vm-load-test.ps1 race <name>`.
- Sustained: `vm-load-test.ps1 run <name> -Vus 4000`.
- Prepared spike: `vm-spike-test.ps1 run-prepared <name> -ExpectMinInstances 3`. If an exited k6 container blocks it: `vm-spike-test.ps1 abort <old> -Force`, which deletes the VM-side folder only.

**Readiness before every run:**
- tokens still valid;
- no run crosses **17:00 UTC** (the reservation date rolls over);
- exactly the expected number of instances on the tested revision, and none on others (Cloud Monitoring `instance_count`);
- the DB shows `instances × pool` app connections and 0 idle in transaction for 5 consecutive 2-s samples. This shows the demo seeding and owner preload have finished.

**Evidence (local only: `infra/load-test/vm-gcp/results/` is git-ignored, so this document carries the numbers):**

| Experiment | Path |
|---|---|
| E1 Cloud SQL | `results/sql-downgrade/` (`summary.md`, `change-log.md`, `memory-and-swap-findings.md`, `ds-a1-*/`) |
| E3 concurrency | `results/prepared-spike/conc200-n2s8.*`, `conc300-n2s8.*` |
| E4-E6 min 2 | `results/min2-study/` (`step0-summary.md`, `m2-spike-1-summary.md`, `m2p14-spike-1-summary.md`, `m2p14c250-spike-1-summary.md`, `db-tier-analysis.md`, `change-log.md`, poll and evidence files) |
| E7 1.5 GiB | `results/mem15-study/` (`mem15-spike-1-summary.md`, `mem15-spike-2-summary.md`, `mem15-race-sus-summary.md`, `change-log.md`, `routing-check-spikes.txt`, `rs-*`, `t3*`, `gc-*`, `evidence-*`) |
| Raw runs | `results/prepared-spike/<run>.*`; `results/<run>.*` (race and sustained) |
| Pricing Calculator (§17.1, tracked) | `docs/presentation/evidence/pricing-calculator/` (breakdown screenshots, CSV exports, `calculator-results.json`, capture script) |
| Backups (untracked) | `infra/load-test/{vm-gcp,gcp}/results-backup-20261202-1439Z`, `-20261203-0135Z`, `-0237Z`, `-0338Z`, `-0424Z`, `-0613Z` |

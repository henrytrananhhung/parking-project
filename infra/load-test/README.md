# Load and concurrency tests (k6)

The detailed runbook for `infra/load-test/`. For what each `infra/` script does, where it runs, what it changes and what it
costs, start with [../README.md](../README.md).

```
load-test/
  local/    disposable Docker stack on this machine: run-load-test.sh + its k6 scripts and seed (sections 1-3)
  gcp/      the deployed Cloud Run service: run-load-test.ps1 + its k6 scripts and SQL (section 4)
    cloud-build/   k6 inside GCP for run -InGcp (builds and deploys nothing)
  vm-gcp/   k6 on a Compute Engine VM (lt-k6): sustained, race and spike tests (vm-load-test.ps1, vm-spike-test.ps1), see vm-gcp/README.md
  shared/   used by local/, gcp/ and vm-gcp/: the sustained-load workload and the booking audit
```

Two targets, kept apart:

- **Local** (sections 1 to 3): a **disposable local stack** started by [local/run-load-test.sh](local/run-load-test.sh). It has its own Docker network
  `parking-lt` with PostgreSQL 17, Redis 7.2, N application instances (default 3 × 2 CPUs / 1 GiB, see
  [Stack configuration](#stack-configuration)) and k6 `grafana/k6:1.3.0` (4 CPUs). It never touches the docker-compose
  database, Cloud Run or any shared environment. These scripts reserve spaces, move money and sign their own JWTs, so
  never point them anywhere else. Results: `local/results/NAME.*`.
- **GCP** ([section 4](#4-gcp-cloud-run)): the deployed Cloud Run service, driven by
  [gcp/run-load-test.ps1](gcp/run-load-test.ps1) from PowerShell; k6 runs on your machine or, with `-InGcp`, on a Cloud Build worker in the
  service's region. No Docker, no `local/run-load-test.sh`. Same workload and pass criteria, its own users, tokens issued by the
  service, demo data left alone. Results: `gcp/results/NAME.*`.

| File | Purpose |
|---|---|
| [shared/sustained-load-workload.js](shared/sustained-load-workload.js) | Shared by the local, GCP and VM sustained and spike tests: the workload, outcome classes, metrics and thresholds |
| [local/sustained-load.js](local/sustained-load.js) | Local sustained load: 70% reserve / 20% parking availability / 10% deposit, constant arrival rate, default 1,500 req/s for 180 s |
| [local/concurrency-scenarios.js](local/concurrency-scenarios.js) | Local concurrency and correctness scenarios (`one-space`, `all-spaces`, `fifo`) and the older `mix` read/reservation workloads, including the `warmup` mix |
| [local/race-with-registration.js](local/race-with-registration.js) | End-to-end 8 PM race through the public API (register → deposit → vehicle → reserve), against a single local app |
| [local/seed-test-users.sql](local/seed-test-users.sql) | Local: 5,000 funded users ($100, one vehicle each, vehicle id = user id) + 300 users with $0 |
| [shared/booking-audit.sql](shared/booking-audit.sql) | Money and booking audit, local and GCP: every violation count must be 0 |
| [local/run-load-test.sh](local/run-load-test.sh) | Local stack lifecycle, test runner, diagnostics and report |
| [gcp/sustained-load.js](gcp/sustained-load.js) | GCP: the same sustained load against Cloud Run, after a connect phase in the same k6 scenario |
| [gcp/seed-test-users.js](gcp/seed-test-users.js) | GCP: registers the load-test users through the public API (vehicle, $100 deposit) and keeps their tokens |
| [gcp/check-test-data.sql](gcp/check-test-data.sql) | GCP, read-only: load-test rows, tomorrow's reservations, and a fingerprint of all other (demo) data |
| [gcp/reset-test-data.sql](gcp/reset-test-data.sql) | GCP, before every benchmark: removes the load-test users' reservations and refunds them (users stay) |
| [gcp/cleanup-test-data.sql](gcp/cleanup-test-data.sql) | GCP, end of session: deletes every load-test user (`gcplt-…`) and their rows, nothing else |
| [gcp/run-load-test.ps1](gcp/run-load-test.ps1) | GCP commands: preflight, seed, reset, run (connect phase + measured window in one k6 run, audit, monitoring, report, on this machine or Cloud Build), race, report, monitor, verify, cleanup |
| [gcp/race-test.js](gcp/race-test.js) | GCP, `race` (laptop) and `vm-load-test.ps1 race` (VM): the 8 PM race. 1,000 seeded users reserve at the same moment; then the board (80 numbered spaces, plate suffixes) and every racer's own reservation are checked through the API |
| [gcp/race-audit.sql](gcp/race-audit.sql), [gcp/race-holders.sql](gcp/race-holders.sql) | After a race: the per-racer database checks, and the reservations of the race date for the board and Redis comparisons |
| [gcp/cloud-build/cloudbuild.yaml](gcp/cloud-build/cloudbuild.yaml) | GCP, `run -InGcp`: the Cloud Build config that runs k6 (`grafana/k6:2.4.0`) on a worker in `asia-southeast1` |
| [gcp/cloud-build/run-k6.sh](gcp/cloud-build/run-k6.sh) | GCP, `run -InGcp`: the same single k6 run on the worker, the k6 exit code, and the load generator's CPU, memory, network and k6 time series (same files as on the laptop) |
| [gcp/observe.ps1](gcp/observe.ps1) | GCP, dot-sourced by `run-load-test.ps1`: the load-generator sampler, the k6 time series, the run stages |
| [vm-gcp/vm-load-test.ps1](vm-gcp/vm-load-test.ps1) | GCP, k6 on a Compute Engine VM: VM lifecycle, reset, run (sustained), race, attach, collect, abort, report, cleanup; reuses the gcp/ files unchanged and adds `NAME.capacity.txt`. Runbook: [vm-gcp/README.md](vm-gcp/README.md). Benchmark results of the VM tests are in `docs/presentation/evidence/` |
| [vm-gcp/vm-spike-test.ps1](vm-gcp/vm-spike-test.ps1), [vm-gcp/spike-load.js](vm-gcp/spike-load.js), [vm-gcp/run-spike.sh](vm-gcp/run-spike.sh) | GCP, the spike test on the VM: the full rate from the first second, no warm-up (`run`, `run-prepared`); numbers only, no pass/fail |
| [vm-gcp/run-race.sh](vm-gcp/run-race.sh) | Runs on the VM: the race (`gcp/race-test.js`) in a k6 container, started by `vm-helper.sh` |
| [vm-gcp/vm-helper.sh](vm-gcp/vm-helper.sh) | Runs on the VM, sent with every SSH call: one k6 container (`lt-k6`) at a time, upload, start, logs, clean-up |

## Prerequisites (local)

Docker and Git Bash (or Linux), plus a current application jar:

```bash
cd backend && ./gradlew bootJar && cd ..
infra/load-test/local/run-load-test.sh up        # start the stack and seed it (about 1.5 min)
infra/load-test/local/run-load-test.sh down      # remove everything when done
```

`local/run-load-test.sh reset` restores the seed: it truncates the data, flushes Redis and restarts the instances cold. Do this before
any test that needs free spaces. The stack opens the reservation window all day (`RESERVATION_OPEN_TIME=00:00`).
`APP_ENV="KEY=VALUE ..."` overrides application settings on the next reset.

### Stack configuration

Set as environment variables; `up` and `reset` (so also `bench`) apply them, and every instance gets the same values.
`run`, `load`, `metrics` and `semaphore` always use the instances actually running; `local/run-load-test.sh config` prints them
(from `docker inspect`), and every run records them in `NAME.env.txt` and on the report's `stack:` line.

| Variable | Default | Meaning |
|---|---|---|
| `INSTANCES` | 3 | application instances `lt-app-1..N`, host ports 18081.. |
| `APP_CPUS` / `APP_MEMORY` | 2 / 1g | CPU quota and memory limit per instance. Below ~1.75 GiB the JVM does not count as server-class and uses SerialGC |
| `PERMITS` | 4 | global reservation semaphore permits (`parking.concurrency.reservation-permits.permits`); still one semaphore for all instances |
| `DB_POOL_SIZE` | 10 | HikariCP `maximum-pool-size` per instance |
| `PG_HEADROOM` | 20 | `reset` refuses to start when `INSTANCES × DB_POOL_SIZE + PG_HEADROOM` exceeds PostgreSQL's `max_connections` (100) |

```bash
INSTANCES=5 PERMITS=10 WARMUP_DURATION=10s infra/load-test/local/run-load-test.sh bench t-i5-p10 RATE=1500 DURATION=10s
```

The semaphore's name includes its size (`parking:permits:reservation:<PERMITS>`). `reset` flushes Redis while no
instance runs, and `bench` aborts before the measured run unless `local/run-load-test.sh semaphore` finds exactly one semaphore, of the
configured size, with every permit free. It checks again after the run (no leaked permit).

## 1. Sustained load: `local/sustained-load.js`

Run it with `bench`, which gives comparable runs:

1. `reset`;
2. a reads-only warm-up (`local/concurrency-scenarios.js` `MIX=warmup` at `WARMUP_RATE`, default half the run's rate, for `WARMUP_DURATION`, default 60 s);
3. a pause (`WARMUP_PAUSE`, default 5 s);
4. the measured run;
5. PostgreSQL / Hikari diagnostics and the report.

The diagnostics, the database audit and the report are produced even when k6 thresholds fail.

```bash
# full test (1,500 req/s, 180 s)
infra/load-test/local/run-load-test.sh bench lst-1500-180

# preliminary runs: shorter run, short warm-up
WARMUP_DURATION=10s infra/load-test/local/run-load-test.sh bench lst-500  RATE=500  DURATION=10s
WARMUP_DURATION=10s infra/load-test/local/run-load-test.sh bench lst-1500 RATE=1500 DURATION=10s

# the test alone, on the current data (fails in setup if any space is already reserved)
infra/load-test/local/run-load-test.sh load NAME RATE=1500 DURATION=180s
infra/load-test/local/run-load-test.sh report NAME
```

| Variable | Default | Meaning |
|---|---|---|
| `RATE` | 1500 | iterations started per second (each iteration is exactly one request) |
| `DURATION` | 180s | arrival window (`180s`, `3m`, `2m30s`) |
| `PRE_VUS` / `MAX_VUS` | 2000 / 2000 | VUs pre-allocated / maximum (`MAX_VUS` ≥ `PRE_VUS`). Pre-allocated VUs start before the run; VUs above `PRE_VUS` are created during the run when needed (and open their connection then). The VUs needed are rate × latency (Little's law), so they depend on the service: size them from the report's peak active VUs, "Insufficient VUs" warnings and dropped iterations, not from a fixed number |
| `OPEN_SECONDS` | 10 | requests started earlier are tagged `phase:open` (the race for the 80 spaces); later ones `phase:steady` |
| `CONNECT_SECONDS` | 0 locally, 20 on GCP | connect phase before the window, in the same k6 scenario: every pre-allocated VU opens its connection (`GET /api/wallet`, `name:connect`, about `1.1 × PRE_VUS / CONNECT_SECONDS` per second: no reservation, no balance change), then the rate jumps to `RATE` (no ramp) over the same connections. Not measured: latency, outcome and failure-rate thresholds count only window requests (`stage:window`). Without it, on GCP the first 2,000 requests each opened a new HTTPS connection from one machine within 1-2 s, and every 1,500/s run failed requests with `unexpected EOF` 11-12 s later, on the wired connection too |
| `FUNDED` | 5000 | seeded users the test picks from at random |

**Pass criteria:**

- started iterations ≥ 99% of `RATE × DURATION` (the window only, not a connect phase);
- dropped iterations ≤ 0.1%;
- `http_req_failed` < 1%. That counts 503/429 and anything else unexpected; a 409 with a named business code does not;
- no unexpected answer (`failure == 0`);
- per endpoint (reserve, spaces, deposit): p95 < 1 s and p99 < 2 s.

**Outcome classes:**

| Class | What it covers |
|---|---|
| `success` | 2xx |
| `business` | 409 `SPACE_ALREADY_RESERVED`, `VEHICLE_ALREADY_RESERVED`, `INSUFFICIENT_BALANCE`: the expected answers once the spaces are taken |
| `capacity` | 503 / 429: load shedding, a technical failure |
| `failure` | anything else, including timeouts and network errors |

**Report** (`local/results/NAME.report.txt`):

- **iterations:** scheduled = started + dropped; completed; interrupted.
- **throughput:** requests completed *within* the window ÷ `DURATION`.
- **drain:** requests completed *after* the window. k6's own `http_reqs` rate covers the whole run including the drain, so it is shown for reference only.
- **latency:** p95/p99/max/median per endpoint and per phase.
- **outcomes:** business rejections vs technical failures, and the thresholds crossed.
- **resources:** docker stats CPU (100% = one core) and memory for the apps, PostgreSQL, Redis and k6, averaged over the arrival window, with their total, and the whole Docker VM's CPU from `/proc/stat` (`NAME.vmcpu.txt`). Also peak PostgreSQL transactions and connections, space-lock and reservation-permit waits, Hikari connection waits and timeouts, the semaphore before/after the run, Redis commands, and the database audit.

A run of `OPEN_SECONDS` or less is all opening phase: it has no steady-state figures. k6 schedules one extra iteration
at the very end of the window (for example 15,001 for 1,500 × 10 s), which lands in `phase:steady`.

### Compared with the teammate's `tests/load-stress-test.js`

Same workload and executor. These measurement issues are fixed:

- Users are seeded, and tokens signed once at start-up. There is no API registration in setup, so nothing outside the scenario is counted.
- VUs are pre-allocated and dropped iterations fail the run.
- The achieved rate is checked, and requests completed within the window are reported apart from those completed in the drain.
- 409, 429 and 408 are no longer all treated as fine: only named business codes are expected, and 503/429 are failures.
- `http_req_failed` is consistent with that classification. In their script, k6 counts every 409 as failed.
- No retries (theirs retry deposits without an Idempotency-Key) and no think time.
- Latency targets are per endpoint, not one global figure.
- The setup refuses a closed window or a lot that isn't empty.

## 2. Concurrency and correctness: `local/concurrency-scenarios.js`

Each scenario needs fresh data:

```bash
infra/load-test/local/run-load-test.sh reset && infra/load-test/local/run-load-test.sh run reg-one-space  SCENARIO=one-space   # exactly 1 winner
infra/load-test/local/run-load-test.sh reset && infra/load-test/local/run-load-test.sh run reg-all-spaces SCENARIO=all-spaces  # exactly 80 winners
infra/load-test/local/run-load-test.sh reset && infra/load-test/local/run-load-test.sh run reg-fifo       SCENARIO=fifo        # first funded user wins each round
infra/load-test/local/run-load-test.sh run NAME SCENARIO=mix MIX=read|reservation|warmup RATE=500 DURATION=10s
```

Check `spaces_won` / `fifo_first_funded_won` in `local/results/NAME.txt`, and the audit line at its end.

## 3. End-to-end 8 PM race: `local/race-with-registration.js`

Through the public API against one app with an empty database (for example `bootRun` with `RESERVATION_OPEN_TIME=00:00`
and a fresh docker-compose database). See the file header. It is the only local test that **asserts** exactly 80 winners
among 1,000 racers (`concurrency-scenarios.js all-spaces` only reports `spaces_won`), and the only local test of
register → deposit → vehicle through the API under concurrency. On GCP, `gcp/race-test.js` and `gcp/seed-test-users.js`
cover the same. From the repo root, in PowerShell:

```powershell
docker run --rm -v "${PWD}\infra\load-test\local:/scripts" -e BASE_URL=http://host.docker.internal:8080 `
  -e DISPOSABLE_TARGET=yes grafana/k6:1.3.0 run /scripts/race-with-registration.js
```

Then run `shared/booking-audit.sql` against that database: every count must be 0.

### Open performance investigation: 1,000 registrations against one small local instance

Not resolved. Nothing was tuned for it: pool, timeouts, application logic and configuration are unchanged.

- **Observed** (2026-11-27). This script with its defaults: 1,000 users registering within 10 s. The target was the
  local stack's `lt-app-1` (host port 18081), with 3 instances of 2 CPUs / 1 GiB, a pool of 10, a 3 s connection
  timeout and 4 permits. Every request went to that one instance; the other two were idle.
  - Registration: 755 of 1,001 answered **503 "Database temporarily unavailable"**. The app logged Hikari
    "Connection is not available, request timed out", i.e. the 3 s pool wait expired.
  - Deposits and vehicles: some of the users who did register also got 503s.
  - The race itself still ended with 80/80 reserved, no late starter and a consistent audit.
  - With 100 users, every registration, deposit and vehicle succeeded.
- **Known:** BCrypt and the password encryption run *outside* the database transaction (`AuthService`), so no
  connection is held during hashing.
- **Hypotheses to test:**
  - 1,000 BCrypt hashes in about 10 s saturate the 2-CPU quota, so the short transactions of other requests hold their
    connection longer than the 3 s wait;
  - everything lands on one instance;
  - virtual threads admit all requests at once.
- **Next steps:**
  - record the instance's CPU and the Hikari metrics (`hikaricp.connections.pending`, usage) during the registration
    phase;
  - repeat against the documented target (`bootRun` on the whole machine) and spread over the 3 instances, to separate
    CPU from pool size;
  - compare with GCP, where `gcp/run-load-test.ps1 seed` registers 5,000 users, 50 at a time, without a failure
    (104 s on 8 instances).
- **Scope:** registration is not part of the 8 PM race (users register beforehand). The race scripts
  (`concurrency-scenarios.js all-spaces`, `gcp/race-test.js`) use seeded users.

## Diagnostics and results

Every `run` and `load` writes:

| File | Contents |
|---|---|
| `local/results/NAME.txt` | k6 summary, k6 exit code, PostgreSQL commits/rollbacks, Redis command count, audit |
| `local/results/NAME.json` | k6 summary export |
| `local/results/NAME.env.txt` | git revision, image and quotas, variables |
| `local/results/NAME.stats.csv` | docker stats about every 2 s |
| `local/results/NAME.vmcpu.txt` | the Docker VM's `/proc/stat` CPU counters every second |

`bench` also writes `NAME.diag.txt` (`samples` + `metrics`) and `NAME.report.txt`.

```bash
infra/load-test/local/run-load-test.sh verify    # audit; prints "database audit: CONSISTENT" or "INCONSISTENT"
infra/load-test/local/run-load-test.sh samples   # peak PostgreSQL write/read transactions and connections per run (50 ms sampling)
infra/load-test/local/run-load-test.sh metrics   # reservation paths, lock/permit waits, Hikari, summed over the instances
infra/load-test/local/run-load-test.sh semaphore # exactly one reservation semaphore, of the configured size, all permits free
infra/load-test/local/run-load-test.sh config    # instances, CPUs, memory, permits and pool size actually running
```

k6 runs on the same host as the stack. Check the `lt-k6` line of the report: if its CPU approaches its 4-CPU quota, the
load generator, not the application, is limiting the run.

## 4. GCP: Cloud Run

k6 runs **on your machine** against the deployed service, driven from **PowerShell**; with **`run -InGcp`** it runs
on a **Cloud Build** worker in `asia-southeast1` instead, so a slow connection (a phone hotspot) no longer limits or
distorts the load. Same workload, outcome classes and pass criteria as section 1 (both use
[shared/sustained-load-workload.js](shared/sustained-load-workload.js)), and, as locally, every measured run starts with all 80 spaces free,
so local and GCP results compare directly. Nothing here uses Docker or `local/run-load-test.sh`. Only `-InGcp` needs something new
in GCP, once: a staging bucket and one bucket-level grant ([prerequisite 5](#prerequisites-once)).

| | Local (`local/run-load-test.sh`) | GCP (`gcp/run-load-test.ps1`) |
|---|---|---|
| Users | `local/seed-test-users.sql`, inserted directly | [gcp/seed-test-users.js](gcp/seed-test-users.js): registered through the **public API** (BCrypt + Cloud KMS, one vehicle, $100 deposit), like any user, once per session |
| Authentication | JWTs signed by k6 with the stack's test secret | tokens **issued by the service** at registration, kept in `infra/load-test/gcp/.session/` (git-ignored, deleted by `cleanup`). The JWT signing key never leaves Secret Manager |
| Before each run | `reset`: truncate everything, flush Redis, restart the apps | `reset`: remove (and refund) only the load-test reservations, clear their Redis cache, replace the instances. Demo data stays |
| SQL and Redis | `psql` / `redis-cli` in the containers | `psql` on your machine and one Redis command, through an IAP SSH tunnel to the existing **bastion**, with the existing `db-password` / `redis-password` secrets (memory only) |
| Resources | `docker stats`, `pg_stat_activity` samples, actuator metrics | **Cloud Monitoring** (Cloud Run, Cloud SQL, Memorystore), read-only REST queries, per minute and per revision; the load generator's CPU, memory and network and k6's own time series, every 5 s (on this machine and with `-InGcp`) |
| Results | `local/results/NAME.*` | `gcp/results/NAME.*` |

### Safety rules (enforced by the script)

- **Demo users are never touched.** Load-test users are `gcplt-<yyyyMMdd-HHmmss>-<nnnnn>`; [gcp/reset-test-data.sql](gcp/reset-test-data.sql)
  and [gcp/cleanup-test-data.sql](gcp/cleanup-test-data.sql) select rows only through that strict pattern, each in one atomic statement.
  `seed` saves a fingerprint of all other data (users, vehicles, reservations, ledger, balances); `reset`, `run` and
  `cleanup` compare against it (`demo data check: UNCHANGED`).
- **No race with reservations in flight.** `reset` and `cleanup` refuse while k6 runs on this machine and wait until
  60 s (the Cloud Run request timeout) after the last k6 run ended, so no load-test request is still being processed.
  For anybody else reserving at that moment: only load-test rows are deleted, and in Redis only the reservation cache of
  the affected dates is removed (not `FLUSHDB`), so their space locks and permits stay intact.
- **No load-test build left running.** `reset` and `cleanup` also refuse while any load-test Cloud Build (tag
  `lt-gcp`) is queued or running, and wait 60 s after the last one finished. `run -InGcp` refuses while one runs.
  Ctrl+C during `run -InGcp` cancels the build and waits until Cloud Build reports it stopped.
- **`-InGcp` tokens.** Each run copies only `gcp/sustained-load.js`, `shared/sustained-load-workload.js`,
  `gcp/cloud-build/run-k6.sh` and `users.json` (the test tokens) into a staging directory of its own
  (`gcp/.session/cloudbuild-<run>/`, git-ignored; same `gcp/` + `shared/` layout, so the import resolves on the worker),
  and uploads exactly those files to a prefix of its own,
  `gs://<project>-loadtest/loadtest/<run>/`. The bucket has no public access and no soft delete. After the run, even
  after a failure or Ctrl+C, both are deleted. The deletion is reported only when a new listing finds nothing; a
  failed listing is reported as UNVERIFIED. `cleanup` deletes leftovers of interrupted runs the same way. Tokens are
  never in build logs or substitutions.
- **Tokens are not revoked by `cleanup`.** They are stateless JWTs (HS256, 12 h) and the service keeps no revocation
  list. After `cleanup` a load-test token still reads `GET /api/spaces` until it expires; everything that needs its
  user fails (404, or a foreign-key error on writes). `cleanup` tests one token and prints exactly this.
- **Every benchmark starts with 80/80 free.** `run` refuses otherwise, and so does the k6 setup. A reset cannot free
  spaces reserved by demo or teammate users: benchmark when tomorrow's lot is empty (it starts empty when the target
  date moves on at midnight, Asia/Ho_Chi_Minh) and ask teammates not to reserve during the session.

**Why a reset needs more than SQL (and why this is the minimum without backend changes).** The Redis reservation cache
only ever adds entries, and marks a sold-out date as final; every instance also keeps a sold-out date in memory, with no
API to clear it. After a benchmark fills the lot, deleting rows in PostgreSQL alone would leave the lot looking full.
So a reset deletes the date's cache hash (rebuilt from PostgreSQL on the next read) and starts a new revision with the
same image and settings (`LOADTEST_RESET=<timestamp>`): traffic moves when the new instances are ready, no downtime.
This is safe at `--min 8`: only an env var changes, so CPU, memory and the maximum of 10 instances stay within this
project's Cloud Run quotas (20 vCPUs, 10 instances with Direct VPC egress), and old plus new instances are at most
2 × 10, the overlap `deploy-cloud-run.ps1` already fits into Cloud SQL (2 × 10 × 10 + 10 = 210 of 300 connections). When a
reset finds no load-test reservation, it skips both steps. `cleanup` also sets the minimum back to 1 (first, so its
revision replacement starts 1 instance, not 8).

### Prerequisites (once)

1. The M3 infrastructure and deploy are done ([docs/operations/m3-gcp-setup.md](../../docs/operations/m3-gcp-setup.md)).
2. **k6**: `winget install k6 --source winget`, then open a new terminal (`k6 version`).
3. **psql**, client tools only (no PostgreSQL server is installed; `gcp/run-load-test.ps1` finds any version in
   `C:\Program Files\PostgreSQL\<version>\bin`, e.g. 17 or 19):

   ```powershell
   winget install --id PostgreSQL.PostgreSQL.17 --exact --override "--mode unattended --unattendedmodeui none --disable-components server,pgAdmin,stackbuilder"
   ```
4. **Bastion SSH once, interactively** (creates/registers your SSH key and accepts the host key; the script's tunnel
   then runs hidden): `gcloud compute ssh parking-bastion --zone=asia-southeast1-c --tunnel-through-iap --command="echo ok"`
5. **For `run -InGcp` only**: the staging bucket, and the Cloud Build service account allowed to read the staged
   source (`storage.objects.get`) and upload the results (`storage.objects.create`) there. `preflight` checks both,
   read-only (the account's grants in the project and bucket IAM policies), and prints the exact command for anything
   missing; `run -InGcp` refuses until it is in place. Typically, for this project (builds run as the Compute Engine
   default service account, which has `roles/run.builder`: objects.get, but not objects.create):

   ```powershell
   gcloud storage buckets create gs://parking-project-demo-2026-loadtest --project=parking-project-demo-2026 `
     --location=asia-southeast1 --uniform-bucket-level-access --public-access-prevention --soft-delete-duration=0
   gcloud storage buckets add-iam-policy-binding gs://parking-project-demo-2026-loadtest `
     --member=serviceAccount:<PROJECT_NUMBER>-compute@developer.gserviceaccount.com --role=roles/storage.objectCreator
   ```

   The grant is on this bucket only, which holds nothing but load-test staging. The first `-InGcp` run proves the
   rest (group, folder or organization grants and deny policies are not visible to the check).

### Runbook

```powershell
# 0. Read-only check: tools, Cloud Run (M3 deployed?), Cloud SQL and Redis through the bastion, users, lot.
.\infra\load-test\gcp\run-load-test.ps1 preflight

# 1. Warm instances for the whole session (service-level setting: no new revision, no build). Alternative: skip this and
#    pass -MinInstances 8 to the first reset below (one new revision, and the script waits until the instances are ready).
gcloud run services update parking-reservation --region=asia-southeast1 --min=8

# 2. Test users, once per session: 5,000 through the API (a few minutes); their tokens are valid for 12 hours.
.\infra\load-test\gcp\run-load-test.ps1 seed

# 3. Every benchmark = reset + run. Start small, then the full test. reset waits (up to 5 min) until Cloud Monitoring
#    reports the minimum instances for the new revision; run right after "Ready for load testing".
.\infra\load-test\gcp\run-load-test.ps1 reset
.\infra\load-test\gcp\run-load-test.ps1 run gcp-500-10s -Rate 500 -Duration 10s

.\infra\load-test\gcp\run-load-test.ps1 reset
.\infra\load-test\gcp\run-load-test.ps1 run gcp-1500-180s                  # 20 s connect phase, then 1,500 req/s for 180 s

# Comparing minimum instances: reset sets the service-level minimum with its new revision (no extra deployment).
.\infra\load-test\gcp\run-load-test.ps1 reset -MinInstances 3
.\infra\load-test\gcp\run-load-test.ps1 run gcp-1500-180s-min3
.\infra\load-test\gcp\run-load-test.ps1 reset -MinInstances 5
.\infra\load-test\gcp\run-load-test.ps1 run gcp-1500-180s-min5

# k6 on Cloud Build instead (when this machine's connection is slow): up to about 500 requests/s in this project,
# whose Cloud Build may only use its 2-vCPU default machine in asia-southeast1. For 1,500 requests/s, use this
# machine on a wired connection (gcp-1500-180s-wired: k6 p95 134-146 ms, close to Cloud Run's own), or k6 on a VM
# in GCP: vm-gcp/README.md.
.\infra\load-test\gcp\run-load-test.ps1 reset
.\infra\load-test\gcp\run-load-test.ps1 run gcp-400-60s-cb -Rate 400 -Duration 60s -InGcp

# The 8 PM race: 1,000 users at the same moment, then the board, the plate suffixes, the database and Redis checked.
# Reset first and after (show the board in the UI before the reset). From the VM: vm-load-test.ps1 race (vm-gcp/README.md).
.\infra\load-test\gcp\run-load-test.ps1 reset
.\infra\load-test\gcp\run-load-test.ps1 race race-1000

# 4. End of the session: minimum instances back to 1 (the script's normal minimum; the live service was last recorded at 3,
#    so set that again afterwards), every load-test row removed.
.\infra\load-test\gcp\run-load-test.ps1 cleanup
# (no cleanup this session? scale back by hand: gcloud run services update parking-reservation --region=asia-southeast1 --min=1)
```

| Command | What it does |
|---|---|
| `preflight` | Read-only. Prints the Cloud Run revision and settings (M3 deployed, pool, permits, min/max), Cloud SQL tier and flags, Redis, whether `run -InGcp` is set up (bucket, build service account's access), then through the bastion `gcp/check-test-data.sql` and a Redis `PING`; the users and token lifetime; whether the lot is ready (80/80 free, window open) |
| `seed [-Users 5000] [-SeedBatch 50]` | Refuses while load-test users exist. Saves the demo fingerprint, registers the users through the API (BCrypt + KMS per user: more instances seed faster), writes the tokens to `gcp/.session/users.json` |
| `reset [-MinInstances N]` | Shows the current, requested and maximum instances; refuses a minimum below 0 or above the maximum before changing anything. Waits for quiet (above). [gcp/reset-test-data.sql](gcp/reset-test-data.sql): deletes the load-test reservations and their charges and refunds them, so balances still match the ledger; users, vehicles, deposits and tokens stay. Then the Redis cache of those dates and a new revision (skipped if nothing was removed); `-MinInstances` changes the service-level minimum in that same update (alone, without a new revision, if none was needed; skipped if already set). Then `gcp/check-test-data.sql`, the demo data check and the lot check. Then the **instance wait**: the revision with 100% of the traffic, its Cloud Monitoring instance count (active + idle, that revision only, minutes after its creation or the minimum change, at most 5 min old), polled every 30 s for up to 5 min until it reaches the minimum (skipped at 0). Ends with a summary: `RESET COMPLETED ... Ready for load testing`, or `RESET NOT COMPLETE` with what is done, the last observation and exit code 1 (load-test reservations still in the database), 2 (timed out) or 3 (monitoring, sign-in or traffic problem) |
| `reset -InstancesOnly` | After `RESET NOT COMPLETE`: no database, Redis or revision change. The read-only checks (`gcp/check-test-data.sql`, demo data, lot), then the same instance wait and summary for the revision that serves now |
| `run NAME [-Rate 1500] [-Duration 180s] [-PreVus 2000] [-MaxVus 2000] [-OpenSeconds 10] [-ConnectSeconds 20]` | Refuses unless 80/80 free (it never resets: `reset` is its own command). Checks (service info read once), then **one k6 run**: the connect phase (`-ConnectSeconds`, not measured), then at once the measured window at a constant `-Rate` for `-Duration`. Then the audit (`shared/booking-audit.sql` + `gcp/check-test-data.sql`), a 4-minute wait for Cloud Monitoring (Ctrl+C is safe: `monitor NAME` and `report NAME` later), the resources and the report. The window starts about 30 s after the command (was about 2 minutes with the old separate warm-up run). The console shows the configuration, the lot check, the connection initialization, the window's progress every 10 s (elapsed time, requests/s sent and completed), the audit result, then the report (`NAME.report.txt`) and the result files; k6's warnings go to `NAME.k6.log` only. A failed threshold does not stop the audit or the report; a k6 run that stops before the window does |
| `run NAME -InGcp [-BuildMachine e2-highcpu-8\|e2-highcpu-32]` (plus the options above) | The same k6 run in one Cloud Build build (live k6 output in this terminal). Refuses if the setup is missing or a load-test build runs. Prints the build status (did the load generator run?) apart from the benchmark verdict (k6's exit code). Machine: Cloud Build's default, e2-standard-2 (2 vCPUs, 8 GB); k6 ran it at 98% at 500 requests/s (`gcp-500-10s-cb`). This project may not use larger types in asia-southeast1: `-BuildMachine e2-highcpu-8` fails with "due to quota restrictions, Cloud Build cannot run builds of this machine type in this region" (default-pool quota, not adjustable; only Google Cloud Support can change it) |
| `race NAME [-RaceUsers 1000] [-RaceAt HH:mm:ss]` | The requirement "1,000 concurrent users compete at 8 PM; the board shows the 80 numbered spaces, availability and the plate suffix". Refuses unless 80/80 free. The first N seeded users get ready (each opens its connection at a random moment between 25 and 5 s before the race moment), then all reserve at the same moment: about 30 s after the start, or at `-RaceAt` (an Asia/Ho_Chi_Minh clock time 2-15 minutes ahead). A racer whose space is taken reads the board and tries a free one (up to 5 attempts). The board is printed before and after the race. Then: the money and booking audit; per-racer checks in PostgreSQL (`race-audit.sql`: one vehicle each, distinct suffixes, 80 reservations for the day after the race moment, $10 charged once per winner, no loser charged); the board against PostgreSQL and the Redis reservation cache against PostgreSQL; Cloud Run's request logs of the race (each reserve request tagged by its User-Agent; needs `roles/logging.viewer`, which Owners have) and instance counts. Pass/fail: functional correctness, the backend FCFS and 20:00-window integration tests (read from `backend/build/test-results`), data consistency. Latency, throughput and the request-log ordering are reported only. In demo mode the race moment simulates 8 PM; the 20:00 rule itself is covered by `ReservationWindowTest` and `ReservationWindowIT`. k6 runs on this machine (about 3,000 requests in all); `vm-load-test.ps1 race` runs the same from the load-generator VM. `report NAME` rebuilds the report |
| `cleanup [-Force]` | Waits for quiet, asks you to type `CLEANUP`, sets the minimum instances back to 1. [gcp/cleanup-test-data.sql](gcp/cleanup-test-data.sql) deletes every load-test user and their rows; then the same cache/revision step as `reset`; deletes the tokens; demo data check |
| `verify [NAME]`, `monitor NAME`, `report NAME` | Read-only: the audit (whole database, demo data included; every violation must be 0), the Cloud Monitoring summary, the report |

### If something goes wrong

- **The tunnel does not open:** run step 4 of the prerequisites again (interactive SSH); `preflight` shows the error.
- **`reset` or `cleanup` stopped after the SQL step:** run it again. The SQL finds nothing more to delete, and the
  Redis/revision step is finished from `gcp/.session/pending-cache-reset.txt`.
- **`reset` ends with `RESET NOT COMPLETE`:** the reset itself is done (listed); only the instance count was not
  confirmed (Cloud Monitoring late, gcloud sign-in expired, traffic split). Fix what it names (`gcloud auth login`),
  then `reset -InstancesOnly`. The count is Cloud Run's own instance metric, read 1-3 min late: it shows the
  instances exist, not that each one has finished starting the application.
- **`run` refuses, spaces still reserved after `reset`:** demo or teammate reservations for tomorrow (shown by
  `gcp/check-test-data.sql`, "all reservations for tomorrow"). The load test never removes them; benchmark after midnight.
- **Tokens expire (12 h):** `cleanup`, then `seed` again.
- **`dropped_iterations`, network errors, or k6 near 100% CPU on your machine:** your machine or connection is the
  limit, not the service. k6's latency includes the network to asia-southeast1; the service's own latency is in the
  monitoring section of the report. Run with `-InGcp`.
- **`-InGcp`, "Cloud Build ...: FAILURE" (or TIMEOUT):** the load generator did not complete; this is not a
  benchmark verdict. Open the printed log URL. A failed artifact upload means the build service account cannot write
  to the bucket: run `preflight`.
- **`-InGcp`, "load generator: AT ITS LIMIT":** the worker's CPU or memory peaked at 90% or more, so k6's latency
  is inflated: lower the rate, or run from a wired machine without `-InGcp` (a bigger `-BuildMachine` only where the
  project's quota allows it). The figures are k6's own process (CPU time, peak
  resident memory), so they stay meaningful inside the container; the machine figures are the build's own VM.
- **"uploaded files NOT deleted" or "UNVERIFIED":** run the printed `gcloud storage` command, or `cleanup`.

### Results (`gcp/results/`)

| File | Contents |
|---|---|
| `NAME.env.txt` | target=gcp, git revision, k6 version, Cloud Run revision and settings, Cloud SQL tier and flags, Redis, users batch, variables, run window |
| `NAME.json` | k6 summary export: the raw measurements and every threshold (results of the older two-run flow also have `NAME-warmup.*`) |
| `NAME.audit.txt` | `shared/booking-audit.sql` + `gcp/check-test-data.sql` right after the run, with the demo data check |
| `NAME.monitoring.txt` | **Autoscaling first**: the configured min/max instances and concurrency per instance; the observed instance counts (active + idle of the tested revision) before, during and after the run, the peak and its minute, and every minute the count changed, with its stages; then, apart and labelled *inferred, not proven*, the concurrency p99 and CPU p99 of each scale-up minute as diagnostic indicators (Cloud Run's own scaling signals are not in these metrics). Then Cloud Monitoring, one row per minute from 2 minutes before the run to 2 minutes after it, each labelled with the stages it covers (`connect 20s + open 10s + steady 30s`). Cloud Run columns are the **tested revision** only: requests/s; latency p50/p95/p99, concurrency p50/p99 and CPU p50/p99 of its merged distribution (all response codes and instances: `ALIGN_DELTA` + `REDUCE_PERCENTILE_nn`, comparable with k6's percentiles); instances active/idle, and the other revisions' instances apart (`reset` replaces the revision just before a run). Then Cloud SQL CPU, connections, transactions/s and Memorystore commands/s; a summary of the window minutes (and of the warm-up minutes in results of the older two-run flow), and the instances just before and at the opening. Older summaries (worst series per metric, all revisions summed) are kept once as `NAME.monitoring-v1.txt` |
| `NAME.monitoring.csv` | every 1-minute point behind it (metric, revision, labels, minute, value, stages) |
| `NAME.report.txt` | **The system performance assessment** (also printed at the end of `run` and by `report NAME`). A: test configuration. B: throughput over the measured window only: actual average TPS = requests answered within the window ÷ DURATION (requests without an answer are not counted), opening-phase and steady-state TPS (from the 5-s samples), achievement against RATE × DURATION, the acceptance criterion (average at least 99% of the target: a proposed 1% tolerance), request reliability = (successes + expected business rejections) ÷ requests sent in the window, and reservation responses apart from persisted reservations. C: average/p95/p99 latency per endpoint as measured numbers (the header names the k6 thresholds p95 < 1 s and p99 < 2 s for reference). D: correctness from the database audit (free spaces before, persisted reservations, double bookings, duplicate vehicle bookings, charge and balance violations, demo data). E: autoscaling from `NAME.monitoring.csv` (configured min/max, instances before, at peak and after the window, the scaling path, a per-minute timeline with CPU, concurrency, throughput and server latency; the observed facts apart from an *inferred, not proven* association). F: resource utilization over the minutes overlapping the window. Then the final assessment: average throughput and p95/p99 latency per endpoint as measured numbers (the requirements set no target for them), and PASS/FAIL for correctness, double-booking prevention, database consistency and autoscaling. It holds no k6 verdict: see `NAME.diagnostics.txt` |
| `NAME.diagnostics.txt` | the technical details: iterations (target, started, dropped per phase, k6's scheduling discrepancy = target − started − dropped: `ramping-arrival-rate` starts about 15 fewer right after the jump to the window rate), outcome classes per endpoint (capacity, unexpected HTTP, no response), connection initialization, VUs and "Insufficient VUs" warnings, latency per phase, time series per stage, the load generator (CPU, memory, network, TCP retransmissions), the k6 thresholds crossed and **the original k6 verdict and exit code** (unchanged: the automated benchmark still fails on any crossed threshold). Results of the older two-run flow also show their separate warm-up |
| `NAME.k6.log` | k6's own log (`--log-output=file`): every warning (request failures, timeouts, "Insufficient VUs"), the `console.log` lines (connect phase, window-start: the stages are read from here), k6's end-of-test summary text, and `k6 exit code: N`. None of it is printed during the run; a run that does not complete prints its last errors. Older runs kept the console output as `NAME.txt` instead |
| `NAME.report.txt` of a `race` | A. functional correctness (participants, winners, expected rejections split into lot full / attempts used up, technical errors, concurrency safety, boards before and after); B. backend FCFS evidence (per-space FIFO and 20:00-window integration tests); C. live ordering from Cloud Run's request logs (observation only); D. performance (informational); E. data consistency (audit, per-racer PostgreSQL checks, board = PostgreSQL, Redis = PostgreSQL); final result = A + B + E. Also `NAME.race-checks.csv`, `NAME.requests.csv`, `NAME.instances.csv` |
| `NAME.generator.csv` | the load generator every 5 s: k6 process CPU seconds and memory, machine CPU and memory, network bytes in/out and link speed, TCP connections established, connection failures, resets, retransmitted and sent segments. On this machine from Windows performance counters (machine-wide: close other heavy network use); with `-InGcp` from `/proc` in the build step (network and TCP counters are the step's own). The report turns them into averages and peaks, and flags the generator `AT ITS LIMIT` at 90% CPU or memory, 80% of the link, or 1% retransmitted segments (heuristics) |
| `NAME.k6api.ndjson` | k6's own metrics every 5 s from its REST API (`--address 127.0.0.1:6565`): cumulative requests per outcome and endpoint, dropped iterations, active VUs, average latencies. Samples are aligned to `window-start`, so the stage boundaries (multiples of 5 s by default) fall on samples |
| `NAME.timeseries.csv` | derived by `report`: one row per 5-s interval (seconds from window-start, stage, active VUs, requests/s sent and in all, connect requests/s, dropped, success, business, capacity, unexpected HTTP, no response, average latency per endpoint). k6's API has no per-interval percentiles: the dashboard has them |
| `NAME.dashboard.html` | k6 web dashboard export (5-s periods): request rate, latency percentiles, VUs and failures over time. Open it in a browser |
| `seed-<tag>.txt` | seeding output (no summary export: it would contain the tokens) |

### Results so far (2026-11-27)

> **Dated record, superseded.** This is the first GCP run, over a phone hotspot, on `db-custom-2-7680` with min 8. Later runs reached the
> 1,500 req/s target: `gcp-1500-180s-wired` (1,495.3 req/s, wired connection) and `vm-1500-180s-min3` (1,499.4 req/s, k6 on the VM, min 3).
> Cloud SQL has been `db-custom-1-3840` since 2 Dec 2026. Reports: `docs/presentation/evidence/`; the sizing history is in
> [cost-optimization.md](../../docs/operations/cost-optimization.md).

Setup: Cloud Run 2 vCPU / 2 GiB, concurrency 200, min 8 / max 10, pool 10, permits 10, profiles `gcp,demo`; Cloud SQL
`db-custom-2-7680` (`max_connections` 300); Memorystore Basic 1 GB. 5,000 users seeded through the API in 104 s.
k6 v2.4.0 on a Windows laptop, **over a phone hotspot**.

| Run | Outcome | p95 reserve / spaces / deposit | Service side (Cloud Monitoring) | Audit |
|---|---|---|---|---|
| `gcp-500-10s` (500/s, 10 s) | **all thresholds passed**: 493.7 req/s, 0 dropped, 0 failures | 480 / 725 / 503 ms | too short for 1-minute points | consistent, 80 reservations, demo data unchanged |
| `gcp-1500-180s` (1,500/s, 180 s) | **thresholds crossed**: 1,456 req/s completed, 7,630 dropped (2.8%), 19 failures, all network errors on the client side; 0 server errors (5xx) and 0 capacity rejections (503/429) | 1,091 / 2,259 / 1,127 ms | Cloud Run CPU p99 32%, concurrency p99 44 of 200, 8 instances (never scaled to 9-10), latency p95 248 ms on average (994 ms in the worst minute); Cloud SQL CPU 18%; Redis CPU ~0 | consistent, 80 reservations, demo data unchanged |

**Reading `gcp-1500-180s`:** most of the latency was outside the service. Cloud Run's own p95 averaged 248 ms while k6
measured 1.42 s overall; by Little's law, about 170 requests were in flight at Cloud Run against about 590 at k6. The
slowest endpoint was `/api/spaces`, the largest response but cheap for the service (served from the cache), and the 19
failures were connect timeouts and dropped connections to Google's front end. The service had spare CPU and never added
instances. So this run is not yet a valid 1,500 req/s@@verdict: repeat it from a wired connection, and check that
`dropped_iterations` stays at most 5, that no network errors appear, and that k6's p95 comes close to Cloud Run's. The
worst minute (Cloud Run p95 994 ms) is the part to explain if latency stays high: it needs per-endpoint server metrics.
For comparison, the best local run (`t-i5-p10-h10`: 5 × 2 CPU / 1 GiB, pool 10, permits 10) completed 1,223 req/s with
reserve p95 6.8 s.

`reserve` successes can exceed 80 (120 in `gcp-1500-180s`): a winner that asks again for the space it already holds gets
its original reservation back (idempotent replay, [decision 14](../../docs/design/decisions.md)), not a new one.

### Cost of a session

At asia-southeast1 list prices, 8 to 10 busy 2-vCPU Cloud Run instances cost about $2.10 to $2.70 per hour (idle warm
instances much less); a 3-minute run at 1,500 req/s is about 270,000 requests. Seeding 5,000 users makes 5,000 Cloud KMS
encryptions (cents). `-InGcp` adds Cloud Build minutes for the worker (about 5 minutes for a 180 s run with its connect phase)
and an empty bucket between runs. Cloud SQL and Memorystore cost the same whether or not a test runs
([docs/operations/m3-gcp-setup.md](../../docs/operations/m3-gcp-setup.md#costs)). `cleanup` scales back to `--min=1` (not the live 3); run it right after the session.

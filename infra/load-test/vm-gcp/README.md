# GCP load test with k6 on a Compute Engine VM

Three tests against the deployed Cloud Run service with k6 running on a small VM in `asia-southeast1`, next to the
service, instead of on the laptop (Wi-Fi) or on Cloud Build (only 2 vCPUs allowed in this project):

- **sustained** (`vm-load-test.ps1 run`): 1,500 requests/s for 180 s;
- **race** (`vm-load-test.ps1 race`): 1,000 users at once, then the board, database and Redis checked;
- **spike** (`vm-spike-test.ps1 run`, `run-prepared`): the full rate from the first second, no warm-up (see
  [The two VM tests](#the-two-vm-tests-sustained-and-spike)).

Same workload, thresholds, reports, database audit and Cloud Run autoscaling figures as [`../gcp`](../gcp): this folder reuses
those files unchanged and only replaces where k6 runs.

## Why

Evidence from the laptop runs v2-v7 (min 4 instances, 2,000 VUs; local results are git-ignored, the retained reports are in `docs/presentation/evidence/`, e.g. `gcp-1500-180s-min4-v2`, `-v7`):

| Problem | Cause (measured) | What fixes it |
|---|---|---|
| Dropped iterations (293-6,732 per run) | All of them in the first 5-10 s of the window, none in steady state. Cloud Run itself was slow at the opening (server p95 0.67-1.16 s, p99 2.6 s, concurrency at the 200 limit) and 2,000 VUs only cover 1.33 s of latency at 1,500/s (Little's law) | Not the location of k6. More VUs (`-Vus 4000`) show whether the drops become latency (backend) or disappear (VU pool) |
| Requests without an answer, p99 failures (v7: 1,269 timeouts) | The laptop's Wi-Fi: 11% TCP retransmissions while Cloud Run answered in 10-24 ms | k6 inside GCP (this folder) |
| Cloud Build could not do 1,500/s | The default pool allows only e2-standard-2 in this project (larger types refused, not adjustable); k6 used 98% of it at 500/s | A VM sized for the job |

The VM removes the network and machine-size problems. The opening slowness is the application's own behaviour; the
capacity assessment (below) separates it from load-generator limits.

## How it works

```
Laptop (PowerShell)                                   VM lt-k6 (asia-southeast1-c, parking-vpc / parking-run-subnet)
  vm-load-test.ps1 run NAME                             Container-Optimized OS, no service account, SSH only via IAP
    1. checks (lot 80/80 free, no other k6)              ~/lt/NAME/  (mode 700, deleted after the download)
    2. env.txt with the Cloud Run settings     scp       gcp/sustained-load.js, shared/sustained-load-workload.js,
    3. upload k6 scripts + users.json  ----IAP SSH---->  run-k6.sh (from ../gcp/cloud-build, unchanged), users.json
    4. start k6 detached               ----IAP SSH---->  docker run -d grafana/k6:2.4.0 sh run-k6.sh
    5. follow progress (reconnects)    <---IAP SSH-----    k6 --HTTPS, Google network--> Cloud Run --> Cloud SQL, Redis
    6. collect: download results       <---IAP SSH-----    users.json deleted when k6 exits
    7. audit (bastion tunnel), Cloud Monitoring, report, capacity assessment: on the laptop, as in ../gcp
```

k6 runs in a container detached from the SSH session: a lost Wi-Fi connection, Ctrl+C or a closed laptop does not
stop the test. `attach` reconnects; `collect` fetches the results whenever the laptop is back.

## Files

| File | Purpose |
|---|---|
| [vm-load-test.ps1](vm-load-test.ps1) | Everything from the laptop: VM create/start/stop/delete/status/resize, reset, run, race, attach, collect, abort, report, cleanup |
| [vm-spike-test.ps1](vm-spike-test.ps1) | The spike test: `run`, `run-prepared`; its other actions are `vm-load-test.ps1`'s |
| [spike-load.js](spike-load.js), [run-spike.sh](run-spike.sh) | The spike workload (k6) and its runner inside the k6 container |
| [vm-helper.sh](vm-helper.sh) | Runs on the VM; sent with every SSH call (nothing installed). One k6 run at a time: the container name `lt-k6` is the lock |
| [run-race.sh](run-race.sh) | The race's runner inside the k6 container: `gcp/race-test.js`, console to `NAME.txt` (k6's real exit code kept through the pipe) |
| `results/` | Results of VM runs (git-ignored), same files as `../gcp/results/` plus `NAME.capacity.txt`; spike runs under `results/spike/`, prepared spikes under `results/prepared-spike/`. Retained benchmark results: `docs/presentation/evidence/` |
| `.session/` | Git-ignored: active run, last k6 end time, short-lived staging copies of the tokens |

Reused, loaded read-only: `../gcp/run-load-test.ps1` (its functions for the lot check, service info, audit, Cloud
Monitoring, report, and the race's checks and report; its `seed`, `reset` and `cleanup` actions run as they are),
`../gcp/observe.ps1`, `../gcp/sustained-load.js`, `../gcp/race-test.js`, `../shared/sustained-load-workload.js`,
`../gcp/cloud-build/run-k6.sh`. The test users and tokens are the gcp session's (`../gcp/.session/users.json`).

## Prerequisites (once)

1. Everything `../gcp` needs ([README](../README.md#prerequisites-once), items 1-4): the deployed service, k6 (`seed` runs k6 on this machine), psql, the bastion SSH. Item 5 (`-InGcp`) is not needed.
2. Your account: Compute Instance Admin (`roles/compute.instanceAdmin.v1`), IAP-secured Tunnel User
   (`roles/iap.tunnelResourceAccessor`) and OS Admin Login (`roles/compute.osAdminLogin`, for `sudo docker` on the VM).
   A project Owner has all three.
3. Nothing new in the network: the VM uses the existing `parking-vpc` / `parking-run-subnet` and the existing firewall
   rule `parking-allow-iap-ssh` (tcp:22 from `35.235.240.0/20`). `create` checks the rule and copies its target tags,
   if any. The VM gets an ephemeral external IP for **outbound** traffic only (Docker Hub, `*.run.app`); the VPC has no
   rule that lets anything in except IAP SSH.
4. For `race` only: read access to Cloud Logging (`roles/logging.viewer`; a project Owner has it). The race report reads
   Cloud Run's request logs of the race; without it, that one section says "not available" and nothing else changes.

## Commands (run from the repository root)

```powershell
# --- Once: create the VM (n2-standard-4: 4 vCPUs, 16 GB), accept its SSH host key, prepare it
.\infra\load-test\vm-gcp\vm-load-test.ps1 create
gcloud compute ssh lt-k6 --zone=asia-southeast1-c --tunnel-through-iap --project=parking-project-demo-2026 --command="echo ok"
.\infra\load-test\vm-gcp\vm-load-test.ps1 start          # sudo check, network tuning, pulls grafana/k6:2.4.0
.\infra\load-test\vm-gcp\vm-load-test.ps1 status

# --- Each session: start the VM, test users (12 h tokens), minimum instances (3 = the live service and the 29 Nov benchmark; earlier runs used 4)
.\infra\load-test\vm-gcp\vm-load-test.ps1 start
.\infra\load-test\gcp\run-load-test.ps1 preflight
.\infra\load-test\gcp\run-load-test.ps1 seed             # skip if the gcp session's tokens are still valid; if they expired, run the VM `cleanup` first (seed refuses while test users exist)

# --- VM capacity verification, step by step (each benchmark = reset + run; run collects at the end)
.\infra\load-test\vm-gcp\vm-load-test.ps1 reset -MinInstances 3
.\infra\load-test\vm-gcp\vm-load-test.ps1 run vm-500-30s -Rate 500 -Duration 30s
.\infra\load-test\vm-gcp\vm-load-test.ps1 reset
.\infra\load-test\vm-gcp\vm-load-test.ps1 run vm-1000-30s -Rate 1000 -Duration 30s
.\infra\load-test\vm-gcp\vm-load-test.ps1 reset
.\infra\load-test\vm-gcp\vm-load-test.ps1 run vm-1500-180s                      # 1,500/s for 180 s, 2,000 VUs
# Only if vm-1500-180s.capacity.txt shows "VUs: INSUFFICIENT" with the load generator below 70%:
.\infra\load-test\vm-gcp\vm-load-test.ps1 reset
.\infra\load-test\vm-gcp\vm-load-test.ps1 run vm-1500-180s-vu4000 -Vus 4000

# --- End of session
.\infra\load-test\vm-gcp\vm-load-test.ps1 cleanup        # VM files, then the gcp cleanup (all load-test data, minimum 1)
.\infra\load-test\vm-gcp\vm-load-test.ps1 stop           # stopped: only the disk is billed
# End of the project:
.\infra\load-test\vm-gcp\vm-load-test.ps1 delete
```

During a VM session use `vm-load-test.ps1 reset` and `cleanup`, not the gcp ones directly: they first make sure that
no k6 runs on the VM, that its last requests are done (60 s), and that the last run was audited.

| Command | What it does |
|---|---|
| `create [-MachineType n2-standard-4\|n2-standard-8]` | Checks the IAP firewall rule, creates the VM (Container-Optimized OS, 20 GB pd-balanced, OS Login, Shielded VM, no service account, labels `purpose=load-test`) |
| `start` / `stop [-Force]` / `delete [-Force]` | Start + prepare (retries while the VM boots); stop (refuses while k6 runs; `-Force` overrides); delete with its disk (asks to type `DELETE`) |
| `resize -MachineType n2-standard-8` | Changes the machine type of the stopped VM (then `start`) |
| `status` | VM state, machine, k6 on the VM (running / finished / none), run folders left there, this machine's active run, cost note |
| `reset [-MinInstances N]` | Guards above, then `../gcp/run-load-test.ps1 reset` unchanged (`-MinInstances` is forwarded; `vm-spike-test.ps1 reset` forwards it too) |
| `run NAME [-Rate 1500] [-Duration 180s] [-Vus 2000] [-ConnectSeconds 20] [-OpenSeconds 10]` | Refuses unless the lot is 80/80 free, the VM is idle and no other load test runs (local k6, load-test Cloud Build). Writes `NAME.env.txt`, uploads, starts k6 detached (`PRE_VUS = MAX_VUS = -Vus`), follows it, then `collect` |
| `race NAME [-RaceUsers 1000] [-RaceAt HH:mm:ss]` | The 8 PM race from the VM ([below](#the-8-pm-race-1000-users-80-spaces)): the same guards, upload and detached k6 as `run`, then `collect` |
| `attach [NAME]` | Follows a running k6 again (default: the active run); then `collect` |
| `collect [NAME]` | Downloads the results, deletes the run folder and container on the VM, then audit, Cloud Monitoring wait (4 min after the run), monitoring, report, capacity assessment (a race: audit, database and Redis checks, request logs, instances, race report). Safe to repeat after a failure |
| `abort [NAME] [-Force]` | Stops k6 on the VM and deletes its folder and tokens (asks to type `ABORT`) |
| `report NAME`, `monitor NAME`, `verify [NAME]` | As in ../gcp, on `vm-gcp/results/` |
| `cleanup [-Force]` | Guards, VM run folders, local staging, then `../gcp/run-load-test.ps1 cleanup` |

## The 8 PM race (1,000 users, 80 spaces)

Requirement: 1,000 simultaneous users; first come, first served decided by the backend; 80 numbered spaces shown with
availability and the reserved plate's last 3 characters. `race` runs `../gcp/race-test.js` (the same script as the
laptop's `../gcp/run-load-test.ps1 race`) from the VM, and writes the same files and report.

**What happens.**
1. Guards: the lot is 80/80 free, the VM is idle, no other load test runs, the tokens outlive the race.
2. Users 1-1,000 of the seed take part, one vehicle and $100 each, each plate with its own last 3 characters.
3. They get ready (one request each to open a connection).
4. They all reserve a random space at the same moment: 30 s after setup, or at `-RaceAt`.
5. A racer whose space is taken (409) reads the board and tries a free one, up to 5 attempts.
6. The board is printed before and after the race.

**`-RaceAt`.** The GCP service runs the demo profile, which keeps the reservation window open all day. The race moment
therefore *simulates* 8 PM. `-RaceAt 20:00:00` puts it at that Asia/Ho_Chi_Minh clock time; the time must be 2 to 15
minutes ahead. The real 20:00 rule is proven by `ReservationWindowTest` and `ReservationWindowIT`, not by the race. No
backend or profile change.

**Before the race (each session):**
```powershell
.\infra\load-test\vm-gcp\vm-load-test.ps1 status                    # start the VM if it is TERMINATED
# Tokens older than 12 h (status / run say so): end the old session, seed a new one (seed refuses while test users exist)
.\infra\load-test\vm-gcp\vm-load-test.ps1 cleanup                   # type CLEANUP; minimum instances back to 1
.\infra\load-test\gcp\run-load-test.ps1 seed                        # 5,000 users, unique plate suffixes
.\infra\load-test\vm-gcp\vm-load-test.ps1 reset -MinInstances 3     # 80/80 free, fresh instances (the race of 29 Nov ran at 4)
# For section B of the report (backend FCFS tests), once per code change, from backend/:
#   ./gradlew test integrationTest
```

**The race, then show it, then reset:**
```powershell
.\infra\load-test\vm-gcp\vm-load-test.ps1 race race-1000-vm
# or at a set clock time: .\infra\load-test\vm-gcp\vm-load-test.ps1 race race-1000-2000 -RaceAt 20:00:00
# Show the result in the UI now (the board of tomorrow: 80 reserved spaces with suffixes), then:
.\infra\load-test\vm-gcp\vm-load-test.ps1 reset
```
`race` follows k6 and then collects on its own; a lost connection does not stop k6 (`attach` / `collect` resume). The
active-run mark stays until the database and Redis checks have run, so `reset` cannot remove the race's reservations
first.

**Show it in the UI.** Use the frontend as in the root [README](../../../README.md#demo-instructions-for-teammates) (the 1–2 Dec demo guide, `docs/presentation/checkpoint-1/demo-guide.md`, describes the walkthrough that was presented, where kept). Register or log
in as any viewer: the board of tomorrow shows the 80 numbered spaces, each reserved with its plate's last 3
characters. The report prints the same board with the same suffixes. Do this before `reset`, which frees the spaces.

**What is verified (`NAME.report.txt`).** The final result is A + B + E. C and D never change it.

| Section | Pass/fail | What |
|---|---|---|
| A. Functional correctness | yes | 1,000 took part and were ready before the moment; 80 won; 920 expected business rejections (all answers 409 `SPACE_ALREADY_RESERVED`), reported apart as "lot full" (the last board read showed no free space) and "attempts used up" (5 tries while spaces still showed free: correct rejections, but those racers did not confirm the lot-full state); 0 technical errors; concurrency safety (one winner per space, one space per racer); board before = 80 free, after = 80 reserved with 80 distinct suffixes, each its holder's plate |
| B. Backend FCFS evidence | yes | The per-space FIFO integration tests (`ConcurrencyControlIT.spaceLockGrantsWaitersInArrivalOrderAcrossInstances`, `ReservationCoordinationIT.waitersAreServedInArrivalOrderUntilOneCanPay` and two more) and the 20:00 window tests, read from the latest local results in `backend/build/test-results/`. Missing: NOT VERIFIED (run the tests) |
| C. Live race ordering | no (observation) | Cloud Run's request logs (each reserve request tagged by its User-Agent): per space, was it won by the first request Cloud Run received; the spread of the first clicks at Cloud Run; 503s (requests that lost their place in line) |
| D. Performance | no (informational) | Requests by status, submission spread, completion time, throughput, latency min/avg/p50/p90/p95/p99/max, instances before/during/after |
| E. Data consistency | yes | Money and booking audit; demo data unchanged; per racer in PostgreSQL ([race-audit.sql](../gcp/race-audit.sql)): racers, one vehicle each, distinct suffixes, 80 reservations all for the day after the race moment, $10 charged exactly once per winner, no loser charged, no loser below $10; the board equals PostgreSQL; the Redis reservation cache contradicts nothing in PostgreSQL |

**First come, first served: what is and is not claimed.**
- The backend serves requests **for the same space** in the order Redis received their fair-lock requests, across
  instances. If the first in line cannot pay, the next one gets the space. There is **no order across spaces**: each
  racer picks a space and the backend decides who wins *that* space.
- Not ordered: anything before the lock request reaches Redis (network, Cloud Run load balancing and instance queueing,
  the cache read before the lock), and a request whose wait times out (503: its retry joins the back of the line).
- 80 winners and 920 rejections show concurrency safety, not ordering. The ordering evidence is section B, which is
  deterministic.
- Section C is supporting observation only: Cloud Run's receive time is not the Redis queue order. Cloud Logging does
  not document whether a request log's timestamp is the receive or the response time; the report decides which reading
  fits each racer's sequential requests and says so.

**Files** (`results/NAME.*`):
- `txt`: k6's console;
- `json`: k6 summary;
- `env.txt`;
- `audit.txt`;
- `race-checks.csv`: database, board and Redis checks;
- `requests.csv`: one row per reserve request from Cloud Run's request logs;
- `instances.csv`;
- `cloud-errors.txt`: only if the logs or Monitoring could not be read;
- `report.txt`.

`report NAME` rebuilds the report, and fetches the request logs and instance counts if they are still missing. It never
reruns the database checks: those need the lot as the race left it.

## The two VM tests: sustained and spike

The VM also runs the race (`vm-load-test.ps1 race`, [above](#the-8-pm-race-1000-users-80-spaces)); "the two tests" here are the two load shapes below.

| | Sustained test | Spike test |
|---|---|---|
| Command | `vm-load-test.ps1 run NAME` | [`vm-spike-test.ps1`](vm-spike-test.ps1) `run NAME` |
| k6 script, runner on the VM | `../gcp/sustained-load.js`, `../gcp/cloud-build/run-k6.sh` | [`spike-load.js`](spike-load.js), [`run-spike.sh`](run-spike.sh) |
| Start of the load | 20-s connection initialization (every VU connects with `GET /api/wallet`), then a jump to 1,500/s | 1,500/s from the first second (`constant-arrival-rate`): no warm-up, no connection pre-establishment, no ramp-up |
| Window clock | set in k6's setup (+20 s) | k6's own scenario start (`exec.scenario.startTime`) |
| VUs (default) | 2,000 | 4,000 |
| Verdict | k6 thresholds (exit code 99 when crossed) and the report's assessment | none: numbers only (no thresholds, no PASS/FAIL, no load-generator classification) |
| Results | `results/NAME.*` | `results/spike/NAME.*` |

Spike test, from the repository root:
```powershell
.\infra\load-test\vm-gcp\vm-load-test.ps1 start                       # the VM, as above
.\infra\load-test\gcp\run-load-test.ps1 seed                          # only if the load-test tokens expired (12 h): run vm-load-test.ps1 cleanup first, seed refuses while test users exist
.\infra\load-test\vm-gcp\vm-spike-test.ps1 reset -MinInstances 3      # = vm-load-test.ps1 reset: 80/80 free, 3 instances ready
.\infra\load-test\vm-gcp\vm-spike-test.ps1 run vm-spike-1500-180s-min3
# Console closed or connection lost: vm-spike-test.ps1 attach vm-spike-1500-180s-min3 (or collect / report NAME later)
.\infra\load-test\vm-gcp\vm-load-test.ps1 cleanup                     # end of session, then stop
```
- **Before anything is sent**, `run` checks the guards of `vm-load-test.ps1 run` (new NAME, no active run, seeded
  users, VM idle, lot 80/80 free). It also checks that Cloud Run keeps exactly 3 minimum instances
  (`-ExpectMinInstances`) and that Cloud Monitoring shows 3 instances of the serving revision (the reset's own wait).
- **Requests before the window:** the lot check from the laptop (1 x `GET /api/spaces`) and k6's setup (1 x
  `GET /api/spaces` from its setup VU, on a connection the load VUs do not use). The report times both (section B).
- **Report** (`NAME.report.txt`):
  - throughput = requests completed within the window / 180 s; opening = completed in 0-10 s / 10 s; steady = 10-180 s / 170 s;
  - first-send offset and actual sending duration, as separate figures;
  - sent, completed, in flight and failed per second for the first 10 s. `NAME.per-second.csv` has every second, window and drain apart;
  - k6's 5-s samples, with rates over the measured time (millisecond clock);
  - latency avg/p50/p95/p99/max per API and phase; connection setup times; errors;
  - Cloud Run instances, CPU and concurrency (`monitoring.txt`); the database audit; VM numbers for the opening
    (1-s samples) and the whole run.
- **When a step cannot complete** (database audit, Cloud Monitoring, a missing file), it is listed with its reason in
  section J (`NAME.issues.txt`), and everything else is still reported. Repeat `collect NAME` once the cause is fixed.
- **VM and session actions** (`create`, `start`, `stop`, `delete`, `resize`, `cleanup`) given to `vm-spike-test.ps1`
  are run by `vm-load-test.ps1`, unchanged. The only change to an existing file: `vm-helper.sh` also accepts the
  runner `run-spike.sh`.

### Prepared spike: `run-prepared`

The same spike test, after a short read-only preparation of the service. Same checks, VM, VUs, workload and Cloud Run
settings as `run`; results in `results/prepared-spike/NAME.*`:
```powershell
.\infra\load-test\vm-gcp\vm-spike-test.ps1 reset -MinInstances 3
.\infra\load-test\vm-gcp\vm-spike-test.ps1 run-prepared vm-prepared-spike-1500-180s-min3   # -PrepareSeconds 20 -PrepareRate 200 -PrepareVus 50
```
- **Preparation:** 20 s at 200 requests/s with 50 VUs, 50% `GET /api/spaces`, 50% `GET /api/wallet`, seeded
  load-test users. It runs in its own k6 process (`spike-load.js` with `PREPARE=1`, started by `run-spike.sh`), which
  ends before the measured k6 process starts. None of its connections is reused, and none of its requests is in the
  measured figures. The earlier connect phase at 220 GETs/s kept Cloud Run at its minimum (concurrency p99 4/200, CPU
  p99 3%).
- **What the two GETs do** (backend code and a local measurement, 2026-11-30):
  - `GET /api/wallet`: one SELECT in a read-only transaction, no Redis.
  - `GET /api/spaces`: one Redis read (HGETALL) of the reservation cache `parking:reservations:{date}`. When that
    cache's `complete` stamp is older than 60 s (`cache-refresh-interval`), one request refreshes it:
    1. a Redisson reload lock (10-s lease);
    2. a SELECT of the date's reservations;
    3. HMSET of the cache hash plus PEXPIREAT. The values are copied from PostgreSQL and never removed.

    Concurrent requests fall back to a SELECT, at most once per second per instance. The laptop's lot check and k6's
    setup trigger the same refresh before every run, with or without preparation.
  - Neither GET changes reservations, wallets, the ledger, space locks or reservation permits. Locally, 5 calls of each
    gave 0 inserts, updates or deletes in every table. The database audit after the run covers the preparation too.
- **Console:** `== Cloud Run instances ready: 3/3`, `== Preparing test environment (20s)...`,
  `== Test environment ready` (or `... preparation incomplete ...: continuing`), `== Starting load test: 1,500
  requests/s for 180s`, `== Measured window: 180s`, then the progress lines.
- **Report section P** (not measured):
  - settings and timings, including the gap from the end of the preparation to the measured scenario start;
  - requests and status classes per endpoint, latency, k6 exit code and log messages;
  - the lot before and after (from the preparation's own setup and teardown);
  - the instance count before the preparation;
  - Cloud Monitoring's 1-minute instance counts for the minutes the preparation overlaps (the most seen in each
    minute, not second-level).

  An incomplete preparation never stops the measured run: section P says what was missing, section J has the exit
  code.

## Monitoring a run

- The console shows the connect phase and, every 10 s, requests/s sent and completed (run-k6.sh's progress; its first
  line says "k6 on Cloud Build" because the script is reused unchanged).
- Wi-Fi drops: `run`/`attach` retries every 15 s for about 5 minutes. After that, or after Ctrl+C or a closed window:
  `.\infra\load-test\vm-gcp\vm-load-test.ps1 status`, then `attach` (or `collect` once k6 has finished).
- Nothing is lost while the laptop is away: results stay on the VM until `collect` downloads them.
- k6's live dashboard is also exported: `results/NAME.dashboard.html`.

## Results and how to read them

Same files as `../gcp/results/` (`env.txt`, `json`, `k6.log`, `generator.csv`, `k6api.ndjson`, `dashboard.html`,
`audit.txt`, `monitoring.txt/.csv`, `timeseries.csv`, `report.txt`, `diagnostics.txt`), with the generator labelled
"Compute Engine VM lt-k6 (machine, zone)". New: **`NAME.capacity.txt`**, the VM capacity assessment:

- **A. Load generator**: k6 CPU (% of the VM's vCPUs), machine CPU and memory (5-s samples, connect phase to drain)
  against the **70% headroom target**; network in/out and TCP retransmissions over the window, against the documented
  egress limit (2 Gbps per vCPU, 7 Gbps to addresses outside the VPC).
- **B. k6**: iteration duration (one request per iteration), peak active VUs per stage against the pool, dropped
  iterations, requests without an answer, and Little's law for the opening.
- **C. Cloud Run**: server-side p95/p99 of the opening minute and of the steady minutes, concurrency p99, 503/429.
- **D. Classification** and **E. Recommendation**:

| Finding | Evidence | Meaning |
|---|---|---|
| Load generator bottleneck | k6 or machine CPU, or memory, at or above 70% | Upgrade: `stop`, `resize -MachineType n2-standard-8`, `start`, rerun the same test. The only case where an upgrade is recommended |
| Network issue | TCP retransmissions >= 1%, requests without an answer, connection failures | Not expected inside GCP: rerun before drawing conclusions |
| Insufficient VUs | Drops where active VUs reached the pool | With slow server latency in the same minute: the backend kept the VUs waiting. Rerun with `-Vus 4000`: drops gone and latency within thresholds = VU pool; latency/429/503 instead = backend |
| Backend | Server p95 > 1 s or p99 > 2 s, concurrency at the limit, 503/429 | An application finding, not a load-generator one |

Acceptance for a VM run: the generator stays below 70% CPU and memory, retransmissions below 1%, every window request
answered. The application's pass criteria are unchanged (`shared/sustained-load-workload.js`: started >= 99%,
dropped <= 0.1%, failed < 1%, no unexpected failure, p95 < 1 s and p99 < 2 s per endpoint; audit consistent,
80/80 reserved). No threshold is relaxed for VM runs.

## Security

- **Tokens**: `users.json` is copied to a staging folder under `.session/` (git-ignored) only for the upload, then
  deleted. On the VM it lives in `~/lt/NAME` (mode 700, file 600), is deleted as soon as k6 exits, and the folder is
  deleted after the download (`abort`, `cleanup` and `delete` remove leftovers). Tokens never appear on command lines,
  in logs or in env.txt.
- **VM**: no service account (no Google API access from the VM), OS Login, Shielded VM, no inbound rule except IAP SSH.
- **One load test at a time**: the `lt-k6` container name on the VM, the active run on this machine, and checks for a
  local k6 and a load-test Cloud Build.

## Troubleshooting

- **"Cannot reach lt-k6 over IAP SSH" / host key prompt**: run the one-time interactive SSH above. `sudo` refused:
  your account needs `roles/compute.osAdminLogin`.
- **`create` fails on `constraints/compute.vmExternalIpAccess`** (an organization policy forbids external IPs): the VM
  then needs Cloud NAT on `parking-vpc` for outbound traffic. Not set up by this folder; ask before adding it (it adds
  a router and NAT, billed hourly).
- **`create` fails on quota** (`N2_CPUS`): request 8 N2 vCPUs in asia-southeast1, or use another zone of the region with `-Zone`.
- **"cannot pull grafana/k6:2.4.0"**: the VM has no outbound internet (see the external-IP point above).
- **`collect` stops after the download** (e.g. `gcloud auth login` expired before the audit): sign in, then
  `.\infra\load-test\vm-gcp\vm-load-test.ps1 collect NAME`. Do not `reset` before that: the reset deletes the
  reservations the audit checks (`reset` refuses until the run is audited; `-Force` overrides).
- **"k6 did not complete"**: `status` shows the container and the folder kept on the VM; `abort` deletes them.
- **Firewall rule problems at `create`** ("Firewall rule parking-allow-iap-ssh not found", "is not tcp:22 from 35.235.240.0/20 on parking-vpc (or it is disabled)", or "applies only to service accounts"): the rule was created by hand and `create` only checks it. It must allow tcp:22 from `35.235.240.0/20` on `parking-vpc`, be enabled, and apply to the VM's network tags (or to all instances), not only to service accounts. Fix the rule, then run `create` again.

## Limitations

- **One load generator, one run at a time.** The container name `lt-k6` on the VM is the lock; there is no way to split a test over several VMs. If `NAME.capacity.txt` shows the VM at its CPU or memory target even as n2-standard-8, lower `-Vus`: the result then measures the generator, not the service.
- **Numbers, not proof of capacity beyond what was run.** Results hold for the tested shapes (1,500 requests/s for 180 s; 1,000 racers; the spike) against the Cloud Run, Cloud SQL and Redis settings recorded in each run's `env.txt`. They were taken on one VM in the service's own region, so they exclude real client networks.
- **The spike test has no pass/fail.** It reports numbers only (no thresholds, no load-generator classification); judge it against your own criteria.
- **Tokens last 12 h.** After that the test users must be removed (`cleanup`) and seeded again.
- **Needs IAP SSH.** The VM has no service account and is reached only through the hand-made firewall rule; the scripts check it but cannot create it.

## Cost (estimates, asia-southeast1 list prices; confirm in the Google Cloud pricing calculator)

| Item | Cost |
|---|---|
| n2-standard-4, on-demand (default) | about $0.24 per hour while running |
| n2-standard-8 (only if measured necessary) | about $0.48 per hour |
| Ephemeral external IPv4 while running | about $0.005 per hour |
| 20 GB pd-balanced boot disk | about $2-3 per month while the VM exists (also when stopped) |
| Traffic VM -> Cloud Run | about 0.3 GB per 180-s run: cents at most |
| **A 2-hour session** | **about $0.50 for the load generator**; Cloud Run, Cloud SQL and Redis cost what they cost with any generator |

Stop the VM after each session; delete it when the project's load testing is done. Spot VMs are not used: they can
be stopped at any moment, which a demo cannot afford.

## Offline verification (2026-11-28, no GCP)

Run against a scratch copy of `infra/load-test` with a fake `gcloud` (real Cloud SDK removed from PATH), Git Bash
standing in for the VM, the real Docker image `grafana/k6:2.4.0` with the unchanged `run-k6.sh`, and a local HTTPS
mock of the API:

- Helper: status, warm, prepare, start, logs, finish, abort, clean; bad names refused; second run refused while one
  runs (prepare and the Docker name lock); incomplete upload deleted; `users.json` gone after k6 exits.
- Full `run` (50/s, 15 s): upload, detached start, live progress, download, VM folder and container deleted, env.txt
  completed (k6 version, exit code, window); the audit step failed as expected offline (no bastion) with the recovery hint.
- Lost connection mid-stream plus two failed reconnects: resumed. Laptop process killed mid-run: k6 kept running;
  `attach` from a new window followed it to the end and collected.
- Guards: active run, load-test Cloud Build, k6 from another session on the VM, `reset`/`stop` while k6 runs,
  60-s quiet wait, `reset`/`cleanup` handing over to the unchanged gcp scripts.
- VM commands: create (arguments checked), stop, resize (refused while running), start, status, delete.
- Report and capacity assessment on real results (`gcp-1500-180s-min4-v3`, `-v7`): window figures match the existing
  diagnostics; classification as in the table above (drops: VUs exhausted while the backend was slow at the opening;
  v7 network issues; laptop memory at 92%).

Not verified yet (needs the real VM): IAP SSH and scp through gcloud on Windows, Docker and sudo on Container-Optimized
OS, and the VM's real capacity: that is what the 500 -> 1,000 -> 1,500 steps measure. (Since then the real GCP runs of
28 Nov worked end to end; the retained reports are in `docs/presentation/evidence/`, e.g. `vm-1500-180s-min3`.)

## Offline verification of `race` (2026-11-29, no GCP)

**Setup.**
- The same harness as above.
- The race ran against the **real local backend** (`bootRun`, docker compose PostgreSQL and Redis) behind a local HTTPS
  proxy that stands in for Cloud Run's front end and writes a request log.
- 1,000 users were seeded with the gcp `seed` action.
- Transport only was replaced in the scratch copy: psql through `docker exec` instead of the bastion tunnel, Redis on
  localhost, and Cloud Logging and Monitoring answered from the proxy's log and canned instance counts.

**Results.**
- **`race` from the fake VM, 1,000 racers:**
  - 1,000 took part, 80 won, 920 rejected as lot full, 0 technical errors;
  - boards before (80 free) and after (80 reserved, 80 distinct suffixes);
  - audit consistent; every `race-audit.sql` check and the board and Redis comparisons PASS;
  - request-log analysis and instance counts in the report; VM folder, container and tokens deleted.
- **The same race with every SSH call crashing and losing its last line:** completed the same way.
- **Laptop `gcp/run-load-test.ps1 race` with `-RaceUsers 300 -RaceAt` (2.5 minutes ahead):** the race moment was exactly
  the requested clock time; 80 won, 220 rejected; same checks and report.
- **Negative tests:** each was caught as FAIL. Injected faults:
  - a loser charged;
  - a winner charged twice;
  - a racer reservation for another date;
  - a loser below $10;
  - two racers sharing a suffix;
  - a board cell different from PostgreSQL;
  - a wrong and an extra Redis cache entry.

  Database changes ran in a rolled-back transaction; Redis was restored.
- **Refusals:** lot not empty, `-RaceAt` badly formatted or too soon, `-RaceUsers` above the seeded users.
- **Sustained `run` after the shared-start refactor:** unchanged; `start` gets the same variables as before.

**Backend.** `ReservationCoordinationIT.waitersAreServedInArrivalOrderUntilOneCanPay` (new) and the whole unit and
integration suites pass.

**Seen only offline, not expected on GCP.** The local proxy closed idle connections after 5 s (Google's front end keeps
them about 10 minutes), and the laptop backend answered some requests after k6's 30-s timeout. The report showed both
as retries and requests without an answer, as it should.

**Not verified offline:**
- Cloud Run's real request-log fields: that the User-Agent is logged, and what the timestamp means. The report checks
  the timestamp reading on each racer's own sequence of requests.
- Reading Cloud Logging with your account (`roles/logging.viewer`).

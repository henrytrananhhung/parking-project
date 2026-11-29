# Demo guide

Three live demos for the probation presentation: what to show, the exact commands, what you should see, what to say, and what to do if something breaks. Prepare everything with [demo-checklist.md](demo-checklist.md) first. The PowerPoint speaker notes of each demo slide (Presenter View) carry the same sequence in short form: preparation, steps, commands, expected result, what to say while waiting, fallback and when to return to PowerPoint.

**Pre-open everything before the talk** so each switch takes seconds: Demo 1 Windows A and B side by side, Demo 2 Terminal 3 with the race command typed, the Demo 3 Console tabs with the time range set, and the fallback files (recorded Demo 2 output, Demo 3 screenshots) in a background window.

| Demo | Slide | Time | Where it runs | Risk |
|---|---|---|---|---|
| 1. Reserve a parking space | 4 | ~3 min | Live Cloud Run URL (demo mode) | Network |
| 2. The 8 PM race: 1,000 users | 9 | ~2.5 min | Your laptop (Docker + bootRun + k6) | Laptop/Docker; latency check may fail |
| 3. GCP Console | 15 | ~2 min | Browser, GCP Console (read-only) | Login/network |

Rules for every demo: show, don't change. Never open a secret value, never paste a token or password on screen, and never run a GCP command that writes during the talk.

---

## Demo 1: Reserve a parking space (~3 min, slide 4)

**Goal:** the audience sees the product and every business rule before any architecture.

### Setup (before the talk)

- **Live URL:** `https://parking-reservation-866340516434.asia-southeast1.run.app` (also in the README).
- **Demo mode:** the live service must run with profiles `gcp,demo`, so the booking window is open all day; see [demo-checklist.md](demo-checklist.md). The window rule itself is the same code, and no API can bypass it.
- **Window A** (normal browser): the live URL, logged out.
- **Window B** (private window): logged in as `demo2` (password: README → *Demo instructions*). The board is loaded and `demo2` holds **no** reservation for tomorrow.
- **Plates:** plates must be unique across all users, so pick two fresh ones for the day and write them on a card, e.g. for 3 December: `51G-1203.01` and `51G-1203.02`.
- **Projector:** Window A and Window B on the projector display, side by side.

### Steps

| # | Do | You should see | Say |
|---|---|---|---|
| 1 | Window A: **Register** a new user, e.g. `probation-1203`. Registering logs you in | Dashboard: balance $0.00, board with 80 green spaces for **tomorrow**, window open | "Demo mode keeps every rule except the opening time." |
| 2 | Add the first plate from your card, typed in lower case with punctuation, e.g. `51g-1203.01` | Vehicle list shows it normalized: `51G120301` | "Plates are normalized and unique." |
| 3 | Deposit **15** | Balance **$15.00** | "Deposits use an idempotency key, so a retry never double-credits." |
| 4 | Pick a space that Window B also shows as free, e.g. **7**. Click it → confirm | "Space 7 reserved for … $10.00 deducted." Balance **$5.00**; space 7 is blue with `…` + last 3 plate characters | "Money is taken in the same transaction as the booking." |
| 5 | Window B (still shows 7 as free; the board refreshes every 15 s): click **7** → confirm, **within 15 seconds** | Error: **"This parking space is already reserved for that date."** | "The browser can be out of date; the backend decides." |
| 6 | Window A: click another free space with the same car | **"This vehicle already has a reservation for that date."** Balance still $5.00 | "One space per car per day, enforced by a database constraint." |
| 7 | Window A: add the second plate, select it, click a free space | **"Insufficient balance. A reservation costs $10."** Balance $5.00; the space stays green | "Failed bookings cost nothing: the transaction rolls back." |

Transition: "That's the happy path and the rules. How did I build it? Here is the journey." → slide 5.

### If something goes wrong

| Problem | Do |
|---|---|
| Step 5 shows "vehicle already has a reservation" | `demo2` already booked tomorrow. Say "that's the per-car rule", then repeat step 5 later with a fresh account if time allows. |
| You missed the 15-second refresh in step 5 | Space 7 is now grey in Window B, which also proves the board updates. Move on. |
| "Reservations for … open at 20:00" | The live revision is not in demo mode. Use the local fallback below; don't redeploy during the talk. |
| Live site unreachable or very slow | Local fallback below. |

### Fallback: same demo on the local app (~2 min to start; start it before the talk if the network is doubtful)

```powershell
# Repo root. Your normal docker compose stack (PostgreSQL :15432, Redis :6379).
docker compose up -d
cd backend
.\gradlew.bat bootRun          # profile local: window open all day; wait for "Started ParkingReservationApplication"
# second terminal
cd frontend
npm start                      # http://localhost:4200 (proxies /api to :8080)
```

There are no `demo1`–`demo3` accounts locally (those are seeded only by the `demo` profile): register two accounts instead, one per window. This uses your normal local database, and the demo adds two users and a reservation to it.

**Reset after a rehearsal (local only):** stop `bootRun`, then free tomorrow's spaces again. Users, vehicles, wallets and deposits stay; the charges are refunded; the script asks before changing anything and checks "80 of 80 free" and "every balance = its ledger" in one transaction:

```powershell
.\infra\operations\reset-local-reservations.ps1     # or -Date 2026-12-03; -Force skips the prompt
```

Then start `bootRun` again (it starts with empty in-memory caches). Never use this script against GCP.

---

## Demo 2: The 8 PM race, 1,000 users on my laptop (~2.5 min, slide 9)

**Goal:** prove correctness under a real burst: 1,000 users, exactly 80 winners, a clean audit.

The app runs against a **throwaway** PostgreSQL and Redis on ports 25432/26379, so your normal docker compose data is never touched and every run starts empty. Rehearsed on 2026-11-28 with exactly these steps; the output is in [evidence/demo2-rehearsal-k6.txt](evidence/demo2-rehearsal-k6.txt).

### Setup (10 minutes before the talk)

Port 8080 must be free: stop any other `bootRun`.

```powershell
# Terminal 1: throwaway database and Redis (removed automatically when stopped)
docker run -d --rm --name parking-demo-pg -e POSTGRES_DB=parking -e POSTGRES_USER=parking -e POSTGRES_PASSWORD=parking -p 25432:5432 postgres:17-alpine
docker run -d --rm --name parking-demo-redis -p 26379:6379 redis:7.2-alpine redis-server --requirepass parking --maxmemory-policy noeviction

# Terminal 2: the app against them (profile local: booking window open all day; 10 permits as on GCP)
cd backend
$env:SPRING_DATASOURCE_URL = 'jdbc:postgresql://localhost:25432/parking'
$env:REDIS_ADDRESS = 'redis://localhost:26379'
$env:PARKING_CONCURRENCY_RESERVATIONPERMITS_PERMITS = '10'
.\gradlew.bat bootRun
# wait for: Successfully applied 4 migrations ... Started ParkingReservationApplication
```

Terminal 3 (repo root): type the race command below and leave it unsent. Use a large terminal font.

### Steps

| # | Do | You should see | Say |
|---|---|---|---|
| 1 | Terminal 3: run the race (below) | k6 starts 1,000 virtual users; registrations for ~10 s, then a wait until the shared race moment (60 s after start) | "Each driver registers, deposits $10 and adds a car, like people logging in before eight." |
| 2 | While it runs (~65 s; about 25 s of it is just waiting) | Progress bar | "Then everyone clicks reserve at the same moment, on a random space; losers retry a free one, up to 5 times. Watch three numbers." Filler if it's still waiting: "This wait is the 'before eight o'clock' part: everyone is logged in and ready, and the race moment is shared by all 1,000." |
| 3 | Read the summary: scroll to the custom metrics block (practise this) | `spaces_won ... 80`, `unexpected_outcomes ... 0`, `late_starters ... 0`, the checks with ✓ | "Exactly 80 winners and nothing unexpected." |
| 4 | Run the audit (below) | Five rules, all **0**; the board summary shows **80 / 80 / 80** | "Same audit SQL as on GCP: no balance errors, no double charges, no double bookings, no car with two spaces." |

```powershell
# Step 1: the race (repo root)
docker run --rm -v "${PWD}\infra\load-test\local:/scripts" -e BASE_URL=http://host.docker.internal:8080 -e DISPOSABLE_TARGET=yes grafana/k6:1.3.0 run /scripts/race-with-registration.js

# Step 4: the audit and a board summary
Get-Content infra\load-test\shared\booking-audit.sql | docker exec -i parking-demo-pg psql -U parking -d parking
docker exec parking-demo-pg psql -U parking -d parking -c "SELECT reservation_date, count(*) AS reserved_spaces, count(DISTINCT vehicle_id) AS vehicles, count(DISTINCT space_id) AS distinct_spaces FROM reservations GROUP BY reservation_date;"
```

Expected (final rehearsal, 2026-11-28 13:21, 10 permits): k6 finished in 65 s with exit code 0; `spaces_won 80`, `unexpected_outcomes 0`, `late_starters 0`, `space_taken_retries 4600`, `http_req_failed 0.00% (0 out of 7683)`, reserve `p(95)=1.4s` (threshold `< 2000` ms ✓). Audit: all five rules 0; board summary `80 | 80 | 80` ([evidence/demo2-rehearsal-audit.txt](evidence/demo2-rehearsal-audit.txt)). An earlier rehearsal with the local default of 4 permits also passed, with p95 1.92 s and one network error retried safely.

**If the latency check fails live** (k6 shows `✗ p(95)<2000` and exits with code 99, e.g. on a busy laptop), say: "The latency check failed this time on my laptop, which is also running the slides. The correctness checks, 80 winners and a clean audit, are what this demo is about." Then run the audit as normal.

**Optional, not rehearsed:** `npm start` in `frontend/`, open `http://localhost:4200`, register a viewer account: the board shows 80 reserved spaces with plate suffixes.

### Reset or clean up

```powershell
# Ctrl+C in Terminal 2 (stops the app), then:
docker stop parking-demo-pg parking-demo-redis    # removes both containers and all race data
```

To run the race again, repeat the setup: the race refuses to start unless all 80 spaces are free.

### If something goes wrong

| Problem | Do |
|---|---|
| `refuses to start` / "spaces already reserved" | The database is not fresh: reset as above. |
| k6 cannot reach `host.docker.internal:8080` | The app is not running or not on 8080; check Terminal 2. |
| Docker Desktop not running, or the laptop is too slow | Show the recorded output: [evidence/demo2-rehearsal-k6.txt](evidence/demo2-rehearsal-k6.txt) and [evidence/demo2-rehearsal-audit.txt](evidence/demo2-rehearsal-audit.txt), plus slide 10 (the same race on GCP). |
| Many registration errors (503) | Registration is CPU-heavy (BCrypt + encryption), and a busy laptop can answer some of the 1,000 registrations with 503. Don't rerun live (it needs a reset and doesn't fit in 3 minutes): say so and show the recorded output. |

Transition: "That was my laptop. The same race also ran on Google Cloud." → slide 10.

---

## Demo 3: GCP Console, the benchmark run (~2 min, slide 15)

**Goal:** show the real infrastructure and confirm the report: autoscaling 3 → 5 → 3, database headroom, private networking, the load-test VM.

The full 3-minute stress test is **not** run live. You show the recorded benchmark `vm-1500-180s-min3`: k6 on the Compute Engine VM `lt-k6` (n2-standard-4, asia-southeast1-c), 1,500 requests/s for 180 s, measured window 2026-11-29 about 14:52–14:55 (UTC+7) = 07:52–07:55 UTC, Cloud Run revision `parking-reservation-00024-7qs` (min 3 / max 10). Every k6 threshold passed.

### Setup (before the talk; open each tab and set the time range)

Use the browser's time zone UTC+7, or convert the times. Cloud Monitoring keeps Google Cloud metrics for about 6 weeks, so after early January 2027 the graphs of this run will be gone: use the fallback then. End the time range at 15:00, so the charts show only the benchmark run.

Tabs in the order you will show them:

| Tab | URL | Prepare |
|---|---|---|
| 1. Cloud Run revisions | https://console.cloud.google.com/run/detail/asia-southeast1/parking-reservation/revisions?project=parking-project-demo-2026 | Select the serving revision; open *Containers* and *Networking* |
| 2. Cloud Run metrics | https://console.cloud.google.com/run/detail/asia-southeast1/parking-reservation/metrics?project=parking-project-demo-2026 | Custom range **2026-11-29 14:48 → 15:00** (the measured window: about 14:52–14:55) |
| 3. Cloud SQL | https://console.cloud.google.com/sql/instances/parking-db/overview?project=parking-project-demo-2026 | Start on *Overview*; *System insights* with the same time range |
| 4. Compute Engine | https://console.cloud.google.com/compute/instances?project=parking-project-demo-2026 | VM list: `parking-bastion` and `lt-k6` (if `lt-k6` was deleted after testing, only the bastion is listed: skip it) |
| 5. Memorystore | https://console.cloud.google.com/memorystore/redis/locations/asia-southeast1/instances/parking-redis/details/monitoring?project=parking-project-demo-2026 | Same time range |
| 6. Secret Manager | https://console.cloud.google.com/security/secret-manager?project=parking-project-demo-2026 | List view only |

### Steps

| # | Show | You should see (recorded values) | Say |
|---|---|---|---|
| 1 | Cloud Run → revision → *Containers* | 2 vCPU, 2 GiB, concurrency 200; env vars with secrets as **references**; *Networking*: VPC egress to private ranges | "Settings are in the deploy script; secrets are references, never values." |
| 2 | Cloud Run → *Metrics*, time range set | Requests ~1,500/s for 3 minutes; instance count **3 → 5 → 3** (5 in 14:52–14:53, the opening minute; back to 3 from 14:53 while the load is still running); request latency. If the chart shows active and idle instances as separate lines, the active line reads about 1 → 5 → 3 (before the window: 1 active + 2 idle): check this in rehearsal | "It added two instances for the opening burst and removed them again; three instances carried the steady load." |
| 3 | Cloud SQL → *Overview*, then *System insights* | **No public IP**, private IP only; connections peak **about 42** (limit 300, in the opening minute 14:52–14:53; the console's own sampling may show a slightly different peak); CPU peak **~22%** | "The database had plenty of headroom; the connection budget is what limits scaling." |
| 4 | Compute Engine → VM instances | `parking-bastion` with **no external IP**; `lt-k6` (n2-standard-4); while running it has an ephemeral external IP for outbound traffic only (a stopped VM shows none) | "The load generator ran here, in the same region. The only way into either VM is the IAP tunnel." |
| 5 | Memorystore (optional if time is short) | Basic 1 GB, Redis 7.2, AUTH enabled, private service access; tiny CPU and memory use | "Redis does very little work: a queue, a semaphore and a cache." |
| 6 | Secret Manager (optional if time is short) | Three secrets: `db-password`, `jwt-signing-key`, `redis-password` (names only) | "Referenced by the deploy; each instance reads them when it starts. Nothing secret is in the code." |

Exact per-minute values to compare with the console: [evidence/vm-1500-180s-min3.monitoring.txt](evidence/vm-1500-180s-min3.monitoring.txt) (its minutes are in UTC: add 7 hours), also on backup slide "The benchmark, minute by minute". Opening minute 14:52–14:53: 1,379 req/s, 5 instances, server p95 72 ms / p99 496 ms, CPU p99 63%, 125 of 200 requests per instance, Cloud SQL 42 connections. Minute 14:53–14:54: 1,500 req/s, 3 instances, server p95 10 ms, Cloud SQL CPU 22%. Minute 14:54–14:55: 1,492 req/s, 3 instances, server p95 10 ms.

The current minimum instance count may differ from the benchmark (min 3) if it was lowered after the tests; if asked, say so.

### If something goes wrong

| Problem | Do |
|---|---|
| Console login or network fails | Show [evidence/vm-1500-180s-min3.monitoring.txt](evidence/vm-1500-180s-min3.monitoring.txt) and your screenshots from the rehearsal ([demo-checklist.md](demo-checklist.md)). |
| Graphs empty | Wrong time range or time zone (the run is 07:52–07:55 UTC), or the metrics have expired. Use the evidence file. |
| `lt-k6` no longer exists | Skip step 4's VM; the run's VM figures are in [evidence/vm-1500-180s-min3.capacity.txt](evidence/vm-1500-180s-min3.capacity.txt). |

Transition: "So the console confirms the report. Finally: how AI fit into this work." → slide 16.

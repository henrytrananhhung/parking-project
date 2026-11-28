# Demo guide

Three live demos for the probation presentation: what to show, the exact commands, what you should see, what to say, and what to do if something breaks. Prepare everything with [demo-checklist.md](demo-checklist.md) first.

| Demo | Slide | Time | Where it runs | Risk |
|---|---|---|---|---|
| 1. Reserve a parking space | 3 | ~4 min | Live Cloud Run URL (demo mode) | Network |
| 2. The 8 PM race | 12 | ~3 min | Your laptop (Docker + bootRun + k6) | Laptop/Docker; latency check may fail |
| 3. GCP Console | 15 | ~2.5 min | Browser, GCP Console (read-only) | Login/network |

Rules for every demo: show, don't change. Never open a secret value, never paste a token or password on screen, and never run a GCP command that writes during the talk.

---

## Demo 1: Reserve a parking space (~4 min)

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

Transition: "That's the happy path and the rules. Now let's see how it's built." → slide 4.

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

---

## Demo 2: The 8 PM race on my laptop (~3 min)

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

**If the latency check fails live** (k6 shows `✗ p(95)<2000` and exits with code 99, e.g. on a busy laptop), say: "The latency check failed this time; the burst is the hard part, as the GCP results will show. The correctness checks, 80 winners and a clean audit, are what this demo is about." Then run the audit as normal.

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
| Docker Desktop not running, or the laptop is too slow | Show the recorded output: [evidence/demo2-rehearsal-k6.txt](evidence/demo2-rehearsal-k6.txt) and [evidence/demo2-rehearsal-audit.txt](evidence/demo2-rehearsal-audit.txt), plus backup slide "The 1,000-user race on GCP, in detail". |
| Many registration errors (503) | A known open issue for 1,000 registrations on a small instance (infra/load-test/README.md, "Open performance investigation"). Don't rerun live (it needs a reset and doesn't fit in 3 minutes): say so and show the recorded output. |

Transition: "That was my laptop. Here are the recorded results from GCP." → slide 13.

---

## Demo 3: GCP Console, the recorded run (~2.5 min)

**Goal:** show the real infrastructure and confirm the report: autoscaling 4 → 7 → 4, database headroom, private networking.

The full 3-minute stress test is **not** run live. You show the recorded run `gcp-1500-180s-min4-v7`: measured window 2026-11-28 10:52:50–10:55:50 (UTC+7), Cloud Run revision `parking-reservation-00018-g7m`.

### Setup (before the talk; open each tab and set the time range)

Use the browser's time zone UTC+7, or convert the times. Cloud Monitoring keeps Google Cloud metrics for about 6 weeks, so after early January 2027 the graphs of this run will be gone: use the fallback then.

Tabs in the order you will show them:

| Tab | URL | Prepare |
|---|---|---|
| 1. Cloud Run revisions | https://console.cloud.google.com/run/detail/asia-southeast1/parking-reservation/revisions?project=parking-project-demo-2026 | Select the serving revision; open *Containers* and *Networking* |
| 2. Cloud Run metrics | https://console.cloud.google.com/run/detail/asia-southeast1/parking-reservation/metrics?project=parking-project-demo-2026 | Custom range **2026-11-28 10:45 → 11:05** (the run itself: 10:52:50–10:55:50) |
| 3. Cloud SQL | https://console.cloud.google.com/sql/instances/parking-db/overview?project=parking-project-demo-2026 | Start on *Overview*; *System insights* with the same time range |
| 4. Memorystore | https://console.cloud.google.com/memorystore/redis/locations/asia-southeast1/instances/parking-redis/details/monitoring?project=parking-project-demo-2026 | Same time range |
| 5. Secret Manager | https://console.cloud.google.com/security/secret-manager?project=parking-project-demo-2026 | List view only |

### Steps

| # | Show | You should see (recorded values) | Say |
|---|---|---|---|
| 1 | Cloud Run → revision → *Containers* | 2 vCPU, 2 GiB, concurrency 200; env vars with secrets as **references**; *Networking*: VPC egress to private ranges | "Settings are in the deploy script; secrets are references, never values." |
| 2 | Cloud Run → *Metrics*, time range set | Instance count **4 → 7 → 4** around 10:53–10:55; requests ~1,500/s for 3 minutes; request latency | "It scaled out under load and back in afterwards." |
| 3 | Cloud SQL → *Overview*, then *System insights* | **No public IP**, private IP only; connections peak **74** (limit 300); CPU peak **~22%** | "The database had plenty of headroom; the connection budget is what limits scaling." |
| 4 | Memorystore | Basic 1 GB, Redis 7.2, AUTH enabled, private service access; tiny CPU and memory use | "Redis does very little work: a queue, a semaphore and a cache." |
| 5 | Secret Manager | Three secrets: `db-password`, `jwt-signing-key`, `redis-password` (names only) | "Injected at deploy time; nothing secret is in the code." |

Exact per-minute values to compare with the console: [evidence/gcp-1500-180s-min4-v7.monitoring.txt](evidence/gcp-1500-180s-min4-v7.monitoring.txt). Minute 10:53–10:54: 1,503 req/s, 7 instances, server p95 24 ms, Cloud SQL 74 connections.

The current minimum instance count may differ from the run (min 4) if it was lowered after the tests; if asked, say so.

### If something goes wrong

| Problem | Do |
|---|---|
| Console login or network fails | Show [evidence/gcp-1500-180s-min4-v7.monitoring.txt](evidence/gcp-1500-180s-min4-v7.monitoring.txt) and your screenshots from the rehearsal ([demo-checklist.md](demo-checklist.md)). |
| Graphs empty | Wrong time range or time zone (the run is 03:52–03:56 UTC), or the metrics have expired. Use the evidence file. |

Transition: "So the console confirms the report. Now, how did AI fit into all this?" → slide 16.

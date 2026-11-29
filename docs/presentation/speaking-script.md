# Speaking script

> Generated from `build/notes.js` by `build/build-deck.js`; the same notes are in the PowerPoint speaker notes (Presenter View).
> Edit `build/notes.js` and rebuild, so the two never drift apart.

**Target: 23 minutes, excluding Q&A.** Planned: 21:15 of slides and demos + about 1:30 for six switches between slides and demos ≈ 22:45. Slide times are guidance, not strict limits. Backup slides 19–30 are for questions only.

- **Priority, keep complete:** slides 6 (Two clicks, one space), 7 (Layer 1: PostgreSQL decides who wins), 8 (Layer 2: Redis keeps it fair and calm), 10 (The 1,000-user race on GCP: passed), 13 (What limits scale, and what it costs), 14 (1,500 TPS for 180 seconds — Verified).
- **Can be shortened if running behind:** slides 5 (Correctness first, then scale), 12 (Security and one-command deployment), 16 (AI wrote drafts; I made the decisions), 17 (Lessons, limits and next steps); each note says how.
- **Spoken time** counts only what is meant to be said (opening, key points, emphasize, transition, the demo "SAY" lines and "while it runs"), at 130 words per minute. "If asked", commands, preparation, expected results and fallbacks are not counted. For demos the target time also covers the actions.

| # | Slide | Target | Spoken words | Spoken time | Starts at | |
|---|---|---|---|---|---|---|
| 1 | Title | 0:20 | 46 | 0:21 | 0:00 |  |
| 2 | 1,000 drivers, 80 spaces, one moment | 1:00 | 136 | 1:03 | 0:20 |  |
| 3 | One container, one source of truth | 0:55 | 96 | 0:44 | 1:20 |  |
| 4 | Reserve a parking space | 3:15 | 104 | 0:48 | 2:15 | live demo |
| 5 | Correctness first, then scale | 0:40 | 90 | 0:42 | 5:30 | can be shortened |
| 6 | Two clicks, one space | 0:45 | 88 | 0:41 | 6:10 | priority |
| 7 | Layer 1: PostgreSQL decides who wins | 1:05 | 121 | 0:56 | 6:55 | priority |
| 8 | Layer 2: Redis keeps it fair and calm | 1:20 | 148 | 1:08 | 8:00 | priority |
| 9 | The 8 PM race: 1,000 users on my laptop | 2:30 | 144 | 1:06 | 9:20 | live demo |
| 10 | The 1,000-user race on GCP: passed | 0:50 | 116 | 0:54 | 11:50 | priority |
| 11 | Everything on Google Cloud | 1:20 | 167 | 1:17 | 12:40 |  |
| 12 | Security and one-command deployment | 0:55 | 121 | 0:56 | 14:00 | can be shortened |
| 13 | What limits scale, and what it costs | 1:15 | 159 | 1:13 | 14:55 | priority |
| 14 | 1,500 TPS for 180 seconds — Verified | 1:15 | 157 | 1:12 | 16:10 | priority |
| 15 | GCP Console: the benchmark run | 1:45 | 98 | 0:45 | 17:25 | live demo |
| 16 | AI wrote drafts; I made the decisions | 0:55 | 121 | 0:56 | 19:10 | can be shortened |
| 17 | Lessons, limits and next steps | 0:45 | 86 | 0:40 | 20:05 | can be shortened |
| 18 | Correct, cloud-native, and verified | 0:25 | 58 | 0:27 | 20:50 |  |

## 1. Parking Space Reservation System  (0:20)

**Opening:** Good morning, everyone, and thank you for coming.

**Key points:**

- My probation project is a parking reservation system on Google Cloud.
- I'll show the app, the design, the test results and what I learned.
- About twenty-three minutes, with three live demos, then questions.

**Transition:** Let's start with the problem.

## 2. 1,000 drivers, 80 spaces, one moment  (1:00)

**Opening:** A car park has 80 spaces, and each one costs ten dollars a day.

**Key points:**

- Every evening at eight, booking opens for tomorrow, and about a thousand people try to get one of the 80 spaces at the same moment.
- Quiet all day, then extremely busy for a few seconds.
- The rules: a space is sold once per day, one space per car per day, ten dollars is taken at once, and too little balance means no booking.
- First come, first served, decided by the backend, not the browser.
- A board shows all 80 spaces with the last three characters of each plate, and users can top up their balance.

**Emphasize:**

- The rules are easy. The hard part is keeping them true during the eight o'clock burst.

**Transition:** Before the details, here is the big picture of the application.

#### If asked — not part of the main talk

- **Q:** Why must the backend decide the order?  
  **A:** Only the server sees every request. The browser can be slow or out of date, and a client can't be trusted.
- **Q:** Can one user book several spaces?  
  **A:** Yes, with different cars: the limit is per vehicle. It is pending mentor decision D (backup "Decisions waiting for mentor confirmation").

## 3. One container, one source of truth  (0:55)

**Opening:** Here's the big picture, and it's deliberately simple.

**Key points:**

- The Angular front end and the Spring Boot API are in one container: one URL, no cross-origin setup, one deploy.
- PostgreSQL is the source of truth. Its rules decide every booking.
- Redis is only a helper that coordinates the servers. Slide 8 shows how.
- Each instance also keeps a small memory cache of facts that never change.

**Emphasize:**

- If Redis fails, bookings pause with "try again". They never become wrong. Correctness lives in the database.

**Transition:** Let me show you the app working, so you know what we're talking about.

#### If asked — not part of the main talk

- **Q:** What is in the memory cache?  
  **A:** The space ids, who owns each car, and a sold-out day's 80 bookings: facts that never change, so the cache can't be wrong (backup "Three places an answer can come from").
- **Q:** Why not separate frontend and backend services?  
  **A:** One container is simpler at this size. If the frontend grew, I would serve it from Cloud Storage with a CDN.

## 4. Reserve a parking space  (3:15 · live demo)

**Prepare before the talk (not spoken):**

- Live service in demo mode (profiles gcp,demo): check with the read-only command in demo-checklist.md.
- Pre-open Window A (normal browser): the live URL https://parking-reservation-866340516434.asia-southeast1.run.app, logged out.
- Pre-open Window B (private window): logged in as demo2 (password: README, "Demo instructions"), board loaded; demo2 holds no booking for tomorrow.
- Both windows side by side on the projector display. Two fresh plates on a card, e.g. 51G-1203.01 and 51G-1203.02.
- Local fallback ready if the network is doubtful (demo-guide.md, Demo 1 fallback).

**Opening:** This is the live system on Cloud Run, in demo mode: the booking window is open all day. Every other rule is the same, and no client can change the time check.

**Demo sequence:**

1. **Do:** Window A: Register a new user, e.g. probation-1203 (this logs you in).  
   **See:** balance $0.00, 80 green spaces for tomorrow.  
   **Say:** Here's the board: 80 spaces for tomorrow.
2. **Do:** Add plate 1, typed as 51g-1203.01.  
   **See:** shown as 51G120301.  
   **Say:** Plates are normalized and must be unique.
3. **Do:** Deposit 15.  
   **See:** balance $15.00.  
   **Say:** A retried deposit never credits twice.
4. **Do:** Click space 7, confirm.  
   **See:** "$10.00 deducted", balance $5.00, space 7 blue with the plate suffix.  
   **Say:** The money is taken in the same transaction as the booking.
5. **Do:** Window B, within 15 seconds: click space 7, confirm.  
   **See:** "This parking space is already reserved for that date."  
   **Say:** The browser can be out of date. The backend decides.
6. **Do:** Window A: same car on another free space.  
   **See:** "This vehicle already has a reservation for that date." Balance still $5.00.  
   **Say:** One space per car per day.
7. **Do:** Window A: add plate 2, select it, click a free space.  
   **See:** "Insufficient balance. A reservation costs $10." The space stays green.  
   **Say:** A failed booking costs nothing: the transaction rolls back.

**Fallback (not spoken):**

- Step 5 says "vehicle already has a reservation": demo2 already booked tomorrow. Say "that's the per-car rule" and move on.
- Missed the 15-second refresh: space 7 is already grey in Window B, which shows the board updates. Move on.
- "Reservations open at 20:00": the service is not in demo mode. Switch to the local fallback; never redeploy during the talk.
- Site unreachable or very slow: local fallback (docker compose up -d; bootRun; npm start; http://localhost:4200).
- Any problem: give it 30 seconds, then use the fallback. Do not debug live.

**Back to PowerPoint:** After step 7 (about 3 minutes in): Alt+Tab to PowerPoint; the slideshow continues on slide 5.

**Transition:** That's the happy path and the rules. How did I build it? Here is the journey.

#### If asked — not part of the main talk

- **Q:** If the demo opens at midnight, how is the 8 PM rule enforced?  
  **A:** Demo mode only sets the opening time to 00:00 through a configuration profile. The same code checks the window, and there is no API to change it. Unit and integration tests cover the real 20:00 rule.

## 5. Correctness first, then scale  (0:40 · can be shortened)

*If running behind:* If behind: say only the opening and the last two points (about 20 seconds).

**Opening:** How did I get here? The order of the work matters.

**Key points:**

- Day one was the foundation: scaffold, Docker image, GCP setup and a first deploy.
- Day two, all features, with the business rules in PostgreSQL from the start.
- Then hardening: safe retries, clear "busy, try again" answers, and a layered refactor.
- Only then Redis coordination, and finally milestone three on Google Cloud, tested from a VM in the same region.

**Emphasize:**

- Tests grew with every step, from 54 to 161, all passing. Correctness first, then scale.

**Transition:** Now the core technical problem.

#### If asked — not part of the main talk

- **Q:** Why did the infrastructure change?  
  **A:** Phase 1 had 1 vCPU, max 2 instances and a shared-core database with 50 connections. For 1,500 requests per second I moved to 2 vCPU, max 10, a 2-vCPU Cloud SQL with 300 connections, and added Memorystore.

## 6. Two clicks, one space  (0:45 · priority)

**Opening:** Here's the core problem, with a simple example.

**Key points:**

- Alice and Bob click space 7 at exactly eight o'clock.
- A naive backend reads first: is space 7 free? Yes, for both. Then it writes a booking for both. Space 7 is sold twice.
- At eight this can happen hundreds of times per second, on up to ten servers, so a lock inside one server does not help.

**Emphasize:**

- Three goals: correctness, fairness and capacity. The next two slides show the two layers that deliver them.

**Transition:** Layer one is the database.

## 7. Layer 1: PostgreSQL decides who wins  (1:05 · priority)

**Opening:** Layer one is PostgreSQL, and it handles correctness.

**Key points:**

- Every booking is one transaction with three steps.
- One: claim the space with an insert that says "on conflict, do nothing". Two unique rules, one booking per space per day and one per car per day, mean only one insert can win.
- Two: take the money with a conditional update: minus ten dollars only if the balance is at least ten. If nothing changes, the whole transaction rolls back.
- Three: write the payment to a ledger.

**Emphasize:**

- It is correct no matter how many servers run, because the database enforces it.
- Retries are safe: the same request again returns the same reservation, with no second charge.

**Transition:** So why do we need Redis at all?

#### If asked — not part of the main talk

- **Q:** Why not SELECT … FOR UPDATE or SERIALIZABLE?  
  **A:** Both prevent double booking, but neither gives first-come order, and SERIALIZABLE turns contention into retries. Constraints plus ON CONFLICT are correct at READ COMMITTED, with no retries.
- **Q:** Why ON CONFLICT instead of catching the error?  
  **A:** A unique violation aborts the whole PostgreSQL transaction. ON CONFLICT keeps it usable for the "is this my own retry?" lookup.

## 8. Layer 2: Redis keeps it fair and calm  (1:20 · priority)

**Opening:** If the database already guarantees correctness, why Redis? For fairness, and to protect the database.

**Key points:**

- Picture the car park: every space has its own queue at the gate, and the whole car park has only ten cashier desks.
- Step by step. First, the time window, checked with no I/O.
- Second, a cache of confirmed bookings: once a space is taken, later requests get their answer without a transaction.
- Third, the queue per space: a fair lock, first in, first out, shared by all servers.
- Fourth, ten permits: at most ten booking transactions at once, however many servers run. Then the database decides.

**Emphasize:**

- The trade-off: if Redis is down, bookings answer 503, "try again". They never skip the queue. Our Redis has no replica, so an outage would pause bookings.

**Transition:** That is the design. Does it hold when a thousand people click at once? Let me show you live.

#### If asked — not part of the main talk

- **Q:** Is it really first come, first served?  
  **A:** Per space, yes: in the order Redis receives the lock requests, across instances, proven by four integration tests. No order before the request reaches Redis, and no global order across spaces (backup "First come, first served: what is guaranteed").
- **Q:** What if Redis goes down at eight?  
  **A:** Bookings fail closed with 503 and Retry-After; deposits, login and the board keep working. The fix is Memorystore Standard tier with failover (backup "When things go wrong").
- **Q:** Why ten permits?  
  **A:** From the local load tests; the pool of 10 per instance must be at least the permits, because one instance may hold all of them. The 1,500 req/s benchmark ran with these settings.

## 9. The 8 PM race: 1,000 users on my laptop  (2:30 · live demo)

**Prepare before the talk (not spoken):**

- 10 minutes before: stop any app on port 8080. Pull images beforehand: postgres:17-alpine, redis:7.2-alpine, grafana/k6:1.3.0.
- Terminal 1: start the throwaway PostgreSQL (port 25432) and Redis (port 26379), commands in demo-guide.md, Demo 2.
- Terminal 2: bootRun with the three environment variables (10 permits as on GCP); wait for "Started ParkingReservationApplication".
- Pre-open Terminal 3 at the repo root on the projector, large font, race command typed and NOT sent; audit commands ready in the history.
- Recorded output open in a background tab as fallback: evidence/demo2-rehearsal-k6.txt and demo2-rehearsal-audit.txt.

**Opening:** This runs on my laptop, with the same code as on Google Cloud and a fresh, throwaway database.

**Demo sequence:**

1. **Do:** Terminal 3: press Enter on the race command.  
   **See:** k6 starts 1,000 virtual users: registrations for about 10 s, then a wait until the shared race moment (60 s after start).  
   **Say:** k6 now starts a thousand virtual drivers.
2. **Do:** Talk while it runs (about 65 s in total): see WHILE IT RUNS.  
   **See:** the progress bar.
3. **Do:** When k6 ends: scroll to the custom metrics (practise this).  
   **See:** spaces_won 80, unexpected_outcomes 0, late_starters 0, checks ✓, exit code 0.  
   **Say:** Exactly 80 winners, and nothing unexpected.
4. **Do:** Run the audit command, then the board summary.  
   **See:** all five audit rules 0; board summary 80 | 80 | 80.  
   **Say:** The same audit SQL as on Google Cloud: no balance errors, no double charges, no double bookings, no car with two spaces.

**Commands (copy exactly):**

```powershell
# Race (repo root)
docker run --rm -v "${PWD}\infra\load-test\local:/scripts" -e BASE_URL=http://host.docker.internal:8080 -e DISPOSABLE_TARGET=yes grafana/k6:1.3.0 run /scripts/race-with-registration.js
# Audit
Get-Content infra\load-test\shared\booking-audit.sql | docker exec -i parking-demo-pg psql -U parking -d parking
# Board summary
docker exec parking-demo-pg psql -U parking -d parking -c "SELECT reservation_date, count(*) AS reserved_spaces, count(DISTINCT vehicle_id) AS vehicles, count(DISTINCT space_id) AS distinct_spaces FROM reservations GROUP BY reservation_date;"
```

**While it runs (say):**

- Each driver registers, deposits ten dollars and adds a car, like people logging in before eight.
- Then, at one shared moment, all of them click reserve on a random space. If it is taken, they try another free one, up to five times.
- Watch three numbers: spaces won must be exactly 80, unexpected outcomes must be zero, and then the audit.
- If it is still waiting: this is the "before eight o'clock" part. Everyone is logged in and ready.

**Expected result:** Rehearsal 28 Nov, 10 permits: 80 won, 0 unexpected, 0 failed requests (0 of 7,683), reserve p95 1.4 s, exit code 0; audit all 0; board 80 | 80 | 80.

**Fallback (not spoken):**

- Latency check fails (✗ p(95)<2000, exit code 99): SAY "The latency check failed on my laptop, which is also running the slides. Correctness is what this demo is about." Then run the audit.
- Docker not running or laptop too slow: show the recorded output (evidence/demo2-rehearsal-k6.txt, demo2-rehearsal-audit.txt).
- "Refuses to start" / spaces already reserved: the database is not fresh. Do not reset live: show the recorded output.
- Many registration 503s: registration is CPU-heavy on a laptop. Show the recorded output.

**Back to PowerPoint:** After the audit result (about 2 minutes in): Alt+Tab to PowerPoint; the slideshow continues on slide 10.

**Transition:** That was my laptop. The same race also ran on Google Cloud.

#### If asked — not part of the main talk

- **Q:** Is the laptop race the same code as on GCP?  
  **A:** Yes, the same application; only PostgreSQL and Redis are local containers, with 10 permits as on GCP.

## 10. The 1,000-user race on GCP: passed  (0:50 · priority)

**Opening:** The same thousand-user race also ran on Google Cloud, from a VM in the same region.

**Key points:**

- It passed every check. A thousand racers were ready before the race moment and sent their first clicks within 30 milliseconds.
- 80 won, 920 got a clean "lot full" answer, and there were no technical errors in the final outcomes.
- The board shows 80 of 80 spaces with 80 different plate suffixes, matching the database.
- The audit found zero violations: winners paid ten dollars once, losers never.

**Emphasize:**

- First come, first served per space is proven by the four integration tests in the middle column. The race shows correctness at scale.

**Transition:** Now let's look at where all this runs: Google Cloud.

#### If asked — not part of the main talk

- **Q:** Did any request fail?  
  **A:** Four requests got a "busy, retry" 503 on the way and succeeded on retry, so the final outcomes had zero technical errors. 1,481 booking requests, all answered.
- **Q:** Does the race prove first come, first served?  
  **A:** Not by itself: request logs cannot show the Redis queue order. In the logs, 41 of 80 spaces went to the first request Cloud Run received; the other winners arrived a median of 2 ms later. FCFS rests on the integration tests.
- **Q:** How long did it take?  
  **A:** The last racer had a final answer after 5.4 seconds; a winner knew in a median of 1.1 seconds. Cloud Run ran at min 4 / max 10.
- **Q:** Was it really at 20:00?  
  **A:** No, a simulated opening with the demo profile. The 20:00 rule has its own tests: ReservationWindowTest and ReservationWindowIT.

## 11. Everything on Google Cloud  (1:20)

**Opening:** Here is everything on Google Cloud, in the Singapore region. Follow the four numbered paths.

**Key points:**

- Path one, a user: the browser calls Cloud Run over HTTPS. That is the only public door.
- Cloud Run reaches the data through Direct VPC egress, a private link into our network. Cloud SQL and Memorystore have private IPs only.
- Cloud Run also reads three secrets from Secret Manager, encrypts password hashes with Cloud KMS, and sends logs and metrics to Cloud Logging and Monitoring.
- Path two, deploy: Cloud Build builds the image, Artifact Registry stores it, and Cloud Run starts a new revision.
- Paths three and four go through IAP, which checks my Google login before it opens an SSH tunnel: to the load-test VM, and to an admin bastion with no public IP.

**Emphasize:**

- The network and identity are separate things: the private network decides who can reach the database; the service account and IAM decide who may use a secret or the KMS key.

**Transition:** Next: how it's secured and deployed.

#### If asked — not part of the main talk

- **Q:** Why Cloud Run, not GKE?  
  **A:** One stateless HTTP service with a daily spike. Cloud Run gives HTTPS, autoscaling, revisions and rollback without running a cluster.
- **Q:** How does Cloud Run reach Cloud SQL?  
  **A:** Direct VPC egress into parking-vpc, then the Cloud SQL Java Connector over TLS to the private IP. Cloud SQL accepts encrypted connections only.
- **Q:** Why not keep everything in one VPC?  
  **A:** It is one VPC, parking-vpc. Cloud SQL and Memorystore are Google-managed and attach to it through Private Services Access, a private peering to Google's network.
- **Q:** What can the runtime service account do?  
  **A:** parking-run-sa: Cloud SQL client, log and metric writer, access to the three secrets, and encrypt/decrypt on the one KMS key. Nothing else.

## 12. Security and one-command deployment  (0:55 · can be shortened)

*If running behind:* If behind: say only the opening, the secrets point and the deploy point (about 30 seconds).

**Opening:** Two things about security and deployment.

**Key points:**

- The data stores are private, and the secrets are never in the code. They live in Secret Manager, and each instance reads them when it starts.
- Passwords are hashed with BCrypt, and the hash is encrypted with a Cloud KMS key.
- Login tokens last twelve hours, so the eight o'clock rush never touches the login path.
- Deployment is one script: it checks the quotas, Redis and the connection budget, runs all 80 unit and 81 integration tests, then deploys from source through Cloud Build. The schema migrates when the new version starts.

**Emphasize:**

- The smoke test and a rollback are manual steps after the script.

**Transition:** Now, how far does it scale, and what does it cost?

#### If asked — not part of the main talk

- **Q:** Is BCrypt plus KMS "encrypted with AES/RSA"?  
  **A:** That is my interpretation: KMS uses AES-256-GCM, with the username as additional data. It is pending your confirmation (A); only PasswordCipher and AuthService would change.
- **Q:** Why does Redis have no TLS?  
  **A:** It is on the private network with AUTH, and the client had no TLS settings yet (decision 35). It is on the list.
- **Q:** How safe is a deploy?  
  **A:** Tests and budget checks run first, but traffic moves at 100% at once and deploys run from my laptop. Next: --no-traffic deploys with a smoke test, and a CI pipeline.

## 13. What limits scale, and what it costs  (1:15 · priority)

**Opening:** Scaling, capacity and cost.

**Key points:**

- Cloud Run adds instances based on CPU and on the requests each instance is handling. It aims at about sixty percent of each.
- In the benchmark the minimum was three. In the opening minute, CPU reached 63 percent and 125 of the 200 requests per instance, so Cloud Run added two. Then it went back to three at full load.
- Two limits: the regional quota of ten instances, and the database connection budget, 210 of the 300 connections. The deploy script refuses more.
- In the benchmark the database peaked at 42 connections and 22 percent CPU.
- Cost: about 225 dollars a month at a minimum of one instance. At three, about 298 by my estimate, so three only around eight o'clock.

**Emphasize:**

- A new instance needs time to start, so the running ones carry the first seconds. That is what the minimum is for.

**Transition:** So, does it handle 1,500 requests per second? Here are the results.

#### If asked — not part of the main talk

- **Q:** Why min 3 and max 10?  
  **A:** Max 10 is the regional quota for Cloud Run with Direct VPC egress; the connection budget would only bind at 15. Min 3 is what the benchmark ran with. Each extra idle instance costs about 36 dollars a month.
- **Q:** What happens to the database when Cloud Run scales?  
  **A:** Each instance has a pool of 10, so the budget is 10 instances × 10 × 2 + 10 = 210 ≤ 300. Booking transactions stay capped at 10 by the permits, whatever the instance count.
- **Q:** How do you know the database can handle it?  
  **A:** Benchmark peak 22% CPU, 42 of 300 connections, 317 transactions per second; the permits cap booking transactions; the deploy script checks the budget (backup "The benchmark, minute by minute").
- **Q:** What are the Cloud Run billing options?  
  **A:** Request-based billing, which we use: CPU only while serving. Instance-based billing: CPU always on, costs more. Minimum instances are billed even when idle, at a lower rate.

## 14. 1,500 TPS for 180 seconds — Verified  (1:15 · priority)

**Opening:** These are the results of the stress test: 1,500 requests per second for 180 seconds.

**Key points:**

- The mix is 70 percent bookings, 20 percent board reads and 10 percent deposits. k6 ran on a VM in the same region, so we measure the service, not my network.
- The requirement is verified: 1,499.4 requests per second, 99.96 percent of the target, for the full three minutes.
- Every k6 threshold passed, exit code zero: no dropped iterations, no unanswered requests, no 503.
- Bookings: p95 25 milliseconds, p99 1.2 seconds, under the one- and two-second limits. Board reads and deposits are similar.
- Cloud Run went from three to five and back to three; the database peaked at 42 connections and 22 percent CPU; the audit found zero errors.

**Emphasize:**

- 189,030 booking requests made exactly 80 bookings, because the lot sells out within seconds. The rest were correct "already taken" answers.

**Transition:** Let me show you this run from Google's side, in the console.

#### If asked — not part of the main talk

- **Q:** Most requests were rejections. Is 1,500 TPS real?  
  **A:** Yes, it is the 8 PM scenario: people keep clicking after the sell-out, and every click needs a correct, fast answer. Board reads and deposits are real work; Cloud SQL ran up to 317 transactions per second.
- **Q:** What exactly did k6 check?  
  **A:** Ten limits, all passed: started ≥ 99% (269,914 of 270,000), dropped ≤ 270 (0), failures 0, failure rate < 1% (0), and p95 < 1 s and p99 < 2 s on each of the three endpoints.
- **Q:** What are the dips in the chart?  
  **A:** 5-second sampling: the neighbouring samples are slightly above 1,500, k6 started 269,914 of 270,000 iterations and dropped none. The spike at 10 s is the opening answers completing together.
- **Q:** Is the load generator a bottleneck?  
  **A:** No: VM CPU peak 53%, memory 17%, 0.01% TCP retransmits, 0 connection failures.

## 15. GCP Console: the benchmark run  (1:45 · live demo)

**Prepare before the talk (not spoken):**

- Pre-open the GCP Console tabs in this order, signed in to the right Google account, time range 2026-11-29 14:48–15:00 (UTC+7) already set: 1 Cloud Run revisions, 2 Cloud Run metrics, 3 Cloud SQL overview, 4 Compute Engine VM instances, 5 Memorystore, 6 Secret Manager (list). URLs in demo-guide.md, Demo 3.
- Screenshots of every view from the rehearsal, open in a background window as fallback.
- Show only; change nothing; never open a secret value.

**Opening:** Let me show you the benchmark run from Google's side.

**Demo sequence:**

1. **Do:** Tab 1: Cloud Run → serving revision → Containers, then Networking.  
   **See:** 2 vCPU, 2 GiB, concurrency 200, secrets as references; VPC egress to private ranges.  
   **Say:** The settings come from the deploy script, and the secrets are references, never values.
2. **Do:** Tab 2: Cloud Run → Metrics (time range set).  
   **See:** about 1,500 req/s for 3 minutes; instances 3 → 5 → 3 (5 in 14:52–14:53).  
   **Say:** It added two instances for the opening and removed them again at full load.
3. **Do:** Tab 3: Cloud SQL → Overview, then System insights.  
   **See:** no public IP; connections peak about 42 of 300; CPU about 22%.  
   **Say:** The database had plenty of headroom.
4. **Do:** Tab 4: Compute Engine → VM instances.  
   **See:** parking-bastion without an external IP; lt-k6 (n2-standard-4).  
   **Say:** The load generator ran here, in the same region. The only way into either VM is the IAP tunnel.
5. **Do:** Optional, only if on time: Tab 5 Memorystore (Basic 1 GB, private, AUTH) and Tab 6 Secret Manager (three names only).

**While it runs (say):**

- If a chart loads slowly: "Cloud Monitoring keeps these metrics for about six weeks, and the same numbers are in the report."

**Expected result:** Opening minute 14:52–14:53: 1,379 req/s, 5 instances, server p95 72 / p99 496 ms, Cloud SQL 42 connections. 14:53–14:54: 1,500 req/s, 3 instances, server p95 10 ms, Cloud SQL CPU 22%.

**Fallback (not spoken):**

- Login or network fails: show the screenshots, or evidence/vm-1500-180s-min3.monitoring.txt.
- Graphs empty: wrong time range or time zone (the run is 07:52–07:55 UTC).
- lt-k6 deleted: skip it; its figures are in evidence/vm-1500-180s-min3.capacity.txt.

**Back to PowerPoint:** After tab 4 (about 1:45 in), or after tab 6 if time allows: Alt+Tab to PowerPoint; the slideshow continues on slide 16.

**Transition:** So the console confirms the report. Finally: how AI fit into this work.

#### If asked — not part of the main talk

- **Q:** Is the live minimum still 3?  
  **A:** Probably not: after testing it goes back to 1 to save cost. The benchmark ran at min 3.

## 16. AI wrote drafts; I made the decisions  (0:55 · can be shortened)

*If running behind:* If behind: say only the opening, the "decide and verify" point and the emphasis (about 30 seconds).

**Opening:** Using AI was a project requirement, and I used Claude Code a lot.

**Key points:**

- AI wrote most first drafts: plans, code, 161 tests, infrastructure and load-test scripts, and documentation.
- My job was to decide and to verify. I set the limits: no key export, only the health endpoint public, no data reset without my approval.
- I reviewed every plan, often over two or three revisions, asked for fixes, and ran every GCP command myself.
- My decisions included max ten instances after the quota error, an IAP bastion, a check that the tests really ran before each deploy, and the load generator next to the service.

**Emphasize:**

- AI makes you fast. Evidence makes you right.

**Transition:** So what did I learn, and what's still open?

#### If asked — not part of the main talk

- **Q:** How did you validate AI output?  
  **A:** Tests, the SQL audit after every load test, Cloud Monitoring data, the load generator's capacity report, and reading the code and plans.
- **Q:** Give an example of a correction.  
  **A:** No secrets in logs, the right timezone, immutable migrations, atomic registration; and the first deploy at 12 instances hit the regional quota, so I set max 10.

## 17. Lessons, limits and next steps  (0:45 · can be shortened)

*If running behind:* If behind: say lessons one and five, then "the open items are on the right" (about 25 seconds).

**Opening:** Five lessons.

**Key points:**

- One: correctness belongs in the database; Redis only coordinates.
- Two: measure the measurer. Every report also checks the load generator.
- Three: scaling out is not instant, so running instances carry the first seconds.
- Four: cloud limits shape the design: quotas, an instance limit, connections.
- Five: AI makes me fast; evidence makes me right.
- Still open: high availability, rate limiting, app metrics in Cloud Monitoring, a CI pipeline, and the mentor decisions. And for cost, a minimum of one outside eight o'clock.

**Transition:** To sum up.

#### If asked — not part of the main talk

- **Q:** What would you do differently?  
  **A:** Set up an in-region load generator on day one, and ask for the mentor decisions (A to E) on day one.
- **Q:** What next with another week?  
  **A:** Memorystore Standard and Cloud SQL HA, per-user rate limiting, metrics with alerts, a CI pipeline with no-traffic deploys, and scheduled minimum instances around 20:00.

## 18. Correct, cloud-native, and verified  (0:25)

**Opening:** To sum up.

**Key points:**

- Correct: zero double bookings and zero wrong charges in every audited test, race and load run.
- Cloud-native: private networking, managed secrets and KMS, and autoscaling on Cloud Run.
- Verified at scale: 1,500 requests per second for three minutes, every k6 threshold passed, and the thousand-user race passed.

**Transition:** Thank you. I'm happy to take your questions.

*Presenter tip:* Stay on this slide during Q&A. To open a backup slide, type its number (19–30) and press Enter; type 18 and press Enter to come back.

## Backup slides (questions only)

### 19. One reservation request, step by step

*Use when asked:* What exactly happens to one request?

- Walk the rows top to bottom.
- No database connection is held while waiting for Redis: reserve() runs with propagation NEVER; the transaction is ReservationBookingService.book().
- Every wait is bounded (lock 10 s, permit 3 s, pool 3 s), so the worst case is a 503 with Retry-After, never a hang.

### 20. Three places an answer can come from

*Use when asked:* What is cached, and can two instances disagree?

- Three levels: each instance's own memory, the shared Redis hash, and PostgreSQL.
- Memory holds only facts that never change: space ids, vehicle owners and plates, and a sold-out day's 80 bookings.
- A missing entry means "unknown", never "free". Instances can know different amounts, never different facts.
- Weak spot: a manual database delete needs a Redis flush and an instance restart (README runbook).

### 21. First come, first served: what is guaranteed

*Use when asked:* Is it really first come, first served?

- PostgreSQL guarantees no double booking under all conditions.
- The Redis fair lock adds FIFO per space, in the order Redis receives the lock requests, across instances.
- Four integration tests passed on 29 Nov: FIFO across instances; waiters served in arrival order until one can pay; the next in line gets the space when the holder cannot pay; waiters behind a booking are answered without a transaction.
- Not guaranteed: any order before Redis (network, load balancer, cold starts, each instance's clock at 20:00), and a global order across different spaces.

- **Q:** What did the GCP race show?  
  **A:** 41 of 80 spaces went to the first request Cloud Run received; the other winners were received a median of 2 ms later. An observation, not a verdict: request logs cannot show the Redis queue order.

### 22. When things go wrong

*Use when asked:* What if Redis or the database fails?

- Every failure either answers 503 (safe to retry, because requests are idempotent) or briefly loosens coordination, never correctness: PostgreSQL still decides.
- The availability risk: Memorystore Basic has no replica, so bookings pause until it is back.
- Fixes: Memorystore Standard tier, or a database-only fallback (still correct, but not FIFO).

### 23. Safe retries and double clicks

*Use when asked:* What happens on a retry or a double click?

- Reservations: vehicle + date is a natural key; an identical retry returns the original reservation with 201 and no charge.
- Deposits: the client sends a UUID Idempotency-Key; UNIQUE (user_id, idempotency_key) in the ledger; the same key with a different amount → 422.
- Benchmark: 111 HTTP 201 answers for 80 reservations; the extra ones were safe repeats, with no extra charge in the audit.

### 24. Tables and the constraints that matter

*Use when asked:* Questions about the data model.

- The two unique constraints on reservations and the CHECK on the wallet balance make double booking and negative balances impossible.
- Flyway V1–V4; migrations are immutable once deployed; V4 added a surrogate id and a version column, backward compatible.

### 25. 161 automated tests, 0 failures

*Use when asked:* How do you know it works?

- 80 unit tests without Docker; 81 integration tests with real PostgreSQL 17 and Redis 7.2 in Testcontainers.
- A money and booking audit runs after every integration test.
- The deploy script runs both suites before every deploy.
- Last runs: unit tests on 28 Nov, integration tests on 29 Nov; zero failures.

### 26. How the GCP load tests work

*Use when asked:* How do the GCP load tests work?

- Seed 5,000 users through the public API; a 20-second connect phase (not measured); 1,500 req/s for 180 s; SQL audit; Cloud Monitoring per minute.
- k6 on VM lt-k6 in the same region, 4,000 virtual users; its CPU, memory and TCP are checked after every run.
- Business rejections (409) are expected answers; 503 and 429 count as failures.
- The race has functional pass/fail checks: all 1,000 take part, exactly 80 win, 920 get "lot full", no technical errors.

### 27. The benchmark, minute by minute

*Use when asked:* "Show me the autoscaling", "Can the database handle it?" or "What are the dips in the chart?"

- Three instances before the window. In the opening minute CPU p99 reached 63% and 125 of 200 requests per instance, and Cloud Run added two; then three instances carried 1,500 req/s at a server p95 of 10 ms.
- Cloud SQL peak 22% CPU, 42 of 300 connections, 317 transactions/s; booking transactions are capped at 10 by the permits.
- The load generator stayed far below its limits: CPU 53%, memory 17%, 0.01% retransmits.
- Chart dips on slide 14 (to about 1,220–1,260 per second): 5-second sampling. k6 started 269,914 of 270,000 iterations (99.97%, threshold 99%) and dropped none. The 10-second spike (about 1,650 per second) is the opening answers completing together.

### 28. What I tuned, and why

*Use when asked:* What did you tune, and why?

- Each change came from a measurement or an incident: the hidden instance cap (decision 34), the regional quota (max 10), the lock wait (3 s gave 53% 503s locally → 10 s), Redisson retries (1 → 3), the extra semaphores (removed), the connect phase, and the load generator (Cloud Build tops out near 500 req/s → a VM).

### 29. Cost at list prices (asia-southeast1)

*Use when asked:* Questions about cost.

- List prices for asia-southeast1, November 2026, from docs/m3-gcp-setup.md; not the billing report.
- Cloud SQL dominates the standing cost; Memorystore cannot be paused, only deleted.
- The min-3 figure is my own estimate: 2 extra idle instances × ~$0.050/h × 730 h ≈ $73 a month.
- The load-test VM costs about 24 cents an hour while running, about 175 dollars a month if left on.

### 30. Decisions waiting for mentor confirmation

*Use when asked:* Which requirements are still open?

- Each pending decision is implemented with a default and isolated, so a different answer is a small change.
- A: the KMS password rule. B: timezone and window. D: several cars per user. E: cancellation, which is a feature, not a toggle (the cache relies on bookings never being cancelled).
- C, the meaning of first come, first served, is resolved by the Redis fair lock.

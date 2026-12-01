<!-- Slide number: 1 -->
Parking Space Reservation System
Objective: a fair, correct 8 PM booking race for 1,000 drivers and 80 spaces on Google Cloud, verified at 1,500 TPS
80 spaces  ·  1,000 drivers  ·  20:00
Senior Software Engineer probation review  ·  Henry Tran  ·  December 2026

### Notes:
TARGET TIME  0:20 (guidance, not a strict limit)

OPENING · say
Good morning, everyone, and thank you for coming.

KEY POINTS · say
• My probation project: a parking reservation system on Google Cloud, where a thousand drivers compete for 80 spaces at eight in the evening.
• The goal: every booking correct and fair under that burst, and proven at 1,500 requests per second.

TRANSITION · say
Here is the plan.

<!-- Slide number: 2 -->
AGENDA
Agenda
Requirements and capabilities
1
For every decision
What did we need to build?  ·  slide 3
The problem
Architecture and technology decisions
2
Why these technologies?  ·  slide 4  ·  Live demo 1: slide 5
Why a simpler way fails
Engineering challenges and solutions
3
What was hard, and how I solved it  ·  slides 6–8  ·  Live demo 2: slide 9
The decision
Verification and performance
4
The trade-off
How do we know it works?  ·  slide 10
Cloud operations and engineering ownership
5
The proof
Running it, cost, my contributions  ·  slides 11 and 13  ·  Live demo 3: slide 12
Appendix for questions: slide 14
2

### Notes:
TARGET TIME  0:30 (guidance, not a strict limit)

OPENING · say
Five parts, about twenty-three minutes, with three short live demos.

KEY POINTS · say
• What we needed, the architecture and why, the engineering problems and my solutions, how I verified them, and how it runs, with what I owned.

RATIONALE AND TRADE-OFFS · say
• For every decision I follow the same thread: the problem, why a simpler way fails, the decision, the trade-off, and the proof.

TRANSITION · say
First, what did we need to build?

<!-- Slide number: 3 -->
1 · REQUIREMENTS AND CAPABILITIES
What we had to build, and what I added

| Area | Required by the brief | Added by me (engineering) |
| --- | --- | --- |
| Users and money | Login with encrypted passwords · license plates · deposits by text input | A retried deposit is credited once |
| Booking | Board of 80 spaces with plate suffix · book at 8 PM, $10 paid at once | A retried booking is never charged twice |
| Fairness and integrity | First come, first served by the backend · one space per vehicle · no duplicates | Balance never negative · audit after every test and load run |
| Scale | 1,000 users at once · 1,500 TPS for 3 minutes · autoscaling | Database load bounded at any instance count |
| Security | Cloud SQL with private IP and SSL only · KMS | Secrets in Secret Manager · least-privilege account |
| Operations | Cloud Run, Cloud SQL, KMS · k6 stress test · AI-assisted | One-command deploy with test gate · fails closed without Redis |

✓ 21 of 21 verified
Your reading pending: A passwords · B window
Known gap: Redis TLS
Full matrix: F1 ▸
3

### Notes:
TARGET TIME  1:10 (guidance, not a strict limit) · CAN BE SHORTENED
[If running behind] If behind: read only the row names and the three status chips (about 30 seconds).

OPENING · say
Not just a booking button: a whole system.

KEY POINTS · say
• The brief asked for login with encrypted passwords, license plates, deposits, a board of all 80 spaces with the last three plate characters, and booking at eight with ten dollars paid at once.
• It asked for first come, first served decided by the backend, one space per vehicle, no duplicate bookings, and 1,500 transactions per second for three minutes, with autoscaling.
• And it required Cloud Run, Cloud SQL with a private IP and SSL only, and KMS.

RATIONALE AND TRADE-OFFS · say
• The right column is what I added, because a real system needs it: retries that never charge twice, a balance that can never go negative, database load that stays bounded, secrets outside the code, and a deploy that runs every test first.
• All twenty-one requirements I track are verified. Two wait for your reading of the wording, and one infrastructure gap is known: Redis without TLS.

TRANSITION · say
Next, the architecture and the technology choices behind it.

────────────────────────────────────────

IF ASKED — NOT PART OF THE MAIN TALK
Q: Which two need a mentor decision?
A: A: is BCrypt plus Cloud KMS encryption of the hash what "AES/RSA" means? B: the 20:00 window in the Vietnam timezone. Both are implemented with a default and isolated (F2 (slide 39)).

Q: Where is the full list?
A: Appendix F1 (slide 38): every requirement with its status; the evidence per row is in requirement-verification.md.

Q: Can one user book several spaces?
A: Yes, with different cars: the limit is per vehicle, as the brief says. It is pending mentor decision D.

<!-- Slide number: 4 -->
2 · ARCHITECTURE AND TECHNOLOGY DECISIONS
One container, one source of truth
Four kinds of decisions
Cloud Run · one service
Users
![Users](Image 0)
REQUIRED BY THE BRIEF
Angular UI
browser, HTTPS
Cloud Run · Cloud SQL (private IP, SSL only) · Cloud KMS
Spring Boot API · Java 21
Secret Manager
Cloud KMS
Monitoring
SELECTED BY ME
Memory cache
Java 21 + Spring Boot · PostgreSQL · Angular · Redis + Redisson
private IPs
MY ARCHITECTURE DECISIONS
PostgreSQL
Redis
One container · the database decides · Redis only coordinates and fails closed
![Database](Image 1)
![Stream](Image 2)
Cloud SQL · decides every booking
Memorystore · only coordinates
SET FROM MEASUREMENTS
Pool 10 and 10 permits · lock wait 10 s · 2-vCPU Cloud SQL
Full GCP diagram: A2 ▸     All technology decisions: A1 ▸
4

### Notes:
TARGET TIME  1:50 (guidance, not a strict limit)

OPENING · say
Here is the shape of the system, and the four kinds of decisions behind it.

KEY POINTS · say
• It is one container on Cloud Run: the Angular page and the Spring Boot API together. One URL, no cross-origin setup, one deploy.
• PostgreSQL is the source of truth: its constraints decide every booking. Redis only coordinates the instances: a queue per space, a limit on database work, and a shared cache.
• Cloud Run, Cloud SQL and KMS were required by the brief. Java 21 with Spring Boot, PostgreSQL, Angular and Redis with Redisson were my choices.

RATIONALE AND TRADE-OFFS · say
• Spring Boot gives me declarative transactions and a ready login-token resource server, and Java 21 virtual threads make waiting cheap: a request that waits for a lock does not hold an operating-system thread.
• PostgreSQL, because unique constraints and an insert that ignores conflicts decide a booking in one statement. Redisson, because it has a fair lock and an expiring semaphore ready-made, so I did not write my own.
• The trade-off of one container: the frontend scales with the backend. At this size that is fine; if it grew, I would serve it from Cloud Storage with a CDN.
• The last row are settings I measured, not guessed: pool and permits from local load tests, the lock wait after a test with too many "busy" answers, and the database size from measured CPU.

TRANSITION · say
Let me show you the app working, so you know what we're talking about.

────────────────────────────────────────

IF ASKED — NOT PART OF THE MAIN TALK
Q: Why Java and Spring Boot rather than something lighter?
A: The work is transactions, security and SQL; Spring gives all three ready and well tested. Virtual threads remove the usual cost of blocking code. Other stacks were not evaluated: the brief allowed any language.

Q: Why Redisson and not Spring Data Redis?
A: Spring Data Redis has no fair lock or expiring semaphore; Redisson has both, and its lock scripts check the owner before deleting. Decision 27.

Q: Why not separate frontend and backend services?
A: One container is simpler at this size: one URL, no CORS, one deploy (decision 1). If the frontend grew, I would serve it from Cloud Storage with a CDN.

Q: Where are all the technology decisions?
A: Appendix A1 (slide 15), with each choice marked required, selected or measured, and its alternatives with their real status.

<!-- Slide number: 5 -->
LIVE DEMO 1  ·  ABOUT 2 MINUTES
Live Demo 1: Application Functionality
1
2
3
4
Register and log in
Add a car, deposit $15
Reserve a green space
Try to break the rules
A new account. The board shows all 80 spaces for tomorrow.
The plate is normalized; a retried deposit is credited once.
$10 is taken at once; the space shows the last 3 plate characters.
A space just taken, the same car twice: rejected, no charge.
Live on Cloud Run in demo mode: the booking window is open all day, every other rule is the same. Fallback: the same demo on the local app (demo-guide.md, Demo 1).
![LifeRing](Image 0)
5

### Notes:
TARGET TIME  2:00 for this live demo, including the actions (guidance, not a strict limit) · CAN BE SHORTENED
[If running behind] If behind: skip step 6 and say "a failed booking costs nothing" (saves about 20 seconds).

[PREPARE BEFORE THE TALK — not spoken]
• Live service in demo mode (profiles gcp,demo): check with the read-only command in demo-checklist.md.
• Pre-open Window A (normal browser): the live URL https://parking-reservation-866340516434.asia-southeast1.run.app, logged out.
• Pre-open Window B (private window): logged in as demo2 (password: README, "Demo instructions"), board loaded; demo2 holds no booking for tomorrow.
• Both windows side by side on the projector display. Two fresh plates on a card, e.g. 51G-1203.01 and 51G-1203.02.
• Local fallback ready if the network is doubtful (demo-guide.md, Demo 1 fallback).

OPENING · say
This is the live system on Cloud Run, in demo mode: the booking window is open all day. Every other rule is the same, and no client can change the time check.

[SWITCH — not spoken]
Say the opening on this slide, then Alt+Tab to the demo. The slideshow stays on this slide.

DEMO SEQUENCE
1. [DO] Window A: register a new user, e.g. probation-1203 (this logs you in).
    → [SEE] balance $0.00, 80 green spaces for tomorrow.
    → SAY: Here's the board: 80 spaces for tomorrow.

2. [DO] Add plate 1, typed as 51g-1203.01, then deposit 15.
    → [SEE] plate shown as 51G120301; balance $15.00.
    → SAY: Plates are normalized and unique, and a retried deposit is credited once.

3. [DO] Click space 7, confirm.
    → [SEE] "$10.00 deducted", balance $5.00, space 7 blue with the plate suffix.
    → SAY: The money is taken in the same transaction as the booking.

4. [DO] Window B, within 15 seconds: click space 7, confirm.
    → [SEE] "This parking space is already reserved for that date."
    → SAY: The browser can be out of date. The backend decides.

5. [DO] Window A: same car on another free space.
    → [SEE] "This vehicle already has a reservation for that date." Balance still $5.00.
    → SAY: One space per car per day.

6. [DO] Optional, if on time: add plate 2, select it, click a free space.
    → [SEE] "Insufficient balance. A reservation costs $10." The space stays green.
    → SAY: A failed booking costs nothing: the transaction rolls back.

[FALLBACK — not spoken]
• Step 4 says "vehicle already has a reservation": demo2 already booked tomorrow. Say "that's the per-car rule" and move on.
• Missed the 15-second refresh: space 7 is already grey in Window B, which shows the board updates. Move on.
• "Reservations open at 20:00": the service is not in demo mode. Switch to the local fallback; never redeploy during the talk.
• Site unreachable or very slow: local fallback (docker compose up -d; bootRun; npm start; http://localhost:4200).
• Any problem: give it 30 seconds, then use the fallback. Do not debug live.

[BACK TO POWERPOINT]
After step 5, or step 6 if on time (about 2 minutes in): Alt+Tab to PowerPoint (still on this demo slide) and press → for slide 6.

TRANSITION · say
That's the product and its rules. Now, why is eight o'clock hard?

────────────────────────────────────────

IF ASKED — NOT PART OF THE MAIN TALK
Q: If the demo opens at midnight, how is the 8 PM rule enforced?
A: Demo mode only sets the opening time to 00:00 through a configuration profile. The same code checks the window, and there is no API to change it. Unit and integration tests cover the real 20:00 rule.

<!-- Slide number: 6 -->
3 · ENGINEERING CHALLENGES
Why 8 PM is hard in a distributed system
1,000 clicks at once
Double booking
First come, first served
![Users](Image 0)
![Ban](Image 1)
![ListOl](Image 2)
They land within 30 ms, spread over several instances.
Check, then insert: two requests both see "free" and both win.
No instance sees all requests, so there is no single queue.
→ solved on slide 8
→ solved on slide 7
→ solved on slide 8
Money and caches
Sudden burst
Database overload
![Wallet](Image 3)
![Bolt](Image 4)
![Database](Image 5)
Booking and charge succeed or fail together; caches must match the database.
Quiet, then 1,500 requests per second; new instances need time to start.
Each new instance brings its own connection pool.
→ solved on slides 7–8
→ solved on slide 8
→ solved on slide 8
The rule I designed for: correctness must not depend on timing, instance count, retries or failures.
6

### Notes:
TARGET TIME  1:30 (guidance, not a strict limit) · PRIORITY: keep complete

OPENING · say
These are the six problems that make eight o'clock hard. None of them exists with one user at a time.

KEY POINTS · say
• A thousand clicks arrive within about thirty milliseconds, spread over several Cloud Run instances.
• The obvious code, check that the space is free and then insert, lets two requests both see "free", and both win.
• First come, first served needs one queue, but no single instance sees all the requests.
• The booking and the payment must succeed or fail together, and every cache must agree with the database.
• The traffic jumps from nothing to 1,500 requests per second, and new instances need time to start.
• And every new instance brings its own database connections, so scaling out can overload the database.

RATIONALE AND TRADE-OFFS · say
• A lock inside one server, or a check in one server's memory, does not help: the next request may land on another instance.
• So the rule I designed for: correctness must not depend on timing, on the number of instances, on retries, or on failures.

TRANSITION · say
First, correctness: how the database makes double booking impossible.

────────────────────────────────────────

IF ASKED — NOT PART OF THE MAIN TALK
Q: Isn't this a simple CRUD app?
A: Functionally, yes. The difficulty is the one-second burst: a thousand writes to 80 rows, from several instances, with money involved.

Q: Why not one big instance?
A: One instance would make ordering easy, but it caps capacity and is a single point of failure, and the brief asks to make good use of autoscaling.

Q: Show me the double-booking race.
A: Appendix B1 (slide 19): Alice and Bob, step by step.

<!-- Slide number: 7 -->
3 · SOLUTION — CORRECTNESS AND DATA CONSISTENCY
PostgreSQL makes double booking impossible
Why the simple way fails
One transaction per booking
✗  Check, then insert → two winners
Claim the space
1
✓  Unique constraints decide; a conflict is an answer
Unique per space and per vehicle, per day
Charge $10
2
✗  Read the balance, then write → lost update
Only if the balance is at least $10
✓  Conditional update: only if the balance is ≥ $10
Write the ledger
3
One row per payment, then commit
✗  Plain retry → booked or paid twice
Any failure → full rollback:
no booking, no charge
✓  Booking: natural key · Deposit: required key
![Undo](Image 0)
Verified  20 users, 1 space → 1 winner · $30, 10 parallel bookings → exactly 3 · retries charged once · audit: 0 violations
Trade-off  every attempt costs a transaction → bounded on slide 8
7

### Notes:
TARGET TIME  2:20 (guidance, not a strict limit) · PRIORITY: keep complete

OPENING · say
Correctness first. The database makes double booking and double charging impossible, not just unlikely.

KEY POINTS · say
• Every booking is one transaction with three steps: claim the space, charge ten dollars, write the ledger.
• The claim is an insert guarded by two unique rules: one booking per space per day, and one per vehicle per day. If a booking already holds the space, the insert simply does nothing, and that is an answer, not an error.
• The charge is a conditional update: subtract ten dollars only if the balance is at least ten. If no row changes, the whole transaction rolls back, so a failed booking costs nothing.
• Retries are safe. Repeating a booking returns the original reservation without a second charge, and a deposit carries a key, so a retried deposit is credited once.

RATIONALE AND TRADE-OFFS · say
• Why not the simple way? Check-then-insert lets two requests both see "free". Read the balance, then write, loses updates. And a plain retry books or pays twice.
• Row locks or the strictest isolation level would also prevent double booking, but they add locking or retry loops. Unique constraints are correct at the default isolation level.
• For bookings I used the natural key, vehicle and date, instead of a separate idempotency table. Deposits have no natural key, so their key is required: a client that forgets it would silently credit twice.
• The proof: twenty users on one space give exactly one winner; thirty dollars and ten parallel bookings give exactly three; and the audit after every test and load run found zero violations.
• The trade-off: PostgreSQL-specific SQL, and every attempt still costs a database transaction. The next slide is how I keep that cost bounded.

TRANSITION · say
Correctness is solved. Now fairness and capacity: what happens when a thousand requests hit this at once.

────────────────────────────────────────

IF ASKED — NOT PART OF THE MAIN TALK
Q: Why not SELECT … FOR UPDATE or SERIALIZABLE?
A: Both prevent double booking, but neither gives first-come order, and SERIALIZABLE turns contention into retries. Constraints plus ON CONFLICT are correct at READ COMMITTED, with no retries. This is my reasoning; I did not build those variants.

Q: Why ON CONFLICT instead of catching the error?
A: A unique violation aborts the whole PostgreSQL transaction. ON CONFLICT keeps it usable for the "is this my own retry?" lookup (decision 23).

Q: Why not optimistic locking with @Version?
A: Every entity has a version column as a safety net, but the booking needs no read-modify-write: the insert and the conditional update are single statements (decisions 22 and 24).

Q: What if the balance check and the insert race?
A: They are one transaction. The UPDATE locks the wallet row until commit, and a CHECK constraint keeps the balance at zero or above.

Q: Where are the details?
A: The transaction: B2 (slide 20). Retries: B3 (slide 21). Tables and constraints: A4 (slide 18). Failure cases: B5 (slide 23).

<!-- Slide number: 8 -->
3 · SOLUTION — CONCURRENCY AND PERFORMANCE
Redis turns the burst into fair, bounded work
1
2
3
4
5
6
Cloud Run + virtual threads
Memory + Redis cache
Fair lock per space
10 global permits
HikariCP pool
PostgreSQL
Absorb the burst; waiting is cheap
"Taken" answered with no SQL
First come, first served, all instances
Fixed database load at any scale
Hard cap per instance, else 503 + retry
Final word on every booking
Why not JVM locks or HikariCP alone?
Trade-offs
A JVM lock orders one instance only; with 3–10 instances, FCFS is lost.
HikariCP caps each instance; the total grows with instances and ignores order.
Bookings need Redis: without it they answer 503; deposits and the board still work.
A lease can expire under a slow holder; PostgreSQL still decides.
Deploy default: min 1 / max 10 instances  ·  benchmark: min 3 / max 10  ·  pool 10 per instance  ·  10 permits  ·  lock wait 10 s, permit wait 3 s
8

### Notes:
TARGET TIME  2:45 (guidance, not a strict limit) · PRIORITY: keep complete

OPENING · say
Correctness alone is not enough: a thousand requests would all queue at the database. These six layers turn the burst into fair, bounded work, and each one fixes one problem.

KEY POINTS · say
• Cloud Run adds instances for the burst, and Java virtual threads make waiting cheap: up to two hundred requests per instance can wait without blocking real threads.
• Caches answer the easy cases. Once a space is taken, the answer comes from Redis, or from the instance's own memory once the day is sold out, with no SQL. They hold only committed facts, so they can never say "free" by mistake.
• A fair lock per space, in Redis, is the queue: first in, first out, shared by every instance. That is our first come, first served.
• One global semaphore of ten permits limits booking transactions to ten at a time, whatever the number of instances. Each permit has a lease, so a crashed instance cannot leak one.
• HikariCP is the hard limit inside each instance, and the deploy script checks the connection budget: 210 of 300 connections, even while two versions overlap. PostgreSQL then decides, as on the last slide.

RATIONALE AND TRADE-OFFS · say
• Why not JVM locks? A Java lock only orders requests inside one instance. With three to ten instances, two requests for the same space would still race; the database stays correct, but first come, first served is lost.
• Why not just HikariCP? The pool limits each instance, so the total grows with every new instance, and a pool knows nothing about arrival order.
• The trade-offs: bookings now need Redis. Without it they answer 503, "try again", while deposits and the board keep working. And a lease can expire under a very slow holder; then PostgreSQL still decides, so correctness never depends on Redis.
• Configuration: the deploy default is one to ten instances; the benchmark ran with a minimum of three. Pool ten and ten permits in both.

TRANSITION · say
Does it hold when a thousand people click at once? Let me show you live.

────────────────────────────────────────

IF ASKED — NOT PART OF THE MAIN TALK
Q: Is it really first come, first served?
A: Per space, yes: in the order Redis receives the lock requests, across instances, proven by four integration tests. No order before the request reaches Redis, and no global order across spaces (B4 (slide 22)).

Q: What if Redis goes down at eight?
A: Bookings fail closed with 503 and Retry-After; deposits, login and the board keep working. The fix is Memorystore Standard tier with failover (B5 (slide 23)).

Q: Why ten permits?
A: From the local load tests; the pool of 10 per instance must be at least the permits, because one instance may hold all of them. The 1,500 req/s benchmark ran with these settings.

Q: Did you try other designs?
A: Yes: separate semaphores for deposits and reads were tried and removed, because HikariCP already limits them (decision 27). The lock wait started at 3 seconds, which gave 53% "busy" answers in a local test, so it is 10 seconds now (C5 (slide 28)).

Q: How do the lock and the permits behave on failure?
A: Lock: C2 (slide 25). Permits: C3 (slide 26). Caches: C4 (slide 27).

<!-- Slide number: 9 -->
LIVE DEMO 2  ·  ABOUT 2.5 MINUTES
Live Demo 2: 1,000 Concurrent Users
1
2
3
4
Fresh app and database
1,000 virtual drivers
Everyone clicks at once
Check the result
Same code as on GCP, 10 permits; booking window open.
Each registers, deposits $10 and adds a car (k6).
Random spaces; a loser retries a free one, up to 5 times.
Exactly 80 winners. Audit SQL: 0 violations.
On my laptop: Docker, Spring Boot and k6. Rehearsed 28 Nov with 10 permits: 80 won · 0 unexpected · audit 0 violations. Fallback: the recorded output.
![LifeRing](Image 0)
9

### Notes:
TARGET TIME  2:30 for this live demo, including the actions (guidance, not a strict limit)

[PREPARE BEFORE THE TALK — not spoken]
• 10 minutes before: stop any app on port 8080. Pull images beforehand: postgres:17-alpine, redis:7.2-alpine, grafana/k6:1.3.0.
• Terminal 1: start the throwaway PostgreSQL (port 25432) and Redis (port 26379), commands in demo-guide.md, Demo 2.
• Terminal 2: bootRun with the three environment variables (10 permits as on GCP); wait for "Started ParkingReservationApplication".
• Pre-open Terminal 3 at the repo root on the projector, large font, race command typed and NOT sent; audit commands ready in the history.
• Recorded output open in a background tab as fallback: evidence/demo2-rehearsal-k6.txt and demo2-rehearsal-audit.txt.

OPENING · say
This runs on my laptop, with the same code as on Google Cloud and a fresh, throwaway database.

[SWITCH — not spoken]
Say the opening on this slide, then Alt+Tab to the demo. The slideshow stays on this slide.

DEMO SEQUENCE
1. [DO] Terminal 3: press Enter on the race command.
    → [SEE] k6 starts 1,000 virtual users: registrations for about 10 s, then a wait until the shared race moment (60 s after start).
    → SAY: k6 now starts a thousand virtual drivers.

2. [DO] Talk while it runs (about 65 s in total): see WHILE IT RUNS.
    → [SEE] the progress bar.

3. [DO] When k6 ends: scroll to the custom metrics (practise this).
    → [SEE] spaces_won 80, unexpected_outcomes 0, late_starters 0, checks ✓, exit code 0.
    → SAY: Exactly 80 winners, and nothing unexpected.

4. [DO] Run the audit command, then the board summary.
    → [SEE] all five audit rules 0; board summary 80 | 80 | 80.
    → SAY: The same audit SQL as on Google Cloud: no balance errors, no double charges, no double bookings, no car with two spaces.

[COMMANDS — copy exactly, not spoken]
Race (repo root):
docker run --rm -v "${PWD}\infra\load-test\local:/scripts" -e BASE_URL=http://host.docker.internal:8080 -e DISPOSABLE_TARGET=yes grafana/k6:1.3.0 run /scripts/race-with-registration.js

Audit:
Get-Content infra\load-test\shared\booking-audit.sql | docker exec -i parking-demo-pg psql -U parking -d parking

Board summary:
docker exec parking-demo-pg psql -U parking -d parking -c "SELECT reservation_date, count(*) AS reserved_spaces, count(DISTINCT vehicle_id) AS vehicles, count(DISTINCT space_id) AS distinct_spaces FROM reservations GROUP BY reservation_date;"

WHILE IT RUNS · say
• Each driver registers, deposits ten dollars and adds a car, like people logging in before eight.
• Then, at one shared moment, all of them click reserve on a random space. If it is taken, they try another free one, up to five times.
• Behind the scenes, every request goes through the layers on the slide: cache, fair lock, permit, database.
• Watch three numbers: spaces won must be exactly 80, unexpected outcomes must be zero, and then the audit.
• If it is still waiting: this is the "before eight o'clock" part. Everyone is logged in and ready.

[EXPECTED RESULT]
Rehearsal 28 Nov, 10 permits: 80 won, 0 unexpected, 0 failed requests (0 of 7,683), reserve p95 1.4 s, exit code 0; audit all 0; board 80 | 80 | 80.

[FALLBACK — not spoken]
• Latency check fails (✗ p(95)<2000, exit code 99): SAY "The latency check failed on my laptop, which is also running the slides. Correctness is what this demo is about." Then run the audit.
• Docker not running or laptop too slow: show the recorded output (evidence/demo2-rehearsal-k6.txt, demo2-rehearsal-audit.txt).
• "Refuses to start" / spaces already reserved: the database is not fresh. Do not reset live: show the recorded output.
• Many registration 503s: registration is CPU-heavy on a laptop. Show the recorded output.

[BACK TO POWERPOINT]
After the audit result (about 2:30 in): Alt+Tab to PowerPoint (still on this demo slide) and press → for slide 10.

TRANSITION · say
That was my laptop. Here is the evidence from Google Cloud.

────────────────────────────────────────

IF ASKED — NOT PART OF THE MAIN TALK
Q: Is the laptop race the same code as on GCP?
A: Yes, the same application; only PostgreSQL and Redis are local containers, with 10 permits as on GCP.

<!-- Slide number: 10 -->
4 · VERIFICATION AND PERFORMANCE
Proven on Google Cloud: fair race, 1,500 TPS
1,000-user race
1,500 TPS for 180 s
Tests
PASS
VERIFIED
![FlagCheckered](Image 0)
![TachometerAlt](Image 1)
![Flask](Image 2)
1,499.4
161
80
920
requests/s
99.96% of the target
bookings
"lot full" answers

### Chart

| Category | Requests/s | Target |
| --- | --- | --- |
| 5 | 1336.0 | 1500.0 |
| 10 | 1647.6 | 1500.0 |
| 15 | 1521.6 | 1500.0 |
| 20 | 1508.8 | 1500.0 |
| 25 | 1506.8 | 1500.0 |
| 30 | 1500.2 | 1500.0 |
| 35 | 1515.4 | 1500.0 |
| 40 | 1529.6 | 1500.0 |
| 45 | 1515.4 | 1500.0 |
| 50 | 1499.6 | 1500.0 |
| 55 | 1215.6 | 1500.0 |
| 60 | 1529.8 | 1500.0 |
| 65 | 1529.8 | 1500.0 |
| 70 | 1515.4 | 1500.0 |
| 75 | 1529.8 | 1500.0 |
| 80 | 1514.8 | 1500.0 |
| 85 | 1544.6 | 1500.0 |
| 90 | 1515.6 | 1500.0 |
| 95 | 1515.0 | 1500.0 |
| 100 | 1545.0 | 1500.0 |
| 105 | 1515.4 | 1500.0 |
| 110 | 1244.6 | 1500.0 |
| 115 | 1545.0 | 1500.0 |
| 120 | 1515.0 | 1500.0 |
| 125 | 1558.8 | 1500.0 |
| 130 | 1530.4 | 1500.0 |
| 135 | 1545.8 | 1500.0 |
| 140 | 1544.8 | 1500.0 |
| 145 | 1529.2 | 1500.0 |
| 150 | 1261.0 | 1500.0 |
| 155 | 1544.8 | 1500.0 |
| 160 | 1529.8 | 1500.0 |
| 165 | 1545.0 | 1500.0 |
| 170 | 1560.4 | 1500.0 |
| 175 | 1544.6 | 1500.0 |
| 180 | 1259.8 | 1500.0 |

automated tests, 0 failures
0 technical errors · 5.4 s
FCFS: 4 integration tests
Audit: 0 violations
80 unit · 81 integration
Real PostgreSQL + Redis
Gate for every deploy
p95 ≤ 46 ms · p99 ≤ 1.3 s (limits 1 s / 2 s)
10/10 k6 limits · 0 dropped · 0 errors
Instances 3 → 5 → 3 · SQL 42 connections
race-1000-vm · 29 Nov · min 4 instances
vm-1500-180s-min3 · 29 Nov · min 3 instances
269,898 HTTP requests → 189,030 booking attempts → 80 bookings, because the lot is full. Every other attempt got the correct "taken" answer.
HTTP throughput ≠ bookings
10

### Notes:
TARGET TIME  1:50 (guidance, not a strict limit) · PRIORITY: keep complete

OPENING · say
Here is the proof, all from Google Cloud, with the load generator on a VM in the same region.

KEY POINTS · say
• The race: a thousand users ready, first clicks within thirty milliseconds. Exactly 80 bookings, 920 correct "lot full" answers, zero technical errors, done in five point four seconds. The audit found no double booking and no wrong charge.
• First come, first served is proven by four integration tests that run extra Redisson clients as separate instances; the race shows the whole system holds at scale.
• The benchmark: 1,500 requests per second for 180 seconds. We measured 1,499.4, every one of the ten k6 limits passed, nothing dropped, no errors. p95 stayed under 50 milliseconds and p99 under 1.4 seconds, against limits of one and two seconds.
• Cloud Run went from three instances to five for the opening minute and back to three; the database peaked at 42 connections and 22 percent CPU.
• And 161 automated tests, 80 unit and 81 integration with real PostgreSQL and Redis, run before every deploy.

RATIONALE AND TRADE-OFFS · say
• One distinction matters: 1,500 per second is HTTP requests, not bookings. 189,030 booking attempts produced exactly 80 bookings, because the lot has 80 spaces. Every other attempt got the correct "already taken" answer, fast. That is the real eight o'clock pattern: people keep clicking after the sell-out.

TRANSITION · say
Next, how it runs on Google Cloud, and what it costs.

────────────────────────────────────────

IF ASKED — NOT PART OF THE MAIN TALK
Q: Most requests were rejections. Is 1,500 TPS real?
A: Yes, it is the 8 PM scenario: people keep clicking after the sell-out, and every click needs a correct, fast answer. Board reads and deposits are real work; Cloud SQL ran up to 317 transactions per second.

Q: What exactly did k6 check?
A: Ten limits, all passed: started ≥ 99% (269,914 of 270,000), dropped ≤ 270 (0), failures 0, failure rate < 1% (0), and p95 < 1 s and p99 < 2 s on each of the three endpoints (D3 (slide 31)).

Q: Does the race prove first come, first served?
A: Not by itself: request logs cannot show the Redis queue order. In the logs, 41 of 80 spaces went to the first request Cloud Run received; the other winners arrived a median of 2 ms later. FCFS rests on the integration tests (B4 (slide 22)).

Q: Did any race request fail?
A: Four requests got a "busy, retry" 503 on the way and succeeded on retry, so the final outcomes had zero technical errors. 1,481 booking requests, all answered (D5 (slide 33)).

Q: Is the load generator a bottleneck?
A: No: VM CPU peak 53%, memory 17%, 0.01% TCP retransmits, 0 connection failures (D4 (slide 32)).

Q: Why min 4 in the race and min 3 in the benchmark?
A: They are separate runs on 29 Nov, each recorded with its own configuration (E1 (slide 34)). The requirement result is the benchmark at min 3.

Q: Was the race really at 20:00?
A: No, a simulated opening with the demo profile. The 20:00 rule has its own tests: ReservationWindowTest and ReservationWindowIT.

<!-- Slide number: 11 -->
5 · CLOUD OPERATIONS, SECURITY AND COST
Secure by default, scaled only when needed
Cloud Run (required) fits: one stateless service with a daily spike gets autoscaling, HTTPS and revisions, with no cluster to run.
![Cloud](Image 0)
Security
Deploy and rollback
Capacity and monitoring
![ShieldAlt](Image 1)
![Rocket](Image 2)
![ChartLine](Image 3)
Private IPs; SSL-only database
Secrets in Secret Manager
Passwords: BCrypt + KMS
Least-privilege account
One script: checks, 161 tests, deploy
Rollback: previous revision
Backward-compatible schema
DB budget: 210 of 300
Checked at every deploy
Peak: 42 connections
Metrics in every report
About $225 per month at list prices, with min 1 instance
Known gaps
No alert policies yet
Manual rollback, all traffic at once
Redis: no TLS, no replica
Scaling at 8 PM: not automated yet
Cloud SQL $138 · Memorystore $47 · Cloud Run $37 · disk $2
Min 3 all month: about +$73 (my estimate), so raise it only near 8 PM
11

### Notes:
TARGET TIME  1:40 (guidance, not a strict limit) · CAN BE SHORTENED
[If running behind] If behind: say the Cloud Run sentence, the deploy point and the one-line cost balance (about 50 seconds).

OPENING · say
Now operations: how it is secured, deployed, watched and paid for.

KEY POINTS · say
• Cloud Run was required, and it fits: one stateless service with a daily spike. It gives autoscaling, HTTPS and revisions with no cluster to run.
• Security: the database and Redis have private IPs only, the database accepts SSL only, secrets live in Secret Manager, passwords are BCrypt hashes encrypted with KMS, and one service account has only the roles it needs.
• Deployment is one script: it checks quotas, Redis and the connection budget, runs all 161 tests, builds through Cloud Build and starts a new revision. Rollback means sending traffic back to the previous revision, which works because schema changes stay backward compatible.
• Capacity: the deploy script refuses settings that could exceed 300 database connections, and every load-test report reads Cloud Monitoring.

RATIONALE AND TRADE-OFFS · say
• Cost at list prices is about 225 dollars a month with a minimum of one instance, mostly Cloud SQL. Three warm instances all month would add about 73 dollars, my estimate. So the balance: one instance normally, more only around eight o'clock. Correctness never depends on capacity; only speed does.
• Known gaps, openly: no alert policies yet, rollback is manual and traffic switches at once, and Redis has no TLS and no replica.

TRANSITION · say
Let me show you the benchmark run from Google's side, in the console.

────────────────────────────────────────

IF ASKED — NOT PART OF THE MAIN TALK
Q: Why Cloud Run, not GKE or Compute Engine?
A: Cloud Run was required, and it fits one stateless HTTP service with a daily spike: HTTPS, autoscaling, revisions and rollback without running a cluster. GKE would add a cluster to operate; on Compute Engine I would build autoscaling and rollouts myself. That is my reasoning; I did not prototype either.

Q: What can the runtime service account do?
A: parking-run-sa: Cloud SQL client, log and metric writer, access to the three secrets, and encrypt/decrypt on the one KMS key. Nothing else.

Q: How does Cloud Run reach Cloud SQL?
A: Direct VPC egress into parking-vpc, then the Cloud SQL Java Connector over TLS to the private IP. Cloud SQL accepts encrypted connections only (A2 (slide 16)).

Q: Is BCrypt plus KMS "encrypted with AES/RSA"?
A: That is my interpretation: KMS uses AES-256-GCM, with the username as additional data. It is pending your confirmation (A); only PasswordCipher and AuthService would change.

Q: Why does Redis have no TLS?
A: It is on the private network with AUTH, and the client had no TLS settings yet (decision 35). It is on the list.

Q: How safe is a deploy?
A: Tests and budget checks run first, but traffic moves at 100% at once and deploys run from my laptop. Next: --no-traffic deploys with a smoke test, and a CI pipeline.

Q: What is the live configuration right now?
A: I do not quote it on the slides: the deploy default is min 1 / max 10, the benchmark ran at min 3. The minimum changes between sessions, so I check it with gcloud run services describe before the talk (E1 (slide 34)).

Q: Why min 3 and max 10?
A: Max 10 is the regional quota for Cloud Run with Direct VPC egress; the connection budget would only bind at 15. Min 3 is what the benchmark ran with. Each extra idle instance costs about 36 dollars a month (E3 (slide 36)).

<!-- Slide number: 12 -->
LIVE DEMO 3  ·  ABOUT 1:40
Live Demo 3: GCP Infrastructure and Performance Monitoring
1
2
3
4
Cloud Run revision
Cloud Run metrics
Cloud SQL insights
VMs, Redis, secrets
2 vCPU · 2 GiB · concurrency 200 · secrets as references.
29 Nov, 14:52–14:55: ~1,500 req/s; instances 3 → 5 → 3.
Private IP only; peak 42 connections, 22% CPU.
lt-k6 and the bastion: no public way in. Private Redis; 3 secret names.
Read-only, in the GCP Console: the recorded benchmark vm-1500-180s-min3. Fallback: evidence/vm-1500-180s-min3.monitoring.txt and the rehearsal screenshots.
![LifeRing](Image 0)
12

### Notes:
TARGET TIME  1:40 for this live demo, including the actions (guidance, not a strict limit) · CAN BE SHORTENED
[If running behind] If behind: show only tabs 2 and 3 (metrics and Cloud SQL), about 1 minute.

[PREPARE BEFORE THE TALK — not spoken]
• Pre-open the GCP Console tabs in this order, signed in to the right Google account, time range 2026-11-29 14:48–15:00 (UTC+7) already set: 1 Cloud Run revisions, 2 Cloud Run metrics, 3 Cloud SQL overview, 4 Compute Engine VM instances, 5 Memorystore, 6 Secret Manager (list). URLs in demo-guide.md, Demo 3.
• Screenshots of every view from the rehearsal, open in a background window as fallback.
• Show only; change nothing; never open a secret value.

OPENING · say
This is the benchmark run from Google's side.

[SWITCH — not spoken]
Say the opening on this slide, then Alt+Tab to the demo. The slideshow stays on this slide.

DEMO SEQUENCE
1. [DO] Tab 1: Cloud Run → serving revision → Containers, then Networking.
    → [SEE] 2 vCPU, 2 GiB, concurrency 200, secrets as references; VPC egress to private ranges.
    → SAY: The settings come from the deploy script, and the secrets are references, never values.

2. [DO] Tab 2: Cloud Run → Metrics (time range set).
    → [SEE] about 1,500 req/s for 3 minutes; instances 3 → 5 → 3 (5 in 14:52–14:53).
    → SAY: It added two instances for the opening and removed them again at full load.

3. [DO] Tab 3: Cloud SQL → Overview, then System insights.
    → [SEE] no public IP; connections peak about 42 of 300; CPU about 22%.
    → SAY: The database had plenty of headroom.

4. [DO] Tab 4: Compute Engine → VM instances.
    → [SEE] parking-bastion without an external IP; lt-k6 (n2-standard-4).
    → SAY: The load generator ran here, in the same region. The only way into either VM is the IAP tunnel.

5. [DO] Optional, only if on time: Tab 5 Memorystore (Basic 1 GB, private, AUTH) and Tab 6 Secret Manager (three names only).

WHILE IT RUNS · say
• If a chart loads slowly: "Cloud Monitoring keeps these metrics for about six weeks, and the same numbers are in the report."

[EXPECTED RESULT]
Opening minute 14:52–14:53: 1,379 req/s, 5 instances, server p95 72 / p99 496 ms, Cloud SQL 42 connections. 14:53–14:54: 1,500 req/s, 3 instances, server p95 10 ms, Cloud SQL CPU 22%.

[FALLBACK — not spoken]
• Login or network fails: show the screenshots, or evidence/vm-1500-180s-min3.monitoring.txt.
• Graphs empty: wrong time range or time zone (the run is 07:52–07:55 UTC).
• lt-k6 deleted: skip it; its figures are in evidence/vm-1500-180s-min3.capacity.txt.

[BACK TO POWERPOINT]
After tab 4 (about 1:40 in), or after tab 6 if time allows: Alt+Tab to PowerPoint (still on this demo slide) and press → for slide 13.

TRANSITION · say
So the console confirms the report. To finish: what I owned and what I learned.

────────────────────────────────────────

IF ASKED — NOT PART OF THE MAIN TALK
Q: Is the live minimum still 3?
A: Probably not: after testing it goes back to 1 to save cost. The benchmark ran at min 3; the slides keep the configurations apart (E1 (slide 34)).

Q: Why show a recorded run instead of a live load test?
A: A three-minute 1,500 req/s run costs time and money and needs fresh test data; the recorded run has the full evidence and Cloud Monitoring keeps the metrics for about six weeks.

<!-- Slide number: 13 -->
5 · ENGINEERING OWNERSHIP AND CONCLUSION
What I owned, what I learned, what is next
My decisions
AI, verified
Lessons and next
![UserTie](Image 0)
![Robot](Image 1)
![Lightbulb](Image 2)
Database decides, Redis coordinates
Fail closed without Redis
Sizes measured, then enforced
Built the test tooling
Claude Code drafted code, tests, scripts
I set limits, reviewed, decided
Trusted evidence, not AI
Correctness first, then scale
Measure the measurer
Next: alerts, Redis HA + TLS, CI
Brief requirements: all met and verified  ·  (A) awaits your confirmation of the KMS reading
✓ 1,000 users · FCFS
✓ One space per vehicle
✓ No duplicate bookings
✓ Autoscaling
✓ 1,500 TPS for 3 min
✓ Private IP, SSL only
✓ Cloud Run · SQL · KMS
✓ Encrypted passwords (A)
Thank you. Questions?
Appendix index: slide 14 ▸
13

### Notes:
TARGET TIME  1:30 (guidance, not a strict limit) · CAN BE SHORTENED
[If running behind] If behind: say the decisions column and the summary line; skip the AI details (about 45 seconds).

OPENING · say
To finish: what I owned, how I used AI, and what I learned.

KEY POINTS · say
• My decisions: correctness lives in the database and Redis only coordinates; bookings fail closed rather than run uncoordinated; sizes were measured and are enforced by the deploy script; and I built the race, the audit and the load-test tooling that proves it.
• AI was a project requirement. Claude Code drafted most of the code, tests and scripts. I set the limits, reviewed every plan, decided, and ran every GCP command myself. My trust came from tests, audits and measurements, not from the AI.
• Lessons: put correctness in the database first; measure the measurer, because the load generator can be the bottleneck; and cloud limits, quotas and connections, shape the design.

RATIONALE AND TRADE-OFFS · say
• Still open: alerts, Redis with a replica and TLS, a CI pipeline with gradual rollouts, scheduled minimum instances at eight, and your decisions A to E.
• Every requirement in the brief is met and verified; the password rule waits for your confirmation.

TRANSITION · say
Thank you. I'm happy to take your questions.

[PRESENTER TIP — not spoken]
Stay on this slide during Q&A. For the appendix index, click "Appendix index" (bottom right) or type 14 and press Enter. On every appendix slide, "◂ Appendix index" brings you back; type 13 and press Enter to return here.

────────────────────────────────────────

IF ASKED — NOT PART OF THE MAIN TALK
Q: How did you validate AI output?
A: Tests, the SQL audit after every load test, Cloud Monitoring data, the load generator's capacity report, and reading the code and plans (F4 (slide 41)).

Q: Give an example of a correction.
A: No secrets in logs, the right timezone, immutable migrations, atomic registration; and the first deploy at 12 instances hit the regional quota, so I set max 10.

Q: What would you do differently?
A: Set up an in-region load generator on day one, and ask for the mentor decisions (A to E) on day one.

Q: What next with another week?
A: Memorystore Standard and Cloud SQL HA, per-user rate limiting, metrics with alerts, a CI pipeline with no-traffic deploys, and scheduled minimum instances around 20:00 (F5 (slide 42)).

<!-- Slide number: 14 -->
APPENDIX  ·  FOR QUESTIONS
Appendix index
A · Architecture and technology
B · Correctness and data consistency
C · Concurrency and performance
A1  Technology decisions   15
B1  Double booking: two clicks   19
C1  Redis coordination pipeline   24
A2  GCP architecture   16
B2  The booking transaction   20
C2  Redisson fair lock   25
A3  Reservation flow, step by step   17
B3  Idempotency: safe retries   21
C3  Semaphore and permit lifecycle   26
A4  Database schema and constraints   18
B4  FCFS guarantees and limits   22
C4  Caching and cache consistency   27
B5  Failure handling   23
C5  What I tuned, and why   28
D · Verification and performance
E · Operations, security and cost
F · Requirements and ownership
D1  Automated tests   29
E1  Configuration by source   34
F1  Requirement verification   38
D2  Benchmark method   30
E2  Security and deployment   35
F2  Pending mentor decisions   39
D3  Throughput and latency   31
E3  Scale limits and cost   36
F3  Development journey   40
D4  Benchmark minute by minute   32
E4  Cost at list prices   37
F4  AI-assisted development   41
D5  The 1,000-user race on GCP   33
F5  Lessons, limits, next steps   42
◂ Back to the conclusion
14

### Notes:
APPENDIX INDEX — for questions only, not part of the main talk

USE WHEN ASKED
Navigation: every appendix slide, by topic.

ANSWER · say
• A: architecture and technology. B: correctness and data consistency. C: concurrency and performance. D: verification and performance. E: operations, security and cost. F: requirements and ownership.

[BACK — not spoken]
Click an entry to open it. Type 13 and press Enter to return to the conclusion.

<!-- Slide number: 15 -->
APPENDIX A1  ·  ARCHITECTURE AND TECHNOLOGY
Technology decisions in detail

| Technology | Kind | Why this project needs it | Alternatives and their status |
| --- | --- | --- | --- |
| Cloud Run | Required | Autoscaling HTTPS service with revisions; no cluster to run | GKE, Compute Engine: reasoning only, not prototyped |
| Cloud SQL for PostgreSQL 17 | Required · engine selected | Unique constraints, INSERT … ON CONFLICT, CHECK; private IP, SSL only | MySQL: not evaluated |
| Cloud KMS | Required | Encrypts the BCrypt hash (AES-256-GCM, username as extra data) | Reading of "AES/RSA" pending mentor decision A |
| Java 21 + Spring Boot 4 | Selected | Declarative transactions, JWT resource server, JPA; virtual threads make waiting cheap | Other stacks: not evaluated (the brief allows any) |
| Angular, in the same container | Selected · architecture | One URL, no CORS, one deploy (decision 1) | Cloud Storage + CDN: option if the UI grows |
| Redis 7.2 (Memorystore Basic) + Redisson 4.8 | Selected | Fair lock, expiring semaphore and a shared cache across instances | Spring Data Redis: not used (decision 27) · Standard tier: not needed for correctness |
| HikariCP pool | Default · size measured | Hard limit per instance; 3 s wait, then 503 + Retry-After | Separate pools or semaphores per use: tried and removed (decision 27) |
| k6 on a Compute Engine VM | Selected · measured | Same region as Cloud Run; checks its own CPU, memory and TCP | Cloud Build runner: tried, tops out near 500 req/s |

Kinds: Required = probation brief · Selected = my choice · measured = set or replaced after a measurement. "Tried" and decision numbers are recorded in docs/decisions.md and docs/ai-log.md; "reasoning only" was not built or prototyped.
◂ Appendix index
15

### Notes:
APPENDIX A1 — for questions only, not part of the main talk

USE WHEN ASKED
Why did you choose these technologies? What alternatives did you consider?

ANSWER · say
• Required by the brief: Cloud Run, Cloud SQL and KMS. My choices: PostgreSQL as the Cloud SQL engine, Java 21 with Spring Boot, Angular in the same container, and Redis with Redisson.
• Each choice serves a need of this project: constraints and ON CONFLICT for correctness, transactions and security from Spring, virtual threads for cheap waiting, a fair lock and an expiring semaphore from Redisson.
• Alternatives, honestly: some were tried and removed (separate semaphores, the Cloud Build load generator), some are reasoning only (GKE, Compute Engine), and some were not evaluated (MySQL, other languages).

[BACK — not spoken]
Click "◂ Appendix index" (bottom right), or type 14 and press Enter. Type 13 and press Enter for the conclusion.

<!-- Slide number: 16 -->
APPENDIX A2  ·  ARCHITECTURE AND TECHNOLOGY
GCP architecture in detail
User request
Deploy
1
2
Load test
Admin
3
4
Google Cloud · asia-southeast1 (Singapore)
secrets · password encryption · logs
Secret Manager  3 secrets
Cloud Run
![Key](Image 2)
Users
![Users](Image 0)
parking-reservation · public HTTPS
2 vCPU · 2 GiB · 1–10 instances
(3–10 in the benchmark) · parking-run-sa
each instance: own memory cache
1
Cloud KMS  password key
![Lock](Image 3)
browser, any network
Direct VPC egress (private)
Logging, Monitoring
![ChartLine](Image 4)
k6 → public
HTTPS URL
Only Cloud Run accepts traffic from the internet. Database and Redis: private IPs only.
Cloud Build
builds the image
Artifact Registry
stores images
![ShieldAlt](Image 5)
2
![LaptopCode](Image 1)
My laptop
VPC parking-vpc · inbound: IAP SSH only
PowerShell scripts + gcloud: deploy, load tests, audits
Private Services Access
lt-k6 · load-test VM
3
![TachometerAlt](Image 6)
k6 · only for tests · outbound IP
Cloud SQL
Memorystore
IAP
![Database](Image 8)
![Memory](Image 9)
PostgreSQL 17 · private IP
TLS only · max 300 conn.
Redis 7.2 · private IP
AUTH · no replica
psql · redis-cli
parking-bastion · admin VM
4
![Terminal](Image 7)
no public IP · psql, audits
IAP
◂ Appendix index
16

### Notes:
APPENDIX A2 — for questions only, not part of the main talk

USE WHEN ASKED
Show me the whole GCP setup.

ANSWER · say
• Path one, a user: the browser calls Cloud Run over HTTPS. That is the only public door.
• Cloud Run reaches the data through Direct VPC egress, a private link into our network. Cloud SQL and Memorystore have private IPs only.
• Cloud Run also reads three secrets from Secret Manager, encrypts password hashes with Cloud KMS, and sends logs and metrics to Cloud Logging and Monitoring.
• Path two, deploy: Cloud Build builds the image, Artifact Registry stores it, and Cloud Run starts a new revision.
• Paths three and four go through IAP, which checks my Google login before it opens an SSH tunnel: to the load-test VM, and to an admin bastion with no public IP.

FOLLOW-UPS — IF ASKED
Q: Why not keep everything in one VPC?
A: It is one VPC, parking-vpc. Cloud SQL and Memorystore are Google-managed and attach to it through Private Services Access, a private peering to Google's network.

Q: Network or identity: which protects what?
A: The private network decides who can reach the database; the service account and IAM decide who may use a secret or the KMS key.

[BACK — not spoken]
Click "◂ Appendix index" (bottom right), or type 14 and press Enter. Type 13 and press Enter for the conclusion.

<!-- Slide number: 17 -->
APPENDIX A3  ·  ARCHITECTURE AND TECHNOLOGY
One reservation request, step by step

| # | Step | Where | Limit · answer |
| --- | --- | --- | --- |
| 1 | Booking window (no I/O) | ReservationWindow | closed → 409 RESERVATION_CLOSED |
| 2 | Unknown space id | instance memory (ids at start) | 404 SPACE_NOT_FOUND |
| 3 | Committed-booking check | Redis hash; memory if sold out | decided → answer with 0 SQL |
| 4 | Fair lock (date, space) | Redisson RFairLock | wait 10 s, lease 20 s · else 503 |
| 5 | Recheck under the lock | Redis hash | taken meanwhile → answer, release |
| 6 | Global permit (10) | RPermitExpirableSemaphore | wait 3 s, lease 15 s · else 503 |
| 7 | Claim · pay · record | PostgreSQL transaction | pool wait 3 s · else 503 |
| 8 | Release permit, cache, unlock | Redis (best effort) | cache failure never fails a booking |

No database connection is held while waiting for Redis: ReservationService.reserve() runs with propagation NEVER; the transaction is ReservationBookingService.book().
◂ Appendix index
17

### Notes:
APPENDIX A3 — for questions only, not part of the main talk

USE WHEN ASKED
What exactly happens to one request?

ANSWER · say
• Walk the rows top to bottom.
• No database connection is held while waiting for Redis: reserve() runs with propagation NEVER; the transaction is ReservationBookingService.book().
• Every wait is bounded (lock 10 s, permit 3 s, pool 3 s), so the worst case is a 503 with Retry-After, never a hang.

[BACK — not spoken]
Click "◂ Appendix index" (bottom right), or type 14 and press Enter. Type 13 and press Enter for the conclusion.

<!-- Slide number: 18 -->
APPENDIX A4  ·  ARCHITECTURE AND TECHNOLOGY
Tables and the constraints that matter
users
vehicles
wallets
UNIQUE username · password_cipher (KMS)
UNIQUE plate (normalized) · owner user_id
CHECK balance_cents ≥ 0 · UNIQUE user_id
wallet_transactions
parking_spaces
reservations
DEPOSIT / RESERVATION ledger · UNIQUE (user_id, idempotency_key)
spaces 1–80 (seeded by V2)
UNIQUE (space_id, date) · UNIQUE (vehicle_id, date)
Every table: BIGINT id + version for @Version (V4, backward compatible). Flyway V1–V4; migrations are immutable once deployed.
◂ Appendix index
18

### Notes:
APPENDIX A4 — for questions only, not part of the main talk

USE WHEN ASKED
Questions about the data model.

ANSWER · say
• The two unique constraints on reservations and the CHECK on the wallet balance make double booking and negative balances impossible.
• Flyway V1–V4; migrations are immutable once deployed; V4 added a surrogate id and a version column, backward compatible.

[BACK — not spoken]
Click "◂ Appendix index" (bottom right), or type 14 and press Enter. Type 13 and press Enter for the conclusion.

<!-- Slide number: 19 -->
APPENDIX B1  ·  CORRECTNESS AND DATA CONSISTENCY
Two clicks, one space
Three goals
A naive backend at 20:00:00
Correctness
Alice
Bob
![User](Image 0)
![User](Image 1)
![CheckCircle](Image 2)
Never double-book; charge exactly once.
Space 7 free?  → yes
Space 7 free?  → yes
→ PostgreSQL · slide 7
1. Read
Fairness
Save booking  ✓
Save booking  ✓
2. Write
![ListOl](Image 3)
First come, first served for each space.
→ Redis fair lock · slide 8
Space 7 sold twice  ✗
Capacity
![TachometerAlt](Image 4)
Stay responsive during the burst.
At 8 PM this can happen hundreds of times per second, on up to 10 servers. A lock inside one server cannot help.
→ Permits, caches, autoscaling · slide 8
◂ Appendix index
19

### Notes:
APPENDIX B1 — for questions only, not part of the main talk

USE WHEN ASKED
Why is double booking a real risk?

ANSWER · say
• Alice and Bob click space 7 at exactly eight o'clock.
• A naive backend reads first: is space 7 free? Yes, for both. Then it writes a booking for both. Space 7 is sold twice.
• At eight this can happen hundreds of times per second, on up to ten servers, so a lock inside one server does not help.
• Three goals follow: correctness (slide 7), fairness and capacity (slide 8).

[BACK — not spoken]
Click "◂ Appendix index" (bottom right), or type 14 and press Enter. Type 13 and press Enter for the conclusion.

<!-- Slide number: 20 -->
APPENDIX B2  ·  CORRECTNESS AND DATA CONSISTENCY
PostgreSQL decides who wins
Possible answers
One database transaction
201 · Reserved
Claim the space
1
INSERT … ON CONFLICT DO NOTHING
409 · Space already reserved
UNIQUE (space, date) and UNIQUE (vehicle, date): only one insert can win.
Take the money
409 · Vehicle already reserved
2
UPDATE wallets … WHERE balance_cents >= 1000
No row updated means the balance is too low.
409 · Insufficient balance
Record it
3
503 · Busy, retry (Retry-After: 1)
INSERT INTO wallet_transactions …
A ledger row records the payment.
Retry-safe
Any failure → full rollback: no booking, no charge
The same request again returns the same reservation, with no second charge.
![Undo](Image 0)
◂ Appendix index
20

### Notes:
APPENDIX B2 — for questions only, not part of the main talk

USE WHEN ASKED
How exactly does the database decide?

ANSWER · say
• Every booking is one transaction with three steps.
• One: claim the space with an insert that says "on conflict, do nothing". Two unique rules, one booking per space per day and one per car per day, mean only one insert can win.
• Two: take the money with a conditional update: minus ten dollars only if the balance is at least ten. If nothing changes, the whole transaction rolls back.
• Three: write the payment to a ledger.
• It is correct no matter how many servers run, because the database enforces it. Retries are safe: the same request again returns the same reservation, with no second charge.

FOLLOW-UPS — IF ASKED
Q: Why not SELECT … FOR UPDATE or SERIALIZABLE?
A: Both prevent double booking, but neither gives first-come order, and SERIALIZABLE turns contention into retries. Constraints plus ON CONFLICT are correct at READ COMMITTED, with no retries.

Q: Why ON CONFLICT instead of catching the error?
A: A unique violation aborts the whole PostgreSQL transaction. ON CONFLICT keeps it usable for the "is this my own retry?" lookup.

[BACK — not spoken]
Click "◂ Appendix index" (bottom right), or type 14 and press Enter. Type 13 and press Enter for the conclusion.

<!-- Slide number: 21 -->
APPENDIX B3  ·  CORRECTNESS AND DATA CONSISTENCY
Safe retries and double clicks
Reservations: natural key
Deposits: Idempotency-Key header
![Parking](Image 0)
![Wallet](Image 1)
Key = vehicle + date (+ space); no idempotency table
INSERT … ON CONFLICT DO NOTHING, then look up the conflict
Same vehicle, same space, same user → 201 with the original reservation, no charge
Otherwise → 409 VEHICLE_ALREADY_RESERVED or SPACE_ALREADY_RESERVED
Client sends a UUID; Angular keeps it until the deposit succeeds
UNIQUE (user_id, idempotency_key) in the ledger (V3)
Repeated key → current balance, no second credit
Same key, different amount → 422; missing key → 400
Why not an idempotency-key table for reservations? The natural key already identifies a retry (decision 14). Deposits have no natural key, so their key is required, not optional (decision 17).
◂ Appendix index
21

### Notes:
APPENDIX B3 — for questions only, not part of the main talk

USE WHEN ASKED
What happens on a retry or a double click?

ANSWER · say
• Reservations: vehicle + date is a natural key; an identical retry returns the original reservation with 201 and no charge.
• Deposits: the client sends a UUID Idempotency-Key; UNIQUE (user_id, idempotency_key) in the ledger; the same key with a different amount → 422.
• Benchmark: 111 HTTP 201 answers for 80 reservations; the extra ones were safe repeats, with no extra charge in the audit.

[BACK — not spoken]
Click "◂ Appendix index" (bottom right), or type 14 and press Enter. Type 13 and press Enter for the conclusion.

<!-- Slide number: 22 -->
APPENDIX B4  ·  CORRECTNESS AND DATA CONSISTENCY
First come, first served: what is guaranteed
Guaranteed
Not guaranteed
PostgreSQL, any number of instances: at most one booking per (space, date) and per (vehicle, date)
A claim that fails (balance, error) rolls back and frees the space
No charge without a booking; never two charges
Redis fair lock: FIFO per space, in the order Redis receives the lock requests; if the holder cannot pay, the next in line gets the space
Order before the lock request reaches Redis: network, load balancer, cold starts
The 20:00 gate: each instance uses its own NTP-synced clock
A global order across different spaces (permits are not fair across spaces)
Order after a wait timeout (503), Redis data loss or an expired lease
Evidence: 4 integration tests passed on 29 Nov: FIFO across instances for one space; waiters served in arrival order until one can pay; the next in line gets the space when the holder cannot pay; waiters behind a booking are answered without a transaction. The GCP race, D5 (slide 33), is consistent with this; request logs alone cannot show the Redis queue order.
◂ Appendix index
22

### Notes:
APPENDIX B4 — for questions only, not part of the main talk

USE WHEN ASKED
Is it really first come, first served?

ANSWER · say
• PostgreSQL guarantees no double booking under all conditions.
• The Redis fair lock adds FIFO per space, in the order Redis receives the lock requests, across instances.
• Four integration tests passed on 29 Nov: FIFO across instances; waiters served in arrival order until one can pay; the next in line gets the space when the holder cannot pay; waiters behind a booking are answered without a transaction.
• Not guaranteed: any order before Redis (network, load balancer, cold starts, each instance's clock at 20:00), and a global order across different spaces.

FOLLOW-UPS — IF ASKED
Q: What did the GCP race show?
A: 41 of 80 spaces went to the first request Cloud Run received; the other winners were received a median of 2 ms later. An observation, not a verdict: request logs cannot show the Redis queue order.

[BACK — not spoken]
Click "◂ Appendix index" (bottom right), or type 14 and press Enter. Type 13 and press Enter for the conclusion.

<!-- Slide number: 23 -->
APPENDIX B5  ·  CORRECTNESS AND DATA CONSISTENCY
When things go wrong

| Situation | Behaviour | Why it stays correct |
| --- | --- | --- |
| Redis unreachable | Bookings 503; deposits, login and board keep working | No uncoordinated booking writes |
| Redis loses its data | Semaphore re-created; up to 2× the budget briefly | PostgreSQL still decides |
| Lease expires under a slow holder | Next request proceeds | PostgreSQL serializes both |
| Connection pool exhausted | 503 + Retry-After: 1 within 3 s | Retries are idempotent |
| Instance dies while queued | Its space waits ≤ ~30 s (lease + wait) | Queue entry expires |
| Redis reply lost (client timeout) | Same thread retries and resumes its queue entry | Counted by a metric; tested |

Source: docs/architecture.md (Reservation coordination) and the M3 integration tests (RedisUnavailableIT, ConcurrencyControlIT, PoolExhaustionIT).
◂ Appendix index
23

### Notes:
APPENDIX B5 — for questions only, not part of the main talk

USE WHEN ASKED
What if Redis or the database fails?

ANSWER · say
• Every failure either answers 503 (safe to retry, because requests are idempotent) or briefly loosens coordination, never correctness: PostgreSQL still decides.
• The availability risk: Memorystore Basic has no replica, so bookings pause until it is back.
• Fixes: Memorystore Standard tier, or a database-only fallback (still correct, but not FIFO).

[BACK — not spoken]
Click "◂ Appendix index" (bottom right), or type 14 and press Enter. Type 13 and press Enter for the conclusion.

<!-- Slide number: 24 -->
APPENDIX C1  ·  CONCURRENCY AND PERFORMANCE
Redis keeps it fair and calm
1
2
3
4
5
Time window
Confirmed cache
Queue per space
10 permits
PostgreSQL
Before 20:00 → closed. No I/O.
Taken? Answered from Redis, or from instance memory once sold out.
A "fair lock": first in, first out, shared by all servers. Wait ≤ 10 s.
Like 10 cashier desks: at most 10 bookings at once. Wait ≤ 3 s.
Decides the winner: constraints + one transaction.
Picture it
If Redis fails (the trade-off)
![Parking](Image 0)
![ExclamationTriangle](Image 1)
Bookings answer 503 "try again" and never skip the queue; deposits and the board keep working. Our Redis has no replica, so an outage would pause all bookings.
Every space has its own queue at the gate, and the whole car park has only 10 cashier desks.
◂ Appendix index
24

### Notes:
APPENDIX C1 — for questions only, not part of the main talk

USE WHEN ASKED
Walk me through the Redis coordination.

ANSWER · say
• Picture the car park: every space has its own queue at the gate, and the whole car park has only ten cashier desks.
• First, the time window, checked with no I/O.
• Second, a cache of confirmed bookings: once a space is taken, later requests get their answer without a transaction.
• Third, the queue per space: a fair lock, first in, first out, shared by all servers.
• Fourth, ten permits: at most ten booking transactions at once, however many servers run. Then the database decides.
• The trade-off: if Redis is down, bookings answer 503, "try again". They never skip the queue. Our Redis has no replica, so an outage would pause bookings.

[BACK — not spoken]
Click "◂ Appendix index" (bottom right), or type 14 and press Enter. Type 13 and press Enter for the conclusion.

<!-- Slide number: 25 -->
APPENDIX C2  ·  CONCURRENCY AND PERFORMANCE
The fair lock per space
Redis fair lock  ·  parking:lock:{date}:{space}
Instance A
Holder: 1 permit
PostgreSQL decides
1 · B
2 · A
3 · C
4 · A
Instance B
first in, first out, across all instances
Instance C

| Topic | Behaviour (SpaceLocks, Redisson RFairLock) |
| --- | --- |
| Order | FIFO in the order Redis receives the lock requests, from every instance |
| Wait | ≤ 10 s, then 503 "busy, retry". One space drains ~3 ms per waiter; a 3 s wait gave 53% 503s in a local test (decision 30) |
| Lease | 20 s, explicit (no watchdog); an unlock after the lease expired is logged and counted, the booking still stands |
| Unlock | Redisson Lua script: deletes the lock only for its owner (library behaviour) |
| Crash | A request whose instance crashes while queued blocks its space for at most lease + wait |
| Lost reply | Ambiguous Redis error: the same thread retries once; a double hold is dropped |

Tests: ConcurrencyControlIT (FIFO across instances, 300 waiters on one space, bounded waits, crashed waiter) and ReservationCoordinationIT (the next in line gets the space when the holder cannot pay).
◂ Appendix index
25

### Notes:
APPENDIX C2 — for questions only, not part of the main talk

USE WHEN ASKED
How does the fair lock work, and what if something fails?

ANSWER · say
• One Redisson fair lock per space and date. Requests from every instance join one queue and are served first in, first out, in the order Redis receives them.
• Waits are bounded at 10 seconds, then the answer is 503 "busy, retry". I measured why: one space drains about 3 ms per waiter, and a 3-second wait gave 53% "busy" answers in a local test.
• The lease is explicit, 20 seconds, with no watchdog. Unlock runs as a Redisson Lua script that deletes the lock only for its owner.
• A crashed instance blocks its space for at most the lease plus the wait. If Redis gives an ambiguous error, the same thread retries once and a double hold is dropped.

[BACK — not spoken]
Click "◂ Appendix index" (bottom right), or type 14 and press Enter. Type 13 and press Enter for the conclusion.

<!-- Slide number: 26 -->
APPENDIX C3  ·  CONCURRENCY AND PERFORMANCE
The permit lifecycle
1
Create
2
Acquire
3
Hold
4
Release
At startup: trySetPermits(10). The name contains the size, so all instances share one budget
Wait ≤ 3 s, while holding the space lock
Lease 15 s: one booking transaction
In finally; a failed release is counted, never thrown
When something goes wrong
Wait times out
Instance crashes
Redis loses its data
Re-create the semaphore (in case Redis lost it), one try with 0 wait, else 503 "busy, retry"
Its permit expires with the 15 s lease: a crash cannot leak permits
Re-created on the next wait; briefly up to 2× the budget; old releases are ignored, so the count never inflates
Why a global budget: booking transactions stay at 10 whatever the instance count. Each instance's pool (10) must be at least the permits, because one instance can hold all 10 (decision 32).
Tests: ConcurrencyControlIT (the budget is global across instances; bounded waits; an expired lease admits the next holder; a re-created semaphore never inflates). Source: DbPermits.java; decisions 27, 30, 32.
◂ Appendix index
26

### Notes:
APPENDIX C3 — for questions only, not part of the main talk

USE WHEN ASKED
How do the permits work? What if an instance crashes?

ANSWER · say
• One global semaphore of 10 permits limits booking transactions, whatever the instance count. Its name contains the size, so every instance uses the same budget.
• A request takes a permit while holding its space lock, waits at most 3 seconds, and holds it for one transaction with a 15-second lease. It releases it in a finally block.
• A crashed instance cannot leak a permit: the lease expires. If Redis loses its data, the semaphore is re-created; for a moment up to twice the budget can run, but old releases are ignored, so the count never inflates.
• Each instance's pool of 10 must be at least the permits, because one instance can hold all ten.

[BACK — not spoken]
Click "◂ Appendix index" (bottom right), or type 14 and press Enter. Type 13 and press Enter for the conclusion.

<!-- Slide number: 27 -->
APPENDIX C4  ·  CONCURRENCY AND PERFORMANCE
Three places an answer can come from
Instance memory
Redis hash
PostgreSQL
1
2
3
each instance, no network call
shared by all instances
source of truth, decides bookings

| Kept | Where | Filled | Why it cannot be wrong |
| --- | --- | --- | --- |
| Space ids 1–80 | memory, each instance | at startup | spaces change only with a migration and a restart |
| Vehicle owner and plate (up to 100,000) | memory, each instance | newest at startup, others on first use | a vehicle never changes owner or plate |
| Sold-out day: all 80 bookings | memory, each instance | when one database read shows every space taken | UNIQUE (space, date): no booking can be added |
| Committed bookings per date | Redis hash, shared | after each commit; board reload every 60 s | only committed facts; a missing entry proves nothing |
| Board while Redis is down | memory, each instance, 1 s | from PostgreSQL | at most 1 query per second per instance |

After a date sells out, a booking request is answered from the instance's memory: no Redis call, no SQL (one owner lookup per unseen vehicle per instance). Instances can know different amounts, never different facts. Source: ReservationStateCache.java.
◂ Appendix index
27

### Notes:
APPENDIX C4 — for questions only, not part of the main talk

USE WHEN ASKED
What is cached, and can two instances disagree?

ANSWER · say
• Three levels: each instance's own memory, the shared Redis hash, and PostgreSQL.
• Memory holds only facts that never change: space ids, vehicle owners and plates, and a sold-out day's 80 bookings.
• A missing entry means "unknown", never "free". Instances can know different amounts, never different facts.
• Weak spot: a manual database delete needs a Redis flush and an instance restart (README runbook).

[BACK — not spoken]
Click "◂ Appendix index" (bottom right), or type 14 and press Enter. Type 13 and press Enter for the conclusion.

<!-- Slide number: 28 -->
APPENDIX C5  ·  CONCURRENCY AND PERFORMANCE
What I tuned, and why
1
Phase 1
1 vCPU, max 2 instances, db-g1-small (50 connections), pool 5
2
Hidden cap
A service-level max of 3 limited the revision → max set at both levels (decision 34)
3
Lock wait
3 s gave 53% 503s locally → 10 s (one space drains ~3 ms per waiter)
4
Redisson retries
1 retry left lock waiters asleep during bursts → 3
5
Semaphores
Separate deposit and read semaphores tried, then removed: Hikari limits them
6
Quota
First M3 deploy at max 12 hit the regional quota → max 10
7
Load tests
A 20 s connect phase opens the connections before the measured window; min instances 8 → 4 → 3
8
Load generator
Cloud Build's default 2 vCPU machine tops out near 500 req/s → a VM n2-standard-4, 4,000 virtual users
◂ Appendix index
28

### Notes:
APPENDIX C5 — for questions only, not part of the main talk

USE WHEN ASKED
What did you tune, and why?

ANSWER · say
• Each change came from a measurement or an incident: the hidden instance cap (decision 34), the regional quota (max 10), the lock wait (3 s gave 53% 503s locally → 10 s), Redisson retries (1 → 3), the extra semaphores (removed), the connect phase, and the load generator (Cloud Build tops out near 500 req/s → a VM).

[BACK — not spoken]
Click "◂ Appendix index" (bottom right), or type 14 and press Enter. Type 13 and press Enter for the conclusion.

<!-- Slide number: 29 -->
APPENDIX D1  ·  VERIFICATION AND PERFORMANCE
161 automated tests, 0 failures
Unit · 80
Integration · 81
![Flask](Image 0)
![Docker](Image 1)
JUnit 5 + Mockito, Clock.fixed; no Docker or network
Testcontainers PostgreSQL 17 + Redis 7.2, real HTTP
Every reservation outcome, including replay
Answers from the cache, rule by rule
Window edges: 20:00 and midnight, timezone
503 mapping; architecture rules (ArchitectureTest)
150-user race; 100 users on one space over HTTP
FIFO across instances and next-in-line handoff; permit budget; 300 waiters
Redis down, pool exhaustion, expired leases, crashed waiter
Money and booking audit after every test
Recorded runs: unit tests 2026-11-28, integration tests 2026-11-29, 0 failures (backend/build/test-results). The deploy script runs both suites before every deploy.
◂ Appendix index
29

### Notes:
APPENDIX D1 — for questions only, not part of the main talk

USE WHEN ASKED
How do you know it works?

ANSWER · say
• 80 unit tests without Docker; 81 integration tests with real PostgreSQL 17 and Redis 7.2 in Testcontainers.
• A money and booking audit runs after every integration test.
• The deploy script runs both suites before every deploy.
• Recorded runs: unit tests on 28 Nov, integration tests on 29 Nov; re-run on 30 Nov on the presented develop branch with the same counts; zero failures.

[BACK — not spoken]
Click "◂ Appendix index" (bottom right), or type 14 and press Enter. Type 13 and press Enter for the conclusion.

<!-- Slide number: 30 -->
APPENDIX D2  ·  VERIFICATION AND PERFORMANCE
How the GCP load tests work
1
2
3
4
5
Seed
Connect
Measure
Audit
Observe
5,000 users registered through the public API: car + $100 each
20 s: k6 on VM lt-k6 opens its connections (not measured)
1,500 req/s for 180 s: 70% reserve, 20% board, 10% deposit
SQL: double bookings, duplicates, charges, balances vs ledger
Cloud Monitoring per minute + load-generator CPU, memory, TCP

| Threshold (per run) | Value |
| --- | --- |
| Iterations started | ≥ 99% of scheduled |
| Dropped iterations | ≤ 0.1% (270 of 270,000) |
| Failed requests | < 1% and no unexpected failure |
| Latency per endpoint (k6, network included) | p95 < 1 s · p99 < 2 s |
| Race (1,000 users) | 80 winners · 920 clean rejections · 0 errors |

Load generator
k6 on VM lt-k6 (n2-standard-4, same region as Cloud Run), driven over IAP SSH; 4,000 virtual users. Its CPU, memory and TCP are checked after each run (bar: below 70%). Benchmark: CPU peak 53%, memory 17%, 0.01% packets resent.
 
Business rejections (409 space or vehicle taken) are expected answers, not failures. 503 and 429 count as failures.
◂ Appendix index
30

### Notes:
APPENDIX D2 — for questions only, not part of the main talk

USE WHEN ASKED
How do the GCP load tests work?

ANSWER · say
• Seed 5,000 users through the public API; a 20-second connect phase (not measured); 1,500 req/s for 180 s; SQL audit; Cloud Monitoring per minute.
• k6 on VM lt-k6 in the same region, 4,000 virtual users; its CPU, memory and TCP are checked after every run.
• Business rejections (409) are expected answers; 503 and 429 count as failures.
• The race has functional pass/fail checks: all 1,000 take part, exactly 80 win, 920 get "lot full", no technical errors.

[BACK — not spoken]
Click "◂ Appendix index" (bottom right), or type 14 and press Enter. Type 13 and press Enter for the conclusion.

<!-- Slide number: 31 -->
APPENDIX D3  ·  VERIFICATION AND PERFORMANCE
1,500 TPS: throughput and latency

### Chart: Throughput, 5-s samples, k6 on a VM in GCP: avg 1,499.4 req/s = 99.96%

| Category | Completed requests/s | Target 1,500/s |
| --- | --- | --- |
| 5 | 1336.0 | 1500.0 |
| 10 | 1647.6 | 1500.0 |
| 15 | 1521.6 | 1500.0 |
| 20 | 1508.8 | 1500.0 |
| 25 | 1506.8 | 1500.0 |
| 30 | 1500.2 | 1500.0 |
| 35 | 1515.4 | 1500.0 |
| 40 | 1529.6 | 1500.0 |
| 45 | 1515.4 | 1500.0 |
| 50 | 1499.6 | 1500.0 |
| 55 | 1215.6 | 1500.0 |
| 60 | 1529.8 | 1500.0 |
| 65 | 1529.8 | 1500.0 |
| 70 | 1515.4 | 1500.0 |
| 75 | 1529.8 | 1500.0 |
| 80 | 1514.8 | 1500.0 |
| 85 | 1544.6 | 1500.0 |
| 90 | 1515.6 | 1500.0 |
| 95 | 1515.0 | 1500.0 |
| 100 | 1545.0 | 1500.0 |
| 105 | 1515.4 | 1500.0 |
| 110 | 1244.6 | 1500.0 |
| 115 | 1545.0 | 1500.0 |
| 120 | 1515.0 | 1500.0 |
| 125 | 1558.8 | 1500.0 |
| 130 | 1530.4 | 1500.0 |
| 135 | 1545.8 | 1500.0 |
| 140 | 1544.8 | 1500.0 |
| 145 | 1529.2 | 1500.0 |
| 150 | 1261.0 | 1500.0 |
| 155 | 1544.8 | 1500.0 |
| 160 | 1529.8 | 1500.0 |
| 165 | 1545.0 | 1500.0 |
| 170 | 1560.4 | 1500.0 |
| 175 | 1544.6 | 1500.0 |
| 180 | 1259.8 | 1500.0 |

requests/s for 180 s · 99.96% of the 1,500 target
1,499.4
VERIFIED
k6 thresholds passed (exit 0)
10 / 10
PASSED
dropped iterations · unanswered requests · HTTP 503
0 · 0 · 0
PASSED
Latency per endpoint (k6, network included)
Cloud Run instances · database peak 42 connections, 22% CPU
3→5→3

| Endpoint | p95 (limit < 1 s) | p99 (limit < 2 s) | Result |
| --- | --- | --- | --- |
| Reservation | 25 ms | 1,225 ms | PASSED |
| Spaces | 21 ms | 1,129 ms | PASSED |
| Deposit | 46 ms | 1,320 ms | PASSED |

DEMONSTRATED
double bookings, wrong charges or balance errors (audit)
0
Workload: 70% bookings, 20% board reads, 10% deposits. Cloud Run 2 vCPU / 2 GiB, concurrency 200, min 3 / max 10, pool 10, permits 10. k6 on VM lt-k6 (n2-standard-4, same region), 4,000 virtual users; 29 Nov, 14:52–14:55 (UTC+7). p95 = 95 of 100 requests were faster.
PASSED
Spaces sell out in seconds: 189,030 booking requests, 80 bookings.
◂ Appendix index
31

### Notes:
APPENDIX D3 — for questions only, not part of the main talk

USE WHEN ASKED
Show me the benchmark in detail: throughput and latency per endpoint.

ANSWER · say
• The mix is 70 percent bookings, 20 percent board reads and 10 percent deposits. k6 ran on a VM in the same region, so we measure the service, not my network.
• 1,499.4 requests per second, 99.96 percent of the target, for the full three minutes. Every k6 threshold passed, exit code zero: no dropped iterations, no unanswered requests, no 503.
• Bookings: p95 25 milliseconds, p99 1.2 seconds. Board reads: 21 milliseconds and 1.1 seconds. Deposits: 46 milliseconds and 1.3 seconds. All under the one- and two-second limits.
• 189,030 booking requests made exactly 80 bookings, because the lot sells out within seconds. The rest were correct "already taken" answers.

FOLLOW-UPS — IF ASKED
Q: What are the dips in the chart?
A: 5-second sampling: the neighbouring samples are slightly above 1,500, k6 started 269,914 of 270,000 iterations and dropped none. The spike at 10 s is the opening answers completing together.

[BACK — not spoken]
Click "◂ Appendix index" (bottom right), or type 14 and press Enter. Type 13 and press Enter for the conclusion.

<!-- Slide number: 32 -->
APPENDIX D4  ·  VERIFICATION AND PERFORMANCE
The benchmark, minute by minute

| Minute (UTC+7) | Stage | Instances | Req/s | Server p95 / p99 | CPU p99 | Requests per instance (p99, limit 200) | Cloud SQL CPU | Cloud SQL connections |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 14:51-14:52 | connect | 3 | 53 | 10 / 88 ms | 3% | 4 | 7% | 32 |
| 14:52-14:53 | opening + steady | 5 | 1,379 | 72 / 496 ms | 63% | 125 | 16% | 42 |
| 14:53-14:54 | steady | 3 | 1,500 | 10 / 11 ms | 51% | 46 | 22% | 32 |
| 14:54-14:55 | steady | 3 | 1,492 | 10 / 10 ms | 42% | 28 | 20% | 32 |
| 14:55-14:56 | end of window | 3 | 148 | 10 / 10 ms | 31% | 16 | 13% | 32 |

Autoscaling
Database headroom
Load generator
![Server](Image 0)
![Database](Image 1)
![TachometerAlt](Image 2)
Opening minute: 3 → 5 instances (CPU p99 63%, 125 of 200 requests per instance). Then 3 instances carried 1,500 req/s at a server p95 of 10 ms.
Cloud SQL peak 22% CPU, 42 of 300 connections, 317 transactions/s. Redis: 0 rejected connections.
VM lt-k6: CPU peak 53%, memory 17%, 0.01% packets resent, 0 connection failures: not the bottleneck.
Cloud Monitoring 1-minute points of revision parking-reservation-00024-7qs (CPU and concurrency: p99 across instances). Cloud Run aims at about 60% of CPU and of the concurrency limit; 1-minute data cannot show its exact trigger. Source: evidence/vm-1500-180s-min3.monitoring.txt and capacity.txt.
◂ Appendix index
32

### Notes:
APPENDIX D4 — for questions only, not part of the main talk

USE WHEN ASKED
"Show me the autoscaling" or "Can the database handle it?"

ANSWER · say
• Three instances before the window. In the opening minute CPU p99 reached 63% and 125 of 200 requests per instance, and Cloud Run added two; then three instances carried 1,500 req/s at a server p95 of 10 ms.
• Cloud SQL peak 22% CPU, 42 of 300 connections, 317 transactions/s; booking transactions are capped at 10 by the permits.
• The load generator stayed far below its limits: CPU 53%, memory 17%, 0.01% retransmits.
• Chart dips on D3 (slide 31) (to about 1,220–1,260 per second): 5-second sampling. k6 started 269,914 of 270,000 iterations (99.97%, threshold 99%) and dropped none. The 10-second spike (about 1,650 per second) is the opening answers completing together.

[BACK — not spoken]
Click "◂ Appendix index" (bottom right), or type 14 and press Enter. Type 13 and press Enter for the conclusion.

<!-- Slide number: 33 -->
APPENDIX D5  ·  VERIFICATION AND PERFORMANCE
The 1,000-user race on GCP: passed
Functional result
First come, first served
Data consistency
![FlagCheckered](Image 0)
![ListOl](Image 1)
![ClipboardCheck](Image 2)
1,000 racers, all ready before the race moment
80 won · 920 rejected cleanly (lot full)
0 technical errors in the final outcomes
Board: 80/80 reserved, 80 distinct plate suffixes
4 integration tests passed (29 Nov)
FIFO per space, across instances
Next in line gets the space if the holder cannot pay
Waiters behind a booking: answered without a transaction
Money and booking audit: 0 violations
13 race checks passed: winners charged $10 once, losers never
Board = PostgreSQL for all 80 spaces
0 Redis entries contradict PostgreSQL
PASS
PASS
PASS
30 ms
all 1,000 first clicks sent
5.4 s
until the last racer had a final answer
1.1 s
median time for a winner to know
1,481
booking requests, every one answered
race-1000-vm: k6 on VM lt-k6 in the same region, 29 Nov 08:54 (UTC+7); Cloud Run min 4 / max 10. A simulated opening: the 20:00 rule itself is covered by ReservationWindowTest and ReservationWindowIT. Source: evidence/race-1000-vm.report.txt.
◂ Appendix index
33

### Notes:
APPENDIX D5 — for questions only, not part of the main talk

USE WHEN ASKED
Show me the race on GCP in detail.

ANSWER · say
• A thousand racers were ready before the race moment and sent their first clicks within 30 milliseconds.
• 80 won, 920 got a clean "lot full" answer, and there were no technical errors in the final outcomes.
• The board shows 80 of 80 spaces with 80 different plate suffixes, matching the database.
• The audit found zero violations: winners paid ten dollars once, losers never.
• First come, first served per space is proven by the four integration tests in the middle column. The race shows correctness at scale.

FOLLOW-UPS — IF ASKED
Q: Did any request fail?
A: Four requests got a "busy, retry" 503 on the way and succeeded on retry, so the final outcomes had zero technical errors. 1,481 booking requests, all answered.

Q: How long did it take?
A: The last racer had a final answer after 5.4 seconds; a winner knew in a median of 1.1 seconds. Cloud Run ran at min 4 / max 10.

[BACK — not spoken]
Click "◂ Appendix index" (bottom right), or type 14 and press Enter. Type 13 and press Enter for the conclusion.

<!-- Slide number: 34 -->
APPENDIX E1  ·  OPERATIONS, SECURITY AND COST
Configuration: code, deploy, benchmark

| Setting | Code default | Deploy default | Benchmark, 29 Nov | Race, 29 Nov |
| --- | --- | --- | --- | --- |
| Cloud Run CPU · memory · concurrency | – | 2 vCPU · 2 GiB · 200 | same | same |
| Min / max instances | – | 1 / 10 | 3 / 10 | 4 / 10 |
| Connection pool per instance | 10 | 10 | same | same |
| Reservation permits (global) | 4 | 10 | 10 | 10 |
| Lock wait · lease | 10 s · 20 s | same | same | same |
| Permit wait · lease · pool wait | 3 s · 15 s · 3 s | same | same | same |
| Java virtual threads | on | same | same | same |
| Cloud SQL | – | db-custom-2-7680 · 300 conn. · zonal | same | same |
| Memorystore | – | Basic 1 GB · Redis 7.2 · AUTH | same | same |
| Revision | – | new one per deploy | 00024-7qs | 00023-lhl |

Code default: backend/src/main/resources/application.yaml. Deploy default: infra/gcp/deploy-cloud-run.ps1 (sets pool and permits to 10). Benchmark: evidence/vm-1500-180s-min3.env.txt; race: evidence/race-1000-vm.env.txt. Settings the deploy script does not set are application.yaml defaults, unchanged since the runs. The live service is not shown here: its minimum changes between sessions, so check it with "gcloud run services describe" before quoting it.
◂ Appendix index
34

### Notes:
APPENDIX E1 — for questions only, not part of the main talk

USE WHEN ASKED
Which configuration is current, and which did the tests use?

ANSWER · say
• Four sources, kept apart: the code default in application.yaml, the deploy default in the deploy script, and the two recorded runs on 29 Nov.
• The deploy script sets the pool and the permits to 10; the code default for permits is 4, for local runs.
• The only differences between the runs and the deploy default are the minimum instances: 3 in the benchmark, 4 in the race, 1 by default.
• The live service is not on the slide: its minimum changes between sessions. I check it with gcloud run services describe before quoting it.

[BACK — not spoken]
Click "◂ Appendix index" (bottom right), or type 14 and press Enter. Type 13 and press Enter for the conclusion.

<!-- Slide number: 35 -->
APPENDIX E2  ·  OPERATIONS, SECURITY AND COST
Security and one-command deployment
Security layers
One deploy script
Private networking
1
Check quotas, Redis and the connection budget
![NetworkWired](Image 0)
Private IPs only; database TLS-only; Redis AUTH, no TLS yet.
2
Run 80 unit + 81 integration tests
Secrets outside the code
![Key](Image 1)
Secret Manager values, read when each instance starts.
3
gcloud run deploy --source (Cloud Build)
Passwords: BCrypt + Cloud KMS
![Lock](Image 2)
The BCrypt hash is encrypted with a KMS key.
4
New version starts; schema migrates (Flyway)
Stateless JWT, 12 hours
![UserShield](Image 3)
Logins stay off the 8 PM hot path.
5
After the script (manual): smoke test
Least privilege
![ShieldAlt](Image 4)
6
Rollback (manual): move traffic back
One runtime service account; no secrets in logs.
◂ Appendix index
35

### Notes:
APPENDIX E2 — for questions only, not part of the main talk

USE WHEN ASKED
How is it secured and deployed?

ANSWER · say
• The data stores are private, and the secrets are never in the code. They live in Secret Manager, and each instance reads them when it starts.
• Passwords are hashed with BCrypt, and the hash is encrypted with a Cloud KMS key.
• Login tokens last twelve hours, so the eight o'clock rush never touches the login path.
• Deployment is one script: it checks the quotas, Redis and the connection budget, runs all 80 unit and 81 integration tests, then deploys from source through Cloud Build. The schema migrates when the new version starts.
• The smoke test and a rollback are manual steps after the script.

[BACK — not spoken]
Click "◂ Appendix index" (bottom right), or type 14 and press Enter. Type 13 and press Enter for the conclusion.

<!-- Slide number: 36 -->
APPENDIX E3  ·  OPERATIONS, SECURITY AND COST
What limits scale, and what it costs
Cloud Run autoscaling
Connection budget
Cost (list prices)
![Server](Image 0)
![Database](Image 1)
![MoneyBillWave](Image 2)
2 vCPU · 2 GiB per instance
Up to 200 requests at once each
max 10 (quota: 20 vCPU); min 3 in the benchmark
CPU billed only while serving
10 instances × 10 connections
100
Cloud SQL 2 vCPU
~$138
× 2 while two revisions overlap
200
Memorystore 1 GB
~$47
+ 10 for admin tools
210
Cloud Run, min 1
~$37
Per month, min 1
~$225
One load-test hour: ~$2–3
app 200 · admin 10 · free 90 (of 300)
3→5→3
At min 3, as in the benchmark: ~$298/month (my estimate). So min 1, and raise it only around 20:00.
Benchmark peak: 42 connections, 22% CPU
instances in the 1,500 req/s benchmark. Scale-up minute: CPU p99 63%, 125 of 200 requests per instance
Today the quota (max 10) binds first; the budget would bind at 15 instances. The deploy script checks it.
Excl. VMs (load-test VM ~$0.24/h), logs, registry.
Source: docs/m3-gcp-setup.md
◂ Appendix index
36

### Notes:
APPENDIX E3 — for questions only, not part of the main talk

USE WHEN ASKED
What limits scale, and what does it cost?

ANSWER · say
• Cloud Run adds instances based on CPU and on the requests each instance is handling. It aims at about sixty percent of each.
• In the benchmark the minimum was three. In the opening minute, CPU reached 63 percent and 125 of the 200 requests per instance, so Cloud Run added two. Then it went back to three at full load.
• Two limits: the regional quota of ten instances, and the database connection budget, 210 of the 300 connections. The deploy script refuses more.
• Cost: about 225 dollars a month at a minimum of one instance. At three, about 298 by my estimate, so three only around eight o'clock.

FOLLOW-UPS — IF ASKED
Q: What happens to the database when Cloud Run scales?
A: Each instance has a pool of 10, so the budget is 10 instances × 10 × 2 + 10 = 210 ≤ 300. Booking transactions stay capped at 10 by the permits, whatever the instance count.

Q: What are the Cloud Run billing options?
A: Request-based billing, which we use: CPU only while serving. Instance-based billing: CPU always on, costs more. Minimum instances are billed even when idle, at a lower rate.

[BACK — not spoken]
Click "◂ Appendix index" (bottom right), or type 14 and press Enter. Type 13 and press Enter for the conclusion.

<!-- Slide number: 37 -->
APPENDIX E4  ·  OPERATIONS, SECURITY AND COST
Cost at list prices (asia-southeast1)

| Resource | Phase 1 | M3 (today) | Change |
| --- | --- | --- | --- |
| Cloud SQL | db-g1-small ~$36/mo | 2 vCPU / 7.5 GB ~$138/mo | +$102/mo |
| Cloud SQL disk 10 GB + backup | ~$2.40/mo | unchanged + ~$0.01 | – |
| Memorystore Basic 1 GB | – | ~$47/mo (cannot pause) | +$47/mo |
| Cloud Run, min 1 idle | ~$18/mo | ~$37/mo | +$18/mo |
| Total standing | ~$57/mo | ~$225/mo |  |
| Cloud Run during a load test | – | ~$0.27/h per busy instance (8 ≈ $2.14/h) | per test hour |
| Extra idle instances at min 3 (benchmark) | – | ≈ 2 × $0.050/h × 730 h ≈ $73/mo | my estimate |

Source: docs/m3-gcp-setup.md (list prices, November 2026); not the billing report. Excludes the bastion VM, the load-test VM (~$0.24/h while running), logs and Artifact Registry. The $150/month budget alert (if configured) is below the standing cost.
◂ Appendix index
37

### Notes:
APPENDIX E4 — for questions only, not part of the main talk

USE WHEN ASKED
Questions about cost.

ANSWER · say
• List prices for asia-southeast1, November 2026, from docs/m3-gcp-setup.md; not the billing report.
• Cloud SQL dominates the standing cost; Memorystore cannot be paused, only deleted.
• The min-3 figure is my own estimate: 2 extra idle instances × ~$0.050/h × 730 h ≈ $73 a month.
• The load-test VM costs about 24 cents an hour while running, about 175 dollars a month if left on.

[BACK — not spoken]
Click "◂ Appendix index" (bottom right), or type 14 and press Enter. Type 13 and press Enter for the conclusion.

<!-- Slide number: 38 -->
APPENDIX F1  ·  REQUIREMENTS AND OWNERSHIP
Requirement verification

| # | Business requirement | Status |
| --- | --- | --- |
| R1 | 80 spaces, numbered 1–80 | Verified |
| R2 | Each space costs $10 per day | Verified |
| R3 | Pay at once; too little balance fails | Verified |
| R4 | No space booked twice on a day | Verified |
| R5 | One space per vehicle per day | Verified |
| R6 | First come, first served, by the backend | Verified · limits |
| R7 | Opens 20:00 for the next day | Verified · B |
| R8 | Board: 80 spaces, last 3 plate characters | Verified |
| R9 | Deposits by text input, no withdrawal | Verified |
| R10 | Register license plates | Verified |
| R11 | 1,000 users competing at 20:00 | Verified |

| # | Architecture and non-functional | Status |
| --- | --- | --- |
| N1 | Database-level protection against double booking | Verified |
| N2 | Redis distributed locking (owner-checked unlock) | Verified |
| N3 | Idempotent retries | Verified |
| N4 | Autoscaling for the 20:00 spike | Verified |
| N5 | Database capacity when scaling out | Verified |
| N6 | 1,500 TPS for 180 seconds | Verified |
| N7 | Passwords encrypted (AES/RSA) | Verified · A |
| N8 | Secure deployment | Verified · gap |
| N9 | One-command deploy with a test gate | Verified |
| N10 | Architecture docs and AI usage log | Verified |

limits = within the documented FCFS limits (B4) · A, B = implemented with a default, awaiting the mentor's reading (F2) · gap = Redis has AUTH but no TLS. Evidence for every row: docs/presentation/requirement-verification.md.
◂ Appendix index
38

### Notes:
APPENDIX F1 — for questions only, not part of the main talk

USE WHEN ASKED
Which requirements are met? Show me the full list.

ANSWER · say
• Twenty-one requirements: eleven business, ten architecture and non-functional. All verified.
• Three carry a qualifier: first come, first served is verified within its documented limits; the time window (B) and the password rule (A) are implemented with a default and wait for your reading.
• One known infrastructure gap: Redis has AUTH but no TLS.
• The evidence for every row is in requirement-verification.md.

[BACK — not spoken]
Click "◂ Appendix index" (bottom right), or type 14 and press Enter. Type 13 and press Enter for the conclusion.

<!-- Slide number: 39 -->
APPENDIX F2  ·  REQUIREMENTS AND OWNERSHIP
Decisions waiting for mentor confirmation

|  | Question | Current behaviour | If the answer differs |
| --- | --- | --- | --- |
| A | Is BCrypt + Cloud KMS encryption of the hash "passwords encrypted with AES/RSA"? | stored = KMS.encrypt(BCrypt(pw), aad = "parking-user:" + username) | Change PasswordCipher / AuthService only |
| B | Booking window and timezone | 20:00 Asia/Ho_Chi_Minh, for tomorrow, until midnight | RESERVATION_OPEN_TIME, RESERVATION_TIMEZONE |
| C | Strict arrival order or database competition? | Resolved by M3: FIFO per space (Redis fair lock) | – |
| D | One user, several cars, same day? | Allowed: the limit is per vehicle | Add UNIQUE (user_id, date) in a new migration |
| E | Cancellation and refunds? | Not supported | New feature |

Source: docs/decisions.md, "Pending mentor confirmation".
◂ Appendix index
39

### Notes:
APPENDIX F2 — for questions only, not part of the main talk

USE WHEN ASKED
Which requirements are still open?

ANSWER · say
• Each pending decision is implemented with a default and isolated, so a different answer is a small change.
• A: the KMS password rule. B: timezone and window. D: several cars per user. E: cancellation, which is a feature, not a toggle (the cache relies on bookings never being cancelled).
• C, the meaning of first come, first served, is resolved by the Redis fair lock.

[BACK — not spoken]
Click "◂ Appendix index" (bottom right), or type 14 and press Enter. Type 13 and press Enter for the conclusion.

<!-- Slide number: 40 -->
APPENDIX F3  ·  REQUIREMENTS AND OWNERSHIP
Correctness first, then scale
25 NOV
26 NOV
26 NOV
26 NOV
27–29 NOV
M1 · Foundation
M2 · Features
Hardening
M3 · Redis
M3 on GCP
Scaffold, Docker image, GCP setup, first deploy
Auth + KMS, cars, wallet, booking, UI; rules in PostgreSQL
Safe retries, clear "busy, retry" answers, layered JPA refactor
Queue per space, global permits, cache; local load tests
Memorystore, bigger Cloud SQL; k6 on a VM in GCP: race and benchmark passed

### Chart: Automated tests at each step (all passing)

| Category | Unit | Integration |
| --- | --- | --- |
| M2 | 45.0 | 9.0 |
| Hardening: fixes | 55.0 | 29.0 |
| Hardening: refactor | 62.0 | 53.0 |
| M3 Redis | 78.0 | 74.0 |
| Today | 80.0 | 81.0 |

Infrastructure evolution
Phase 1 · 26 Nov
1 vCPU, max 2 instances; Cloud SQL shared core (50 connections)
M3 · 27 Nov
2 vCPU, max 10; Cloud SQL 2 vCPU (300 connections); + Memorystore
◂ Appendix index
40

### Notes:
APPENDIX F3 — for questions only, not part of the main talk

USE WHEN ASKED
How did the project develop over the two weeks?

ANSWER · say
• Day one was the foundation: scaffold, Docker image, GCP setup and a first deploy.
• Day two, all features, with the business rules in PostgreSQL from the start.
• Then hardening: safe retries, clear "busy, try again" answers, and a layered refactor.
• Only then Redis coordination, and finally milestone three on Google Cloud, tested from a VM in the same region.
• Tests grew with every step, from 54 to 161, all passing. Correctness first, then scale.

FOLLOW-UPS — IF ASKED
Q: Why did the infrastructure change?
A: Phase 1 had 1 vCPU, max 2 instances and a shared-core database with 50 connections. For 1,500 requests per second I moved to 2 vCPU, max 10, a 2-vCPU Cloud SQL with 300 connections, and added Memorystore.

[BACK — not spoken]
Click "◂ Appendix index" (bottom right), or type 14 and press Enter. Type 13 and press Enter for the conclusion.

<!-- Slide number: 41 -->
APPENDIX F4  ·  REQUIREMENTS AND OWNERSHIP
AI wrote drafts; I made the decisions
What Claude Code did
What I did
![Robot](Image 0)
![UserTie](Image 1)
Plans, test strategy, code reviews
Backend, Angular UI and 161 tests
GCP, deploy and load-test scripts (laptop and VM)
Documentation and decision records
Set limits: no key export, only the health endpoint public, no data reset without approval
Reviewed each plan, often in 2–3 revisions
Asked for fixes: no secrets in logs, timezone, immutable migrations, atomic registration
Ran every GCP command myself
Decisions I made along the way
First deploy at max 12 hit the regional quota: lowered to 10
IAP bastion for SQL and Redis access, not the Cloud SQL Data API
A check that the tests really ran before each deploy
Load generator on a VM next to the service, not on my laptop
![Cloud](Image 2)
![Terminal](Image 3)
![Flask](Image 4)
![TachometerAlt](Image 5)
Record: docs/ai-log.md
◂ Appendix index
41

### Notes:
APPENDIX F4 — for questions only, not part of the main talk

USE WHEN ASKED
How exactly did you use AI?

ANSWER · say
• AI wrote most first drafts: plans, code, 161 tests, infrastructure and load-test scripts, and documentation.
• My job was to decide and to verify. I set the limits: no key export, only the health endpoint public, no data reset without my approval.
• I reviewed every plan, often over two or three revisions, asked for fixes, and ran every GCP command myself.
• My decisions included max ten instances after the quota error, an IAP bastion, a check that the tests really ran before each deploy, and the load generator next to the service.

[BACK — not spoken]
Click "◂ Appendix index" (bottom right), or type 14 and press Enter. Type 13 and press Enter for the conclusion.

<!-- Slide number: 42 -->
APPENDIX F5  ·  REQUIREMENTS AND OWNERSHIP
Lessons, limits and next steps
What I learned
Still open, by priority
Put correctness in the database; use Redis only to coordinate.
1
No high availability: zonal database, Redis without replica
1
No per-user rate limiting
Measure the measurer: check the load generator in every run.
2
2
App metrics (lock and permit waits) not yet in Cloud Monitoring; no alert policies
3
Scaling out is not instant: running instances carry the first seconds.
3
Deploys from my laptop: no CI pipeline, all traffic switches at once
4
Cloud limits shape the design: quotas, an instance limit, connections.
4
Mentor decisions pending: timezone, several cars per user, cancellation, KMS password rule
5
AI makes me fast; evidence makes me right.
5
Cost: min 1 outside 20:00; delete the load-test VM after testing
6
◂ Appendix index
42

### Notes:
APPENDIX F5 — for questions only, not part of the main talk

USE WHEN ASKED
What did you learn, and what is still open?

ANSWER · say
• One: correctness belongs in the database; Redis only coordinates.
• Two: measure the measurer. Every report also checks the load generator.
• Three: scaling out is not instant, so running instances carry the first seconds.
• Four: cloud limits shape the design: quotas, an instance limit, connections.
• Five: AI makes me fast; evidence makes me right.
• Still open: high availability, rate limiting, app metrics and alerts in Cloud Monitoring, a CI pipeline, and the mentor decisions. And for cost, a minimum of one outside eight o'clock.

[BACK — not spoken]
Click "◂ Appendix index" (bottom right), or type 14 and press Enter. Type 13 and press Enter for the conclusion.

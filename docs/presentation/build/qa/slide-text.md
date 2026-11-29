<!-- Slide number: 1 -->
Parking Space Reservation System
Fair first-come, first-served booking at 8 PM on Google Cloud
80 spaces  ·  1,000 drivers  ·  20:00
Probation project review  ·  Henry Tran  ·  November 2026

### Notes:
TARGET TIME  0:20 (guidance, not a strict limit)

OPENING · say
Good morning, everyone, and thank you for coming.

KEY POINTS · say
• My probation project is a parking reservation system on Google Cloud.
• I'll show the app, the design, the test results and what I learned.
• About twenty-three minutes, with three live demos, then questions.

TRANSITION · say
Let's start with the problem.

<!-- Slide number: 2 -->
01 · THE PROBLEM
1,000 drivers, 80 spaces, one moment
80
1,000
20:00
parking spaces · $10 per day
users compete when booking opens
booking opens daily for tomorrow
The backend must guarantee
![Ban](Image 0)
![Car](Image 1)
![Wallet](Image 2)
![ListOl](Image 3)
No double booking
One space per vehicle
Pay exactly once
First come, first served
A space is sold at most once per day, even during the burst.
Each vehicle holds at most one space per day.
$10 is taken at booking. Too little balance means no booking.
The backend decides the order, not the browser.
2

### Notes:
TARGET TIME  1:00 (guidance, not a strict limit)

OPENING · say
A car park has 80 spaces, and each one costs ten dollars a day.

KEY POINTS · say
• Every evening at eight, booking opens for tomorrow, and about a thousand people try to get one of the 80 spaces at the same moment.
• Quiet all day, then extremely busy for a few seconds.
• The rules: a space is sold once per day, one space per car per day, ten dollars is taken at once, and too little balance means no booking.
• First come, first served, decided by the backend, not the browser.
• A board shows all 80 spaces with the last three characters of each plate, and users can top up their balance.

EMPHASIZE · say
• The rules are easy. The hard part is keeping them true during the eight o'clock burst.

TRANSITION · say
Before the details, here is the big picture of the application.

────────────────────────────────────────

IF ASKED — NOT PART OF THE MAIN TALK
Q: Why must the backend decide the order?
A: Only the server sees every request. The browser can be slow or out of date, and a client can't be trusted.

Q: Can one user book several spaces?
A: Yes, with different cars: the limit is per vehicle. It is pending mentor decision D (backup "Decisions waiting for mentor confirmation").

<!-- Slide number: 3 -->
02 · ARCHITECTURE
One container, one source of truth
Cloud Run container · Java 21
PostgreSQL
![Database](Image 1)
Angular static files
served by Spring Boot
Source of truth: constraints decide every booking
Browser
HTTPS
![Desktop](Image 0)
Spring Boot REST API
business rules · login tokens
Angular app
Redis
![Stream](Image 2)
Memory cache (each instance)
space ids · car owners · sold-out day
Helper only: coordinates the servers (slide 8)
Why one container?
Why the database decides
Why Redis only coordinates
One URL, no CORS setup, one deploy command.
Constraints stay correct with any number of instances.
If Redis fails, bookings pause with 503. They never go wrong.
3

### Notes:
TARGET TIME  0:55 (guidance, not a strict limit)

OPENING · say
Here's the big picture, and it's deliberately simple.

KEY POINTS · say
• The Angular front end and the Spring Boot API are in one container: one URL, no cross-origin setup, one deploy.
• PostgreSQL is the source of truth. Its rules decide every booking.
• Redis is only a helper that coordinates the servers. Slide 8 shows how.
• Each instance also keeps a small memory cache of facts that never change.

EMPHASIZE · say
• If Redis fails, bookings pause with "try again". They never become wrong. Correctness lives in the database.

TRANSITION · say
Let me show you the app working, so you know what we're talking about.

────────────────────────────────────────

IF ASKED — NOT PART OF THE MAIN TALK
Q: What is in the memory cache?
A: The space ids, who owns each car, and a sold-out day's 80 bookings: facts that never change, so the cache can't be wrong (backup "Three places an answer can come from").

Q: Why not separate frontend and backend services?
A: One container is simpler at this size. If the frontend grew, I would serve it from Cloud Storage with a CDN.

<!-- Slide number: 4 -->
LIVE DEMO 1  ·  ABOUT 3 MINUTES
Reserve a parking space
1
2
3
4
Register and log in
Add a car, deposit $15
Reserve a green space
Try to break the rules
A new account. The board shows all 80 spaces for tomorrow.
The plate is normalized and must be unique.
$10 is taken at once. The space shows the last 3 plate characters.
A space just taken, same car twice, too little money: rejected, no charge.
If the live site is unreachable: run the same demo on the local app (demo-guide.md, Demo 1 fallback).
![LifeRing](Image 0)
4

### Notes:
TARGET TIME  3:15 including the demo actions (guidance, not a strict limit)

[PREPARE BEFORE THE TALK — not spoken]
• Live service in demo mode (profiles gcp,demo): check with the read-only command in demo-checklist.md.
• Pre-open Window A (normal browser): the live URL https://parking-reservation-866340516434.asia-southeast1.run.app, logged out.
• Pre-open Window B (private window): logged in as demo2 (password: README, "Demo instructions"), board loaded; demo2 holds no booking for tomorrow.
• Both windows side by side on the projector display. Two fresh plates on a card, e.g. 51G-1203.01 and 51G-1203.02.
• Local fallback ready if the network is doubtful (demo-guide.md, Demo 1 fallback).

OPENING · say
This is the live system on Cloud Run, in demo mode: the booking window is open all day. Every other rule is the same, and no client can change the time check.

DEMO SEQUENCE
1. [DO] Window A: Register a new user, e.g. probation-1203 (this logs you in).
    → [SEE] balance $0.00, 80 green spaces for tomorrow.
    → SAY: Here's the board: 80 spaces for tomorrow.

2. [DO] Add plate 1, typed as 51g-1203.01.
    → [SEE] shown as 51G120301.
    → SAY: Plates are normalized and must be unique.

3. [DO] Deposit 15.
    → [SEE] balance $15.00.
    → SAY: A retried deposit never credits twice.

4. [DO] Click space 7, confirm.
    → [SEE] "$10.00 deducted", balance $5.00, space 7 blue with the plate suffix.
    → SAY: The money is taken in the same transaction as the booking.

5. [DO] Window B, within 15 seconds: click space 7, confirm.
    → [SEE] "This parking space is already reserved for that date."
    → SAY: The browser can be out of date. The backend decides.

6. [DO] Window A: same car on another free space.
    → [SEE] "This vehicle already has a reservation for that date." Balance still $5.00.
    → SAY: One space per car per day.

7. [DO] Window A: add plate 2, select it, click a free space.
    → [SEE] "Insufficient balance. A reservation costs $10." The space stays green.
    → SAY: A failed booking costs nothing: the transaction rolls back.

[FALLBACK — not spoken]
• Step 5 says "vehicle already has a reservation": demo2 already booked tomorrow. Say "that's the per-car rule" and move on.
• Missed the 15-second refresh: space 7 is already grey in Window B, which shows the board updates. Move on.
• "Reservations open at 20:00": the service is not in demo mode. Switch to the local fallback; never redeploy during the talk.
• Site unreachable or very slow: local fallback (docker compose up -d; bootRun; npm start; http://localhost:4200).
• Any problem: give it 30 seconds, then use the fallback. Do not debug live.

[BACK TO POWERPOINT]
After step 7 (about 3 minutes in): Alt+Tab to PowerPoint; the slideshow continues on slide 5.

TRANSITION · say
That's the happy path and the rules. How did I build it? Here is the journey.

────────────────────────────────────────

IF ASKED — NOT PART OF THE MAIN TALK
Q: If the demo opens at midnight, how is the 8 PM rule enforced?
A: Demo mode only sets the opening time to 00:00 through a configuration profile. The same code checks the window, and there is no API to change it. Unit and integration tests cover the real 20:00 rule.

<!-- Slide number: 5 -->
03 · DEVELOPMENT JOURNEY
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
5

### Notes:
TARGET TIME  0:40 (guidance, not a strict limit) · CAN BE SHORTENED
[If running behind] If behind: say only the opening and the last two points (about 20 seconds).

OPENING · say
How did I get here? The order of the work matters.

KEY POINTS · say
• Day one was the foundation: scaffold, Docker image, GCP setup and a first deploy.
• Day two, all features, with the business rules in PostgreSQL from the start.
• Then hardening: safe retries, clear "busy, try again" answers, and a layered refactor.
• Only then Redis coordination, and finally milestone three on Google Cloud, tested from a VM in the same region.

EMPHASIZE · say
• Tests grew with every step, from 54 to 161, all passing. Correctness first, then scale.

TRANSITION · say
Now the core technical problem.

────────────────────────────────────────

IF ASKED — NOT PART OF THE MAIN TALK
Q: Why did the infrastructure change?
A: Phase 1 had 1 vCPU, max 2 instances and a shared-core database with 50 connections. For 1,500 requests per second I moved to 2 vCPU, max 10, a 2-vCPU Cloud SQL with 300 connections, and added Memorystore.

<!-- Slide number: 6 -->
04 · THE CORE CHALLENGE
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
→ Layer 1 · PostgreSQL
1. Read
Fairness
Save booking  ✓
Save booking  ✓
2. Write
![ListOl](Image 3)
First come, first served for each space.
→ Layer 2 · Redis
Space 7 sold twice  ✗
Capacity
![TachometerAlt](Image 4)
Stay responsive during the burst.
At 8 PM this can happen hundreds of times per second, on up to 10 servers. A lock inside one server cannot help.
→ Layer 2 + autoscaling
6

### Notes:
TARGET TIME  0:45 (guidance, not a strict limit) · PRIORITY: keep complete

OPENING · say
Here's the core problem, with a simple example.

KEY POINTS · say
• Alice and Bob click space 7 at exactly eight o'clock.
• A naive backend reads first: is space 7 free? Yes, for both. Then it writes a booking for both. Space 7 is sold twice.
• At eight this can happen hundreds of times per second, on up to ten servers, so a lock inside one server does not help.

EMPHASIZE · say
• Three goals: correctness, fairness and capacity. The next two slides show the two layers that deliver them.

TRANSITION · say
Layer one is the database.

<!-- Slide number: 7 -->
04 · CONCURRENCY
Layer 1: PostgreSQL decides who wins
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
7

### Notes:
TARGET TIME  1:05 (guidance, not a strict limit) · PRIORITY: keep complete

OPENING · say
Layer one is PostgreSQL, and it handles correctness.

KEY POINTS · say
• Every booking is one transaction with three steps.
• One: claim the space with an insert that says "on conflict, do nothing". Two unique rules, one booking per space per day and one per car per day, mean only one insert can win.
• Two: take the money with a conditional update: minus ten dollars only if the balance is at least ten. If nothing changes, the whole transaction rolls back.
• Three: write the payment to a ledger.

EMPHASIZE · say
• It is correct no matter how many servers run, because the database enforces it.
• Retries are safe: the same request again returns the same reservation, with no second charge.

TRANSITION · say
So why do we need Redis at all?

────────────────────────────────────────

IF ASKED — NOT PART OF THE MAIN TALK
Q: Why not SELECT … FOR UPDATE or SERIALIZABLE?
A: Both prevent double booking, but neither gives first-come order, and SERIALIZABLE turns contention into retries. Constraints plus ON CONFLICT are correct at READ COMMITTED, with no retries.

Q: Why ON CONFLICT instead of catching the error?
A: A unique violation aborts the whole PostgreSQL transaction. ON CONFLICT keeps it usable for the "is this my own retry?" lookup.

<!-- Slide number: 8 -->
04 · CONCURRENCY
Layer 2: Redis keeps it fair and calm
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
Layer 1 decides the winner.
Picture it
If Redis fails (the trade-off)
![Parking](Image 0)
![ExclamationTriangle](Image 1)
Bookings answer 503 "try again" and never skip the queue; deposits and the board keep working. Our Redis has no replica, so an outage would pause all bookings.
Every space has its own queue at the gate, and the whole car park has only 10 cashier desks.
8

### Notes:
TARGET TIME  1:20 (guidance, not a strict limit) · PRIORITY: keep complete

OPENING · say
If the database already guarantees correctness, why Redis? For fairness, and to protect the database.

KEY POINTS · say
• Picture the car park: every space has its own queue at the gate, and the whole car park has only ten cashier desks.
• Step by step. First, the time window, checked with no I/O.
• Second, a cache of confirmed bookings: once a space is taken, later requests get their answer without a transaction.
• Third, the queue per space: a fair lock, first in, first out, shared by all servers.
• Fourth, ten permits: at most ten booking transactions at once, however many servers run. Then the database decides.

EMPHASIZE · say
• The trade-off: if Redis is down, bookings answer 503, "try again". They never skip the queue. Our Redis has no replica, so an outage would pause bookings.

TRANSITION · say
That is the design. Does it hold when a thousand people click at once? Let me show you live.

────────────────────────────────────────

IF ASKED — NOT PART OF THE MAIN TALK
Q: Is it really first come, first served?
A: Per space, yes: in the order Redis receives the lock requests, across instances, proven by four integration tests. No order before the request reaches Redis, and no global order across spaces (backup "First come, first served: what is guaranteed").

Q: What if Redis goes down at eight?
A: Bookings fail closed with 503 and Retry-After; deposits, login and the board keep working. The fix is Memorystore Standard tier with failover (backup "When things go wrong").

Q: Why ten permits?
A: From the local load tests; the pool of 10 per instance must be at least the permits, because one instance may hold all of them. The 1,500 req/s benchmark ran with these settings.

<!-- Slide number: 9 -->
LIVE DEMO 2  ·  ABOUT 2.5 MINUTES
The 8 PM race: 1,000 users on my laptop
1
2
3
4
Fresh app and database
1,000 virtual drivers
Everyone clicks at once
Check the result
Same code as on GCP; booking window open for the demo.
Each registers, deposits $10 and adds a car (k6).
Random spaces; a loser retries a free one, up to 5 times.
Exactly 80 winners. Audit SQL: 0 violations.
Rehearsed 28 Nov with 10 permits, as on GCP: 80 won · 0 unexpected · p95 1.40 s · audit 0 violations. Fallback: recorded output.
![LifeRing](Image 0)
9

### Notes:
TARGET TIME  2:30 including the demo actions (guidance, not a strict limit)

[PREPARE BEFORE THE TALK — not spoken]
• 10 minutes before: stop any app on port 8080. Pull images beforehand: postgres:17-alpine, redis:7.2-alpine, grafana/k6:1.3.0.
• Terminal 1: start the throwaway PostgreSQL (port 25432) and Redis (port 26379), commands in demo-guide.md, Demo 2.
• Terminal 2: bootRun with the three environment variables (10 permits as on GCP); wait for "Started ParkingReservationApplication".
• Pre-open Terminal 3 at the repo root on the projector, large font, race command typed and NOT sent; audit commands ready in the history.
• Recorded output open in a background tab as fallback: evidence/demo2-rehearsal-k6.txt and demo2-rehearsal-audit.txt.

OPENING · say
This runs on my laptop, with the same code as on Google Cloud and a fresh, throwaway database.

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
After the audit result (about 2 minutes in): Alt+Tab to PowerPoint; the slideshow continues on slide 10.

TRANSITION · say
That was my laptop. The same race also ran on Google Cloud.

────────────────────────────────────────

IF ASKED — NOT PART OF THE MAIN TALK
Q: Is the laptop race the same code as on GCP?
A: Yes, the same application; only PostgreSQL and Redis are local containers, with 10 permits as on GCP.

<!-- Slide number: 10 -->
05 · RACE ON GOOGLE CLOUD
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
10

### Notes:
TARGET TIME  0:50 (guidance, not a strict limit) · PRIORITY: keep complete

OPENING · say
The same thousand-user race also ran on Google Cloud, from a VM in the same region.

KEY POINTS · say
• It passed every check. A thousand racers were ready before the race moment and sent their first clicks within 30 milliseconds.
• 80 won, 920 got a clean "lot full" answer, and there were no technical errors in the final outcomes.
• The board shows 80 of 80 spaces with 80 different plate suffixes, matching the database.
• The audit found zero violations: winners paid ten dollars once, losers never.

EMPHASIZE · say
• First come, first served per space is proven by the four integration tests in the middle column. The race shows correctness at scale.

TRANSITION · say
Now let's look at where all this runs: Google Cloud.

────────────────────────────────────────

IF ASKED — NOT PART OF THE MAIN TALK
Q: Did any request fail?
A: Four requests got a "busy, retry" 503 on the way and succeeded on retry, so the final outcomes had zero technical errors. 1,481 booking requests, all answered.

Q: Does the race prove first come, first served?
A: Not by itself: request logs cannot show the Redis queue order. In the logs, 41 of 80 spaces went to the first request Cloud Run received; the other winners arrived a median of 2 ms later. FCFS rests on the integration tests.

Q: How long did it take?
A: The last racer had a final answer after 5.4 seconds; a winner knew in a median of 1.1 seconds. Cloud Run ran at min 4 / max 10.

Q: Was it really at 20:00?
A: No, a simulated opening with the demo profile. The 20:00 rule has its own tests: ReservationWindowTest and ReservationWindowIT.

<!-- Slide number: 11 -->
06 · GOOGLE CLOUD
Everything on Google Cloud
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
11

### Notes:
TARGET TIME  1:20 (guidance, not a strict limit)

OPENING · say
Here is everything on Google Cloud, in the Singapore region. Follow the four numbered paths.

KEY POINTS · say
• Path one, a user: the browser calls Cloud Run over HTTPS. That is the only public door.
• Cloud Run reaches the data through Direct VPC egress, a private link into our network. Cloud SQL and Memorystore have private IPs only.
• Cloud Run also reads three secrets from Secret Manager, encrypts password hashes with Cloud KMS, and sends logs and metrics to Cloud Logging and Monitoring.
• Path two, deploy: Cloud Build builds the image, Artifact Registry stores it, and Cloud Run starts a new revision.
• Paths three and four go through IAP, which checks my Google login before it opens an SSH tunnel: to the load-test VM, and to an admin bastion with no public IP.

EMPHASIZE · say
• The network and identity are separate things: the private network decides who can reach the database; the service account and IAM decide who may use a secret or the KMS key.

TRANSITION · say
Next: how it's secured and deployed.

────────────────────────────────────────

IF ASKED — NOT PART OF THE MAIN TALK
Q: Why Cloud Run, not GKE?
A: One stateless HTTP service with a daily spike. Cloud Run gives HTTPS, autoscaling, revisions and rollback without running a cluster.

Q: How does Cloud Run reach Cloud SQL?
A: Direct VPC egress into parking-vpc, then the Cloud SQL Java Connector over TLS to the private IP. Cloud SQL accepts encrypted connections only.

Q: Why not keep everything in one VPC?
A: It is one VPC, parking-vpc. Cloud SQL and Memorystore are Google-managed and attach to it through Private Services Access, a private peering to Google's network.

Q: What can the runtime service account do?
A: parking-run-sa: Cloud SQL client, log and metric writer, access to the three secrets, and encrypt/decrypt on the one KMS key. Nothing else.

<!-- Slide number: 12 -->
06 · GOOGLE CLOUD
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
12

### Notes:
TARGET TIME  0:55 (guidance, not a strict limit) · CAN BE SHORTENED
[If running behind] If behind: say only the opening, the secrets point and the deploy point (about 30 seconds).

OPENING · say
Two things about security and deployment.

KEY POINTS · say
• The data stores are private, and the secrets are never in the code. They live in Secret Manager, and each instance reads them when it starts.
• Passwords are hashed with BCrypt, and the hash is encrypted with a Cloud KMS key.
• Login tokens last twelve hours, so the eight o'clock rush never touches the login path.
• Deployment is one script: it checks the quotas, Redis and the connection budget, runs all 80 unit and 81 integration tests, then deploys from source through Cloud Build. The schema migrates when the new version starts.

EMPHASIZE · say
• The smoke test and a rollback are manual steps after the script.

TRANSITION · say
Now, how far does it scale, and what does it cost?

────────────────────────────────────────

IF ASKED — NOT PART OF THE MAIN TALK
Q: Is BCrypt plus KMS "encrypted with AES/RSA"?
A: That is my interpretation: KMS uses AES-256-GCM, with the username as additional data. It is pending your confirmation (A); only PasswordCipher and AuthService would change.

Q: Why does Redis have no TLS?
A: It is on the private network with AUTH, and the client had no TLS settings yet (decision 35). It is on the list.

Q: How safe is a deploy?
A: Tests and budget checks run first, but traffic moves at 100% at once and deploys run from my laptop. Next: --no-traffic deploys with a smoke test, and a CI pipeline.

<!-- Slide number: 13 -->
07 · AUTOSCALING · CAPACITY · COST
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
13

### Notes:
TARGET TIME  1:15 (guidance, not a strict limit) · PRIORITY: keep complete

OPENING · say
Scaling, capacity and cost.

KEY POINTS · say
• Cloud Run adds instances based on CPU and on the requests each instance is handling. It aims at about sixty percent of each.
• In the benchmark the minimum was three. In the opening minute, CPU reached 63 percent and 125 of the 200 requests per instance, so Cloud Run added two. Then it went back to three at full load.
• Two limits: the regional quota of ten instances, and the database connection budget, 210 of the 300 connections. The deploy script refuses more.
• In the benchmark the database peaked at 42 connections and 22 percent CPU.
• Cost: about 225 dollars a month at a minimum of one instance. At three, about 298 by my estimate, so three only around eight o'clock.

EMPHASIZE · say
• A new instance needs time to start, so the running ones carry the first seconds. That is what the minimum is for.

TRANSITION · say
So, does it handle 1,500 requests per second? Here are the results.

────────────────────────────────────────

IF ASKED — NOT PART OF THE MAIN TALK
Q: Why min 3 and max 10?
A: Max 10 is the regional quota for Cloud Run with Direct VPC egress; the connection budget would only bind at 15. Min 3 is what the benchmark ran with. Each extra idle instance costs about 36 dollars a month.

Q: What happens to the database when Cloud Run scales?
A: Each instance has a pool of 10, so the budget is 10 instances × 10 × 2 + 10 = 210 ≤ 300. Booking transactions stay capped at 10 by the permits, whatever the instance count.

Q: How do you know the database can handle it?
A: Benchmark peak 22% CPU, 42 of 300 connections, 317 transactions per second; the permits cap booking transactions; the deploy script checks the budget (backup "The benchmark, minute by minute").

Q: What are the Cloud Run billing options?
A: Request-based billing, which we use: CPU only while serving. Instance-based billing: CPU always on, costs more. Minimum instances are billed even when idle, at a lower rate.

<!-- Slide number: 14 -->
08 · RESULTS
1,500 TPS for 180 seconds — Verified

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
14

### Notes:
TARGET TIME  1:15 (guidance, not a strict limit) · PRIORITY: keep complete

OPENING · say
These are the results of the stress test: 1,500 requests per second for 180 seconds.

KEY POINTS · say
• The mix is 70 percent bookings, 20 percent board reads and 10 percent deposits. k6 ran on a VM in the same region, so we measure the service, not my network.
• The requirement is verified: 1,499.4 requests per second, 99.96 percent of the target, for the full three minutes.
• Every k6 threshold passed, exit code zero: no dropped iterations, no unanswered requests, no 503.
• Bookings: p95 25 milliseconds, p99 1.2 seconds, under the one- and two-second limits. Board reads and deposits are similar.
• Cloud Run went from three to five and back to three; the database peaked at 42 connections and 22 percent CPU; the audit found zero errors.

EMPHASIZE · say
• 189,030 booking requests made exactly 80 bookings, because the lot sells out within seconds. The rest were correct "already taken" answers.

TRANSITION · say
Let me show you this run from Google's side, in the console.

────────────────────────────────────────

IF ASKED — NOT PART OF THE MAIN TALK
Q: Most requests were rejections. Is 1,500 TPS real?
A: Yes, it is the 8 PM scenario: people keep clicking after the sell-out, and every click needs a correct, fast answer. Board reads and deposits are real work; Cloud SQL ran up to 317 transactions per second.

Q: What exactly did k6 check?
A: Ten limits, all passed: started ≥ 99% (269,914 of 270,000), dropped ≤ 270 (0), failures 0, failure rate < 1% (0), and p95 < 1 s and p99 < 2 s on each of the three endpoints.

Q: What are the dips in the chart?
A: 5-second sampling: the neighbouring samples are slightly above 1,500, k6 started 269,914 of 270,000 iterations and dropped none. The spike at 10 s is the opening answers completing together.

Q: Is the load generator a bottleneck?
A: No: VM CPU peak 53%, memory 17%, 0.01% TCP retransmits, 0 connection failures.

<!-- Slide number: 15 -->
LIVE DEMO 3  ·  ABOUT 2 MINUTES
GCP Console: the benchmark run
1
2
3
4
Cloud Run revision
Cloud Run metrics
Cloud SQL insights
VMs, Redis, secrets
2 vCPU · 2 GiB · concurrency 200 · max 10 · secrets as references.
29 Nov, 14:52–14:55: instances 3 → 5 → 3 at 1,500 req/s.
Private IP only; peak 42 connections and 22% CPU.
lt-k6 and the bastion: no public way in. Private Redis; 3 secret names.
Fallback: the per-minute monitoring table in evidence/vm-1500-180s-min3.monitoring.txt.
![LifeRing](Image 0)
15

### Notes:
TARGET TIME  1:45 including the demo actions (guidance, not a strict limit)

[PREPARE BEFORE THE TALK — not spoken]
• Pre-open the GCP Console tabs in this order, signed in to the right Google account, time range 2026-11-29 14:48–15:00 (UTC+7) already set: 1 Cloud Run revisions, 2 Cloud Run metrics, 3 Cloud SQL overview, 4 Compute Engine VM instances, 5 Memorystore, 6 Secret Manager (list). URLs in demo-guide.md, Demo 3.
• Screenshots of every view from the rehearsal, open in a background window as fallback.
• Show only; change nothing; never open a secret value.

OPENING · say
Let me show you the benchmark run from Google's side.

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
After tab 4 (about 1:45 in), or after tab 6 if time allows: Alt+Tab to PowerPoint; the slideshow continues on slide 16.

TRANSITION · say
So the console confirms the report. Finally: how AI fit into this work.

────────────────────────────────────────

IF ASKED — NOT PART OF THE MAIN TALK
Q: Is the live minimum still 3?
A: Probably not: after testing it goes back to 1 to save cost. The benchmark ran at min 3.

<!-- Slide number: 16 -->
09 · AI-ASSISTED DEVELOPMENT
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
16

### Notes:
TARGET TIME  0:55 (guidance, not a strict limit) · CAN BE SHORTENED
[If running behind] If behind: say only the opening, the "decide and verify" point and the emphasis (about 30 seconds).

OPENING · say
Using AI was a project requirement, and I used Claude Code a lot.

KEY POINTS · say
• AI wrote most first drafts: plans, code, 161 tests, infrastructure and load-test scripts, and documentation.
• My job was to decide and to verify. I set the limits: no key export, only the health endpoint public, no data reset without my approval.
• I reviewed every plan, often over two or three revisions, asked for fixes, and ran every GCP command myself.
• My decisions included max ten instances after the quota error, an IAP bastion, a check that the tests really ran before each deploy, and the load generator next to the service.

EMPHASIZE · say
• AI makes you fast. Evidence makes you right.

TRANSITION · say
So what did I learn, and what's still open?

────────────────────────────────────────

IF ASKED — NOT PART OF THE MAIN TALK
Q: How did you validate AI output?
A: Tests, the SQL audit after every load test, Cloud Monitoring data, the load generator's capacity report, and reading the code and plans.

Q: Give an example of a correction.
A: No secrets in logs, the right timezone, immutable migrations, atomic registration; and the first deploy at 12 instances hit the regional quota, so I set max 10.

<!-- Slide number: 17 -->
10 · LESSONS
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
App metrics (lock and permit waits) not yet in Cloud Monitoring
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
17

### Notes:
TARGET TIME  0:45 (guidance, not a strict limit) · CAN BE SHORTENED
[If running behind] If behind: say lessons one and five, then "the open items are on the right" (about 25 seconds).

OPENING · say
Five lessons.

KEY POINTS · say
• One: correctness belongs in the database; Redis only coordinates.
• Two: measure the measurer. Every report also checks the load generator.
• Three: scaling out is not instant, so running instances carry the first seconds.
• Four: cloud limits shape the design: quotas, an instance limit, connections.
• Five: AI makes me fast; evidence makes me right.
• Still open: high availability, rate limiting, app metrics in Cloud Monitoring, a CI pipeline, and the mentor decisions. And for cost, a minimum of one outside eight o'clock.

TRANSITION · say
To sum up.

────────────────────────────────────────

IF ASKED — NOT PART OF THE MAIN TALK
Q: What would you do differently?
A: Set up an in-region load generator on day one, and ask for the mentor decisions (A to E) on day one.

Q: What next with another week?
A: Memorystore Standard and Cloud SQL HA, per-user rate limiting, metrics with alerts, a CI pipeline with no-traffic deploys, and scheduled minimum instances around 20:00.

<!-- Slide number: 18 -->
SUMMARY
Correct, cloud-native, and verified
![CheckCircle](Image 0)
![Cloud](Image 1)
![TachometerAlt](Image 2)
Correct
Cloud-native
Verified at scale
0 double bookings and 0 wrong charges in every audited test, race and load run.
Private networking, managed secrets and KMS, autoscaling Cloud Run.
1,500 req/s for 180 s with every k6 threshold passed; the 1,000-user race passed.
Thank you. Questions?
18

### Notes:
TARGET TIME  0:25 (guidance, not a strict limit)

OPENING · say
To sum up.

KEY POINTS · say
• Correct: zero double bookings and zero wrong charges in every audited test, race and load run.
• Cloud-native: private networking, managed secrets and KMS, and autoscaling on Cloud Run.
• Verified at scale: 1,500 requests per second for three minutes, every k6 threshold passed, and the thousand-user race passed.

TRANSITION · say
Thank you. I'm happy to take your questions.

[PRESENTER TIP — not spoken]
Stay on this slide during Q&A. To open a backup slide, type its number (19–30) and press Enter; type 18 and press Enter to come back.

<!-- Slide number: 19 -->
BACKUP · CONCURRENCY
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
19

### Notes:
BACKUP SLIDE — for questions only, not part of the main talk

USE WHEN ASKED
What exactly happens to one request?

ANSWER · say
• Walk the rows top to bottom.
• No database connection is held while waiting for Redis: reserve() runs with propagation NEVER; the transaction is ReservationBookingService.book().
• Every wait is bounded (lock 10 s, permit 3 s, pool 3 s), so the worst case is a 503 with Retry-After, never a hang.

[BACK — not spoken]
Type 18 and press Enter to return to the summary slide.

<!-- Slide number: 20 -->
BACKUP · CACHING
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
20

### Notes:
BACKUP SLIDE — for questions only, not part of the main talk

USE WHEN ASKED
What is cached, and can two instances disagree?

ANSWER · say
• Three levels: each instance's own memory, the shared Redis hash, and PostgreSQL.
• Memory holds only facts that never change: space ids, vehicle owners and plates, and a sold-out day's 80 bookings.
• A missing entry means "unknown", never "free". Instances can know different amounts, never different facts.
• Weak spot: a manual database delete needs a Redis flush and an instance restart (README runbook).

[BACK — not spoken]
Type 18 and press Enter to return to the summary slide.

<!-- Slide number: 21 -->
BACKUP · CONCURRENCY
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
Evidence: 4 integration tests passed on 29 Nov: FIFO across instances for one space; waiters served in arrival order until one can pay; the next in line gets the space when the holder cannot pay; waiters behind a booking are answered without a transaction. The GCP race (slide 10) is consistent with this; request logs alone cannot show the Redis queue order.
21

### Notes:
BACKUP SLIDE — for questions only, not part of the main talk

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
Type 18 and press Enter to return to the summary slide.

<!-- Slide number: 22 -->
BACKUP · RELIABILITY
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
22

### Notes:
BACKUP SLIDE — for questions only, not part of the main talk

USE WHEN ASKED
What if Redis or the database fails?

ANSWER · say
• Every failure either answers 503 (safe to retry, because requests are idempotent) or briefly loosens coordination, never correctness: PostgreSQL still decides.
• The availability risk: Memorystore Basic has no replica, so bookings pause until it is back.
• Fixes: Memorystore Standard tier, or a database-only fallback (still correct, but not FIFO).

[BACK — not spoken]
Type 18 and press Enter to return to the summary slide.

<!-- Slide number: 23 -->
BACKUP · DATA CONSISTENCY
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
23

### Notes:
BACKUP SLIDE — for questions only, not part of the main talk

USE WHEN ASKED
What happens on a retry or a double click?

ANSWER · say
• Reservations: vehicle + date is a natural key; an identical retry returns the original reservation with 201 and no charge.
• Deposits: the client sends a UUID Idempotency-Key; UNIQUE (user_id, idempotency_key) in the ledger; the same key with a different amount → 422.
• Benchmark: 111 HTTP 201 answers for 80 reservations; the extra ones were safe repeats, with no extra charge in the audit.

[BACK — not spoken]
Type 18 and press Enter to return to the summary slide.

<!-- Slide number: 24 -->
BACKUP · DATA MODEL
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
24

### Notes:
BACKUP SLIDE — for questions only, not part of the main talk

USE WHEN ASKED
Questions about the data model.

ANSWER · say
• The two unique constraints on reservations and the CHECK on the wallet balance make double booking and negative balances impossible.
• Flyway V1–V4; migrations are immutable once deployed; V4 added a surrogate id and a version column, backward compatible.

[BACK — not spoken]
Type 18 and press Enter to return to the summary slide.

<!-- Slide number: 25 -->
BACKUP · TESTING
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
Last runs: unit tests 2026-11-28, integration tests 2026-11-29, 0 failures (backend/build/test-results). The deploy script runs both suites before every deploy.
25

### Notes:
BACKUP SLIDE — for questions only, not part of the main talk

USE WHEN ASKED
How do you know it works?

ANSWER · say
• 80 unit tests without Docker; 81 integration tests with real PostgreSQL 17 and Redis 7.2 in Testcontainers.
• A money and booking audit runs after every integration test.
• The deploy script runs both suites before every deploy.
• Last runs: unit tests on 28 Nov, integration tests on 29 Nov; zero failures.

[BACK — not spoken]
Type 18 and press Enter to return to the summary slide.

<!-- Slide number: 26 -->
BACKUP · LOAD TESTING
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
26

### Notes:
BACKUP SLIDE — for questions only, not part of the main talk

USE WHEN ASKED
How do the GCP load tests work?

ANSWER · say
• Seed 5,000 users through the public API; a 20-second connect phase (not measured); 1,500 req/s for 180 s; SQL audit; Cloud Monitoring per minute.
• k6 on VM lt-k6 in the same region, 4,000 virtual users; its CPU, memory and TCP are checked after every run.
• Business rejections (409) are expected answers; 503 and 429 count as failures.
• The race has functional pass/fail checks: all 1,000 take part, exactly 80 win, 920 get "lot full", no technical errors.

[BACK — not spoken]
Type 18 and press Enter to return to the summary slide.

<!-- Slide number: 27 -->
BACKUP · RESULTS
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
27

### Notes:
BACKUP SLIDE — for questions only, not part of the main talk

USE WHEN ASKED
"Show me the autoscaling", "Can the database handle it?" or "What are the dips in the chart?"

ANSWER · say
• Three instances before the window. In the opening minute CPU p99 reached 63% and 125 of 200 requests per instance, and Cloud Run added two; then three instances carried 1,500 req/s at a server p95 of 10 ms.
• Cloud SQL peak 22% CPU, 42 of 300 connections, 317 transactions/s; booking transactions are capped at 10 by the permits.
• The load generator stayed far below its limits: CPU 53%, memory 17%, 0.01% retransmits.
• Chart dips on slide 14 (to about 1,220–1,260 per second): 5-second sampling. k6 started 269,914 of 270,000 iterations (99.97%, threshold 99%) and dropped none. The 10-second spike (about 1,650 per second) is the opening answers completing together.

[BACK — not spoken]
Type 18 and press Enter to return to the summary slide.

<!-- Slide number: 28 -->
BACKUP · OPERATIONS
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
28

### Notes:
BACKUP SLIDE — for questions only, not part of the main talk

USE WHEN ASKED
What did you tune, and why?

ANSWER · say
• Each change came from a measurement or an incident: the hidden instance cap (decision 34), the regional quota (max 10), the lock wait (3 s gave 53% 503s locally → 10 s), Redisson retries (1 → 3), the extra semaphores (removed), the connect phase, and the load generator (Cloud Build tops out near 500 req/s → a VM).

[BACK — not spoken]
Type 18 and press Enter to return to the summary slide.

<!-- Slide number: 29 -->
BACKUP · COST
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
29

### Notes:
BACKUP SLIDE — for questions only, not part of the main talk

USE WHEN ASKED
Questions about cost.

ANSWER · say
• List prices for asia-southeast1, November 2026, from docs/m3-gcp-setup.md; not the billing report.
• Cloud SQL dominates the standing cost; Memorystore cannot be paused, only deleted.
• The min-3 figure is my own estimate: 2 extra idle instances × ~$0.050/h × 730 h ≈ $73 a month.
• The load-test VM costs about 24 cents an hour while running, about 175 dollars a month if left on.

[BACK — not spoken]
Type 18 and press Enter to return to the summary slide.

<!-- Slide number: 30 -->
BACKUP · REQUIREMENTS
Decisions waiting for mentor confirmation

|  | Question | Current behaviour | If the answer differs |
| --- | --- | --- | --- |
| A | Is BCrypt + Cloud KMS encryption of the hash "passwords encrypted with AES/RSA"? | stored = KMS.encrypt(BCrypt(pw), aad = "parking-user:" + username) | Change PasswordCipher / AuthService only |
| B | Booking window and timezone | 20:00 Asia/Ho_Chi_Minh, for tomorrow, until midnight | RESERVATION_OPEN_TIME, RESERVATION_TIMEZONE |
| C | Strict arrival order or database competition? | Resolved by M3: FIFO per space (Redis fair lock) | – |
| D | One user, several cars, same day? | Allowed: the limit is per vehicle | Add UNIQUE (user_id, date) in a new migration |
| E | Cancellation and refunds? | Not supported | New feature |

Source: docs/decisions.md, "Pending mentor confirmation".
30

### Notes:
BACKUP SLIDE — for questions only, not part of the main talk

USE WHEN ASKED
Which requirements are still open?

ANSWER · say
• Each pending decision is implemented with a default and isolated, so a different answer is a small change.
• A: the KMS password rule. B: timezone and window. D: several cars per user. E: cancellation, which is a feature, not a toggle (the cache relies on bookings never being cancelled).
• C, the meaning of first come, first served, is resolved by the Redis fair lock.

[BACK — not spoken]
Type 18 and press Enter to return to the summary slide.

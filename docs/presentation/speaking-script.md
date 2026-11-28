# Speaking script

> Generated from `build/notes.js` by `build/build-deck.js`; the same text is in the PowerPoint speaker notes.
> Edit `build/notes.js` and rebuild, so the two never drift apart.

Target: 30 minutes including three live demos. Planned: 28 minutes of talk and demos, plus about 1.5 minutes for six switches between slides and demos. Questions come after the 30 minutes; backup slides are for questions only. At a nervous pace (~120 words per minute) the talk runs long: on slides 14 and 17, say the headlines only.

| # | Slide | Time | Starts at |
|---|---|---|---|
| 1 | Title | 0:30 | 00:00 |
| 2 | 1,000 drivers, 80 spaces, one moment | 1:30 | 00:30 |
| 3 | Reserve a parking space | 4:30 | 02:00 |
| 4 | One container, one source of truth | 1:00 | 06:30 |
| 5 | Public front door, private back end | 1:30 | 07:30 |
| 6 | Security and one-command deployment | 1:15 | 09:00 |
| 7 | Correctness first, then scale | 1:05 | 10:15 |
| 8 | Two clicks, one space | 1:00 | 11:20 |
| 9 | Layer 1: PostgreSQL decides who wins | 1:20 | 12:20 |
| 10 | Layer 2: Redis keeps it fair and calm | 1:35 | 13:40 |
| 11 | What limits scale, and what it costs | 1:25 | 15:15 |
| 12 | The 8 PM race on my laptop | 3:00 | 16:40 |
| 13 | Correct under load; targets not met | 1:25 | 19:40 |
| 14 | Reading the evidence honestly | 1:30 | 21:05 |
| 15 | GCP Console: the recorded run | 2:30 | 22:35 |
| 16 | AI wrote drafts; I made the decisions | 1:15 | 25:05 |
| 17 | Lessons, limits and next steps | 1:10 | 26:20 |
| 18 | Correct, cloud-native, honest about gaps | 0:30 | 27:30 |

## 1. Parking Space Reservation System  (0:30)

Good morning, everyone, and thank you for coming. Today I'll walk you through my probation project: a parking space reservation system that runs on Google Cloud. I'll show you the app working, explain the design decisions behind it, show what happened when we tested it with a thousand users, and be honest about what is still not good enough. It takes about thirty minutes, with three short live demos.

## 2. 1,000 drivers, 80 spaces, one moment  (1:30)

Let's start with the problem. A car park has 80 spaces, and each one costs ten dollars a day. Every evening at eight o'clock, booking opens for the next day, and about a thousand people try to get one of those 80 spaces at the same moment. So this is not a normal booking app: it's quiet most of the day, and then extremely busy for a few seconds.

The rules are easy to say. A space can only be sold once per day. Each car can only hold one space per day. The ten dollars is taken immediately, and if your balance is too low, you don't get the space. And it's first come, first served, decided by the backend, not by the browser. Users also need a status board with all 80 spaces and the last three characters of each plate, and a simple way to top up their balance.

The hard part is keeping all of these rules true during that eight o'clock burst. Let me show you the app first, so you know what we're talking about.

## 3. Reserve a parking space  (4:30)

*Do:* Switch to the browser on the projector (demo-guide.md, Demo 1). Window A: normal browser, logged out. Window B: private window, demo2 logged in, board loaded, space 7 free. Plates written on a card.

This is the live system on Cloud Run. It's in demo mode, which means the booking window is open all day; every other rule is the same, and there is no way for a client to bypass the time check.

I'll register a new account; that logs me in. Here's the board: 80 spaces for tomorrow. I add my car and deposit fifteen dollars. Now I click space seven and confirm. Ten dollars is gone, the balance is five, and the space shows the last three characters of my plate in blue, because it's mine.

Now let me try to break the rules. In the other window, another user still sees space seven as free, because the board refreshes every fifteen seconds. When they click it, the backend says it's already reserved. The browser can show an old picture, but the backend decides.

Back in my window: the same car on another space is rejected, "this vehicle already has a reservation", and the balance is still five dollars. And a second car on a free space gets "insufficient balance"; the space stays free and no money is taken.

That's the happy path and the rules. Now let's see how it's built.

## 4. One container, one source of truth  (1:00)

Here's the big picture, and it's deliberately simple. The Angular front end and the Spring Boot API are packaged into one container. That gives us one URL, no cross-origin setup and one deploy command.

Behind it are two data stores with very different jobs. PostgreSQL is the source of truth: its rules decide every booking. Redis is only a helper that coordinates the servers; I'll show exactly how in a few minutes.

The important principle: if Redis fails, bookings pause with a "try again" answer, but they can never become wrong. Correctness lives in the database.

## 5. Public front door, private back end  (1:30)

This is the same design on Google Cloud, in the Singapore region. The only public part is Cloud Run. It serves HTTPS and scales the container automatically. Each instance has two vCPUs and two gigabytes and accepts up to two hundred requests at a time; for the load tests it was set to run between four and ten instances.

Everything behind it is private. Cloud Run reaches our private network through Direct VPC egress, which is a private link from Cloud Run into the VPC. Cloud SQL for PostgreSQL 17 and Memorystore for Redis have private IPs and no public IP at all. Cloud SQL only accepts encrypted connections.

For admin work and the load-test audits I use a small VM with no public IP, reached through Google's IAP tunnel. Around this are Secret Manager for the three secrets, Cloud KMS for password encryption, Cloud Build for images, and Cloud Logging and Monitoring.

## 6. Security and one-command deployment  (1:15)

Two things about security and operations. On security: the data stores are private, and the secrets are never in the code. They live in Secret Manager; the service references them as environment variables, and each new instance reads them when it starts. Passwords are hashed with BCrypt, and the hash is then encrypted with a Cloud KMS key. Logins return a token that's valid for twelve hours, so the eight o'clock rush never touches the login path. And the runtime service account only has the roles it needs.

Deployment is one script. Before it deploys anything, it checks the quotas, checks that Redis exists, and checks that the database connection budget fits. Then it runs all 79 unit and 75 integration tests, and only then deploys from source through Cloud Build. The database schema migrates when the new version starts. After the script, I run a smoke test of the real business flow by hand, and a rollback is a manual command that moves traffic back to the previous version.

## 7. Correctness first, then scale  (1:05)

How did I get here? The order of the work matters. Day one was the foundation: the project scaffold, the Docker image, the GCP setup and a first deploy. Day two was all the features, with the business rules enforced in PostgreSQL from the start. Then came a hardening round: safe retries, clear "busy, try again" answers, and a refactor into clean layers. Only after that did I add Redis coordination, milestone three, and test it locally. Finally I moved milestone three to GCP and ran the load tests.

The chart shows the automated tests growing with each step, from 54 to 154 today, all passing. The principle was: correctness first, then scale.

## 8. Two clicks, one space  (1:00)

Now the core technical problem, with a simple example. Alice and Bob both click space seven at exactly eight o'clock. A naive backend does two steps. First it reads: is space seven free? Yes, for both of them. Then it writes the booking, for both of them. Now space seven is sold twice.

At eight PM this can happen hundreds of times per second, across up to ten servers, so a lock inside one server doesn't help.

So I split the problem into three goals. Correctness: never double-book, and charge exactly once. Fairness: first come, first served. And capacity: stay responsive during the burst. The next two slides show the two layers that deliver them.

## 9. Layer 1: PostgreSQL decides who wins  (1:20)

Layer one is the database, and it handles correctness. Every reservation is one transaction with three steps.

Step one claims the space with an insert that says "on conflict, do nothing". Two unique rules in the database, one booking per space per day and one per car per day, mean only one insert can win. So Alice's insert wins, and Bob gets a clean "already reserved" answer instead of an error.

Step two takes the money with a conditional update: subtract ten dollars only if the balance is at least ten. If nothing changes, the balance was too low, and the whole transaction rolls back, so the space is free again and no money is taken. Step three writes the payment to a ledger.

Because the database enforces this, it is correct no matter how many servers run. And retries are safe: the same request sent again returns the same reservation and isn't charged twice. Deposits carry a unique request ID for the same reason.

## 10. Layer 2: Redis keeps it fair and calm  (1:35)

So if the database already guarantees correctness, why Redis? For fairness, and to protect the database. Picture the car park: every space has its own queue at the gate, and the whole car park has only ten cashier desks. That's exactly what Redis does for us.

Step by step: first the time window, checked without any I/O. Second, a cache of confirmed bookings: once a space is taken, most later requests for it are answered without running the booking transaction. Third, the queue per space. It's a "fair lock", first in, first out, shared by all servers, so for each space requests are served in the order Redis received them. Fourth, the ten cashier desks: at most ten booking transactions run at once across all servers, so booking transactions don't pile up on the database when we add servers. Then the database transaction from the previous slide.

The trade-off: if Redis is down, bookings answer 503, "try again", and never skip the queue. Our Redis has no replica, so an outage at eight o'clock would pause all bookings. It's on my list of open items.

## 11. What limits scale, and what it costs  (1:25)

Scaling. Cloud Run adds servers automatically; in the latest test it went from four to seven and back to four. Two limits decide how far it can go. Today it's the regional quota: ten instances. Right behind it is the database connection budget. Each server opens up to ten connections, and the database allows three hundred: ten servers is a hundred; during a deploy old and new versions overlap, so two hundred; plus ten for admin tools, two hundred and ten. At fifteen servers we'd be over, and the deploy script refuses that. In the latest test the database peaked at 74 connections and 22 percent CPU.

Cost, at list prices: about 225 dollars a month with one warm server, mostly the database and Redis, not counting the small admin VM and logs. With the four warm servers we use for testing, it's about 335 by my estimate, so after testing the minimum should go back to one, or be raised only around eight PM.

Enough numbers. Back to the core question: does it stay correct when a thousand people click at once? Let me show you live.

## 12. The 8 PM race on my laptop  (3:00)

*Do:* Switch to the terminal on the projector (demo-guide.md, Demo 2). The app and the throwaway database are already running. Start the k6 command, talk while it runs (~65 s), then run the audit SQL.

This runs on my laptop, with the same code as on GCP and a fresh database. The tool is k6, a load-testing tool. It starts a thousand virtual drivers. Each one registers, deposits ten dollars and adds a car, a bit like people logging in before eight. Then, at one shared moment, all of them click "reserve" on a random space. If their space is taken, they try another free one, up to five times.

While we wait: about sixty seconds in, everyone clicks at once. At the end, watch three numbers. Spaces won must be exactly 80. Unexpected outcomes must be zero. And then I run the same audit SQL we use on GCP.

Here's the result: 80 spaces won, zero unexpected outcomes. And the audit: no balance that differs from its ledger, no booking charged twice, no double bookings, no car with two spaces. In my rehearsal, with the same ten permits as on GCP, 95 percent of the booking requests finished within 1.4 seconds, under the two-second target. On GCP the same race was slower; more on that in a moment.

## 13. Correct under load; targets not met  (1:25)

These are the recorded results of the full stress test on GCP: 1,500 requests per second for three minutes, with 95 percent of requests answered in under one second. That's a stress level above the race itself: 70 percent bookings, 20 percent board reads, 10 percent deposits. The spaces sell out in the first seconds, so almost all booking requests are "already taken" answers; only 116 created a booking.

The good news: correctness held. The audit found zero double bookings and zero wrong charges, and Cloud Run scaled from four to seven servers and back.

What failed: throughput was 98.9 percent of the target, under the 99 percent bar I proposed. About 1,300 requests got no answer within k6's 30-second timeout. And latency failed. "p95" means 95 percent of requests were faster. Measured by k6 on my laptop, the booking p95 was 1.25 seconds. Cloud Run measured 10 to 24 milliseconds in the steady minutes, but 1.16 seconds in the first minute, when the burst hit. k6's time also includes the trip from my laptop to Singapore.

## 14. Reading the evidence honestly  (1:30)

Here are the runs that matter. The best full-rate run, the evening before, used the same settings with no backend code change in between. It reached 1,497 requests per second, a p95 of 338 milliseconds and zero errors, and failed only because 293 requests were sent late; the limit is 270.

I read the evidence in two parts. The steady part: the latest run's gap is most likely my client. My laptop resent 11 percent of its network packets instead of 1.5, and 1,265 requests hit k6's timeout while Cloud Run's own p99 stayed under 63 milliseconds. That's not proven until I rerun from inside GCP.

The opening burst is different: it was slow in all nine full-rate runs. The first-ten-seconds p95 was over a second every time, and about 2.3 seconds in both the best and the latest run, and the 1,000-user race, which is exactly that burst, had a p95 of five seconds against two. My hypothesis: a thousand requests at once exceed four warm servers at 200 requests each, and the per-space queue adds waiting. Next: warm up servers before eight, and measure the queue on GCP.

## 15. GCP Console: the recorded run  (2:30)

*Do:* Switch to the GCP Console tabs on the projector, opened in advance (demo-guide.md, Demo 3). Show; don't change anything. Never open a secret value.

Let me show you the same run from Google's side. This is the Cloud Run service. In the revision you can see two vCPUs, two gigabytes, concurrency two hundred, and the secrets as references, not values. On the metrics tab I've selected the test window on the 28th, around 10:53. The instance count goes from four up to seven and back to four, and the request count sits at about 1,500 per second.

This is Cloud SQL: private IP only, no public IP. In system insights the connections peak at 74 out of 300, and the CPU at about 22 percent. And here's Memorystore, private Redis with a password. In Secret Manager there are three secrets; I'm only showing the names.

So the console confirms what the report said: it scaled out and back in, and the database had headroom.

## 16. AI wrote drafts; I made the decisions  (1:15)

I used AI heavily, Claude Code, and I want to explain how. AI wrote most of the first drafts: plans, backend and frontend code, tests, infrastructure and load-test scripts, and documentation.

My job was to decide and to verify. I set the limits: no export of the token-signing key, only the health endpoint public, no data reset without my approval. I reviewed every plan, often over two or three revisions, and asked for corrections: no secrets in logs, the right timezone, migrations that never change once deployed, and atomic registration. And I ran every GCP command myself.

Some decisions along the way: when the first deploy at twelve instances hit the regional quota, I lowered it to ten. I chose a bastion with an IAP tunnel over the Cloud SQL Data API. And I asked for a check that the tests really ran before every deploy. Everything is in the AI usage log. My lesson: AI makes you fast, but evidence makes you right.

## 17. Lessons, limits and next steps  (1:10)

Five lessons. One: put correctness in the database and use other tools only to coordinate. Two: measure the measurer; check the load generator before blaming the server. Three: the first seconds are the hard part, so measure the burst separately from the steady load. Four: cloud limits shape the design: quotas, a hidden instance limit and the connection budget all mattered. Five: AI makes me fast, but I own the decisions.

What's still open, in order of priority: the latency targets, so a load generator inside GCP and a rerun; the opening burst, so warm servers before eight and measure the queue; high availability, because the database is zonal and Redis has no replica; per-user rate limiting; and the business rules waiting for mentor confirmation. And, to save cost, the minimum goes back to one server after testing.

## 18. Correct, cloud-native, honest about gaps  (0:30)

To sum up. The system is correct: zero double bookings and zero wrong charges in every audited test and load run. It's cloud-native: private networking, managed secrets and encryption, and autoscaling on Cloud Run. And I've been honest about the gaps: the latency targets are not met yet, and I have a clear plan for the next steps. Thank you. I'm happy to take your questions.

## Backup slides (questions only)

- **One reservation request, step by step**: Use when asked "what exactly happens to one request?" Walk the rows top to bottom. Key point: no database connection is held while waiting for Redis (the outer method is not transactional), and every wait is bounded, so the worst case is a 503 with Retry-After, never a hang.
- **First come, first served: what is guaranteed**: Use when asked "is it really first come, first served?" PostgreSQL guarantees no double booking under all conditions. The Redis fair lock adds FIFO per space, in the order Redis receives the lock requests. Before that point (network, load balancer, cold starts, each instance's clock at 20:00) there is no ordering guarantee, and there is no global order across different spaces.
- **When things go wrong**: Use for "what if Redis or the database fails?" Every failure mode either answers 503 (safe to retry because requests are idempotent) or briefly loosens coordination, never correctness, because PostgreSQL constraints still decide every booking. The availability risk is a Redis outage: Memorystore Basic has no replica, so bookings would pause until it is back.
- **Safe retries and double clicks**: Use for "what happens on a retry or a double click?" Reservations need no idempotency key: vehicle plus date is a natural key, and an identical retry returns the original reservation with 201 and no charge. Deposits have no natural key, so the client sends a UUID Idempotency-Key and the ledger has a unique constraint on it.
- **Tables and the constraints that matter**: Use for data-model questions. The two unique constraints on reservations and the CHECK on the wallet balance are what make double booking and negative balances impossible. Flyway migrations are immutable once deployed; V4 added a surrogate id and a version column to every table and is backward compatible.
- **154 automated tests, 0 failures**: Use for "how do you know it works?" Unit tests run without Docker. Integration tests use real PostgreSQL 17 and Redis 7.2 in Testcontainers and prove the concurrency rules, with a money and booking audit after every test. The deploy script runs both before every deploy. Last full run: 28 November, 79 plus 75, zero failures.
- **How the GCP load tests work**: Use for methodology questions. Users are seeded through the public API before the test. A 20-second connect phase opens the connections first, then the rate jumps to 1,500 per second for 180 seconds. Latency thresholds are per endpoint and measured by k6, network included. Afterwards a SQL audit checks every booking and balance, and Cloud Monitoring data is collected per minute.
- **GCP runs at 1,500 req/s for 180 s**: Use for "did any 1,500 run pass?" No full-rate run passed every threshold. The closest was v2, which failed only on dropped requests (293 against an allowance of 270). Every audited run passed the database audit; v4 and v5 (28 Nov morning) ended without an audit or report. Pool 10 and permits 10 throughout; no backend change in git between v2 and v7 (the deployed images were not compared).
- **What I tuned, and why**: Use for "what did you tune and why?" Each change came from a measurement or an incident: the hidden instance cap, the regional quota, the lock wait that produced 53 percent 503s at three seconds, and the connect phase that removed the "unexpected EOF" errors.
- **Cost at list prices (asia-southeast1)**: Use for cost questions. These are list prices for asia-southeast1 from November 2026, from docs/m3-gcp-setup.md, not the billing report. The min-4 figure is my own estimate from the same prices. Cloud SQL dominates the standing cost; Memorystore cannot be paused, only deleted.
- **Decisions waiting for mentor confirmation**: Use when the mentor asks about open requirements. Each pending decision is implemented with a default and isolated, so a different answer is a small change. C, the meaning of FCFS, is resolved by the Redis fair lock.
- **The 1,000-user race on GCP, in detail**: Use for race details. 1,000 racers, all ready before the race moment, first clicks sent within 21 ms. 80 won, 920 lost cleanly, 0 unexpected, 0 failed requests, and the board checks passed. The latency threshold failed: losers waited longest (p95 6.5 s); even board reads, which take no lock, had a p95 of 952 ms. The cause is not proven: the race recorded neither server-side nor load-generator metrics. Hypotheses: 1,000 requests at once exceed 4 warm instances × 200 concurrent requests, idle CPU-throttled instances need time to speed up, and the per-space queue adds waiting. Next: pre-warm before 20:00 and rerun with Cloud Monitoring and lock-wait metrics.

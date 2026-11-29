// Speaker notes: the single source for the PowerPoint notes (Presenter View) and for speaking-script.md.
//
// Main slides, in this order in the notes:
//   time     target speaking time (guidance, not a strict limit)
//   shorten  optional: how to shorten this slide when running behind
//   open     opening sentence (spoken)
//   points   key talking points (spoken)
//   details  points to emphasize (spoken)
//   next     transition to the next slide (spoken)
//   qa       [question, short answer] pairs: IF ASKED, not part of the main talk
// Demo slides add (operational, never spoken unless marked SAY):
//   prep     before the talk; steps [{ do, see, say }]; commands [[label, command]]; waiting (spoken while
//            something runs); fallback; back (when to return to PowerPoint)
// Backup slides: use (the question), points (answer), qa (follow-ups), no time.
// tip: optional presenter tip (not spoken).
// Only open, points, details, next, the steps' say and waiting count as spoken words.
'use strict';

module.exports = {
  s01: {
    time: '0:20',
    open: 'Good morning, everyone, and thank you for coming.',
    points: [
      'My probation project is a parking reservation system on Google Cloud.',
      "I'll show the app, the design, the test results and what I learned.",
      'About twenty-three minutes, with three live demos, then questions.',
    ],
    next: "Let's start with the problem.",
  },
  s02: {
    time: '1:00',
    open: 'A car park has 80 spaces, and each one costs ten dollars a day.',
    points: [
      'Every evening at eight, booking opens for tomorrow, and about a thousand people try to get one of the 80 spaces at the same moment.',
      'Quiet all day, then extremely busy for a few seconds.',
      'The rules: a space is sold once per day, one space per car per day, ten dollars is taken at once, and too little balance means no booking.',
      'First come, first served, decided by the backend, not the browser.',
      'A board shows all 80 spaces with the last three characters of each plate, and users can top up their balance.',
    ],
    details: ["The rules are easy. The hard part is keeping them true during the eight o'clock burst."],
    next: 'Before the details, here is the big picture of the application.',
    qa: [
      ['Why must the backend decide the order?', "Only the server sees every request. The browser can be slow or out of date, and a client can't be trusted."],
      ['Can one user book several spaces?', 'Yes, with different cars: the limit is per vehicle. It is pending mentor decision D (backup "Decisions waiting for mentor confirmation").'],
    ],
  },
  s04: {
    time: '0:55',
    open: "Here's the big picture, and it's deliberately simple.",
    points: [
      'The Angular front end and the Spring Boot API are in one container: one URL, no cross-origin setup, one deploy.',
      'PostgreSQL is the source of truth. Its rules decide every booking.',
      'Redis is only a helper that coordinates the servers. Slide 8 shows how.',
      'Each instance also keeps a small memory cache of facts that never change.',
    ],
    details: ['If Redis fails, bookings pause with "try again". They never become wrong. Correctness lives in the database.'],
    next: "Let me show you the app working, so you know what we're talking about.",
    qa: [
      ['What is in the memory cache?', 'The space ids, who owns each car, and a sold-out day\'s 80 bookings: facts that never change, so the cache can\'t be wrong (backup "Three places an answer can come from").'],
      ['Why not separate frontend and backend services?', 'One container is simpler at this size. If the frontend grew, I would serve it from Cloud Storage with a CDN.'],
    ],
  },
  d1: {
    time: '3:15',
    prep: [
      'Live service in demo mode (profiles gcp,demo): check with the read-only command in demo-checklist.md.',
      'Pre-open Window A (normal browser): the live URL https://parking-reservation-866340516434.asia-southeast1.run.app, logged out.',
      'Pre-open Window B (private window): logged in as demo2 (password: README, "Demo instructions"), board loaded; demo2 holds no booking for tomorrow.',
      'Both windows side by side on the projector display. Two fresh plates on a card, e.g. 51G-1203.01 and 51G-1203.02.',
      'Local fallback ready if the network is doubtful (demo-guide.md, Demo 1 fallback).',
    ],
    open: 'This is the live system on Cloud Run, in demo mode: the booking window is open all day. Every other rule is the same, and no client can change the time check.',
    steps: [
      { do: 'Window A: Register a new user, e.g. probation-1203 (this logs you in).', see: 'balance $0.00, 80 green spaces for tomorrow.', say: "Here's the board: 80 spaces for tomorrow." },
      { do: 'Add plate 1, typed as 51g-1203.01.', see: 'shown as 51G120301.', say: 'Plates are normalized and must be unique.' },
      { do: 'Deposit 15.', see: 'balance $15.00.', say: 'A retried deposit never credits twice.' },
      { do: 'Click space 7, confirm.', see: '"$10.00 deducted", balance $5.00, space 7 blue with the plate suffix.', say: 'The money is taken in the same transaction as the booking.' },
      { do: 'Window B, within 15 seconds: click space 7, confirm.', see: '"This parking space is already reserved for that date."', say: 'The browser can be out of date. The backend decides.' },
      { do: 'Window A: same car on another free space.', see: '"This vehicle already has a reservation for that date." Balance still $5.00.', say: 'One space per car per day.' },
      { do: 'Window A: add plate 2, select it, click a free space.', see: '"Insufficient balance. A reservation costs $10." The space stays green.', say: 'A failed booking costs nothing: the transaction rolls back.' },
    ],
    fallback: [
      'Step 5 says "vehicle already has a reservation": demo2 already booked tomorrow. Say "that\'s the per-car rule" and move on.',
      'Missed the 15-second refresh: space 7 is already grey in Window B, which shows the board updates. Move on.',
      '"Reservations open at 20:00": the service is not in demo mode. Switch to the local fallback; never redeploy during the talk.',
      'Site unreachable or very slow: local fallback (docker compose up -d; bootRun; npm start; http://localhost:4200).',
      'Any problem: give it 30 seconds, then use the fallback. Do not debug live.',
    ],
    back: 'After step 7 (about 3 minutes in): Alt+Tab to PowerPoint; the slideshow continues on slide 5.',
    next: "That's the happy path and the rules. How did I build it? Here is the journey.",
    qa: [
      ['If the demo opens at midnight, how is the 8 PM rule enforced?', 'Demo mode only sets the opening time to 00:00 through a configuration profile. The same code checks the window, and there is no API to change it. Unit and integration tests cover the real 20:00 rule.'],
    ],
  },
  s07: {
    time: '0:40',
    shorten: 'If behind: say only the opening and the last two points (about 20 seconds).',
    open: 'How did I get here? The order of the work matters.',
    points: [
      'Day one was the foundation: scaffold, Docker image, GCP setup and a first deploy.',
      'Day two, all features, with the business rules in PostgreSQL from the start.',
      'Then hardening: safe retries, clear "busy, try again" answers, and a layered refactor.',
      'Only then Redis coordination, and finally milestone three on Google Cloud, tested from a VM in the same region.',
    ],
    details: ['Tests grew with every step, from 54 to 161, all passing. Correctness first, then scale.'],
    next: "Now the core technical problem.",
    qa: [
      ['Why did the infrastructure change?', 'Phase 1 had 1 vCPU, max 2 instances and a shared-core database with 50 connections. For 1,500 requests per second I moved to 2 vCPU, max 10, a 2-vCPU Cloud SQL with 300 connections, and added Memorystore.'],
    ],
  },
  s08: {
    time: '0:45',
    open: "Here's the core problem, with a simple example.",
    points: [
      'Alice and Bob click space 7 at exactly eight o\'clock.',
      'A naive backend reads first: is space 7 free? Yes, for both. Then it writes a booking for both. Space 7 is sold twice.',
      'At eight this can happen hundreds of times per second, on up to ten servers, so a lock inside one server does not help.',
    ],
    details: ['Three goals: correctness, fairness and capacity. The next two slides show the two layers that deliver them.'],
    next: 'Layer one is the database.',
  },
  s09: {
    time: '1:05',
    open: 'Layer one is PostgreSQL, and it handles correctness.',
    points: [
      'Every booking is one transaction with three steps.',
      'One: claim the space with an insert that says "on conflict, do nothing". Two unique rules, one booking per space per day and one per car per day, mean only one insert can win.',
      'Two: take the money with a conditional update: minus ten dollars only if the balance is at least ten. If nothing changes, the whole transaction rolls back.',
      'Three: write the payment to a ledger.',
    ],
    details: [
      'It is correct no matter how many servers run, because the database enforces it.',
      'Retries are safe: the same request again returns the same reservation, with no second charge.',
    ],
    next: 'So why do we need Redis at all?',
    qa: [
      ['Why not SELECT … FOR UPDATE or SERIALIZABLE?', 'Both prevent double booking, but neither gives first-come order, and SERIALIZABLE turns contention into retries. Constraints plus ON CONFLICT are correct at READ COMMITTED, with no retries.'],
      ['Why ON CONFLICT instead of catching the error?', 'A unique violation aborts the whole PostgreSQL transaction. ON CONFLICT keeps it usable for the "is this my own retry?" lookup.'],
    ],
  },
  s10: {
    time: '1:20',
    open: 'If the database already guarantees correctness, why Redis? For fairness, and to protect the database.',
    points: [
      'Picture the car park: every space has its own queue at the gate, and the whole car park has only ten cashier desks.',
      'Step by step. First, the time window, checked with no I/O.',
      'Second, a cache of confirmed bookings: once a space is taken, later requests get their answer without a transaction.',
      'Third, the queue per space: a fair lock, first in, first out, shared by all servers.',
      'Fourth, ten permits: at most ten booking transactions at once, however many servers run. Then the database decides.',
    ],
    details: ['The trade-off: if Redis is down, bookings answer 503, "try again". They never skip the queue. Our Redis has no replica, so an outage would pause bookings.'],
    next: 'That is the design. Does it hold when a thousand people click at once? Let me show you live.',
    qa: [
      ['Is it really first come, first served?', 'Per space, yes: in the order Redis receives the lock requests, across instances, proven by four integration tests. No order before the request reaches Redis, and no global order across spaces (backup "First come, first served: what is guaranteed").'],
      ['What if Redis goes down at eight?', 'Bookings fail closed with 503 and Retry-After; deposits, login and the board keep working. The fix is Memorystore Standard tier with failover (backup "When things go wrong").'],
      ['Why ten permits?', 'From the local load tests; the pool of 10 per instance must be at least the permits, because one instance may hold all of them. The 1,500 req/s benchmark ran with these settings.'],
    ],
  },
  d2: {
    time: '2:30',
    prep: [
      '10 minutes before: stop any app on port 8080. Pull images beforehand: postgres:17-alpine, redis:7.2-alpine, grafana/k6:1.3.0.',
      'Terminal 1: start the throwaway PostgreSQL (port 25432) and Redis (port 26379), commands in demo-guide.md, Demo 2.',
      'Terminal 2: bootRun with the three environment variables (10 permits as on GCP); wait for "Started ParkingReservationApplication".',
      'Pre-open Terminal 3 at the repo root on the projector, large font, race command typed and NOT sent; audit commands ready in the history.',
      'Recorded output open in a background tab as fallback: evidence/demo2-rehearsal-k6.txt and demo2-rehearsal-audit.txt.',
    ],
    open: 'This runs on my laptop, with the same code as on Google Cloud and a fresh, throwaway database.',
    steps: [
      { do: 'Terminal 3: press Enter on the race command.', see: 'k6 starts 1,000 virtual users: registrations for about 10 s, then a wait until the shared race moment (60 s after start).', say: 'k6 now starts a thousand virtual drivers.' },
      { do: 'Talk while it runs (about 65 s in total): see WHILE IT RUNS.', see: 'the progress bar.' },
      { do: 'When k6 ends: scroll to the custom metrics (practise this).', see: 'spaces_won 80, unexpected_outcomes 0, late_starters 0, checks ✓, exit code 0.', say: 'Exactly 80 winners, and nothing unexpected.' },
      { do: 'Run the audit command, then the board summary.', see: 'all five audit rules 0; board summary 80 | 80 | 80.', say: 'The same audit SQL as on Google Cloud: no balance errors, no double charges, no double bookings, no car with two spaces.' },
    ],
    commands: [
      ['Race (repo root)', 'docker run --rm -v "${PWD}\\infra\\load-test\\local:/scripts" -e BASE_URL=http://host.docker.internal:8080 -e DISPOSABLE_TARGET=yes grafana/k6:1.3.0 run /scripts/race-with-registration.js'],
      ['Audit', 'Get-Content infra\\load-test\\shared\\booking-audit.sql | docker exec -i parking-demo-pg psql -U parking -d parking'],
      ['Board summary', 'docker exec parking-demo-pg psql -U parking -d parking -c "SELECT reservation_date, count(*) AS reserved_spaces, count(DISTINCT vehicle_id) AS vehicles, count(DISTINCT space_id) AS distinct_spaces FROM reservations GROUP BY reservation_date;"'],
    ],
    waiting: [
      'Each driver registers, deposits ten dollars and adds a car, like people logging in before eight.',
      'Then, at one shared moment, all of them click reserve on a random space. If it is taken, they try another free one, up to five times.',
      'Watch three numbers: spaces won must be exactly 80, unexpected outcomes must be zero, and then the audit.',
      'If it is still waiting: this is the "before eight o\'clock" part. Everyone is logged in and ready.',
    ],
    expect: 'Rehearsal 28 Nov, 10 permits: 80 won, 0 unexpected, 0 failed requests (0 of 7,683), reserve p95 1.4 s, exit code 0; audit all 0; board 80 | 80 | 80.',
    fallback: [
      'Latency check fails (✗ p(95)<2000, exit code 99): SAY "The latency check failed on my laptop, which is also running the slides. Correctness is what this demo is about." Then run the audit.',
      'Docker not running or laptop too slow: show the recorded output (evidence/demo2-rehearsal-k6.txt, demo2-rehearsal-audit.txt).',
      '"Refuses to start" / spaces already reserved: the database is not fresh. Do not reset live: show the recorded output.',
      'Many registration 503s: registration is CPU-heavy on a laptop. Show the recorded output.',
    ],
    back: 'After the audit result (about 2 minutes in): Alt+Tab to PowerPoint; the slideshow continues on slide 10.',
    next: 'That was my laptop. The same race also ran on Google Cloud.',
    qa: [
      ['Is the laptop race the same code as on GCP?', 'Yes, the same application; only PostgreSQL and Redis are local containers, with 10 permits as on GCP.'],
    ],
  },
  race: {
    time: '0:50',
    open: 'The same thousand-user race also ran on Google Cloud, from a VM in the same region.',
    points: [
      'It passed every check. A thousand racers were ready before the race moment and sent their first clicks within 30 milliseconds.',
      '80 won, 920 got a clean "lot full" answer, and there were no technical errors in the final outcomes.',
      'The board shows 80 of 80 spaces with 80 different plate suffixes, matching the database.',
      'The audit found zero violations: winners paid ten dollars once, losers never.',
    ],
    details: ['First come, first served per space is proven by the four integration tests in the middle column. The race shows correctness at scale.'],
    next: "Now let's look at where all this runs: Google Cloud.",
    qa: [
      ['Did any request fail?', 'Four requests got a "busy, retry" 503 on the way and succeeded on retry, so the final outcomes had zero technical errors. 1,481 booking requests, all answered.'],
      ['Does the race prove first come, first served?', 'Not by itself: request logs cannot show the Redis queue order. In the logs, 41 of 80 spaces went to the first request Cloud Run received; the other winners arrived a median of 2 ms later. FCFS rests on the integration tests.'],
      ['How long did it take?', 'The last racer had a final answer after 5.4 seconds; a winner knew in a median of 1.1 seconds. Cloud Run ran at min 4 / max 10.'],
      ['Was it really at 20:00?', 'No, a simulated opening with the demo profile. The 20:00 rule has its own tests: ReservationWindowTest and ReservationWindowIT.'],
    ],
  },
  s05: {
    time: '1:20',
    open: 'Here is everything on Google Cloud, in the Singapore region. Follow the four numbered paths.',
    points: [
      'Path one, a user: the browser calls Cloud Run over HTTPS. That is the only public door.',
      'Cloud Run reaches the data through Direct VPC egress, a private link into our network. Cloud SQL and Memorystore have private IPs only.',
      'Cloud Run also reads three secrets from Secret Manager, encrypts password hashes with Cloud KMS, and sends logs and metrics to Cloud Logging and Monitoring.',
      'Path two, deploy: Cloud Build builds the image, Artifact Registry stores it, and Cloud Run starts a new revision.',
      'Paths three and four go through IAP, which checks my Google login before it opens an SSH tunnel: to the load-test VM, and to an admin bastion with no public IP.',
    ],
    details: ['The network and identity are separate things: the private network decides who can reach the database; the service account and IAM decide who may use a secret or the KMS key.'],
    next: "Next: how it's secured and deployed.",
    qa: [
      ['Why Cloud Run, not GKE?', 'One stateless HTTP service with a daily spike. Cloud Run gives HTTPS, autoscaling, revisions and rollback without running a cluster.'],
      ['How does Cloud Run reach Cloud SQL?', 'Direct VPC egress into parking-vpc, then the Cloud SQL Java Connector over TLS to the private IP. Cloud SQL accepts encrypted connections only.'],
      ['Why not keep everything in one VPC?', 'It is one VPC, parking-vpc. Cloud SQL and Memorystore are Google-managed and attach to it through Private Services Access, a private peering to Google\'s network.'],
      ['What can the runtime service account do?', 'parking-run-sa: Cloud SQL client, log and metric writer, access to the three secrets, and encrypt/decrypt on the one KMS key. Nothing else.'],
    ],
  },
  s06: {
    time: '0:55',
    shorten: 'If behind: say only the opening, the secrets point and the deploy point (about 30 seconds).',
    open: 'Two things about security and deployment.',
    points: [
      'The data stores are private, and the secrets are never in the code. They live in Secret Manager, and each instance reads them when it starts.',
      'Passwords are hashed with BCrypt, and the hash is encrypted with a Cloud KMS key.',
      'Login tokens last twelve hours, so the eight o\'clock rush never touches the login path.',
      'Deployment is one script: it checks the quotas, Redis and the connection budget, runs all 80 unit and 81 integration tests, then deploys from source through Cloud Build. The schema migrates when the new version starts.',
    ],
    details: ['The smoke test and a rollback are manual steps after the script.'],
    next: 'Now, how far does it scale, and what does it cost?',
    qa: [
      ['Is BCrypt plus KMS "encrypted with AES/RSA"?', 'That is my interpretation: KMS uses AES-256-GCM, with the username as additional data. It is pending your confirmation (A); only PasswordCipher and AuthService would change.'],
      ['Why does Redis have no TLS?', 'It is on the private network with AUTH, and the client had no TLS settings yet (decision 35). It is on the list.'],
      ['How safe is a deploy?', 'Tests and budget checks run first, but traffic moves at 100% at once and deploys run from my laptop. Next: --no-traffic deploys with a smoke test, and a CI pipeline.'],
    ],
  },
  s11: {
    time: '1:15',
    open: 'Scaling, capacity and cost.',
    points: [
      'Cloud Run adds instances based on CPU and on the requests each instance is handling. It aims at about sixty percent of each.',
      'In the benchmark the minimum was three. In the opening minute, CPU reached 63 percent and 125 of the 200 requests per instance, so Cloud Run added two. Then it went back to three at full load.',
      'Two limits: the regional quota of ten instances, and the database connection budget, 210 of the 300 connections. The deploy script refuses more.',
      'In the benchmark the database peaked at 42 connections and 22 percent CPU.',
      'Cost: about 225 dollars a month at a minimum of one instance. At three, about 298 by my estimate, so three only around eight o\'clock.',
    ],
    details: ['A new instance needs time to start, so the running ones carry the first seconds. That is what the minimum is for.'],
    next: 'So, does it handle 1,500 requests per second? Here are the results.',
    qa: [
      ['Why min 3 and max 10?', 'Max 10 is the regional quota for Cloud Run with Direct VPC egress; the connection budget would only bind at 15. Min 3 is what the benchmark ran with. Each extra idle instance costs about 36 dollars a month.'],
      ['What happens to the database when Cloud Run scales?', 'Each instance has a pool of 10, so the budget is 10 instances × 10 × 2 + 10 = 210 ≤ 300. Booking transactions stay capped at 10 by the permits, whatever the instance count.'],
      ['How do you know the database can handle it?', 'Benchmark peak 22% CPU, 42 of 300 connections, 317 transactions per second; the permits cap booking transactions; the deploy script checks the budget (backup "The benchmark, minute by minute").'],
      ['What are the Cloud Run billing options?', 'Request-based billing, which we use: CPU only while serving. Instance-based billing: CPU always on, costs more. Minimum instances are billed even when idle, at a lower rate.'],
    ],
  },
  s13: {
    time: '1:15',
    open: 'These are the results of the stress test: 1,500 requests per second for 180 seconds.',
    points: [
      'The mix is 70 percent bookings, 20 percent board reads and 10 percent deposits. k6 ran on a VM in the same region, so we measure the service, not my network.',
      'The requirement is verified: 1,499.4 requests per second, 99.96 percent of the target, for the full three minutes.',
      'Every k6 threshold passed, exit code zero: no dropped iterations, no unanswered requests, no 503.',
      'Bookings: p95 25 milliseconds, p99 1.2 seconds, under the one- and two-second limits. Board reads and deposits are similar.',
      'Cloud Run went from three to five and back to three; the database peaked at 42 connections and 22 percent CPU; the audit found zero errors.',
    ],
    details: ['189,030 booking requests made exactly 80 bookings, because the lot sells out within seconds. The rest were correct "already taken" answers.'],
    next: "Let me show you this run from Google's side, in the console.",
    qa: [
      ['Most requests were rejections. Is 1,500 TPS real?', 'Yes, it is the 8 PM scenario: people keep clicking after the sell-out, and every click needs a correct, fast answer. Board reads and deposits are real work; Cloud SQL ran up to 317 transactions per second.'],
      ['What exactly did k6 check?', 'Ten limits, all passed: started ≥ 99% (269,914 of 270,000), dropped ≤ 270 (0), failures 0, failure rate < 1% (0), and p95 < 1 s and p99 < 2 s on each of the three endpoints.'],
      ['What are the dips in the chart?', '5-second sampling: the neighbouring samples are slightly above 1,500, k6 started 269,914 of 270,000 iterations and dropped none. The spike at 10 s is the opening answers completing together.'],
      ['Is the load generator a bottleneck?', 'No: VM CPU peak 53%, memory 17%, 0.01% TCP retransmits, 0 connection failures.'],
    ],
  },
  d3: {
    time: '1:45',
    prep: [
      'Pre-open the GCP Console tabs in this order, signed in to the right Google account, time range 2026-11-29 14:48–15:00 (UTC+7) already set: 1 Cloud Run revisions, 2 Cloud Run metrics, 3 Cloud SQL overview, 4 Compute Engine VM instances, 5 Memorystore, 6 Secret Manager (list). URLs in demo-guide.md, Demo 3.',
      'Screenshots of every view from the rehearsal, open in a background window as fallback.',
      'Show only; change nothing; never open a secret value.',
    ],
    open: "Let me show you the benchmark run from Google's side.",
    steps: [
      { do: 'Tab 1: Cloud Run → serving revision → Containers, then Networking.', see: '2 vCPU, 2 GiB, concurrency 200, secrets as references; VPC egress to private ranges.', say: 'The settings come from the deploy script, and the secrets are references, never values.' },
      { do: 'Tab 2: Cloud Run → Metrics (time range set).', see: 'about 1,500 req/s for 3 minutes; instances 3 → 5 → 3 (5 in 14:52–14:53).', say: 'It added two instances for the opening and removed them again at full load.' },
      { do: 'Tab 3: Cloud SQL → Overview, then System insights.', see: 'no public IP; connections peak about 42 of 300; CPU about 22%.', say: 'The database had plenty of headroom.' },
      { do: 'Tab 4: Compute Engine → VM instances.', see: 'parking-bastion without an external IP; lt-k6 (n2-standard-4).', say: 'The load generator ran here, in the same region. The only way into either VM is the IAP tunnel.' },
      { do: 'Optional, only if on time: Tab 5 Memorystore (Basic 1 GB, private, AUTH) and Tab 6 Secret Manager (three names only).' },
    ],
    waiting: ['If a chart loads slowly: "Cloud Monitoring keeps these metrics for about six weeks, and the same numbers are in the report."'],
    expect: 'Opening minute 14:52–14:53: 1,379 req/s, 5 instances, server p95 72 / p99 496 ms, Cloud SQL 42 connections. 14:53–14:54: 1,500 req/s, 3 instances, server p95 10 ms, Cloud SQL CPU 22%.',
    fallback: [
      'Login or network fails: show the screenshots, or evidence/vm-1500-180s-min3.monitoring.txt.',
      'Graphs empty: wrong time range or time zone (the run is 07:52–07:55 UTC).',
      'lt-k6 deleted: skip it; its figures are in evidence/vm-1500-180s-min3.capacity.txt.',
    ],
    back: 'After tab 4 (about 1:45 in), or after tab 6 if time allows: Alt+Tab to PowerPoint; the slideshow continues on slide 16.',
    next: 'So the console confirms the report. Finally: how AI fit into this work.',
    qa: [
      ['Is the live minimum still 3?', 'Probably not: after testing it goes back to 1 to save cost. The benchmark ran at min 3.'],
    ],
  },
  s16: {
    time: '0:55',
    shorten: 'If behind: say only the opening, the "decide and verify" point and the emphasis (about 30 seconds).',
    open: 'Using AI was a project requirement, and I used Claude Code a lot.',
    points: [
      'AI wrote most first drafts: plans, code, 161 tests, infrastructure and load-test scripts, and documentation.',
      'My job was to decide and to verify. I set the limits: no key export, only the health endpoint public, no data reset without my approval.',
      'I reviewed every plan, often over two or three revisions, asked for fixes, and ran every GCP command myself.',
      'My decisions included max ten instances after the quota error, an IAP bastion, a check that the tests really ran before each deploy, and the load generator next to the service.',
    ],
    details: ['AI makes you fast. Evidence makes you right.'],
    next: "So what did I learn, and what's still open?",
    qa: [
      ['How did you validate AI output?', 'Tests, the SQL audit after every load test, Cloud Monitoring data, the load generator\'s capacity report, and reading the code and plans.'],
      ['Give an example of a correction.', 'No secrets in logs, the right timezone, immutable migrations, atomic registration; and the first deploy at 12 instances hit the regional quota, so I set max 10.'],
    ],
  },
  s17: {
    time: '0:45',
    shorten: 'If behind: say lessons one and five, then "the open items are on the right" (about 25 seconds).',
    open: 'Five lessons.',
    points: [
      'One: correctness belongs in the database; Redis only coordinates.',
      'Two: measure the measurer. Every report also checks the load generator.',
      'Three: scaling out is not instant, so running instances carry the first seconds.',
      'Four: cloud limits shape the design: quotas, an instance limit, connections.',
      'Five: AI makes me fast; evidence makes me right.',
      'Still open: high availability, rate limiting, app metrics in Cloud Monitoring, a CI pipeline, and the mentor decisions. And for cost, a minimum of one outside eight o\'clock.',
    ],
    next: 'To sum up.',
    qa: [
      ['What would you do differently?', 'Set up an in-region load generator on day one, and ask for the mentor decisions (A to E) on day one.'],
      ['What next with another week?', 'Memorystore Standard and Cloud SQL HA, per-user rate limiting, metrics with alerts, a CI pipeline with no-traffic deploys, and scheduled minimum instances around 20:00.'],
    ],
  },
  s18: {
    time: '0:25',
    open: 'To sum up.',
    points: [
      'Correct: zero double bookings and zero wrong charges in every audited test, race and load run.',
      'Cloud-native: private networking, managed secrets and KMS, and autoscaling on Cloud Run.',
      'Verified at scale: 1,500 requests per second for three minutes, every k6 threshold passed, and the thousand-user race passed.',
    ],
    next: "Thank you. I'm happy to take your questions.",
    tip: 'Stay on this slide during Q&A. To open a backup slide, type its number (19–30) and press Enter; type 18 and press Enter to come back.',
  },

  // Backup slides: for questions only.
  b01: {
    use: 'What exactly happens to one request?',
    points: [
      'Walk the rows top to bottom.',
      'No database connection is held while waiting for Redis: reserve() runs with propagation NEVER; the transaction is ReservationBookingService.book().',
      'Every wait is bounded (lock 10 s, permit 3 s, pool 3 s), so the worst case is a 503 with Retry-After, never a hang.',
    ],
  },
  b14: {
    use: 'What is cached, and can two instances disagree?',
    points: [
      'Three levels: each instance\'s own memory, the shared Redis hash, and PostgreSQL.',
      'Memory holds only facts that never change: space ids, vehicle owners and plates, and a sold-out day\'s 80 bookings.',
      'A missing entry means "unknown", never "free". Instances can know different amounts, never different facts.',
      'Weak spot: a manual database delete needs a Redis flush and an instance restart (README runbook).',
    ],
  },
  b02: {
    use: 'Is it really first come, first served?',
    points: [
      'PostgreSQL guarantees no double booking under all conditions.',
      'The Redis fair lock adds FIFO per space, in the order Redis receives the lock requests, across instances.',
      'Four integration tests passed on 29 Nov: FIFO across instances; waiters served in arrival order until one can pay; the next in line gets the space when the holder cannot pay; waiters behind a booking are answered without a transaction.',
      'Not guaranteed: any order before Redis (network, load balancer, cold starts, each instance\'s clock at 20:00), and a global order across different spaces.',
    ],
    qa: [
      ['What did the GCP race show?', '41 of 80 spaces went to the first request Cloud Run received; the other winners were received a median of 2 ms later. An observation, not a verdict: request logs cannot show the Redis queue order.'],
    ],
  },
  b03: {
    use: 'What if Redis or the database fails?',
    points: [
      'Every failure either answers 503 (safe to retry, because requests are idempotent) or briefly loosens coordination, never correctness: PostgreSQL still decides.',
      'The availability risk: Memorystore Basic has no replica, so bookings pause until it is back.',
      'Fixes: Memorystore Standard tier, or a database-only fallback (still correct, but not FIFO).',
    ],
  },
  b04: {
    use: 'What happens on a retry or a double click?',
    points: [
      'Reservations: vehicle + date is a natural key; an identical retry returns the original reservation with 201 and no charge.',
      'Deposits: the client sends a UUID Idempotency-Key; UNIQUE (user_id, idempotency_key) in the ledger; the same key with a different amount → 422.',
      'Benchmark: 111 HTTP 201 answers for 80 reservations; the extra ones were safe repeats, with no extra charge in the audit.',
    ],
  },
  b05: {
    use: 'Questions about the data model.',
    points: [
      'The two unique constraints on reservations and the CHECK on the wallet balance make double booking and negative balances impossible.',
      'Flyway V1–V4; migrations are immutable once deployed; V4 added a surrogate id and a version column, backward compatible.',
    ],
  },
  b06: {
    use: 'How do you know it works?',
    points: [
      '80 unit tests without Docker; 81 integration tests with real PostgreSQL 17 and Redis 7.2 in Testcontainers.',
      'A money and booking audit runs after every integration test.',
      'The deploy script runs both suites before every deploy.',
      'Last runs: unit tests on 28 Nov, integration tests on 29 Nov; zero failures.',
    ],
  },
  b07: {
    use: 'How do the GCP load tests work?',
    points: [
      'Seed 5,000 users through the public API; a 20-second connect phase (not measured); 1,500 req/s for 180 s; SQL audit; Cloud Monitoring per minute.',
      'k6 on VM lt-k6 in the same region, 4,000 virtual users; its CPU, memory and TCP are checked after every run.',
      'Business rejections (409) are expected answers; 503 and 429 count as failures.',
      'The race has functional pass/fail checks: all 1,000 take part, exactly 80 win, 920 get "lot full", no technical errors.',
    ],
  },
  b13: {
    use: '"Show me the autoscaling", "Can the database handle it?" or "What are the dips in the chart?"',
    points: [
      'Three instances before the window. In the opening minute CPU p99 reached 63% and 125 of 200 requests per instance, and Cloud Run added two; then three instances carried 1,500 req/s at a server p95 of 10 ms.',
      'Cloud SQL peak 22% CPU, 42 of 300 connections, 317 transactions/s; booking transactions are capped at 10 by the permits.',
      'The load generator stayed far below its limits: CPU 53%, memory 17%, 0.01% retransmits.',
      'Chart dips on slide 14 (to about 1,220–1,260 per second): 5-second sampling. k6 started 269,914 of 270,000 iterations (99.97%, threshold 99%) and dropped none. The 10-second spike (about 1,650 per second) is the opening answers completing together.',
    ],
  },
  b09: {
    use: 'What did you tune, and why?',
    points: [
      'Each change came from a measurement or an incident: the hidden instance cap (decision 34), the regional quota (max 10), the lock wait (3 s gave 53% 503s locally → 10 s), Redisson retries (1 → 3), the extra semaphores (removed), the connect phase, and the load generator (Cloud Build tops out near 500 req/s → a VM).',
    ],
  },
  b10: {
    use: 'Questions about cost.',
    points: [
      'List prices for asia-southeast1, November 2026, from docs/m3-gcp-setup.md; not the billing report.',
      'Cloud SQL dominates the standing cost; Memorystore cannot be paused, only deleted.',
      'The min-3 figure is my own estimate: 2 extra idle instances × ~$0.050/h × 730 h ≈ $73 a month.',
      'The load-test VM costs about 24 cents an hour while running, about 175 dollars a month if left on.',
    ],
  },
  b11: {
    use: 'Which requirements are still open?',
    points: [
      'Each pending decision is implemented with a default and isolated, so a different answer is a small change.',
      'A: the KMS password rule. B: timezone and window. D: several cars per user. E: cancellation, which is a feature, not a toggle (the cache relies on bookings never being cancelled).',
      'C, the meaning of first come, first served, is resolved by the Redis fair lock.',
    ],
  },
};

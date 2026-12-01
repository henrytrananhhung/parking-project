// Speaker notes: the single source for the PowerPoint notes (Presenter View) and for speaking-script.md.
//
// Main slides, in this order in the notes:
//   time     target speaking time for the slide (guidance, not a strict limit)
//   shorten  optional: how to shorten this slide when running behind
//   open     opening sentence (spoken)
//   points   key talking points (spoken)
//   why      engineering rationale and trade-offs (spoken)
//   next     transition to the next slide, or into the demo (spoken)
//   tip      optional presenter tip (not spoken)
//   qa       [question, short answer] pairs: IF ASKED, not part of the main talk
// Live demo slides (d1, d2, d3): time, shorten?, prep (before the talk), open (spoken), steps [{ do, see, say }],
//   commands? [[label, command]], waiting? (spoken while something runs), expect?, fallback,
//   back (when and how to return to PowerPoint), next (spoken, back on the slides), qa.
// Appendix slides: use (the question that leads there), points (the answer), qa (follow-ups); no time.
// Slide references: {#id} = slide number, {@id} = appendix label and number (resolved in build-deck.js).
// Only open, points, why, next and, on demo slides, the steps' say and waiting count as spoken words.
'use strict';

module.exports = {
  s01: {
    time: '0:20',
    open: 'Good morning, everyone, and thank you for coming.',
    points: [
      'My probation project: a parking reservation system on Google Cloud, where a thousand drivers compete for 80 spaces at eight in the evening.',
      'The goal: every booking correct and fair under that burst, and proven at 1,500 requests per second.',
    ],
    next: 'Here is the plan.',
  },
  agenda: {
    time: '0:30',
    open: 'Five parts, about twenty-three minutes, with three short live demos.',
    points: [
      'What we needed, the architecture and why, the engineering problems and my solutions, how I verified them, and how it runs, with what I owned.',
    ],
    why: ['For every decision I follow the same thread: the problem, why a simpler way fails, the decision, the trade-off, and the proof.'],
    next: 'First, what did we need to build?',
  },
  req: {
    time: '1:10',
    shorten: 'If behind: read only the row names and the three status chips (about 30 seconds).',
    open: 'Not just a booking button: a whole system.',
    points: [
      'The brief asked for login with encrypted passwords, license plates, deposits, a board of all 80 spaces with the last three plate characters, and booking at eight with ten dollars paid at once.',
      'It asked for first come, first served decided by the backend, one space per vehicle, no duplicate bookings, and 1,500 transactions per second for three minutes, with autoscaling.',
      'And it required Cloud Run, Cloud SQL with a private IP and SSL only, and KMS.',
    ],
    why: [
      'The right column is what I added, because a real system needs it: retries that never charge twice, a balance that can never go negative, database load that stays bounded, secrets outside the code, and a deploy that runs every test first.',
      'All twenty-one requirements I track are verified. Two wait for your reading of the wording, and one infrastructure gap is known: Redis without TLS.',
    ],
    next: 'Next, the architecture and the technology choices behind it.',
    qa: [
      ['Which two need a mentor decision?', 'A: is BCrypt plus Cloud KMS encryption of the hash what "AES/RSA" means? B: the 20:00 window in the Vietnam timezone. Both are implemented with a default and isolated ({@b11}).'],
      ['Where is the full list?', 'Appendix {@reqs}: every requirement with its status; the evidence per row is in requirement-verification.md.'],
      ['Can one user book several spaces?', 'Yes, with different cars: the limit is per vehicle, as the brief says. It is pending mentor decision D.'],
    ],
  },
  arch: {
    time: '1:50',
    open: 'Here is the shape of the system, and the four kinds of decisions behind it.',
    points: [
      'It is one container on Cloud Run: the Angular page and the Spring Boot API together. One URL, no cross-origin setup, one deploy.',
      'PostgreSQL is the source of truth: its constraints decide every booking. Redis only coordinates the instances: a queue per space, a limit on database work, and a shared cache.',
      'Cloud Run, Cloud SQL and KMS were required by the brief. Java 21 with Spring Boot, PostgreSQL, Angular and Redis with Redisson were my choices.',
    ],
    why: [
      'Spring Boot gives me declarative transactions and a ready login-token resource server, and Java 21 virtual threads make waiting cheap: a request that waits for a lock does not hold an operating-system thread.',
      'PostgreSQL, because unique constraints and an insert that ignores conflicts decide a booking in one statement. Redisson, because it has a fair lock and an expiring semaphore ready-made, so I did not write my own.',
      'The trade-off of one container: the frontend scales with the backend. At this size that is fine; if it grew, I would serve it from Cloud Storage with a CDN.',
      'The last row are settings I measured, not guessed: pool and permits from local load tests, the lock wait after a test with too many "busy" answers, and the database size from measured CPU.',
    ],
    next: "Let me show you the app working, so you know what we're talking about.",
    qa: [
      ['Why Java and Spring Boot rather than something lighter?', 'The work is transactions, security and SQL; Spring gives all three ready and well tested. Virtual threads remove the usual cost of blocking code. Other stacks were not evaluated: the brief allowed any language.'],
      ['Why Redisson and not Spring Data Redis?', 'Spring Data Redis has no fair lock or expiring semaphore; Redisson has both, and its lock scripts check the owner before deleting. Decision 27.'],
      ['Why not separate frontend and backend services?', 'One container is simpler at this size: one URL, no CORS, one deploy (decision 1). If the frontend grew, I would serve it from Cloud Storage with a CDN.'],
      ['Where are all the technology decisions?', 'Appendix {@tech}, with each choice marked required, selected or measured, and its alternatives with their real status.'],
    ],
  },
  d1: {
    time: '2:00',
    shorten: 'If behind: skip step 6 and say "a failed booking costs nothing" (saves about 20 seconds).',
    prep: [
      'Live service in demo mode (profiles gcp,demo): check with the read-only command in demo-checklist.md.',
      'Pre-open Window A (normal browser): the live URL https://parking-reservation-866340516434.asia-southeast1.run.app, logged out.',
      'Pre-open Window B (private window): logged in as demo2 (password: README, "Demo instructions"), board loaded; demo2 holds no booking for tomorrow.',
      'Both windows side by side on the projector display. Two fresh plates on a card, e.g. 51G-1203.01 and 51G-1203.02.',
      'Local fallback ready if the network is doubtful (demo-guide.md, Demo 1 fallback).',
    ],
    open: 'This is the live system on Cloud Run, in demo mode: the booking window is open all day. Every other rule is the same, and no client can change the time check.',
    steps: [
      { do: 'Window A: register a new user, e.g. probation-1203 (this logs you in).', see: 'balance $0.00, 80 green spaces for tomorrow.', say: "Here's the board: 80 spaces for tomorrow." },
      { do: 'Add plate 1, typed as 51g-1203.01, then deposit 15.', see: 'plate shown as 51G120301; balance $15.00.', say: 'Plates are normalized and unique, and a retried deposit is credited once.' },
      { do: 'Click space 7, confirm.', see: '"$10.00 deducted", balance $5.00, space 7 blue with the plate suffix.', say: 'The money is taken in the same transaction as the booking.' },
      { do: 'Window B, within 15 seconds: click space 7, confirm.', see: '"This parking space is already reserved for that date."', say: 'The browser can be out of date. The backend decides.' },
      { do: 'Window A: same car on another free space.', see: '"This vehicle already has a reservation for that date." Balance still $5.00.', say: 'One space per car per day.' },
      { do: 'Optional, if on time: add plate 2, select it, click a free space.', see: '"Insufficient balance. A reservation costs $10." The space stays green.', say: 'A failed booking costs nothing: the transaction rolls back.' },
    ],
    fallback: [
      'Step 4 says "vehicle already has a reservation": demo2 already booked tomorrow. Say "that\'s the per-car rule" and move on.',
      'Missed the 15-second refresh: space 7 is already grey in Window B, which shows the board updates. Move on.',
      '"Reservations open at 20:00": the service is not in demo mode. Switch to the local fallback; never redeploy during the talk.',
      'Site unreachable or very slow: local fallback (docker compose up -d; bootRun; npm start; http://localhost:4200).',
      'Any problem: give it 30 seconds, then use the fallback. Do not debug live.',
    ],
    back: 'After step 5, or step 6 if on time (about 2 minutes in): Alt+Tab to PowerPoint (still on this demo slide) and press → for slide {#chal}.',
    next: "That's the product and its rules. Now, why is eight o'clock hard?",
    qa: [
      ['If the demo opens at midnight, how is the 8 PM rule enforced?', 'Demo mode only sets the opening time to 00:00 through a configuration profile. The same code checks the window, and there is no API to change it. Unit and integration tests cover the real 20:00 rule.'],
    ],
  },
  chal: {
    time: '1:30',
    open: "These are the six problems that make eight o'clock hard. None of them exists with one user at a time.",
    points: [
      'A thousand clicks arrive within about thirty milliseconds, spread over several Cloud Run instances.',
      'The obvious code, check that the space is free and then insert, lets two requests both see "free", and both win.',
      'First come, first served needs one queue, but no single instance sees all the requests.',
      'The booking and the payment must succeed or fail together, and every cache must agree with the database.',
      'The traffic jumps from nothing to 1,500 requests per second, and new instances need time to start.',
      'And every new instance brings its own database connections, so scaling out can overload the database.',
    ],
    why: [
      'A lock inside one server, or a check in one server\'s memory, does not help: the next request may land on another instance.',
      'So the rule I designed for: correctness must not depend on timing, on the number of instances, on retries, or on failures.',
    ],
    next: 'First, correctness: how the database makes double booking impossible.',
    qa: [
      ["Isn't this a simple CRUD app?", 'Functionally, yes. The difficulty is the one-second burst: a thousand writes to 80 rows, from several instances, with money involved.'],
      ['Why not one big instance?', 'One instance would make ordering easy, but it caps capacity and is a single point of failure, and the brief asks to make good use of autoscaling.'],
      ['Show me the double-booking race.', 'Appendix {@s08}: Alice and Bob, step by step.'],
    ],
  },
  corr: {
    time: '2:20',
    open: 'Correctness first. The database makes double booking and double charging impossible, not just unlikely.',
    points: [
      'Every booking is one transaction with three steps: claim the space, charge ten dollars, write the ledger.',
      'The claim is an insert guarded by two unique rules: one booking per space per day, and one per vehicle per day. If a booking already holds the space, the insert simply does nothing, and that is an answer, not an error.',
      'The charge is a conditional update: subtract ten dollars only if the balance is at least ten. If no row changes, the whole transaction rolls back, so a failed booking costs nothing.',
      'Retries are safe. Repeating a booking returns the original reservation without a second charge, and a deposit carries a key, so a retried deposit is credited once.',
    ],
    why: [
      'Why not the simple way? Check-then-insert lets two requests both see "free". Read the balance, then write, loses updates. And a plain retry books or pays twice.',
      'Row locks or the strictest isolation level would also prevent double booking, but they add locking or retry loops. Unique constraints are correct at the default isolation level.',
      'For bookings I used the natural key, vehicle and date, instead of a separate idempotency table. Deposits have no natural key, so their key is required: a client that forgets it would silently credit twice.',
      'The proof: twenty users on one space give exactly one winner; thirty dollars and ten parallel bookings give exactly three; and the audit after every test and load run found zero violations.',
      'The trade-off: PostgreSQL-specific SQL, and every attempt still costs a database transaction. The next slide is how I keep that cost bounded.',
    ],
    next: 'Correctness is solved. Now fairness and capacity: what happens when a thousand requests hit this at once.',
    qa: [
      ['Why not SELECT … FOR UPDATE or SERIALIZABLE?', 'Both prevent double booking, but neither gives first-come order, and SERIALIZABLE turns contention into retries. Constraints plus ON CONFLICT are correct at READ COMMITTED, with no retries. This is my reasoning; I did not build those variants.'],
      ['Why ON CONFLICT instead of catching the error?', 'A unique violation aborts the whole PostgreSQL transaction. ON CONFLICT keeps it usable for the "is this my own retry?" lookup (decision 23).'],
      ['Why not optimistic locking with @Version?', 'Every entity has a version column as a safety net, but the booking needs no read-modify-write: the insert and the conditional update are single statements (decisions 22 and 24).'],
      ['What if the balance check and the insert race?', 'They are one transaction. The UPDATE locks the wallet row until commit, and a CHECK constraint keeps the balance at zero or above.'],
      ['Where are the details?', 'The transaction: {@s09}. Retries: {@b04}. Tables and constraints: {@b05}. Failure cases: {@b03}.'],
    ],
  },
  conc: {
    time: '2:45',
    open: 'Correctness alone is not enough: a thousand requests would all queue at the database. These six layers turn the burst into fair, bounded work, and each one fixes one problem.',
    points: [
      'Cloud Run adds instances for the burst, and Java virtual threads make waiting cheap: up to two hundred requests per instance can wait without blocking real threads.',
      'Caches answer the easy cases. Once a space is taken, the answer comes from Redis, or from the instance\'s own memory once the day is sold out, with no SQL. They hold only committed facts, so they can never say "free" by mistake.',
      'A fair lock per space, in Redis, is the queue: first in, first out, shared by every instance. That is our first come, first served.',
      'One global semaphore of ten permits limits booking transactions to ten at a time, whatever the number of instances. Each permit has a lease, so a crashed instance cannot leak one.',
      'HikariCP is the hard limit inside each instance, and the deploy script checks the connection budget: 210 of 300 connections, even while two versions overlap. PostgreSQL then decides, as on the last slide.',
    ],
    why: [
      'Why not JVM locks? A Java lock only orders requests inside one instance. With three to ten instances, two requests for the same space would still race; the database stays correct, but first come, first served is lost.',
      'Why not just HikariCP? The pool limits each instance, so the total grows with every new instance, and a pool knows nothing about arrival order.',
      'The trade-offs: bookings now need Redis. Without it they answer 503, "try again", while deposits and the board keep working. And a lease can expire under a very slow holder; then PostgreSQL still decides, so correctness never depends on Redis.',
      'Configuration: the deploy default is one to ten instances; the benchmark ran with a minimum of three. Pool ten and ten permits in both.',
    ],
    next: 'Does it hold when a thousand people click at once? Let me show you live.',
    qa: [
      ['Is it really first come, first served?', 'Per space, yes: in the order Redis receives the lock requests, across instances, proven by four integration tests. No order before the request reaches Redis, and no global order across spaces ({@b02}).'],
      ['What if Redis goes down at eight?', 'Bookings fail closed with 503 and Retry-After; deposits, login and the board keep working. The fix is Memorystore Standard tier with failover ({@b03}).'],
      ['Why ten permits?', 'From the local load tests; the pool of 10 per instance must be at least the permits, because one instance may hold all of them. The 1,500 req/s benchmark ran with these settings.'],
      ['Did you try other designs?', 'Yes: separate semaphores for deposits and reads were tried and removed, because HikariCP already limits them (decision 27). The lock wait started at 3 seconds, which gave 53% "busy" answers in a local test, so it is 10 seconds now ({@b09}).'],
      ['How do the lock and the permits behave on failure?', 'Lock: {@lock}. Permits: {@permit}. Caches: {@b14}.'],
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
      'Behind the scenes, every request goes through the layers on the slide: cache, fair lock, permit, database.',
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
    back: 'After the audit result (about 2:30 in): Alt+Tab to PowerPoint (still on this demo slide) and press → for slide {#verify}.',
    next: 'That was my laptop. Here is the evidence from Google Cloud.',
    qa: [
      ['Is the laptop race the same code as on GCP?', 'Yes, the same application; only PostgreSQL and Redis are local containers, with 10 permits as on GCP.'],
    ],
  },
  verify: {
    time: '1:50',
    open: 'Here is the proof, all from Google Cloud, with the load generator on a VM in the same region.',
    points: [
      'The race: a thousand users ready, first clicks within thirty milliseconds. Exactly 80 bookings, 920 correct "lot full" answers, zero technical errors, done in five point four seconds. The audit found no double booking and no wrong charge.',
      'First come, first served is proven by four integration tests that run extra Redisson clients as separate instances; the race shows the whole system holds at scale.',
      'The benchmark: 1,500 requests per second for 180 seconds. We measured 1,499.4, every one of the ten k6 limits passed, nothing dropped, no errors. p95 stayed under 50 milliseconds and p99 under 1.4 seconds, against limits of one and two seconds.',
      'Cloud Run went from three instances to five for the opening minute and back to three; the database peaked at 42 connections and 22 percent CPU.',
      'And 161 automated tests, 80 unit and 81 integration with real PostgreSQL and Redis, run before every deploy.',
    ],
    why: [
      'One distinction matters: 1,500 per second is HTTP requests, not bookings. 189,030 booking attempts produced exactly 80 bookings, because the lot has 80 spaces. Every other attempt got the correct "already taken" answer, fast. That is the real eight o\'clock pattern: people keep clicking after the sell-out.',
    ],
    next: 'Next, how it runs on Google Cloud, and what it costs.',
    qa: [
      ['Most requests were rejections. Is 1,500 TPS real?', 'Yes, it is the 8 PM scenario: people keep clicking after the sell-out, and every click needs a correct, fast answer. Board reads and deposits are real work; Cloud SQL ran up to 317 transactions per second.'],
      ['What exactly did k6 check?', 'Ten limits, all passed: started ≥ 99% (269,914 of 270,000), dropped ≤ 270 (0), failures 0, failure rate < 1% (0), and p95 < 1 s and p99 < 2 s on each of the three endpoints ({@s13}).'],
      ['Does the race prove first come, first served?', 'Not by itself: request logs cannot show the Redis queue order. In the logs, 41 of 80 spaces went to the first request Cloud Run received; the other winners arrived a median of 2 ms later. FCFS rests on the integration tests ({@b02}).'],
      ['Did any race request fail?', 'Four requests got a "busy, retry" 503 on the way and succeeded on retry, so the final outcomes had zero technical errors. 1,481 booking requests, all answered ({@race}).'],
      ['Is the load generator a bottleneck?', 'No: VM CPU peak 53%, memory 17%, 0.01% TCP retransmits, 0 connection failures ({@b13}).'],
      ['Why min 4 in the race and min 3 in the benchmark?', 'They are separate runs on 29 Nov, each recorded with its own configuration ({@config}). The requirement result is the benchmark at min 3.'],
      ['Was the race really at 20:00?', 'No, a simulated opening with the demo profile. The 20:00 rule has its own tests: ReservationWindowTest and ReservationWindowIT.'],
    ],
  },
  ops: {
    time: '1:40',
    shorten: 'If behind: say the Cloud Run sentence, the deploy point and the one-line cost balance (about 50 seconds).',
    open: 'Now operations: how it is secured, deployed, watched and paid for.',
    points: [
      'Cloud Run was required, and it fits: one stateless service with a daily spike. It gives autoscaling, HTTPS and revisions with no cluster to run.',
      'Security: the database and Redis have private IPs only, the database accepts SSL only, secrets live in Secret Manager, passwords are BCrypt hashes encrypted with KMS, and one service account has only the roles it needs.',
      'Deployment is one script: it checks quotas, Redis and the connection budget, runs all 161 tests, builds through Cloud Build and starts a new revision. Rollback means sending traffic back to the previous revision, which works because schema changes stay backward compatible.',
      'Capacity: the deploy script refuses settings that could exceed 300 database connections, and every load-test report reads Cloud Monitoring.',
    ],
    why: [
      'Cost at list prices is about 225 dollars a month with a minimum of one instance, mostly Cloud SQL. Three warm instances all month would add about 73 dollars, my estimate. So the balance: one instance normally, more only around eight o\'clock. Correctness never depends on capacity; only speed does.',
      'Known gaps, openly: no alert policies yet, rollback is manual and traffic switches at once, and Redis has no TLS and no replica.',
    ],
    next: "Let me show you the benchmark run from Google's side, in the console.",
    qa: [
      ['Why Cloud Run, not GKE or Compute Engine?', 'Cloud Run was required, and it fits one stateless HTTP service with a daily spike: HTTPS, autoscaling, revisions and rollback without running a cluster. GKE would add a cluster to operate; on Compute Engine I would build autoscaling and rollouts myself. That is my reasoning; I did not prototype either.'],
      ['What can the runtime service account do?', 'parking-run-sa: Cloud SQL client, log and metric writer, access to the three secrets, and encrypt/decrypt on the one KMS key. Nothing else.'],
      ['How does Cloud Run reach Cloud SQL?', 'Direct VPC egress into parking-vpc, then the Cloud SQL Java Connector over TLS to the private IP. Cloud SQL accepts encrypted connections only ({@s05}).'],
      ['Is BCrypt plus KMS "encrypted with AES/RSA"?', 'That is my interpretation: KMS uses AES-256-GCM, with the username as additional data. It is pending your confirmation (A); only PasswordCipher and AuthService would change.'],
      ['Why does Redis have no TLS?', 'It is on the private network with AUTH, and the client had no TLS settings yet (decision 35). It is on the list.'],
      ['How safe is a deploy?', 'Tests and budget checks run first, but traffic moves at 100% at once and deploys run from my laptop. Next: --no-traffic deploys with a smoke test, and a CI pipeline.'],
      ['What is the live configuration right now?', 'I do not quote it on the slides: the deploy default is min 1 / max 10, the benchmark ran at min 3. The minimum changes between sessions, so I check it with gcloud run services describe before the talk ({@config}).'],
      ['Why min 3 and max 10?', 'Max 10 is the regional quota for Cloud Run with Direct VPC egress; the connection budget would only bind at 15. Min 3 is what the benchmark ran with. Each extra idle instance costs about 36 dollars a month ({@s11}).'],
    ],
  },
  d3: {
    time: '1:40',
    shorten: 'If behind: show only tabs 2 and 3 (metrics and Cloud SQL), about 1 minute.',
    prep: [
      'Pre-open the GCP Console tabs in this order, signed in to the right Google account, time range 2026-11-29 14:48–15:00 (UTC+7) already set: 1 Cloud Run revisions, 2 Cloud Run metrics, 3 Cloud SQL overview, 4 Compute Engine VM instances, 5 Memorystore, 6 Secret Manager (list). URLs in demo-guide.md, Demo 3.',
      'Screenshots of every view from the rehearsal, open in a background window as fallback.',
      'Show only; change nothing; never open a secret value.',
    ],
    open: "This is the benchmark run from Google's side.",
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
    back: 'After tab 4 (about 1:40 in), or after tab 6 if time allows: Alt+Tab to PowerPoint (still on this demo slide) and press → for slide {#own}.',
    next: 'So the console confirms the report. To finish: what I owned and what I learned.',
    qa: [
      ['Is the live minimum still 3?', 'Probably not: after testing it goes back to 1 to save cost. The benchmark ran at min 3; the slides keep the configurations apart ({@config}).'],
      ['Why show a recorded run instead of a live load test?', 'A three-minute 1,500 req/s run costs time and money and needs fresh test data; the recorded run has the full evidence and Cloud Monitoring keeps the metrics for about six weeks.'],
    ],
  },
  own: {
    time: '1:30',
    shorten: 'If behind: say the decisions column and the summary line; skip the AI details (about 45 seconds).',
    open: 'To finish: what I owned, how I used AI, and what I learned.',
    points: [
      'My decisions: correctness lives in the database and Redis only coordinates; bookings fail closed rather than run uncoordinated; sizes were measured and are enforced by the deploy script; and I built the race, the audit and the load-test tooling that proves it.',
      'AI was a project requirement. Claude Code drafted most of the code, tests and scripts. I set the limits, reviewed every plan, decided, and ran every GCP command myself. My trust came from tests, audits and measurements, not from the AI.',
      'Lessons: put correctness in the database first; measure the measurer, because the load generator can be the bottleneck; and cloud limits, quotas and connections, shape the design.',
    ],
    why: [
      'Still open: alerts, Redis with a replica and TLS, a CI pipeline with gradual rollouts, scheduled minimum instances at eight, and your decisions A to E.',
      'Every requirement in the brief is met and verified; the password rule waits for your confirmation.',
    ],
    next: "Thank you. I'm happy to take your questions.",
    tip: 'Stay on this slide during Q&A. For the appendix index, click "Appendix index" (bottom right) or type {#aidx} and press Enter. On every appendix slide, "◂ Appendix index" brings you back; type {#own} and press Enter to return here.',
    qa: [
      ['How did you validate AI output?', 'Tests, the SQL audit after every load test, Cloud Monitoring data, the load generator\'s capacity report, and reading the code and plans ({@s16}).'],
      ['Give an example of a correction.', 'No secrets in logs, the right timezone, immutable migrations, atomic registration; and the first deploy at 12 instances hit the regional quota, so I set max 10.'],
      ['What would you do differently?', 'Set up an in-region load generator on day one, and ask for the mentor decisions (A to E) on day one.'],
      ['What next with another week?', 'Memorystore Standard and Cloud SQL HA, per-user rate limiting, metrics with alerts, a CI pipeline with no-traffic deploys, and scheduled minimum instances around 20:00 ({@s17}).'],
    ],
  },

  // ===== Appendix: for questions only =====
  aidx: {
    use: 'Navigation: every appendix slide, by topic.',
    points: [
      'A: architecture and technology. B: correctness and data consistency. C: concurrency and performance. D: verification and performance. E: operations, security and cost. F: requirements and ownership.',
    ],
  },
  tech: {
    use: 'Why did you choose these technologies? What alternatives did you consider?',
    points: [
      'Required by the brief: Cloud Run, Cloud SQL and KMS. My choices: PostgreSQL as the Cloud SQL engine, Java 21 with Spring Boot, Angular in the same container, and Redis with Redisson.',
      'Each choice serves a need of this project: constraints and ON CONFLICT for correctness, transactions and security from Spring, virtual threads for cheap waiting, a fair lock and an expiring semaphore from Redisson.',
      'Alternatives, honestly: some were tried and removed (separate semaphores, the Cloud Build load generator), some are reasoning only (GKE, Compute Engine), and some were not evaluated (MySQL, other languages).',
    ],
  },
  s05: {
    use: 'Show me the whole GCP setup.',
    points: [
      'Path one, a user: the browser calls Cloud Run over HTTPS. That is the only public door.',
      'Cloud Run reaches the data through Direct VPC egress, a private link into our network. Cloud SQL and Memorystore have private IPs only.',
      'Cloud Run also reads three secrets from Secret Manager, encrypts password hashes with Cloud KMS, and sends logs and metrics to Cloud Logging and Monitoring.',
      'Path two, deploy: Cloud Build builds the image, Artifact Registry stores it, and Cloud Run starts a new revision.',
      'Paths three and four go through IAP, which checks my Google login before it opens an SSH tunnel: to the load-test VM, and to an admin bastion with no public IP.',
    ],
    qa: [
      ['Why not keep everything in one VPC?', 'It is one VPC, parking-vpc. Cloud SQL and Memorystore are Google-managed and attach to it through Private Services Access, a private peering to Google\'s network.'],
      ['Network or identity: which protects what?', 'The private network decides who can reach the database; the service account and IAM decide who may use a secret or the KMS key.'],
    ],
  },
  b01: {
    use: 'What exactly happens to one request?',
    points: [
      'Walk the rows top to bottom.',
      'No database connection is held while waiting for Redis: reserve() runs with propagation NEVER; the transaction is ReservationBookingService.book().',
      'Every wait is bounded (lock 10 s, permit 3 s, pool 3 s), so the worst case is a 503 with Retry-After, never a hang.',
    ],
  },
  b05: {
    use: 'Questions about the data model.',
    points: [
      'The two unique constraints on reservations and the CHECK on the wallet balance make double booking and negative balances impossible.',
      'Flyway V1–V4; migrations are immutable once deployed; V4 added a surrogate id and a version column, backward compatible.',
    ],
  },
  s08: {
    use: 'Why is double booking a real risk?',
    points: [
      "Alice and Bob click space 7 at exactly eight o'clock.",
      'A naive backend reads first: is space 7 free? Yes, for both. Then it writes a booking for both. Space 7 is sold twice.',
      'At eight this can happen hundreds of times per second, on up to ten servers, so a lock inside one server does not help.',
      'Three goals follow: correctness (slide {#corr}), fairness and capacity (slide {#conc}).',
    ],
  },
  s09: {
    use: 'How exactly does the database decide?',
    points: [
      'Every booking is one transaction with three steps.',
      'One: claim the space with an insert that says "on conflict, do nothing". Two unique rules, one booking per space per day and one per car per day, mean only one insert can win.',
      'Two: take the money with a conditional update: minus ten dollars only if the balance is at least ten. If nothing changes, the whole transaction rolls back.',
      'Three: write the payment to a ledger.',
      'It is correct no matter how many servers run, because the database enforces it. Retries are safe: the same request again returns the same reservation, with no second charge.',
    ],
    qa: [
      ['Why not SELECT … FOR UPDATE or SERIALIZABLE?', 'Both prevent double booking, but neither gives first-come order, and SERIALIZABLE turns contention into retries. Constraints plus ON CONFLICT are correct at READ COMMITTED, with no retries.'],
      ['Why ON CONFLICT instead of catching the error?', 'A unique violation aborts the whole PostgreSQL transaction. ON CONFLICT keeps it usable for the "is this my own retry?" lookup.'],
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
  b02: {
    use: 'Is it really first come, first served?',
    points: [
      'PostgreSQL guarantees no double booking under all conditions.',
      'The Redis fair lock adds FIFO per space, in the order Redis receives the lock requests, across instances.',
      'Four integration tests passed on 29 Nov: FIFO across instances; waiters served in arrival order until one can pay; the next in line gets the space when the holder cannot pay; waiters behind a booking are answered without a transaction.',
      "Not guaranteed: any order before Redis (network, load balancer, cold starts, each instance's clock at 20:00), and a global order across different spaces.",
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
  s10: {
    use: 'Walk me through the Redis coordination.',
    points: [
      'Picture the car park: every space has its own queue at the gate, and the whole car park has only ten cashier desks.',
      'First, the time window, checked with no I/O.',
      'Second, a cache of confirmed bookings: once a space is taken, later requests get their answer without a transaction.',
      'Third, the queue per space: a fair lock, first in, first out, shared by all servers.',
      'Fourth, ten permits: at most ten booking transactions at once, however many servers run. Then the database decides.',
      'The trade-off: if Redis is down, bookings answer 503, "try again". They never skip the queue. Our Redis has no replica, so an outage would pause bookings.',
    ],
  },
  lock: {
    use: 'How does the fair lock work, and what if something fails?',
    points: [
      'One Redisson fair lock per space and date. Requests from every instance join one queue and are served first in, first out, in the order Redis receives them.',
      'Waits are bounded at 10 seconds, then the answer is 503 "busy, retry". I measured why: one space drains about 3 ms per waiter, and a 3-second wait gave 53% "busy" answers in a local test.',
      'The lease is explicit, 20 seconds, with no watchdog. Unlock runs as a Redisson Lua script that deletes the lock only for its owner.',
      'A crashed instance blocks its space for at most the lease plus the wait. If Redis gives an ambiguous error, the same thread retries once and a double hold is dropped.',
    ],
  },
  permit: {
    use: 'How do the permits work? What if an instance crashes?',
    points: [
      'One global semaphore of 10 permits limits booking transactions, whatever the instance count. Its name contains the size, so every instance uses the same budget.',
      'A request takes a permit while holding its space lock, waits at most 3 seconds, and holds it for one transaction with a 15-second lease. It releases it in a finally block.',
      'A crashed instance cannot leak a permit: the lease expires. If Redis loses its data, the semaphore is re-created; for a moment up to twice the budget can run, but old releases are ignored, so the count never inflates.',
      'Each instance\'s pool of 10 must be at least the permits, because one instance can hold all ten.',
    ],
  },
  b14: {
    use: 'What is cached, and can two instances disagree?',
    points: [
      "Three levels: each instance's own memory, the shared Redis hash, and PostgreSQL.",
      "Memory holds only facts that never change: space ids, vehicle owners and plates, and a sold-out day's 80 bookings.",
      'A missing entry means "unknown", never "free". Instances can know different amounts, never different facts.',
      'Weak spot: a manual database delete needs a Redis flush and an instance restart (README runbook).',
    ],
  },
  b09: {
    use: 'What did you tune, and why?',
    points: [
      'Each change came from a measurement or an incident: the hidden instance cap (decision 34), the regional quota (max 10), the lock wait (3 s gave 53% 503s locally → 10 s), Redisson retries (1 → 3), the extra semaphores (removed), the connect phase, and the load generator (Cloud Build tops out near 500 req/s → a VM).',
    ],
  },
  b06: {
    use: 'How do you know it works?',
    points: [
      '80 unit tests without Docker; 81 integration tests with real PostgreSQL 17 and Redis 7.2 in Testcontainers.',
      'A money and booking audit runs after every integration test.',
      'The deploy script runs both suites before every deploy.',
      'Recorded runs: unit tests on 28 Nov, integration tests on 29 Nov; re-run on 30 Nov on the presented develop branch with the same counts; zero failures.',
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
  s13: {
    use: 'Show me the benchmark in detail: throughput and latency per endpoint.',
    points: [
      'The mix is 70 percent bookings, 20 percent board reads and 10 percent deposits. k6 ran on a VM in the same region, so we measure the service, not my network.',
      '1,499.4 requests per second, 99.96 percent of the target, for the full three minutes. Every k6 threshold passed, exit code zero: no dropped iterations, no unanswered requests, no 503.',
      'Bookings: p95 25 milliseconds, p99 1.2 seconds. Board reads: 21 milliseconds and 1.1 seconds. Deposits: 46 milliseconds and 1.3 seconds. All under the one- and two-second limits.',
      '189,030 booking requests made exactly 80 bookings, because the lot sells out within seconds. The rest were correct "already taken" answers.',
    ],
    qa: [
      ['What are the dips in the chart?', '5-second sampling: the neighbouring samples are slightly above 1,500, k6 started 269,914 of 270,000 iterations and dropped none. The spike at 10 s is the opening answers completing together.'],
    ],
  },
  b13: {
    use: '"Show me the autoscaling" or "Can the database handle it?"',
    points: [
      'Three instances before the window. In the opening minute CPU p99 reached 63% and 125 of 200 requests per instance, and Cloud Run added two; then three instances carried 1,500 req/s at a server p95 of 10 ms.',
      'Cloud SQL peak 22% CPU, 42 of 300 connections, 317 transactions/s; booking transactions are capped at 10 by the permits.',
      'The load generator stayed far below its limits: CPU 53%, memory 17%, 0.01% retransmits.',
      'Chart dips on {@s13} (to about 1,220–1,260 per second): 5-second sampling. k6 started 269,914 of 270,000 iterations (99.97%, threshold 99%) and dropped none. The 10-second spike (about 1,650 per second) is the opening answers completing together.',
    ],
  },
  race: {
    use: 'Show me the race on GCP in detail.',
    points: [
      'A thousand racers were ready before the race moment and sent their first clicks within 30 milliseconds.',
      '80 won, 920 got a clean "lot full" answer, and there were no technical errors in the final outcomes.',
      'The board shows 80 of 80 spaces with 80 different plate suffixes, matching the database.',
      'The audit found zero violations: winners paid ten dollars once, losers never.',
      'First come, first served per space is proven by the four integration tests in the middle column. The race shows correctness at scale.',
    ],
    qa: [
      ['Did any request fail?', 'Four requests got a "busy, retry" 503 on the way and succeeded on retry, so the final outcomes had zero technical errors. 1,481 booking requests, all answered.'],
      ['How long did it take?', 'The last racer had a final answer after 5.4 seconds; a winner knew in a median of 1.1 seconds. Cloud Run ran at min 4 / max 10.'],
    ],
  },
  config: {
    use: 'Which configuration is current, and which did the tests use?',
    points: [
      'Four sources, kept apart: the code default in application.yaml, the deploy default in the deploy script, and the two recorded runs on 29 Nov.',
      'The deploy script sets the pool and the permits to 10; the code default for permits is 4, for local runs.',
      'The only differences between the runs and the deploy default are the minimum instances: 3 in the benchmark, 4 in the race, 1 by default.',
      'The live service is not on the slide: its minimum changes between sessions. I check it with gcloud run services describe before quoting it.',
    ],
  },
  s06: {
    use: 'How is it secured and deployed?',
    points: [
      'The data stores are private, and the secrets are never in the code. They live in Secret Manager, and each instance reads them when it starts.',
      'Passwords are hashed with BCrypt, and the hash is encrypted with a Cloud KMS key.',
      "Login tokens last twelve hours, so the eight o'clock rush never touches the login path.",
      'Deployment is one script: it checks the quotas, Redis and the connection budget, runs all 80 unit and 81 integration tests, then deploys from source through Cloud Build. The schema migrates when the new version starts.',
      'The smoke test and a rollback are manual steps after the script.',
    ],
  },
  s11: {
    use: 'What limits scale, and what does it cost?',
    points: [
      'Cloud Run adds instances based on CPU and on the requests each instance is handling. It aims at about sixty percent of each.',
      'In the benchmark the minimum was three. In the opening minute, CPU reached 63 percent and 125 of the 200 requests per instance, so Cloud Run added two. Then it went back to three at full load.',
      'Two limits: the regional quota of ten instances, and the database connection budget, 210 of the 300 connections. The deploy script refuses more.',
      "Cost: about 225 dollars a month at a minimum of one instance. At three, about 298 by my estimate, so three only around eight o'clock.",
    ],
    qa: [
      ['What happens to the database when Cloud Run scales?', 'Each instance has a pool of 10, so the budget is 10 instances × 10 × 2 + 10 = 210 ≤ 300. Booking transactions stay capped at 10 by the permits, whatever the instance count.'],
      ['What are the Cloud Run billing options?', 'Request-based billing, which we use: CPU only while serving. Instance-based billing: CPU always on, costs more. Minimum instances are billed even when idle, at a lower rate.'],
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
  reqs: {
    use: 'Which requirements are met? Show me the full list.',
    points: [
      'Twenty-one requirements: eleven business, ten architecture and non-functional. All verified.',
      'Three carry a qualifier: first come, first served is verified within its documented limits; the time window (B) and the password rule (A) are implemented with a default and wait for your reading.',
      'One known infrastructure gap: Redis has AUTH but no TLS.',
      'The evidence for every row is in requirement-verification.md.',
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
  s07: {
    use: 'How did the project develop over the two weeks?',
    points: [
      'Day one was the foundation: scaffold, Docker image, GCP setup and a first deploy.',
      'Day two, all features, with the business rules in PostgreSQL from the start.',
      'Then hardening: safe retries, clear "busy, try again" answers, and a layered refactor.',
      'Only then Redis coordination, and finally milestone three on Google Cloud, tested from a VM in the same region.',
      'Tests grew with every step, from 54 to 161, all passing. Correctness first, then scale.',
    ],
    qa: [
      ['Why did the infrastructure change?', 'Phase 1 had 1 vCPU, max 2 instances and a shared-core database with 50 connections. For 1,500 requests per second I moved to 2 vCPU, max 10, a 2-vCPU Cloud SQL with 300 connections, and added Memorystore.'],
    ],
  },
  s16: {
    use: 'How exactly did you use AI?',
    points: [
      'AI wrote most first drafts: plans, code, 161 tests, infrastructure and load-test scripts, and documentation.',
      'My job was to decide and to verify. I set the limits: no key export, only the health endpoint public, no data reset without my approval.',
      'I reviewed every plan, often over two or three revisions, asked for fixes, and ran every GCP command myself.',
      'My decisions included max ten instances after the quota error, an IAP bastion, a check that the tests really ran before each deploy, and the load generator next to the service.',
    ],
  },
  s17: {
    use: 'What did you learn, and what is still open?',
    points: [
      'One: correctness belongs in the database; Redis only coordinates.',
      'Two: measure the measurer. Every report also checks the load generator.',
      'Three: scaling out is not instant, so running instances carry the first seconds.',
      'Four: cloud limits shape the design: quotas, an instance limit, connections.',
      'Five: AI makes me fast; evidence makes me right.',
      "Still open: high availability, rate limiting, app metrics and alerts in Cloud Monitoring, a CI pipeline, and the mentor decisions. And for cost, a minimum of one outside eight o'clock.",
    ],
  },
};

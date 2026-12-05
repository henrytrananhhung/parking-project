// Speaker notes for the checkpoint-2 deck. Rendered by build-deck.js into PowerPoint speaker notes.
// Main slides: purpose, say (spoken; [brackets] are stage directions, not counted as words), show, key, transition,
//   time, labels (measured / estimated / hypothesis), qa ([question, answer]), evidence.
// Appendix slides: questions, short (15–30 s, plain), technical, sources, scenario (interactive page).
// The fourteen cost appendix slides keep their original notes word for word: they are read (read-only) from the cost
// deck's notes.js and only extended here with the new headings. The five cost main slides (6–10) were redesigned on
// 4 Dec: new SAY, SHOW, KEY, PURPOSE, TRANSITION and TIME; every old label, Q&A answer and evidence line is kept.
// {#id} = slide number, {@id} = "label (slide N)"; both are resolved by build-deck.js.
'use strict';

const COST = require('../../cost-optimization/build/notes.js');
const J = 'backend/src/main/java/com/parking';
const IT = 'backend/src/integrationTest/java/com/parking';
const EVD = 'docs/presentation/evidence';
const PAGE = 'docs/presentation/interactive/dist/parking-sequence-diagram-v2.html';
// The cost deck's run15 note said the original requirements set "no latency or throughput target". The brief does set
// one (N6 in docs/presentation/requirement-verification.md), so this copy corrects that line; the cost deck is unchanged.
const RUN15_REQUIREMENTS = 'Original requirements (CLAUDE.md and the brief): 80 spaces, 1,000 users, FCFS, one space per vehicle, immediate payment, correctness, and 1,500 TPS for three consecutive minutes (N6, requirement-verification.md). They set no latency target: the p95/p99 limits and the opening >= 90% threshold are our own engineering acceptance thresholds.';
if (!COST.run15.labels.some((l) => l.startsWith('Original requirements (CLAUDE.md)'))) throw new Error('run15 requirements line not found in the cost notes');
// The cost deck also said every original requirement was met in all four 1.5 GiB runs. That held for the functional
// requirements, but N6 was never checked there: its only 3-minute run (mem15-sus-1) averaged 99.78% of 1,500 req/s yet
// dropped 519 requests, returned 19 × 503 and failed the k6 check used to verify N6. Corrected here only (documented in
// check_preserved.py); the cost deck is unchanged. replaceOnce throws if a cost line changes, so no correction is lost.
const replaceOnce = (arr, from, to, key = (x) => x) => {
  if (arr.filter((x) => key(x) === from).length !== 1) throw new Error(`cost note line not found: ${from.slice(0, 60)}`);
  return arr.map((x) => (key(x) === from ? to : x));
};
const N6_FAIL_QA = 'It met the functional requirements in all 4 runs: correct bookings and charges, consistent audits. N6, 1,500 TPS for three minutes, is not shown: the one sustained run averaged 99.78% of the target, but dropped 519 requests, returned 19 × 503, and failed the k6 check we use for N6. It also missed our additional consistency thresholds in 3 of 4 runs. That is why it stays an option with performance trade-offs, not adopted.';
const N6_CHANGE_QA = 'An explanation or fix for the routing drop, repeated runs showing the opening variance is not tied to 1.5 GiB, or a decision that the original requirements alone are the bar. In every case, a 1,500/s rerun that shows N6 first.';
const N6_LABEL = 'N6 at 1.5 GiB (mem15-sus-1, n = 1) [M]: scheduled 1,500 HTTP requests/s × 180 s = 270,000 (one request per k6 iteration). 519 iterations dropped: never sent, because all 4,000 VUs were waiting on the backend. 269,399 answered in the window = 1,496.7 req/s, 99.78% (inside the test’s own 1% average tolerance; the first 10 s only 1,398/s, the first 5 s 647/s). Of 269,416 requests sent, 269,397 got a success or an expected business rejection (409); 19 got 503 (Hikari). k6 check FAILED (dropped 519 > 270; p99 > 2 s). Database transactions are a different number: Cloud SQL about 153/s on average, 170/s at peak, because most bookings are refused from Redis before PostgreSQL; “TPS” in N6 is read as HTTP requests per second. 2 GiB baseline (ds-a1-sus-1): 1,499.5 req/s, 0 dropped, 0 errors, k6 passed.';
const N6_RUNTABLE = 'Each 1.5 GiB run beside its 2 GiB baseline, with the verdict against our thresholds. The functional requirements are met in every run; N6 (1,500 TPS for 3 min) is not shown by the one sustained run (519 dropped, 19 × 503, k6 failed).';
// The cost deck's rec label called the $69.02 "confirmed by validation": the configuration is validated, the saving is an
// estimate at list prices (documented in check_preserved.py).
const REC_ESTIMATE_LABEL = 'The Cloud SQL change is validated by the same tests; its $69.02 a month is an estimated saving at list prices, not a billing figure. $13.80 is possible but not adopted.';

module.exports = {
  // ===================================================================== main · part 1
  recap: {
    time: '1:00',
    purpose: 'Name the project, restate the brief, and remind everyone what checkpoint 1 already proved, so today builds on solid ground.',
    say: [
      'A quick reminder of the project: the Parking Space Reservation System. We have 80 spaces at 10 dollars a day. Every evening at 8 PM, about a thousand people compete for tomorrow’s spaces. It must be first come, first served, take payment at once, and never double-book. The brief also asks for 1,500 transactions per second for three minutes.',
      'At checkpoint 1 we showed that it works. In a 1,000-user race, exactly 80 won, 920 were told the lot was full, and no request ended with an error. Four got “busy, try again”, and their retries succeeded. Under load we held 1,499.4 requests per second for 180 seconds, with nothing dropped. Every audit was consistent, and 161 tests pass.',
      'Since then, we cut the estimated cost by about 69 dollars a month.',
    ],
    show: ['The six brief chips (top), then the four tiles left to right: big number, one line, one small note.', 'The amber band: what changed since checkpoint 1 (the saving is a list-price estimate).'],
    key: 'We already have a working, tested system on GCP; today is about explaining it better and making it cheaper.',
    transition: 'Here is the plan for today.',
    labels: [
      'Brief: 1,500 TPS for three consecutive minutes is an original requirement (N6 in docs/presentation/requirement-verification.md). The brief sets no latency target: the k6 limits (p95 < 1 s, p99 < 2 s, dropped ≤ 0.1%) and the opening ≥ 90% threshold are our own engineering acceptance thresholds.',
      'Race: race-1000-vm, 29 Nov, simulated 8 PM opening, min 4 instances [M]. 0 final technical errors; 4 transient 503s, each retried successfully (0.27% of 1,481 reserve requests failed before retry).',
      'Sustained: vm-1500-180s-min3, 29 Nov [M]. 269,914 sent = 80,995 × 2xx + 188,919 × 409 (expected “taken”) + 0 × 503/429 + 0 unexpected; 0 without a response; 0 dropped. p95 25 / 21 / 46 ms; p99 1,225 / 1,129 / 1,320 ms (reserve / spaces / deposit).',
      'The checkpoint-1 deck showed “1,500.1 req/s” for this run; the report says 1,499.4 (99.96%). This deck uses 1,499.4.',
      'Tests: 80 unit (last run 4 Dec) + 81 integration (last run 1 Dec), 0 failures, read from the JUnit result files at build time.',
      '−$69.02 a month (≈ $69 on the slide) is an estimate at public list prices, not a billing saving [E/D]. See part 2.',
    ],
    qa: [
      ['Zero technical errors, really?', 'Zero final errors: every request ended with a correct answer. Along the way, 4 requests got a 503 “busy” and succeeded when retried. We count those separately; we do not hide them. {@aPerf}.'],
      ['Does zero 503s in the sustained test mean zero technical problems?', 'No. It means no request was refused for capacity and none went unanswered: all 269,914 got a 2xx or an expected 409. Latency still had a tail: p99 about 1.1 to 1.3 seconds, mostly at the opening. {@aPerf}.'],
      ['Is 1,500 TPS your own target?', 'No, it is in the original brief: normal operation under 1,500 TPS for three consecutive minutes. The latency limits and the 90% opening bar are our own, stricter acceptance thresholds. {@aPerf}.'],
    ],
    evidence: [`${EVD}/race-1000-vm.report.txt, .audit.txt`, `${EVD}/vm-1500-180s-min3.report.txt, .diagnostics.txt`, 'docs/presentation/requirement-verification.md (N6)', 'backend/build/test-results/test and integrationTest (JUnit XML)'],
  },

  agenda: {
    time: '0:30',
    purpose: 'Show the two parts of the talk and where each feedback point is answered.',
    say: [
      'Today has two parts. Part 1 is how a reservation works. It answers five of your points: the sequence, the Redis keys, the data structures, first come first served, and the cache. One picture, a live walkthrough, then what we guarantee and where the limits are.',
      'Part 2 is cost. Then questions; every detail is one click away in the appendix.',
    ],
    show: ['Part 1 card with the five feedback tags; part 2 card with the cost tag. The tag colours match the appendix zones.'],
    key: 'Every feedback point is answered in the talk and backed by a lettered appendix zone.',
    transition: 'Let us start with one picture of the whole design.',
    qa: [['Where is the sequence diagram?', 'Live on slide {#demo} (chapter 3B), and as a static step-by-step version in {@aSeq}.']],
    evidence: [],
  },

  overview: {
    time: '1:30',
    purpose: 'Give the audience one mental model from one picture: Redis coordinates (fair lock per space, 10 shared permits), PostgreSQL decides; and what FIFO means.',
    extraSeconds: 20,
    timeNote: 'about 1:05 spoken + about 20 s of pauses to point at the picture',
    say: [
      'Before the details, here is the whole system in one picture. People book through our app servers on Cloud Run. Redis keeps the 8 PM rush in order. PostgreSQL is the only place where a booking and a payment become real.',
      '[Point to the three people.] Alice, Bob and Carol want space 15 at the same moment, each through a different server.',
      '[Point to the lock.] Redis gives each space its own line. Bob is first, so he holds the lock. Alice and Carol wait in Redis, not in the database.',
      '[Point to the permits.] Bob also needs one of ten shared permits, so normally at most ten bookings reach the database at once.',
      '[Point to PostgreSQL.] Then one transaction books the space and takes the ten dollars, all or nothing.',
      '[Point to the bottom panel.] When Bob is done, Redis wakes Alice, and she asks again. So first in line gets the first chance, not a guaranteed space.',
    ],
    show: [
      'Left to right: three users on three instances → the fair lock for space 15 (B holds, A 1st, C 2nd) → the 10 shared permits → PostgreSQL.',
      'Bottom panel “FIFO in action”: B releases → message 0 wakes A → A retries and acquires → C becomes first.',
      'Small links bottom right: C1 step by step, D1 inside the lock (for questions only).',
    ],
    key: 'Redis keeps the rush orderly and fast; PostgreSQL decides every booking and payment. The wake-up message never hands the lock over.',
    transition: 'All of this depends on a few well-named Redis keys. Let me open the live walkthrough: chapter 1 is the Redis key design.',
    labels: [
      'The picture is the presenter’s current version, kept exactly as placed in PowerPoint on 4 Dec (build/assets/overview-current.png): names, instance labels, waiting positions, “Only the lock holder (B) continues”, and Redis badges on the fair lock and the semaphore. It has no title or “Key takeaways” row; this SAY covers them.',
      'Read from the code: fair lock parking:lock:{date}:{space}, wait 10 s, lease 20 s (SpaceLocks); permits parking:permits:reservation:10, wait 3 s, lease 15 s (DbPermits); one transaction in ReservationBookingService.book.',
      '10 permits is the normal limit across all instances, not an absolute cap: an expired permit lease can let one more in, and lost Redis data can briefly let several more in. Hikari caps database connections per instance (10 each), not across instances.',
    ],
    qa: [
      ['What does the notification do?', 'It only wakes the first waiter. Bob’s full unlock deletes the lock and publishes the message 0 on Alice’s own channel; Alice then tries the lock again herself and gets it because she is first in line. Ownership is never handed over. {@aFifoPic}.'],
      ['What is client-B:73?', 'Shorthand for the lock owner. Redisson writes the client’s UUID plus the thread id, for example a83f27b4-…:73. The picture shortens the UUID; the live page shows the real form. {@aFifoPic}.'],
      ['What is the sorted set (ZSET) for?', 'It keeps a timeout timestamp per waiter. Redisson uses it to drop a waiter that has gone away, so a crashed server does not block the line for long. It is not the caller’s own 10-second wait; the caller enforces that. {@aFifoPic}.'],
      ['Why is the hold count 1?', 'Bob holds the lock once. It goes above 1 only if the same thread locks again, which our code never does. A full unlock brings it to 0 and deletes the key. {@aFifoPic}.'],
      ['What happens if Redis restarts?', 'While it is down, bookings get 503 and the board and deposits keep working. After the restart, locks and lines are gone, so waiting requests time out and retry, and the cache is rebuilt from PostgreSQL. The permit semaphore is re-created with 10 permits after the first requests wait the full 3 seconds; holders still running from before are not counted, so briefly more than 10 transactions can run. Hikari still caps each instance at 10 database connections, and the permit count never grows past 10. {@aFail}.'],
      ['Do different spaces wait for each other?', 'No. Each space and day has its own lock. They share only the 10 permits and the database. Scenario “Different spaces, same moment” (parallel). {@aFifo}.'],
      ['Why 10 permits?', 'Best result in our local load tests (decision 33): it keeps PostgreSQL busy without queueing inside it. Each instance’s pool is also 10. Not re-tuned on GCP. It is the normal limit, not an absolute cap. {@aLimits}.'],
      ['Why not use only PostgreSQL, with row locks?', 'It would be correct, but at 8 PM about a thousand requests would wait inside the database, holding connections. Redis keeps the waiting outside: waiters cost no connection. PostgreSQL still enforces the rules, so Redis is an optimisation, not the guarantee. {@aLimits}.'],
      ['Why not use only Redis?', 'Money and bookings need durable, all-or-nothing rules. Redis Basic has no replica and no transactions across our checks. PostgreSQL gives constraints and atomic commits. {@aSchema}.'],
    ],
    evidence: ['docs/presentation/checkpoint-2/build/assets/overview-current.png (the presenter’s current picture, unchanged)', `${J}/concurrency/SpaceLocks.java`, `${J}/concurrency/DbPermits.java`, `${J}/service/ReservationBookingService.java (book)`],
  },

  demo: {
    time: '7:30',
    extraSeconds: 180,
    timeNote: 'about 4 min spoken + about 3 min of handling (45 presses × 2 s, 5 tab switches × 5 s, 13 stops × 5 s pointing at the panel); the lost-write scenario (about 0:45) is optional',
    purpose: 'Answer “sequence diagram”, “Redis keys”, “structures”, “FIFO” and “cache” live, in four chapters of one page.',
    say: [
      'Now let us watch it, instead of reading about it. The page has four chapters, and I will go through them in order.',
      '[Alt+Tab to the browser. Tab 1, #keys: chapter 1, slide 1 of 5.] Chapter 1, the Redis keys. There are four key families, with one naming rule: every key starts with “parking”, says what it holds, and per-day keys name the day. Each job has its own key, so each one ends on its own schedule.',
      '[Press → once: slide 2 of 5.] The most important one: bookings are grouped by date. The 8 PM competition is always for one day, so one hash per day holds what that day’s requests need, and the whole day expires together. The lock and the permits you saw in the picture; the exact names are in appendix A.',
      '[Ctrl+Tab. Tab 2, #structures: chapter 2, slide 1 of 6.] Chapter 2, the structures. This is Alice’s booking in Redis. After her transaction commits, two fields are written together: one answers “who has space 15?”, the other “does car 7 already have a space?”. That is how most requests get a fast answer.',
      '[Press → four times without stopping: slide 5 of 6.] And this is the same booking in PostgreSQL, the source of truth. One transaction writes the reservation, takes ten dollars and records the payment. Two unique rules and a balance check make a double booking or a negative balance impossible, whatever Redis says.',
      '[Ctrl+Tab. Tab 3, #stale: “Stale cache, then refresh”. Press → twice, stop at 2 of 4.] Chapter 3A, reading the spaces. Alice’s page asks for the board. The last full copy is 75 seconds old, more than our 60-second limit, so this server first copies the day again from PostgreSQL. So here Alice gets the refreshed board, not the 75-second-old copy. [Press → twice: 4 of 4.] Only one server refreshes at a time, using a small reload lock, and the board redraws.',
      '[Ctrl+Tab. Tab 4, #fifo: “Queue order (FIFO)”. Press → to 3, stop.] Chapter 3B, reserving: our three people and space 15. Alice clicked first, but Bob’s request reached Redis first, so Bob takes the lock. The line follows the order Redis sees, not the order people click.',
      '[Press → to 8, stop.] Alice is waiting, first in line. [Press → to 12.] Carol is second. They wait in Redis, not on the database, so they cost it nothing.',
      '[Press → to 14, stop.] Bob has a database permit and has claimed the space, but he has only six dollars. The payment changes nothing, so the whole transaction rolls back. He pays nothing, and the space is still free.',
      '[Press → to 21, stop.] Bob releases the lock, and is told “insufficient balance”. Redis sends a message that wakes Alice, first in line. She asks for the lock again and gets it; nothing is handed over. She takes a permit, and one transaction books the space and takes her ten dollars. 201: space 15 is Alice’s.',
      '[Press → to 25, stop.] Now Carol. Space 15 is already taken, so no booking transaction starts. PostgreSQL does one quick read: does Carol’s car already have a booking that day? It does not, so she is told the space is already reserved. [Press → to 27.] Nothing was charged.',
      '[Optional, only if the running time is under 9:45. Ctrl+Tab. Tab 5, #lost: “Cache write lost”. Press → to 5, stop.] One more case. Bob’s booking of space 33 committed, but its cache write failed, so Redis does not know about it. No entry means “unknown”, not “free”, so Alice’s request goes to PostgreSQL, and its unique rule refuses the claim. [Press → to 7, stop.] It rolls back, and because PostgreSQL knew something the cache did not, the cache is reloaded. [Press → to 9.] Alice gets 409: already reserved.',
      'So: first in line gets the first chance, not a guaranteed space, and PostgreSQL has the final word. [Alt+Tab back to PowerPoint.]',
    ],
    show: [
      'Before the talk: open the page …/interactive/dist/parking-sequence-diagram-v2.html in five browser tabs, in this order, with #keys, #structures, #stale, #fifo, #lost at the end of the address. Plain mode (no T), state panel on (P toggles it). Press F11 for browser fullscreen (it stays on across tabs; the page’s own F does not).',
      'Tab 1 #keys: show slide 1, → once to slide 2; stop there (skip 3 lock, 4 reload, 5 permits: the picture and 3A cover them). About 1:15.',
      'Tab 2 #structures: show slide 1, → four times to slide 5; do not stop on 2–4 and skip 6. Slide 2 shows Alice as the lock holder, a different example from the FIFO scenario (Bob holds there): do not comment on it. About 1:15.',
      'Tab 3 #stale: 4 presses; stop at 2 (75 s old → refresh from PostgreSQL) and 4 (board redraws). About 0:45.',
      'Tab 4 #fifo: 27 presses; stop at 3 (Bob has the lock), 8 (Alice waits, position 1), 12 (Carol, position 2), 14 (Bob rolls back), 21 (201 for Alice), 25 (Carol: taken, no transaction), 27. About 3:15.',
      'Tab 5 #lost (optional): 9 presses; stop at 5 (claim refused by a committed row), 7 (cache reloaded), 9 (409). About 0:45. If skipped, slide {#limits} still carries the message (limit 2).',
      'Keys: → or Enter = next, ← = back, Home = restart the scenario. Ctrl+Tab = next browser tab; Alt+Tab = back to PowerPoint.',
      'Backup if the browser fails: {@aSeq} (static flow), {@aFifoPic} (the fair-lock picture) and {@aFifo} (what FIFO gives).',
    ],
    key: 'Keys are per job and per day; PostgreSQL holds the truth; the board refreshes a stale copy first; order is per space, by arrival at Redis; the first in line gets the first chance; PostgreSQL decides.',
    transition: 'So that is the behaviour. Now, what exactly can we guarantee, and where are the limits?',
    labels: [
      'The page is an illustration built from the code paths, not a recording of production. Ids are illustrative (Alice …:72, Bob …:73, Carol …:74); date 2026-12-04.',
      'Page wording that differs from this deck (the page is not changed): chapter 2 calls the waiter sorted set “Wait deadlines” and the technical panel says “cleanup time” (= the timeout timestamp in the pictures); chapter 1 slide 5 says “At most 10 reservation transactions” (10 is the normal limit, see {@aLimits}).',
    ],
    qa: [
      ['Is the queue order the click order?', 'No. It is the order in which Redis received the lock requests for that space. Network, load balancing and the server all come before Redis. In the 1,000-user race, 41 of 80 spaces were won by the first request Cloud Run received; in the others the winner arrived about 2 ms later. {@aFifo}.'],
      ['Is there one queue for the whole lot?', 'No. One line per space and per day. Requests for different spaces do not wait in each other’s line; they share only the ten permits and the database. {@aFifo}.'],
      ['What if Alice waits too long?', 'After 10 seconds in line she gets 503 “busy, try again”, and her retry joins the back of the line. Locally, a line of 1,000 requests for one space cleared in about 3 seconds. Scenario: locktimeout. {@aFifo}.'],
      ['Did Carol touch the database?', 'Yes, once: a quick read of her own car’s booking for that day, to give the right error. She did wait in line for the space lock; when her turn came, the cache already showed the space as taken, so she released the lock without starting a booking transaction. Nothing was charged. {@aSeq}.'],
      ['Does the lock go to Alice automatically when Bob is done?', 'No. Bob’s full unlock deletes the lock. Redis then sends a message on Alice’s own channel, which only wakes her; she asks for the lock again and gets it because she is first in line. {@aFifoPic}.'],
      ['Can I see two requests at exactly the same moment?', 'Scenario “Same space, same moment” (same), or “Different spaces, same moment” (parallel) to show there is no waiting across spaces.'],
      ['Can I see one clean successful booking?', 'Scenario “Successful reservation”, 7 presses (3 lock, 4 permit, 5 commit, 6 release, 7 = 201).'],
    ],
    evidence: [PAGE, `${IT}/concurrency/ConcurrencyControlIT.java`, `${IT}/service/ReservationCoordinationIT.java`, `${EVD}/race-1000-vm.report.txt (arrival order section)`],
  },

  limits: {
    time: '1:15',
    purpose: 'Answer “cache management” honestly: what is guaranteed whatever the cache says, and the four known limits.',
    say: [
      'So what can we promise? On the left, the guarantees. They come from PostgreSQL’s own rules, so they hold whatever the cache says: no double booking, one space per vehicle per day, no negative balance, and the booking, payment and ledger succeed together or not at all.',
      'On the right, the limits. One: if the cache ever wrongly says “taken”, a valid booking is refused. The refresh only adds entries, and nothing compares Redis with PostgreSQL all the time. Normal operation should not create this; a manual change or a restore could. The fix is to clear Redis and restart the servers, because each server can also keep a sold-out day in memory.',
      'Two: if a booking commits but its cache write fails, the customer keeps the space, and the copy catches up later. That repair is best-effort, with no time bound.',
      'Three: fairness is per space and day, by arrival at Redis, not by click. Four: if Redis is down, bookings pause; the board and deposits keep working.',
    ],
    show: ['Left (navy): the four PostgreSQL guarantees.', 'Right: limits 1–2 (cache, purple) and 3–4 (grey), each with its appendix link.', 'Bottom line: 10 permits is the normal limit, not an absolute cap.'],
    key: 'A wrong “free” is caught by PostgreSQL; a wrong “taken” is not. Cache repair after a failed write is best-effort.',
    transition: 'That is how a reservation works. Part 2: cost.',
    labels: [
      'Guaranteed = enforced by PostgreSQL constraints and the conditional debit in one transaction; tested (ReservationConcurrencyIT, NativeQueryIT, audits after every load test).',
      'Read from the code: the reload merges and never removes entries; a failed cache write is only logged; a cached “taken” leads to one vehicle-only read, not a space re-check; a sold-out day is answered from Redis or the server’s memory without PostgreSQL.',
      'Tested: lost cache write repaired from PostgreSQL; Redis unavailable; sold-out snapshot trusted only when complete.',
      'Not tested: a wrong “taken” entry created outside the application (a design limit, not a tested scenario). Runbook (ReservationStateCache javadoc): flush Redis and restart the instances.',
    ],
    qa: [
      ['How long can the cache be wrong?', 'A missing entry: until the next reload (board copy older than 60 s and the reload lock won) or the next refused attempt on that space. A wrong “taken”: until the key expires, three days after the date, or until Redis is flushed. {@aCacheCons}.'],
      ['Why restart the servers, not only clear Redis?', 'Each server keeps a sold-out day in its own memory once Redis said the day is final. Clearing Redis does not clear that copy; a restart does. {@aCacheCons}.'],
      ['Do you compare Redis with PostgreSQL?', 'Not continuously. A reload re-reads all confirmed bookings of the day and adds them, but never deletes. A periodic comparison is a listed improvement. {@aCacheCons}.'],
      ['What if you add cancellation?', 'Deleting the entry is not enough: a reload already in flight can write it back, and the sold-out flag and each server’s in-memory copy must be cleared too. It needs versioned or atomic updates first. {@aCacheCons}.'],
      ['Is 10 permits a hard limit?', 'No, it is the normal limit. An expired permit lease, or lost Redis data, can briefly let more transactions in. Hikari caps database connections per instance, not across instances, and the database rules keep the result correct. {@aLimits}, {@aFail}.'],
      ['Does the board ever show stale data?', 'Yes, it can. A copy up to 60 seconds old is shown as it is, so it can miss a booking; an older copy is refreshed before it is shown, when the refresh succeeds. A reserve request does not trust a “free” on the board, but a cached “taken” can refuse it without PostgreSQL checking that space. Scenario: stale. {@aCacheLife}.'],
    ],
    evidence: [`${J}/concurrency/ReservationStateCache.java (lookup, recordConfirmed, reload, javadoc runbook)`, `${J}/service/ReservationService.java (answerFromCommittedFacts, answerFromDatabase, reloadQuietly)`, `${IT}/service/ReservationCoordinationIT.java`, `${IT}/RedisUnavailableIT.java`],
  },

  // ===================================================================== main · part 2 (redesigned 4 Dec)
  // Approved 4 Dec revision: SAY, SHOW, KEY, PURPOSE, TRANSITION and TIME are new; every cost-deck label, Q&A answer
  // and evidence line is kept (check_preserved.py), with the documented N6 corrections and a few new lines.
  cost: {
    ...COST.cost,
    time: '0:40',
    purpose: 'Open part 2 with the financial result, readable in five seconds: what we adopted, what is still only possible, and that these are estimates.',
    say: [
      'Part 2: cost. You asked us to reduce infrastructure cost while keeping performance and stability.',
      '[Point to the green card.] The change we adopted, a smaller Cloud SQL machine, saves an estimated 69 dollars a month. That is 828 dollars a year, or 23 percent.',
      '[Point to the amber card.] If a further Cloud Run change passes more performance testing, the saving could reach about 83 dollars a month, or 28 percent.',
      '[Point to the chart.] These are standing costs at public list prices, not bills. Google’s Pricing Calculator agrees within two cents.',
    ],
    show: [
      'Green card: adopted, −$69.02 a month, $828.24 a year, −23.1%.',
      'Amber card: potential, −$82.82 a month, $993.84 a year, −27.8%; the extra $13.80 only after more performance validation.',
      'Chart: original $298.27 (grey), current $229.25 (green), potential $215.45 (amber). Bottom line: estimates, not billing; G12 calculator, G11 prices.',
    ],
    key: 'Adopted: −$69.02 a month (−23.1%, $828.24 a year). Potential: −$82.82 a month (−27.8%) if Cloud Run 1.5 GiB passes more validation. Estimated standing cost, not billing.',
    transition: 'How did we know Cloud SQL could be smaller? We measured first.',
    labels: [
      ...COST.cost.labels,
      '23.1% = $69.02 ÷ $298.27 and 27.8% = $82.82 ÷ $298.27: shares of the estimated original standing cost (Cloud SQL + 3 idle Cloud Run minimum instances + Redis) [E]. $993.84 a year = $82.82 × 12 [E].',
      'Per service, original: Cloud SQL $140.44, Cloud Run (3 idle min instances) $110.38, Redis $47.45 a month [D] ({@aCosts}).',
    ],
    qa: [
      ...COST.cost.qa,
      ['What exactly is 23.1% of?', 'Of the estimated original standing cost: $298.27 a month for Cloud SQL, three idle Cloud Run minimum instances and Redis at public list prices. $69.02 ÷ $298.27 = 23.1%. Bastion VM, disks, network and active request time are not included, so it is not a share of a bill. {@aCosts}.'],
      ['Where did the money go?', 'At list prices: Cloud SQL $140.44, three always-on Cloud Run instances $110.38, Redis $47.45 a month. Cloud SQL had the most headroom, so we started there. {@aCosts}.'],
    ],
  },
  sqlWhy: {
    ...COST.sqlWhy,
    time: '1:15',
    purpose: 'Show exactly which measurements supported the Cloud SQL downsizing, what was only estimated from them, and why monitoring alone was not enough.',
    say: [
      'Why could Cloud SQL be smaller? We measured before changing anything.',
      '[Point to the grey Original column.] On the old machine, CPU peaked at 25 percent of two vCPUs: about half a vCPU of real work. [Point to the amber box.] So we estimated about half of one vCPU, if the work stays the same. That was an estimate, not proof.',
      'Memory peaked at about half, but most of it was PostgreSQL’s cache: 2.5 gigabytes for a 32-megabyte database. Connections peaked at 102 of 300.',
      '[Point to the teal Current column.] After the change, CPU peaked at 34 percent of one vCPU, memory at 33 percent, and connections at 100, with the same limit of 300. It costs an estimated 69 dollars a month less.',
      '[Point to the line under the table.] These peaks come from different test sets. On the same sustained test, CPU went from 22 to 34 percent.',
      'So monitoring told us a smaller machine was worth testing. It did not tell us it was safe.',
    ],
    show: [
      'Comparison table: ORIGINAL (grey) 2 vCPU / 7.5 GB vs CURRENT (teal) 1 vCPU / 3.75 GB: allocations; peak CPU 25.1% → 33.8%; peak memory under load 51% → 33%; shared_buffers 2,480 → 1,222 MB; peak connections 102 → 100; limit 300 = 300; cost $140.44 → $71.42 (estimate).',
      'Letters A / B: A = 14 load tests on 2 vCPU, 27 Nov – 2 Dec (memory: the Cloud Monitoring read of 2 Dec); B = validation runs on 1 vCPU, 2 Dec. Different test sets, not like-for-like pairs; the like-for-like pair is the same sustained test: CPU 21.8% → 33.8%, connections 42 → 62 (G6).',
      'Teal bar: saving −$69.02 a month ($140.44 → $71.42), −49.1% of Cloud SQL (estimate).',
      'Right: peak CPU in each of the 14 tests (highest 25.1%, 30 Nov 02:14, sustained, in coral); amber ESTIMATE box: the CPU sizing and the cache for the 32 MB database (→ G4).',
      'Navy banner: the key message. Transactions per second and the alternative machines are only in these notes and G4.',
    ],
    key: 'Monitoring justified testing a smaller configuration; load testing was required before adopting it.',
    transition: 'So we tested it, with the same tests.',
    labels: [
      ...COST.sqlWhy.labels,
      'Cache after the change: shared_buffers 1,222 MB = 38× the 32 MB database [M, pg_settings]. 300 connections ≈ 1.75 GiB of 3,667 MiB [E] ({@aSizing}).',
      'Alternatives (list prices, [D]): 2 vCPU / 3.75 GB $113.62 a month, saves only $26.82, kept as the fallback; shared core 1.7 GB $38.17, no SLA, cannot hold the 210-connection budget beside its buffers, and swapped in this project before ({@aSizing}).',
      'Table test sets [M]: A = the 14 run files on 2 vCPU (CPU and connections) and the Cloud Monitoring read of 2 Dec for memory (3,825 MiB = 51%, raw series not archived); B = the validation runs on 1 vCPU, 2 Dec: CPU 33.8% (ds-a1-sus-1), memory 1,218 MiB = 33% of 3,667 MiB under load, connections 100 (race run, {@aSizing}). One 2,789 MiB (76%) sample during a revision swap is reported in {@aSqlMem}.',
      'Old machine [M]: peak memory 51%, mostly the 2,480 MB shared_buffers cache (32 MB database); deploy budget 210 connections ≤ the limit of 300 ({@aSizing}).',
      'Transactions [M] (not on the slide): 150–185/s steady (deposits) and ≤ 398/s in the busiest minute on 2 vCPU; ≤ 277/s in the validation runs on 1 vCPU ({@aSizing}).',
    ],
  },
  sqlVal: {
    ...COST.sqlVal,
    time: '3:00',
    extraSeconds: 123,
    timeNote: 'about 1:00 spoken + Video 04 (1:53, silent) + about 10 s to switch to the video and back',
    purpose: 'Show the validation runs after the downsizing, the regressions we report, the recorded Video 04 spike test as a separate run with its caveat, and why we adopted it anyway.',
    say: [
      'We re-ran the same three tests on the smaller machine and audited money and bookings after each one.',
      '[Point to the grey and teal columns.] Sustained load and the race did not change: 99.97 percent throughput, and exactly 80 winners with zero errors. Three things got worse: the race took 6.9 seconds instead of 4.9, the spike opening lost two points, and the sustained p99 rose 9 percent.',
      '[Point to the Video 04 card.] Video 04 is one recorded spike test on the smaller database, separate from this table.',
      '[Open Video 04 yourself and play it: 1:53, silent. Narrate only at the scene changes: 0:05 “the run before, on the old machine”; 0:11 “the new Cloud SQL configuration, read from GCP”; 0:26 “the same spike test on 1 vCPU”; 0:47 “the k6 report”; 1:04 “Cloud Monitoring: database CPU and memory”; 1:34 “the database audit: consistent”; 1:40 “the comparison”. Then return to PowerPoint, slide 8.]',
      'Its starting conditions differed, so it does not prove the smaller database is faster.',
      'Why keep it? Correctness and sustained load were unchanged, the race stayed inside our 10-second bound, and the opening stayed above our 90 percent bar. It saves an estimated 69 dollars a month.',
    ],
    show: [
      'Comparison table: ORIGINAL (grey, 2 vCPU) vs CURRENT (teal, 1 vCPU), same test with fresh data: sustained throughput 99.96 → 99.97%; race 80 / 920 / 0 both; race 4.87 → 6.90 s (+42% ▲); spike opening 97.9 → 95.9 / 95.7% (−2 pts ▲); sustained reservation p99 1,225 → 1,330 ms (+9% ▲); steady spike p99 (max) 45 → 49 ms; data correctness consistent.',
      'Caption: original = checkpoint baselines on 2 vCPU (spike run once); current = validation runs of 2 Dec, ds-a1-* (spike run twice). Dropped iterations and 503 errors are in the labels below and G6.',
      'Right: Cloud SQL CPU per minute in the sustained test; “After: peak CPU 34% (Video 04 run: 36%) · peak memory 33%”.',
      'Navy card: the Video 04 reminder (not embedded, not linked). Video 04 = the Video 03 spike test re-run on 1 vCPU, 3 Dec: a separate recorded run, not one of the table’s validation runs. G15 has its numbers.',
      'Before the talk: have docs/presentation/demo/04-sql-downgrade-comparison.mp4 ready to open yourself (1:53, silent, on-screen captions only).',
      'Bottom band: why we adopted it anyway.',
    ],
    key: 'Validated with the same tests and audits; regressions reported, not hidden. Video 04 is one recorded spike run with different starting conditions, not proof that the smaller database is faster. −$69.02 a month is an estimate.',
    transition: 'Next, an optional further step on Cloud Run.',
    labels: [
      ...COST.sqlVal.labels,
      'Database after the change [M]: peak CPU 33.8% in the validation runs (34% on the slide); 36.0% and 287 tx/s in the Video 04 run; memory peak 1,218 MiB = 33% of 3,667 MiB.',
      'Video 04 [M, n = 1 each]: prepared spike 1,500/s × 180 s, before = Video 03 (1 Dec, 2 vCPU), after = 3 Dec (1 vCPU, revision 00065-bhk). Opening 89% → 97.8%, dropped 1,607 → 286. Different conditions: 3 vs 4 instances up before the window, reset to start 14 vs 8 min; the n2-standard-4 load generator at 100% CPU in both openings. So it is not evidence that 1 vCPU is faster ({@aVideo04}).',
      'Video 04 is not embedded or linked in the deck; the presenter opens the local MP4 and returns to slide 8.',
      'Dropped iterations and errors (off the slide) [M] ({@aSqlTable}): sustained 0 dropped · 0 errors before and after. Spike (run twice): opening, 0–10 s 97.9% → 95.9 / 95.7%; spike dropped 273 → 564 / 571 (about ×2, a regression), Hikari 503s 10 → 14 / 24.',
      'Race completion time [M]: 4.87 → 6.90 s (+42%), the race regression. Correctness: audit · 80 bookings, consistent in every run.',
      'Latency rows [M]: sustained p99 for reserve 1,225 → 1,330 ms (+9%; spaces +16%, deposit +1%); Spike: steady p99, 10–180 s, highest endpoint: 45 ms (deposit, 2 vCPU) → 49 ms (deposit, 1 vCPU spike-1) ({@aSqlTable}).',
    ],
    qa: [
      ...COST.sqlVal.qa,
      ['Is the smaller database faster? Video 04 looks better.', 'No, we do not claim that. In Video 04 the opening looked better (97.8% vs 89%), but that run started with 4 instances up instead of 3 and a shorter reset gap, the load generator was at 100% CPU in both openings, and each side is one run. In the validation runs the opening was 2 points worse. {@aVideo04}, {@aSqlTable}.'],
      ['What about the swap and the 76% memory sample?', 'Swap-out 129 pages, 0 bytes in use in every sample; one 76% memory sample during a revision swap, unexplained. Both are reported as provisional exceptions. {@aSqlMem}.'],
    ],
  },
  run15: {
    ...COST.run15,
    time: '1:45',
    purpose: 'Present Cloud Run 1.5 GiB for a mixed audience: why we tried it (measured headroom), what is met, what still needs validation, and the decision. The automated verdicts and details stay in G8 and these notes.',
    say: [
      'The second option is optional: Cloud Run memory from 2 gigabytes down to 1.5. It would save another 13.80 a month, 27.8 percent in total.',
      'Why try it? [Point to the cream box.] At 2 gigabytes we measured at most about 47 percent memory used. With a quarter less memory, we estimated about 63 percent. We measured at most 62 percent, below our 85 percent limit.',
      '[Point to the teal Current and amber Tested columns.] Memory is met, with no out-of-memory errors. The 1,000-user race is met: 5.9 seconds instead of 6.9. Bookings and charges were correct in all four runs.',
      'Performance is the open question. In the three-minute run at 1,500 requests per second, throughput fell slightly and the p99 rose from 1.3 to 3.9 seconds. So it needs validation. In the two spike tests, the opening was fine once and slow once, and the steady p99 rose from 49 to 867 milliseconds. That needs review.',
      'In all three load runs, Cloud Run also stopped sending traffic to one healthy instance. We do not know why, and we do not claim the smaller memory caused it.',
      'So 1.5 gigabytes is feasible with performance trade-offs, and not adopted for now.',
    ],
    show: [
      'Navy strip: 2 vCPU / 2 GiB → 2 vCPU / 1.5 GiB, +$13.80 a month more, −27.8% in total (estimate).',
      'Comparison table: CURRENT 2 GiB (teal) vs TESTED 1.5 GiB (amber), same tests on the same Cloud SQL: peak memory 41–45% → 55–62%; OOM 0 / 0; race 6.90 → 5.92 s; sustained throughput 99.97 → 99.78%; sustained p99 (max endpoint) 1,330 → 3,869 ms; spike opening 95.9 / 95.7 → 98.0 / 78.4%; steady spike p99 (max) 49 → 867 ms; correctness consistent; Cloud Run cost $110.38 → $96.58 (−$13.80).',
      'Assessment column (plain language, no test verdicts on the slide): Met for memory, OOM, race and correctness; Needs validation for the sustained rows; Needs review for the spike rows. Verdicts: G8 and the labels below.',
      'Cream box: ≈ 47% measured at 2 GiB (broader test set) → ≈ 63% estimated → measured max 62% at 1.5 GiB; our limit 85%. Chart: memory peak per run, 2 GiB vs 1.5 GiB, with the 85% line.',
      'Navy banner: the decision.',
    ],
    key: 'Feasible with performance trade-offs — not currently adopted. Memory and correctness shown; performance needs more validation before adoption.',
    transition: 'So here are the decisions.',
    labels: [
      ...COST.run15.labels.map((l) => (l.startsWith('Original requirements (CLAUDE.md)') ? RUN15_REQUIREMENTS : l)),
      N6_LABEL,
      'Slide assessments → automated verdicts against our thresholds [M] ({@aRunTable}): memory Met (≤ 62% vs 85%, 0 OOM); reservation race Met (mem15-race-1 PASS: 5.92 s, 80 / 920, 0 errors); data correctness Met (audits consistent, all 4 runs); sustained performance Needs validation (mem15-sus-1 FAIL: N6 not shown, k6 check failed); spike performance Needs review (mem15-spike-1 FAIL: steady p99 deposit 796 ms > 100 ms; mem15-spike-2 FAIL: opening 78.4% < 90%, dropped 1,626 > 1,000, steady p99 deposit 867 ms).',
      'Cost-deck results table, race (1,000 users) [M]: 2 GiB 6.90 s · 0 errors; 1.5 GiB 5.92 s · 0 errors. Verdict: PASS.',
      'Cost-deck results table, sustained 1,500/s × 180 s [M]: 2 GiB dropped 0 · 0 errors, steady p99 ≤ 49 ms, opening p99 ≤ 2.7 s; 1.5 GiB dropped 519 · 19 × 503, steady p99 ≤ 78 ms, opening p99 ≤ 5.5 s. Verdict: FAIL (k6: dropped > 270, p99 > 2 s).',
      'Cost-deck results table, spike × 2 [M]: 2 GiB opening 95.9 / 95.7%, dropped 564 / 571, steady p99 ≤ 49 ms; 1.5 GiB opening 98.0 / 78.4%, dropped 257 / 1,626, steady p99 796 / 867 ms. Verdict: FAIL × 2.',
      'The brief sets 1,500 TPS for 3 minutes but no latency target. Our stricter thresholds were fixed before the runs (e.g. spike steady p99 ≤ 100 ms, opening ≥ 90%).',
      'Why we tried it [M/E]: 2 GiB peaked at ≤ 47% under load; 47% × 2 GiB ÷ 1.5 GiB ≈ 63% [E]; measured 55 / 62 / 57 / 58% (race, sustained, spike 1, spike 2).',
      'JVM and GC [M] ({@aRunOpening}): Java heap limit (75% of memory) 1,536 MiB at 2 GiB → 1,152 MiB at 1.5 GiB; heap after GC ≤ 192 MiB, committed heap ≤ 570 MiB; 0 full GCs; pauses under load ≤ 97.5 ms. Long pauses (1.3–9.2 s) only on idle, CPU-throttled instances.',
      'CPU kept at 2 vCPU: 1 vCPU was not tested (three 1-vCPU instances are less capacity than min 2 × 2 vCPU, which already failed the opening), and Java picks the G1 collector by itself only with 2 or more CPUs.',
      `Cost [D]: Cloud Run idle $110.38 → $96.58 a month (−12.5%), +$13.80; total $229.25 → $215.45 (−27.8% of the original $298.27).`,
      'Routing drop, 3 of 3 load runs at 1.5 GiB vs 0 of 3 at 2 GiB ({@aRouting}): a healthy instance stopped receiving traffic and a cold one took over. Not proven to be caused by the memory [H].',
      'Table rows [M] ({@aRunTable}): 2 GiB = ds-a1-* runs (2 Dec), 1.5 GiB = mem15-* runs (3 Dec), same Cloud SQL (1 vCPU), tests and load generators. Peak memory per run: 2 GiB 44 / 45 / 44 / 41%, 1.5 GiB 55 / 62 / 57 / 58% (race, sustained, spike 1, spike 2; the 2 GiB race value is the documented bucket max, no raw series kept). OOM / memory-limit lines: 0 in every run, both sizes.',
      'Latency rows [M]: sustained p99 = highest endpoint, 1,330 ms (reserve, 2 GiB) vs 3,869 ms (deposit, 1.5 GiB); steady spike p99 = highest endpoint over both runs, 49 ms (2 GiB) vs 867 ms (deposit, spike-2, 1.5 GiB).',
      'Moved off the slide [M] ({@aRunTable}): sustained dropped 0 → 519 and 503s 0 → 19; spike dropped 564 / 571 → 257 / 1,626; spike technical errors 14 / 24 → 47 / 47 (spike-1: 34 Hikari 503s + 13 no-response).',
      '≈ 47% at 2 GiB is the highest container memory on the current image across all 2 GiB monitoring, a broader set than the four matched runs (41–45%).',
    ],
    qa: [
      ...replaceOnce(replaceOnce(COST.run15.qa, 'So did 1.5 GiB fail?', ['So did 1.5 GiB fail?', N6_FAIL_QA], (q) => q[0]),
        'What would change the decision?', ['What would change the decision?', N6_CHANGE_QA], (q) => q[0]),
      ['What do “Needs validation” and “Needs review” mean?', 'Needs validation: the one sustained run did not show N6 (519 dropped, 19 × 503, k6 check failed), so a clean 1,500/s rerun is needed. Needs review: both spike runs missed our own thresholds (spike-1 steady p99 796 ms; spike-2 opening 78.4%), with unexplained run-to-run variance. {@aRunTable}.'],
      ['Why keep 2 vCPU?', 'We changed only memory. 1 vCPU was not tested: three 1-vCPU instances give less capacity than two 2-vCPU instances, which already failed the opening. Java also picks the G1 collector by itself only with 2 or more CPUs. {@aRejected}.'],
    ],
  },

  rec: {
    ...COST.rec,
    time: '0:35',
    purpose: 'Close part 2 with one decision per evaluated option, and the method behind them.',
    say: [
      'To close part 2, every option and its decision. We adopted the smaller Cloud SQL machine. Cloud Run at 1.5 gigabytes stays optional until its performance is validated.',
      'We rejected two minimum instances and 300 requests per instance: both failed the 8 PM opening. Redis stays at Basic 1 gigabyte, the smallest Memorystore for Redis size.',
      'The method behind every decision: measure, optimize, validate, decide. We reduce cost only without sacrificing correctness or required performance.',
    ],
    show: [
      'Decision table: green Adopted, amber Optional, grey Not adopted / Retained, with the reason and the appendix slide (G6, G8, G13).',
      'Navy band: Measure → Optimize → Validate → Decide.',
      'No cost chart here: the totals are on slide {#cost}.',
    ],
    key: 'One decision per option, each from measurements and validation: Cloud SQL adopted, Cloud Run 1.5 GiB optional, min 2 and concurrency 300 not adopted, Redis retained.',
    transition: 'To wrap up.',
    // Corrected wording: the Cloud SQL change is validated, but its saving is an estimate at list prices.
    labels: [
      ...replaceOnce(COST.rec.labels, '$69.02 is confirmed by validation; $13.80 is possible but not adopted.', REC_ESTIMATE_LABEL),
      'Min instances 3 → 2: −$36.79 a month possible [D]; opening 51.2 / 62.6 / 51.3% (min 2; + pool 14; + concurrency 250) against our 90% bar [M] ({@aRejected}).',
      'Concurrency 200 → 300 (n = 1, old SQL tier, larger ledger): opening 71.3% vs 97.9% at 200; 401 vs 10 × 503 [M]. Its aim was fewer instances, so no direct price cut ({@aRejected}).',
      'Redis: Basic 1 GB is the smallest Memorystore for Redis size; memory ≤ 1.3% used [M]. Valkey shared-core-nano is about $23 a month at the us-west8 price; the Singapore price is not verified; it would be a migration, not evaluated [D].',
      'Scheduled minimum instances (3 around 8 PM, 1 otherwise): about $70 a month, estimate, not started.',
    ],
    qa: [
      ...COST.rec.qa,
      ['Why do two instances fail if one instance handles 480 requests per second?', 'Two give at most about 950 per second at the opening, and a new instance takes 11 to 19 seconds to be ready. The target is 1,350 per second in the first 10 seconds (90% of 1,500). {@aRejected}.'],
      ['Why does concurrency 300 make it worse?', 'More requests wait inside each instance instead of triggering new ones: the opening needed about 163 per instance at 200; at 300 the queueing moved inside and latency grew. Values below 200 were not tested. {@aRejected}, {@aPerf}.'],
      ['When would you build scheduled minimum instances?', 'After a design and approval. It is an estimate of about $70 a month. One risk: we once saw min instances take 6 minutes to start, which matters if capacity is added just before 8 PM. {@aOpen}.'],
      ['Is Redis really the smallest option?', 'Basic 1 GB is the smallest Memorystore for Redis size, and it uses at most 1.3% of its memory. A cheaper path would be a migration to Valkey shared-core-nano, about $23 a month at the us-west8 price (the Singapore price is not verified). Not evaluated.'],
    ],
  },

  summary: {
    time: '0:45',
    purpose: 'Leave three takeaways, name the next steps that are not built yet, and open Q&A with the appendix one click away.',
    say: [
      'To sum up. PostgreSQL’s rules guarantee that bookings and money are correct. Redis keeps the 8 PM rush orderly per space, and fast. And we cut an estimated 69 dollars a month at list prices, with the same tests and audits passing.',
      'On the right are the next steps, not built yet. The most important is a cache refresh that can also remove wrong entries, before we ever add cancellation.',
      'Questions are welcome. Every detail is one click away in the appendix.',
    ],
    show: ['The three takeaways, then the amber “Next steps · not built yet”.', 'For questions: the big “Appendix index” button or a zone chip (A–G) jumps straight to the detail.'],
    key: 'Correct by design, orderly and fast, cheaper by an estimate we can prove; limits named, next steps listed.',
    transition: 'Open the floor. Use the index or the zone chips; every appendix slide has “Back to Q&A”.',
    labels: ['−$69.02 a month and −$828.24 a year are estimates at public list prices, not billing savings [D].', '“About $70 a month” for scheduled minimum instances is an estimate; not designed or tested [E].'],
    qa: [
      ['Which zone answers which question?', 'A keys · B structures · C flow and concurrency · D FIFO (D1 = the fair-lock picture) · E cache · F failures · G performance and cost. The presenter guide has a lookup table.'],
      ['What are the known limits, in one sentence?', 'Fairness is per space, by arrival at Redis; Redis being down pauses bookings; a wrong “taken” in the cache needs a manual fix; cache repair is best-effort; cancellation would need cache changes first. Slide {#limits}, {@aCacheCons}.'],
    ],
    evidence: ['docs/presentation/checkpoint-2/presenter-guide.md (Q&A lookup)'],
  },

  // ===================================================================== appendix
  aidx: {
    use: 'Jump to the zone or slide a question needs.',
    points: ['Click a coloured zone header to open its first slide, or any entry for that slide.', 'G2–G15 are the cost-optimization appendix (A1–A14 in the cost deck), unchanged.'],
  },

  aKeys: {
    questions: ['What are your Redis keys and why are they named like that?', 'Why a hash per day and not a key per space?', 'Why is the permit count in the key?'],
    short: 'Four key families. One hash per day holds the confirmed bookings; one fair lock per space and day holds the line; one semaphore for the whole system limits database work; one small lock per day lets one server refresh the cache. Each lives only as long as it is useful.',
    technical: [
      'parking:reservations:{date}: hash with s:{space}, v:{vehicle}, complete, final; expires at 00:00 UTC three days after the date (expiryOf).',
      'parking:lock:{date}:{space}: Redisson RFairLock, tryLock(wait 10 s, lease 20 s), explicit lease so no watchdog.',
      'parking:permits:reservation:{n}: RPermitExpirableSemaphore, tryAcquire(3 s, lease 15 s); n = 10 on Cloud Run, 4 by default; trySetPermits ignores a new size on an existing semaphore, so the size is part of the name.',
      'parking:reservations:{date}:reload: plain RLock, tryLock(0, 10 s); losers never wait.',
      'Per-space string keys would also read in one round trip with MGET or a pipeline; the hash is chosen for one expiry, an atomic two-field write, a whole-day snapshot and the vehicle index in one key.',
      'Examples use the interactive page’s date, 2026-12-04, and space 15.',
    ],
    qa: [
      ['Why one hash per day instead of one key per space?', 'Not for round trips: MGET or a pipeline could also read many keys at once. The hash gives one expiry per day, writes the space and vehicle entries in one command, gives a whole-day snapshot in one read, and keeps the vehicle index in the same key.'],
      ['Why is the permit count in the key name?', 'Redisson ignores a new size on an existing semaphore. With the size in the name, a new size takes effect as a new semaphore, and every instance must agree on it.'],
      ['Why a lock per space and day, not per space?', 'The 8 PM race is for one date. A lock per date and space means a request for tomorrow never waits behind one for another day, and each key ends with its day.'],
      ['What is inside the lock?', 'Redisson keeps a holder hash, a waiting list in arrival order, a sorted set with a timeout timestamp per waiter, and a wake-up channel per waiter. {@aFifoPic}.'],
    ],
    sources: [`${J}/concurrency/ReservationStateCache.java (KEY_PREFIX, expiryOf, reload)`, `${J}/concurrency/SpaceLocks.java (lockName)`, `${J}/concurrency/DbPermits.java (semaphoreName)`, 'backend/src/main/resources/application.yaml (parking.concurrency)'],
    scenario: 'Chapter 1 “Redis key design” (open the page with #keys); press T for raw keys.',
  },
  aRedis: {
    questions: ['What exactly is stored in Redis?', 'What does the fair lock look like inside?', 'Does the cache write set the sold-out flag?'],
    short: 'The cache is one hash per day: one field per booked space, one per vehicle, plus the time of the last reload and a sold-out flag. The lock and the semaphore are Redisson structures: a holder, a line in arrival order, and timers.',
    technical: [
      's:{space} = vehicleId:userId:plateSuffix; v:{vehicle} = spaceId:userId:reservationId:priceCents (SpaceHolder.encode, VehicleReservation.encode).',
      'After commit only s: and v: are written (one HSET + EXPIRE). complete and final are written only by reload(); a write that brings the hash to 160 fields triggers that reload.',
      'Fair lock internals (picture: {@aFifoPic}): lock hash (owner → hold count; 1 = held once), redisson_lock_queue list in arrival order, redisson_lock_timeout zset (a timeout timestamp per waiter, used to drop a waiter that has gone; not the caller’s own 10 s wait), one channel per waiter. A full unlock deletes the lock hash and publishes 0 to the first waiter’s channel, which wakes it to retry: the lock is not handed over.',
      'Example values follow the interactive page: date 2026-12-04, space 15, s:15 = 7:1:345, v:7 = 15:1:524:1000.',
      'Semaphore internals: a string counter of free permits, a {name}:timeout zset of permit id → lease end, and a channel to wake waiters.',
    ],
    sources: [`${J}/concurrency/ReservationStateCache.java (recordConfirmed, reload)`, 'Redisson RedissonFairLock / RedissonPermitExpirableSemaphore', 'docs/presentation/interactive/js/seq/v2-state.js (internals shown in technical mode)'],
    scenario: 'Chapter 2 “Data structures” (#structures); any 3B scenario with T for live internals. Note: chapter 2 slide 2 shows Alice as the holder (a different example from the FIFO scenario and the pictures, where Bob holds).',
  },
  aSchema: {
    questions: ['What does the PostgreSQL schema look like?', 'Which constraints prevent double booking?', 'Why is there no idempotency table?'],
    short: 'Six tables. Two unique rules on reservations stop double booking: one per space per day, one per vehicle per day. A check stops negative balances. Retrying a booking simply finds the existing row.',
    technical: [
      'uk_reservations_space_date, uk_reservations_vehicle_date, ck_wallets_balance_non_negative, uk_wallet_transactions_user_idempotency_key, ck_wallet_transactions_type, ck_wallet_transactions_deposit_has_key, uk_vehicles_plate, uk_users_username, uk_wallets_user_id, foreign keys.',
      'Indexes on user_id (vehicles, reservations, wallet_transactions); the unique constraints index the rest.',
      'Reservation replay: INSERT … ON CONFLICT DO NOTHING returns nothing → replayOrReject finds the (vehicle, date) row → 201 replay or 409.',
      'Flyway V1–V4 on develop; V5 is on the unmerged feature/money-correctness branch.',
    ],
    sources: ['backend/src/main/resources/db/migration/V1__schema.sql … V4__entity_id_and_version.sql', `${J}/repository/ReservationRepository.java (insertIfFree)`],
    scenario: 'Chapter 2 “Data structures”; T shows constraint names.',
  },
  aSeq: {
    questions: ['Show me the sequence of a reservation.', 'Where exactly is the transaction?', 'Which HTTP status for what?'],
    short: 'Check the cache, wait in line for the space, check again, take a database ticket, run one transaction, release the ticket, update the cache, unlock. The transaction is only the booking and the payment, nothing else.',
    technical: [
      'reserve() is @Transactional(propagation = NEVER): no transaction around the Redis work.',
      'book() is the only transaction: SELECT vehicle → INSERT … ON CONFLICT DO NOTHING RETURNING id → UPDATE wallets … WHERE balance_cents >= 1000 → ledger INSERT; READ COMMITTED (no isolation level set).',
      'The permit is released before the cache write; the cache write happens while the lock is held, so the next waiter sees it.',
      '503 + Retry-After: 1 for lock or permit timeout, Redis errors and database errors (GlobalExceptionHandler).',
    ],
    sources: [`${J}/service/ReservationService.java (reserve, bookWithPermit)`, `${J}/service/ReservationBookingService.java (book)`, `${J}/exception/ErrorCode.java, GlobalExceptionHandler.java`],
    qa: [
      ['Where is the overview of this flow?', 'Slide {#overview}: the picture of the fair lock, the shared permits and the PostgreSQL transaction. The page’s chapter 3B shows it live.'],
    ],
    scenario: 'success (7 presses) or fifo (27 presses).',
  },
  aLimits: {
    questions: ['What limits concurrency?', 'Why 10 permits and a pool of 10?', 'What if a lease expires?', 'How does READ COMMITTED behave here?'],
    short: 'Four limits in layers: one lock per space, ten tickets for the whole system, ten connections per server, and the Cloud Run instance limits. The database rules still hold if a lock or a ticket runs out early.',
    technical: [
      'Budget: max instances 10 × pool 10 × 2 (old and new revision during a deploy) + 10 admin = 210 ≤ max_connections 300; the deploy script refuses pool < permits.',
      'Lock lease expiry: next waiter may enter; the unique constraints serialize the inserts (ConcurrencyControlIT.expiredLockLeaseLetsTheNextRequestInAndIsReleasedQuietly).',
      'Permit lease expiry: a holder beyond 10 is admitted; Hikari still caps each instance at 10 connections (…expiredPermitLeaseAdmitsTheNextHolderAndIsReleasedQuietly).',
      'Semaphore lost in Redis: the first requests wait the full 3 s, then it is re-created with 10 permits; holders still running are not counted, so briefly more than 10 can run (Hikari still caps each instance at 10 connections); never grows past 10 (DbPermits.callWithPermit).',
      'READ COMMITTED: a second INSERT on the same unique key waits for the first transaction; commit → 0 rows, rollback → it proceeds (NativeQueryIT.aSecondClaimWaitsForAnUncommittedFirstOneAndGetsTheSpaceWhenItRollsBack).',
      '10 permits: best local load test (decision 33); not re-tuned on GCP (cost study §14.3).',
    ],
    sources: ['infra/gcp/deploy-cloud-run.ps1 (connection budget)', `${J}/concurrency/DbPermits.java`, `${IT}/concurrency/ConcurrencyControlIT.java`, `${IT}/repository/NativeQueryIT.java`],
    scenario: 'permits (all permits busy), parallel, locktimeout.',
    qa: [
      ['What does “a few transactions” mean exactly?', 'Ten permits across all servers on Cloud Run; four is the local default. It is the normal limit: if a permit’s lease runs out early, or Redis loses the semaphore, more can start briefly. Hikari limits database connections per instance (10 each), not across instances.'],
    ],
  },
  aFifoPic: {
    questions: ['What does the fair lock look like inside Redis?', 'Does the lock go to the next waiter automatically?', 'What are client-B:73, the ZSET and the hold count?'],
    short: 'Four small structures per space and day: who holds the lock, the waiting line in arrival order, a timeout per waiter, and one wake-up channel per waiter. When Bob unlocks, the lock is deleted and Alice gets a message; she must then take the lock herself. Nothing is handed over.',
    technical: [
      'HASH parking:lock:2026-12-04:15: owner (client UUID:thread id, shown as client-B:73) → hold count 1. A full unlock deletes the HASH.',
      'LIST redisson_lock_queue:{parking:lock:…}: client-A:72, then client-C:74, in the order Redis received the lock requests.',
      'ZSET redisson_lock_timeout:{parking:lock:…}: a timeout timestamp per waiter; Redisson removes a waiter whose timestamp has passed (a crashed or gone waiter). Not the caller’s 10 s wait (tryLock wait time).',
      'Pub/Sub redisson_lock__channel:{parking:lock:…}:client-A:72: the unlock script publishes 0 to the first waiter’s channel only; that wakes A, who re-runs tryLock and acquires because it is first in the list.',
      'Lease 20 s, no watchdog (explicit lease): a holder that dies frees the space within 20 s.',
      'Ids are illustrative: the picture shortens Redisson’s client UUID (client-B); the live page shows the UUID form (a83f27b4-…:73).',
    ],
    sources: ['docs/presentation/checkpoint-2/build/assets/fair-lock-detail.png (corrected copy; original in assets/originals/)', `${J}/concurrency/SpaceLocks.java`, 'Redisson RedissonFairLock (lock, unlock and wait scripts)', `${IT}/concurrency/ConcurrencyControlIT.java (spaceLockGrantsWaitersInArrivalOrderAcrossInstances)`],
    scenario: 'fifo (27 presses) with T: the panel shows the hash, list, sorted set and the message to Alice’s channel at presses 15–16.',
    qa: [
      ['Why is the hold count 1?', 'Bob holds the lock once. It goes above 1 only if the same thread locks again, which our code never does.'],
      ['What if Alice has gone when the message arrives?', 'Her timeout timestamp passes, Redisson removes her from the line, and Carol becomes first.'],
    ],
  },
  aFifo: {
    questions: ['Is it really first come, first served?', 'Is there a global queue?', 'What happens after a timeout?'],
    short: 'Yes, per space: whoever reaches Redis first for that space gets the first chance. It is not click order, and there is no single line for the whole lot. If the first in line cannot pay, the next one gets the opportunity to reserve it.',
    technical: [
      'RFairLock per (date, space): FIFO by arrival of the lock request at Redis, across instances.',
      'No order across spaces; no fairness claim for permits; nothing before Redis is ordered (network, load balancer, instance queue, pre-lock cache read).',
      'Wait 10 s then 503; the retry re-queues at the back. A lost reply while queued is retried from the same thread and resumes the same entry.',
      'Race evidence (race-1000-vm): 41/80 spaces won by the first request Cloud Run received; other 39: winner 2.0 ms later (median; max 20.1 ms); 91 earlier requests got 409.',
    ],
    sources: [`${J}/concurrency/SpaceLocks.java`, `${IT}/concurrency/ConcurrencyControlIT.java`, `${IT}/service/ReservationCoordinationIT.java`, `${EVD}/race-1000-vm.report.txt`, 'backend/src/main/resources/application.yaml (lock wait rationale)'],
    scenario: 'fifo (27 presses), same, locktimeout. Redis structures behind the line: {@aFifoPic}.',
  },
  aCacheLife: {
    questions: ['When is the cache read, written and refreshed?', 'How do you avoid a cache stampede?', 'When does a day’s cache disappear?'],
    short: 'The cache is read before and under the lock and for the board. It is written right after a booking commits. It is refreshed when the board finds it older than a minute, or when PostgreSQL disagrees with it. Only one server refreshes at a time.',
    technical: [
      'lookup(): HMGET s:{space}, v:{vehicle}, final; a final day is kept in server memory (keepIfFinal).',
      'recordConfirmed(): HSET s:, v: + EXPIRE; at 160 fields → reload(); failure → WARN “committed but not cached”.',
      'occupancy() for the board: HGETALL; reload if complete is missing or older than 60 s and the reload lock is won.',
      'reload(): SELECT confirmed reservations of the date → putAll (merge) + complete (+ final) + EXPIRE.',
      'Stampede: reload lock tryLock(0, 10 s); losers use DATABASE_FALLBACK_TTL = 1 s memo behind a ReentrantLock; same path when Redis is down.',
    ],
    sources: [`${J}/concurrency/ReservationStateCache.java`, `${J}/service/ReservationService.java (reloadQuietly)`],
    scenario: 'Chapter 3A: hit, miss, stale, busy, instances, soldout, redisdown3a.',
  },
  aCacheCons: {
    questions: ['Can the cache be wrong? For how long?', 'Is Redis compared with PostgreSQL?', 'What would cancellation need?'],
    short: 'Yes. If the cache misses a booking, PostgreSQL still refuses the double booking. If it wrongly says “taken”, valid requests are refused until the entry expires or Redis is cleared. That should not happen in normal operation, but it is a known limit, and we list the fixes.',
    technical: [
      'Missing/stale-free: unique constraint refuses; SPACE_ALREADY_RESERVED from the database triggers reloadQuietly.',
      'Wrong taken: answerFromDatabase reads only the vehicle; if the vehicle holds nothing → SPACE_ALREADY_RESERVED, the space is not re-checked. Reload never removes; no scheduled comparison.',
      'Failed cache write: logged only; repaired by the next reload (hash > 60 s, lock won) or the next refused attempt. Best-effort, no time bound.',
      'Final day: set only by a reload whose snapshot has all known spaces (soldOutDateIsTrustedOnlyWhenItsSnapshotIsComplete).',
      'Cancellation: invalidation alone races with an in-flight reload and leaves final and the in-memory copy; needs versioned/atomic updates.',
    ],
    sources: [`${J}/service/ReservationService.java (answerFromCommittedFacts, answerFromDatabase)`, `${J}/concurrency/ReservationStateCache.java (javadoc runbook: flush Redis, restart)`, `${IT}/service/ReservationCoordinationIT.java`],
    scenario: 'lost (cache write lost), taken (free on screen, taken in fact), stale.',
    qa: [
      ['Why restart the servers, not only flush Redis?', 'Each server keeps a sold-out day in its own memory once Redis said the day is final. A flush does not clear that copy; a restart does.'],
      ['Is repair after a failed cache write guaranteed?', 'No, best-effort: the customer keeps the space, and PostgreSQL stays correct. The copy is repaired only by a later reload that succeeds: the next board reload (copy older than 60 s, reload lock won) or the reload after a refused attempt on that space. A reload that fails repairs nothing and is not retried. No time bound, no alert yet.'],
      ['What happens on a cache stampede?', 'One reload lock per day with no waiting. The losers use a one-second per-server copy from PostgreSQL, so at most one board query per server per second. Scenario: busy. {@aCacheLife}.'],
    ],
  },
  aFail: {
    questions: ['What happens when Redis or the database fails?', 'What is tested and what is not?', 'Do you have alerts or a Redis replica?'],
    short: 'If Redis fails, bookings pause with “try again” and everything else keeps working. Timeouts give “busy, try again”. Crashes free their locks and tickets after a few seconds. Redis memory full and database disk full are not tested yet.',
    technical: [
      'Tested: RedisUnavailableIT, PoolExhaustionIT, ConcurrencyControlIT (lock and permit wait, lease expiry, crashed waiter, semaphore recreated, lost replies), ReservationConcurrencyIT (rollback, winner cannot pay), ReservationCoordinationIT (lost cache write), ReservationIdempotencyIT (replay).',
      'Semaphore lost in Redis (DbPermits.callWithPermit): tryAcquire waits the full 3 s, then trySetPermits(10) and tryAcquire(0), else 503. Holders still running from before the loss are not counted, so briefly more than 10 transactions can run; Hikari still caps each instance at 10 connections; the count never grows past 10 (ConcurrencyControlIT.semaphoreRecreatedAfterRedisDataLossOverAdmitsOnlyByTheHoldersStillRunningAndNeverInflates).',
      'Untested: Redis memory full (noeviction), PostgreSQL disk full (HTTP status unverified). Full PostgreSQL outage: mapped to 503 by GlobalExceptionHandler, not tested end to end.',
      'Not in place: alerts, Redis replica (Basic tier), Redis TLS.',
    ],
    sources: [`${IT}/ (the tests named on the slide)`, `${J}/exception/GlobalExceptionHandler.java`],
    scenario: 'redisdown, locktimeout, crashed, permits, low, lost, retry; oom and diskfull are labelled untested on the page.',
  },
  aPerf: {
    questions: ['How do the checkpoint-1 results compare with today’s configuration?', 'Why min 3, concurrency 200, pool 10, 10 permits?', 'Were there any errors?'],
    short: 'After the Cloud SQL change the sustained test is practically the same and the race still has 80 winners with no errors, but slower. The settings come from measured tests; the two we could not justify by test are said so.',
    technical: [
      'Sustained: 99.96% → 99.97%, 0 dropped, 0 technical errors in both; p99 reserve 1,225 → 1,330 ms.',
      'Race: checkpoint-1 headline race-1000-vm 5.40 s (min 4); cost-study baseline demo-race-1 4.87 s (min 3) → ds-a1-race-1 6.90 s (+42%, provisional).',
      'Concurrency 200: Little’s-law study 4 Dec, about 163 per instance at the opening; 300 worse; < 200 untested. Min 3: min 2 opening 51–63%.',
      '10 permits: local best (decision 33), not tuned on GCP. Pool 10 ≥ permits; budget 210 ≤ 300.',
    ],
    sources: [`${EVD}/race-1000-vm.*, vm-1500-180s-min3.*`, 'infra/load-test/vm-gcp/results/sql-downgrade/', 'infra/gcp/deploy-cloud-run.ps1', 'docs/cost-optimization.md sections 4, 9, 14'],
    scenario: 'None: evidence only.',
  },

  // cost appendix: original notes kept; short answer and scenario added
  aSqlTs: { ...COST.aSqlTs, short: 'On the old machine, database CPU stayed around 20 percent per minute during the tests, and transactions were about 150 to 185 per second, mostly deposits. That is why we tried a smaller machine.' },
  aSqlRuns: { ...COST.aSqlRuns, short: 'No, it was every test: across 14 runs over a week, the highest one-minute CPU was 25 percent, and connections peaked at 102 of 300.' },
  aSizing: { ...COST.aSizing, short: 'Half a vCPU of real work fits on one vCPU at about 50 percent; memory needed is about 1.75 GB of 3.75 even at 300 connections. Measured afterwards: 34 percent CPU and 1.2 GB.' },
  aSqlMem: { ...COST.aSqlMem, short: 'Memory stayed around a third of the machine during tests. We saw a small swap-out with nothing left in swap, and one unexplained high sample, and we report both.' },
  aSqlTable: { ...COST.aSqlTable, short: 'Same tests, only the database machine changed. Correctness and throughput held; the race got 42 percent slower and the spike opening a little worse. All marked in amber.' },
  aSqlSpike: { ...COST.aSqlSpike, short: 'The smaller database falls behind in seconds 3 to 5 of the spike and nearly catches up by second 10. The steady part is unchanged.' },
  aRunTable: { ...COST.aRunTable, points: replaceOnce(COST.aRunTable.points, COST.aRunTable.points.find((s) => s.endsWith('All original requirements are met in every run.')), N6_RUNTABLE), short: 'At 1.5 GiB the functional requirements held in all four runs, but N6 is not shown: the one 3-minute run dropped 519 requests and had 19 errors. Three of four runs also missed our stricter thresholds.' },
  aRunOpening: { ...COST.aRunOpening, short: 'Garbage collection was healthy: no full collections and short pauses under load. It does not explain the slower openings.' },
  aRouting: { ...COST.aRouting, short: 'At 1.5 GiB, Cloud Run stopped sending traffic to one healthy instance in every load run, and a cold instance took over. We do not know why.' },
  aCosts: { ...COST.aCosts, short: 'List prices for Singapore times 730 hours a month, for the three standing items: Cloud SQL, three idle Cloud Run instances and Redis.' },
  aPricing: { ...COST.aPricing, short: 'We rebuilt the setups in Google’s public Pricing Calculator: same unit prices, totals two cents lower because of an estimated backup, and identical savings.' },
  aRejected: { ...COST.aRejected, short: 'Fewer instances or more requests per instance made the 8 PM opening collapse to 51 to 71 percent of the target, so we rejected them.' },
  aOpen: { ...COST.aOpen, short: 'The open items are mostly regressions we accept provisionally and causes we could not log. Each has a status and the evidence location.' },
  aVideo04: { ...COST.aVideo04, short: 'Video 04 repeats the Video 03 test on the smaller database. It did better at the opening, but the starting conditions differed, so it is not proof that the smaller database is faster.' },
};

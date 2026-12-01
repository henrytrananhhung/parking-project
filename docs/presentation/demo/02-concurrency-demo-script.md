# Video 02: 1,000-user race and data integrity — speaking script

**Video:** [02-concurrency-demo.mp4](02-concurrency-demo.mp4) · 2:14 · 1920×1080 · H.264 · silent, with on-screen captions.

**What it is:** a new live run on Google Cloud, recorded on **1 December 2026** at 09:08–09:14 Asia/Ho_Chi_Minh, named `race-1000-video02`. It is not the historical `race-1000-vm` from 29 November. Every number on screen comes from this run's own files, listed under [The facts of this run](#the-facts-of-this-run).

**Where it fits:** Live Demo 2 (slide 12, after the concurrency slides 9–11): played while today's live race runs on GCP, and its fallback. Speak at about 130 words per minute. Each "Say" line fits its scene.

## Timeline

### 0:00 · Title card
- **Displayed:** "1,000 drivers, 80 spaces, one moment"; the race moment 09:09:44.824 (simulates 8 PM); Cloud Run revision `parking-reservation-00034-klc`.
- **Say:** "This is a real 1,000-user race on Google Cloud, recorded this morning."

### 0:06 · Steps 1–2: the board before the race (live capture)
- **Displayed:** the deployed app on Cloud Run, signed in as a seeded load-test user (read-only). "Reserving for 2026-12-02 · Open · 80 of 80 available"; all 80 spaces are green.
- **Say:** "The deployed board: 80 spaces for tomorrow, all free. On Google Cloud, booking stays open all day, so the race moment stands in for 8 PM."
- **Problem solved:** the date always comes from the server ("tomorrow"), never from the client.
- **Limitation:** the GCP service runs the `demo` profile, so booking stays open all day. The 20:00 rule itself is shown in Video 01 and proven by `ReservationWindowTest` and `ReservationWindowIT` (report, section B).

### 0:18 · Step 3: the race configuration
- **Displayed:**
  - racers: 1,000 seeded users, each with one car and $100;
  - all of them reserve at once, about 30 s after setup;
  - a loser tries a free space, up to 5 attempts;
  - k6 runs on Compute Engine VM `lt-k6` (n2-standard-4, asia-southeast1-c);
  - Cloud Run: min 3, max 10 instances, 200 concurrent requests each.
- **Say:** "1,000 drivers, each with one car and 100 dollars, reserve a random space at the same moment. Losers try another free space, up to five times."
- **Achievement:** the requirement's "1,000 concurrent users" as one real burst, not an average rate.

### 0:29 · Step 4: run the race (terminal, replayed from the run's log)
- **Displayed:**
  - the real console of `vm-load-test.ps1 race`: lot check, upload, k6 starting on the VM;
  - the board before (80 free) and after (80 reserved, with suffixes), then "checks OK";
  - the audit, CONSISTENT; the race checks, PASSED;
  - a 3-minute wait for Cloud Logging and Monitoring, fast-forwarded and labelled ⏩.
  - Upload progress, SSH notices and k6's 90-line summary are collapsed into labelled lines; the full text is in `raw/race-1000-video02/race.terminal.log`.
- **Say:** "k6 runs on a VM in the same region, so my laptop's network is not part of the measurement. The racers connect first, then all click within 35 milliseconds. After 3.7 seconds every racer has an answer. Then the script audits the database and checks every racer in PostgreSQL and Redis."
- **Problem solved:** without a fixed load generator inside GCP, Wi-Fi and laptop limits used to distort the results.

### 0:59 · Step 5: results
- **Displayed:** report, section A: 1,000 of 1,000 took part; 80 won; 920 expected rejections (every answer a 409 `SPACE_ALREADY_RESERVED`); 0 technical errors.
- **Say:** "All 1,000 took part. Exactly 80 won, 920 were told 'space already reserved', and there were zero technical errors."
- **Achievement:** concurrency safety: one winner per space, one space per racer, no 5xx, no timeouts.

### 1:08 · Step 5: how simultaneous, how fast
- **Displayed:** report, section D:
  - dispatch window: first clicks 0.0 to 35.0 ms after the race moment;
  - reserve latency, first click: p50 1,746 ms, p95 3,323 ms, p99 3,547 ms, max 3,649 ms;
  - 0.00% failed reserve requests.
- **Say:** "The first clicks left within 35 milliseconds. Under full contention a first click took 1.7 seconds at p50 and 3.5 at p99, and none failed."
- **Limitation:** these latencies are informational; the report sets no latency threshold for the race.

### 1:16 · Step 6: first come, first served, the evidence
- **Displayed:**
  - Section B: the per-space FIFO integration tests pass (`spaceLockGrantsWaitersInArrivalOrderAcrossInstances`, `waitersAreServedInArrivalOrderUntilOneCanPay`).
  - Section C: Cloud Run received the 1,000 first clicks within 41 ms. 55 of 80 spaces were won by the first request Cloud Run received for that space; for the other 25, the winner arrived a median 2.9 ms later. Section C also says why it gives no verdict.
- **Say:** "Ordering is guaranteed per space, by the Redis fair lock; these FIFO tests prove it. The request logs are only an observation: 55 of 80 spaces went to their first request."
- **Problem solved:** a fair queue per space across all instances, not "whichever thread wins a database race".
- **Limitation:** no global order is claimed. 80 winners alone do not prove first come, first served. Cloud Run's receive time is not the Redis queue order: load balancing, each instance's queue, and cache reads come in between.

### 1:27 · Step 7: the board after the race (live capture, F5)
- **Displayed:** refresh; "0 of 80 available"; every space shows "…" plus the last 3 characters of its car's plate; 80 different suffixes. Spaces 1, 15 and 80 are labelled (`0LU`, `020`, `02Y`), matching the report's board.
- **Say:** "Refresh the deployed board: 0 of 80 available. Every space shows the last three characters of its car's plate. There are 80 different suffixes, so one car per space."
- **Achievement:** the requirement's status display, served under load, consistent with the database.

### 1:46 · Step 8: the database audit (terminal, replayed)
- **Displayed:** `vm-load-test.ps1 verify`, read-only, `booking-audit.sql` on Cloud SQL through the bastion. All five rules show 0 violations:
  - balance ≠ ledger;
  - not charged exactly once;
  - charge without a reservation;
  - space booked twice;
  - vehicle with two spaces.

  Then CONSISTENT. Ledger rows 5,080 = 5,000 deposits + 80 charges. Demo data unchanged.
- **Say:** "Now the read-only audit on Cloud SQL: no double bookings, no car with two spaces, every charge exactly once, every balance equal to its ledger."
- **Problem solved:** proof from the database itself, not from the client's view.

### 1:55 · Step 9: winners paid $10, losers paid nothing
- **Displayed:** report, section E (per racer, in PostgreSQL):
  - winners charged exactly once, $10: 80 (expected 80);
  - losers charged: 0;
  - losers below $10: 0;
  - the board matches PostgreSQL: 80;
  - Redis cache entries contradicting PostgreSQL: 0.
- **Say:** "Per racer: all 80 winners were charged exactly once, ten dollars. No loser was charged. The board, PostgreSQL and the Redis cache agree."
- **Achievement:** payment and booking happen in one transaction; a rejected booking costs nothing.

### 2:06 · End card
- **Displayed:** this run's numbers: 1,000 of 1,000, 80 won, 920 rejected, 0 technical errors; 80 of 80 reserved; 3.68 s; audit CONSISTENT; per-racer checks PASS; FIFO per space, no global order claimed.
- **Say:** "So under a thousand simultaneous clicks: the right number of winners, correct money, and ordering guaranteed per space."

## The facts of this run

| Fact | Value | Source (`infra/load-test/vm-gcp/results/`, copied to `raw/race-1000-video02/results/`) |
|---|---|---|
| Race moment | 2026-12-01 02:09:44.824 UTC = 09:09:44.824 Asia/Ho_Chi_Minh (simulated opening) | `race-1000-video02.report.txt`, Setup |
| Cloud Run | revision `parking-reservation-00034-klc`, profiles gcp,demo, min 3, max 10, concurrency 200, CPU throttling true | report Setup; `raw/session-20261201/01-preflight.terminal.log` |
| Took part / won / rejected / technical errors | 1,000 / 80 / 920 / 0 | report A |
| Dispatch window | first clicks 0.0–35.0 ms after the moment (k6); 1,000 received by Cloud Run within 41 ms | report D and C |
| Completion | 3.68 s from the moment to the last racer's final answer | report D |
| Reserve requests | 1,127 sent and answered: 80 created, 1,047 taken (409), 0 busy (503) | report D |
| Latency, first click (ms) | min 474 · p50 1,746 · p95 3,323 · p99 3,547 · max 3,649 | report D |
| Ordering observation | 55 of 80 spaces won by the first request Cloud Run received for that space | report C |
| FIFO tests | 4 per-space FIFO tests PASS (run locally on 2026-12-01) | report B |
| Audit | 5 rules, 0 violations; ledger rows 5,080 | `race-1000-video02.audit.txt`, `raw/.../verify.terminal.log` |
| Per-racer money | 80 winners charged $10 once, 0 losers charged | report E, `race-1000-video02.race-checks.csv` |
| Instances | before 3, during 3, after 8 (1-minute points) | report D, `race-1000-video02.instances.csv` |

## If asked

- **"Is this really first come, first served?"** It is per space. Requests for the same space are served in the order Redis received their fair-lock requests, across instances. If the first in line cannot pay, the next one gets the space. The integration tests prove this deterministically. There is no order across spaces, and nothing is ordered before a request reaches the lock (network, load balancing). The request-log figure (55 of 80) is an observation, not a proof.
- **"Why 1.7 seconds per click?"** The 1,000 requests all arrived inside 41 ms. The report does not break that time down. By design, requests for a space wait in line for its lock, and reservations share a global budget of 10 permits, so they queue rather than fail. The result: 0 errors, 0 busy (503) retries.
- **"Why 8 instances after the race?"** The race was over in 3.7 seconds, inside one Monitoring minute. The 3 minimum instances handled it, and Cloud Run added instances only in the following minute.
- **"Why is it not at 8 PM?"** The demo profile keeps booking open on GCP, so a race can be recorded any time. The 20:00 rule is the same code, shown in Video 01 and covered by tests.
- **"Is the terminal real?"** It is the run's own output, replayed from its timestamped log at real speed. Waits are fast-forwarded and labelled. Upload progress, SSH notices, the k6 summary and the report printout are collapsed into labelled lines; the report is shown next. The full log is in `raw/race-1000-video02/race.terminal.log`.

## Re-render

`.\docs\presentation\demo\record-02-concurrency-demo.ps1 render` rebuilds the MP4 from `raw/race-1000-video02/` without touching GCP. The capture steps and the session are described in [recording-guide.md](recording-guide.md).

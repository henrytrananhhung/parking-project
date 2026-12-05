# Video 03: 1,500 requests/s, autoscaling and monitoring — speaking script

**Video:** [03-performance-demo.mp4](03-performance-demo.mp4) · 2:43 · 1920×1080 · H.264 · silent, with on-screen captions.

**What it is:** a new live run on Google Cloud, recorded on **1 December 2026**, named `vm-spike-video03`: reset at 09:42, the run itself 09:58–10:07, the final Console capture at 10:18 (Asia/Ho_Chi_Minh). It used `vm-spike-test.ps1 run-prepared`, after the approved `reset -MinInstances 3`. It is not the 30 November runs (`vm-prepared-spike-1500-180s-min3` and others). Every number on screen and in this script comes from this run's own files, listed under [The facts of this run](#the-facts-of-this-run). The video gives numbers only, with no pass/fail.

**Where it fits:** slide 13, *Live Demo 3* of the checkpoint-1 deck, after the performance slides, in place of a live spike test, or as its fallback. Speak at about 130 words per minute. Each "Say" line fits its scene.

## Timeline

### 0:00 · Title card
- **Displayed:** "1,500 requests per second for 180 seconds"; measured scenario start 09:59:34.961; Cloud Run revision `parking-reservation-00035-8s6`.
- **Say:** "A real spike test on Google Cloud, recorded this morning: 1,500 requests per second for three minutes."

### 0:06 · Step 1: Cloud Run configuration (terminal, replayed)
- **Displayed:** the read-only `run-load-test.ps1 preflight`:
  - 2 vCPU, 2Gi and concurrency 200 per instance;
  - instances min 3, max 10;
  - CPU throttling true;
  - DB pool 10 and 10 reservation permits;
  - Cloud SQL db-custom-2-7680, Redis Basic 1 GB.
- **Say:** "The configuration as deployed: two vCPUs and 2 GB per instance, up to 200 requests at once, three to ten instances. CPU is allocated only while a request is being processed."
- **Limitation:** this is the cheaper CPU mode. Nothing was changed to improve the result.

### 0:19 · Step 2: Monitoring before the test (live capture, Cloud Console)
- **Displayed:** the custom dashboard "Parking reservation - server side", the last 20 minutes, filtered to `revision_name: parking-reservation-00035-8s6`. The Instances panel is ringed: 3 instances, mostly idle.
- **Say:** "Google Cloud before the test: the three minimum instances are running and waiting. Nothing was pre-scaled."
- **Problem solved:** autoscaling starts from the configured minimum. No scaling is forced for the recording.

### 0:31 · Step 3: the spike test
- **Displayed:** the configuration table:
  - measured load: 1,500 requests/s for 180 s from the first second;
  - 4,000 VUs;
  - workload: 70% reservations, 20% board reads, 10% deposits;
  - the command `.\infra\load-test\vm-gcp\vm-spike-test.ps1 run-prepared vm-spike-video03`.

  Then the line of `sustained-load-workload.js` that chooses 70 / 20 / 10.
- **Say:** "1,500 requests per second from the first second: 70 percent reservations, 20 percent board reads, 10 percent deposits."
- **Achievement:** the requirement's peak, as a sudden spike with no ramp-up.

### 0:42 · Step 4: the run (terminal, replayed from the run's log)
- **Displayed:**
  - **0:42:** the guards: 3/3 instances ready, upload to the VM.
  - **0:48, "the beginning":** "Measured window: 180s".
  - **0:55, "the middle":** a progress line every 10 s, 1,491–1,506 sent and completed per second after the first 10 s.
  - **1:03, "the end":** "180 s / 180 s", then k6 finished.
  - **1:08, "collect":** download, database audit CONSISTENT, a 3 min 9 s wait for Cloud Monitoring, labelled and fast-forwarded (⏩).
- **Say:** "k6 runs on a VM in the same region. Then the measured window: after the first ten seconds, sent and completed stay close to 1,500 per second until the end."
- **Problem solved:** the load generator sits inside GCP, so laptop and Wi-Fi limits are out of the measurement.

### 1:10 · Step 5: results from the report
- **Displayed:** `vm-spike-video03.report.txt`:
  - **Section C:** 268,394 requests sent in 179.878 s; 268,379 completed in the window; **1,607 not sent** (no free VU); k6 warned "Insufficient VUs, reached 4000 active VUs".
  - **Section D:** average 1,491.0/s; opening (0–10 s) 1,335.6/s; steady state (10–180 s) 1,500.1/s.
- **Say:** "268 thousand requests in 180 seconds: 1,491 per second on average, and 1,500 per second after the opening. 1,607 requests were never sent, because all 4,000 virtual users were busy in the first seconds."
- **Achievement:** the steady state holds the target rate for 170 s.
- **Limitation:** the opening is where the run falls short. In seconds 0–10 every VU opens a new connection. In those seconds the load generator peaked at 100% machine CPU (section I).

### 1:21 · Step 6: latency and technical errors
- **Displayed:** section E (k6 client, network included):
  - p50 / p95 / p99 over all 180 s: reserve 9 / 22 / 1,385 ms; board 9 / 22 / 1,257 ms; deposit 16 / 41 / 1,383 ms;
  - after the first 10 s: p99 21 / 21 / 37 ms.

  Section F: **12 of 268,394 sent (0.004%)**, all "no response"; 503 / 429: 0 / 0; 187,680 expected 409 business answers.

  Caption at 1:28: "12 client-side timeouts (0.004%). Cloud Run request counts account for all 12 requests: 11 HTTP 409 and 1 HTTP 201. No HTTP 503 or 429 responses."
- **Say:** "Half of all requests were answered in 9 to 16 milliseconds. The p99 above one second comes from the opening. After it, p99 is 21 to 37 milliseconds. 12 requests timed out at the client, but Cloud Run received and answered all 12, and there were no 503s."
- **Limitations:**
  - **The 12 timeouts:** they are reservation requests sent in the first second that hit the script's 30 s timeout (k6 log, 03:00:05Z). Cloud Run's request counts include all 12, answered with 11 × 409 and 1 × 201. This is a reconciliation of totals, not a match of individual requests (`raw/vm-spike-video03/cloud-run-request-count.txt`). The answers did not reach k6 within 30 s. Cloud Run's logs show no request slower than 5 s in the whole run, so the time was lost between the load-test VM and Cloud Run. The exact cause of the delay is unconfirmed.
  - **Slow requests after the opening:** a few requests sent after 10 s were very slow: maximum 23,317 ms (reserve), 22,550 (board), 23,184 (deposit), against a p99 of 21–37 ms. The report does not explain them, and they were not analysed further.
  - **The 409 path:** the lot is full within the first seconds (117 × 201, 80 spaces). After that, reservation latency mostly measures the rejection path, not a booking with payment.

### 1:34 · Step 7: Google Cloud's view of the same run (live capture, Cloud Console)
- **Displayed:** the same dashboard for 09:54–10:07 ICT, filtered to revision `parking-reservation-00035-8s6`. Panels ringed in turn, each with its caption:
  - **1:34:** the range, the filter, and "each panel's data was confirmed in the Monitoring API first".
  - **1:39, requests by response class:** "1-minute points".
  - **1:45:** server latency p95/p99.
  - **1:50, instances:** "3 before the run, 3-5 during it, 3 after".
  - **1:57:** concurrency per instance.
  - **2:01:** CPU and memory.
  - **2:10:** Cloud SQL connections and CPU.
  - **2:19:** Redis CPU and connected clients.

  The info box gives the measured window: 09:59:34–10:02:34 ICT.
- **Say:** "The same three minutes from Google Cloud's side, filtered to this revision. Each point is one minute, so compare trends, not seconds. Requests sit at 1,500 per second. Server latency stays at about 10 milliseconds once the opening is over. Cloud Run went from 3 to 5 instances in the first minute, then back to 3 while the load continued. The database and Redis stayed well within capacity."
- **Measured, report section G** (1-minute points, tested revision):
  - **Requests/s:** 666.2 in 09:59–10:00 (part of that minute), then 1,499.0 and 1,500.5.
  - **Server p95 / p99:** 10 / 10 ms in the full-window minutes; 304 / 2,169 ms in the opening minute.
  - **Instances:** 3 before (09:58–09:59), then 5 (4 active / 1 idle) in 09:59–10:00, 4, 3, 3, and 3 after (10:04–10:05).
  - **Concurrency p99:** 205 in the first two minutes (limit 200); 20 in the third.
  - **CPU p99:** 55% at most; memory 41–43%.
  - **Cloud SQL:** connections 32 → 62 → 32 (all databases of the instance, as the report counts them; the Video 04 comparison counts only the `parking` database, 60); CPU at most 21%.
  - **Redis:** at most 773 commands/s; 0 rejected connections.
- **Problem solved:** the client view (k6) and the server view (Cloud Monitoring) agree on the rate. The panels prove which revision and which minutes were measured.
- **Limitation:** 1-minute aggregation. The minute 09:59–10:00 is only partly inside the measured window, so the scale-up to 5 cannot be tied to a specific second. Cloud Run decides on its own signals; the report calls this "inferred, not proven".

### 2:27 · Step 8: data integrity after the run (terminal, replayed)
- **Displayed:** `vm-load-test.ps1 verify`, the read-only `booking-audit.sql` on Cloud SQL. All five rules show 0 violations, then CONSISTENT. Load-test reservations for 2026-12-02: 80. Ledger rows: 32,028. Demo data unchanged.
- **Say:** "And after 268 thousand requests, the read-only audit on Cloud SQL: no double booking, no car with two spaces, every charge exactly once, every balance equal to its ledger."
- **Problem solved:** load and correctness are checked on the same run.

### 2:35 · End card
- **Displayed:** this run's numbers:
  - 268,394 sent in 179.878 s, 1,607 not sent; average 1,491.0/s, steady 1,500.1/s;
  - p50 / p95 / p99 per API;
  - technical errors: 12 client-side timeouts (0.004%); all 12 accounted for by Cloud Run; 0 HTTP 503/429;
  - instances 3 / 3-5 / 3;
  - the audit, CONSISTENT.
- **Say:** "1,500 requests per second sustained on three to five instances, with correct data. The weak spot is the opening seconds, and the report shows it rather than hiding it."

## The facts of this run

| Fact | Value | Source (`infra/load-test/vm-gcp/results/prepared-spike/`, copied to `raw/vm-spike-video03/results/`) |
|---|---|---|
| Reset before the run | 80 race reservations removed, 80 wallets refunded, Redis `parking:reservations:2026-12-02` deleted, new revision `00035-8s6`, 3/3 instances, demo data unchanged | `raw/vm-spike-video03/reset.terminal.log` |
| Cloud Run | revision `parking-reservation-00035-8s6`; 2 vCPU, 2Gi, concurrency 200; min 3, max 10; CPU throttling true; pool 10, permits 10 | `vm-spike-video03.env.txt`, `raw/.../preflight.terminal.log` |
| Measured window | scenario start 09:59:34.961 ICT; 0–180 s; actual sending 179.878 s; drain 0.009 s | report B |
| Requests | scheduled 270,000; sent 268,394; dropped 1,607; completed in the window 268,379 | report C |
| Throughput | average 1,491.0/s; opening 0–10 s 1,335.6/s; steady 10–180 s 1,500.1/s | report D |
| Latency, k6 (ms) | p50 / p95 / p99, all: reserve 9 / 22 / 1,385; board 9 / 22 / 1,257; deposit 16 / 41 / 1,383. After 10 s, p99: 21 / 21 / 37. Max: 29,939 (reserve, a timeout) | report E |
| Technical errors | 12 of 268,394 (0.004%): 12 client-side timeouts (30 s), 0 × 503, 0 × 429, 0 unexpected. Cloud Run received and answered all 12 (11 × 409, 1 × 201, by reconciling totals); cause of the delay unconfirmed | report F, `vm-spike-video03.k6.log`, `raw/vm-spike-video03/cloud-run-request-count.{csv,txt}` |
| Business answers | 187,680 × 409 (SPACE_ALREADY_RESERVED 184,664, VEHICLE_ALREADY_RESERVED 3,016); 117 × 201 | report C, F |
| k6 warnings | 12 × request timeout, 1 × "Insufficient VUs, reached 4000 active VUs" | report J |
| Instances | before 3; during 3-5 (peak 5 = 4 active / 1 idle, 09:59–10:00); after 3 | report G, `vm-spike-video03.monitoring.csv` |
| Server side | full-window minutes 1,500/s, p95 10 ms, p99 10 ms; concurrency p99 205 at most; CPU p99 55% at most; Cloud SQL connections up to 62; Redis rejected 0 | report G |
| Monitoring check | all 10 recorded panels had points up to their required minute at 03:09:32 UTC (first capture) and 03:18:09 UTC (final capture) | `raw/.../monitoring-ready.json`, `monitoring-ready.polling.log` |
| Audit | 5 rules, 0 violations; ledger rows 32,028; reservations 2026-12-02 = 80; demo data unchanged | report H, `vm-spike-video03.audit.txt`, `raw/.../verify.terminal.log` |
| Load generator | VM lt-k6, n2-standard-4, asia-southeast1-c, k6 v2.4.0; opening: machine CPU 100% peak, k6 4.90 cores peak | env, report I |

The ledger arithmetic (from the report's numbers): 5,000 seed deposits + 26,948 deposits in this run + 80 reservation charges = 32,028 rows, which matches the audit.

## If asked

- **"Did you hit 1,500 per second?"** In the steady state (10–180 s), yes: 1,500.1 per second completed. Over the whole window the average is 1,491.0 per second, because the first 10 seconds averaged 1,335.6 per second and 1,607 requests were not sent.
- **"Why were requests dropped?"** k6 had no free virtual user. All 4,000 were busy while each one opened its first connection (TLS included). The k6 log says "Insufficient VUs". In those seconds the VM's CPU peaked at 100%. The report gives the numbers but does not split the cause between the generator and the service.
- **"What are the 12 errors?"** Client-side timeouts: reservation requests sent in the first second that got no answer within k6's 30-second timeout. Cloud Run received all 12 and answered them: its request counts are 11 more 409s and 1 more 201 than k6 received, and its total, 272,400, equals everything k6 sent (272,399) plus 1 operator lot check. There were no 503 or 429 answers, and no request in the Cloud Run logs took 5 seconds or more. So the time was lost between the load-test VM and Cloud Run, either on the way in or on the way back. The exact cause is unconfirmed. One of the 12 got a 201: either a new booking or a repeat of a booking already won. The client never saw it, and the audit after the run is still consistent.
- **"Why is p99 above one second?"** The opening. After the first 10 seconds, p99 is 21 ms (reserve and board) and 37 ms (deposit). A few later requests took about 23 seconds. The report does not explain them; they were not investigated for this video.
- **"Isn't the reservation latency just the 409 path?"** Mostly, yes. The 80 spaces are gone within the first seconds, so later reservation requests get an expected 409. The 1,000-user race (Video 02) shows the booking-with-payment path under contention.
- **"Why did instances go up to 5 and back to 3 while the load was still running?"** Cloud Run decides on its own signals. In the opening minute, concurrency p99 reached 205 of 200. In 10:00–10:01, 4 instances carried 1,499.0 per second, with concurrency p99 still at 205. In 10:01–10:02, 3 instances carried 1,500.5 per second, with concurrency p99 at 20 and CPU p99 at 36%. The 1-minute points cannot show the exact second of each change.
- **"Why are Cloud Monitoring's numbers different from k6's?"** Monitoring aggregates per minute, at the server. k6 counts per second, at the client, network included. The first and last minutes are only partly inside the window, so compare the full minutes: 1,499.0 and 1,500.5 per second.
- **"Is this the same as the benchmark on the slides?"** No. This is a new run on 1 December. Both runs had CPU throttling on; the difference is the test shape: a spike from second 0 after a 20 s read-only preparation, against the benchmark's 20 s connect phase before measuring. Only its own numbers are shown here.
- **"Is the terminal real?"** It is the run's own output, replayed from its timestamped log. Waits are fast-forwarded and labelled. The report printout is collapsed in the terminal and shown in the next scene. The full log is in `raw/vm-spike-video03/run-prepared.terminal.log`.
- **"Why do we need 20 seconds of preparation before the stress test?"**

  Before each benchmark, we reset the test environment to ensure consistent data. This creates a fresh Cloud Run revision whose application execution paths may not be warmed up.

  In a real production environment, the application would already be serving normal traffic before 8 PM. Users would be checking parking availability and wallet balances before the reservation window opens.

  The 20-second read-only preparation simulates this normal user behavior, making the benchmark more representative of the expected production scenario.

  It does not create reservations, change balances or modify business data. It is excluded from the measured 180-second benchmark.

  Twenty seconds is a practical, repeatable test configuration, not a proven optimal warm-up duration.

## Re-render

`.\docs\presentation\demo\record-03-performance-demo.ps1 render` rebuilds the MP4 from `raw/vm-spike-video03/` without touching GCP. The capture steps are described in [recording-guide.md](recording-guide.md).

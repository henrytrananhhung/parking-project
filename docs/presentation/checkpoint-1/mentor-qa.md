# Mentor Q&A preparation

> **Slide numbers below are from the 30 Nov deck.** In the final deck (1 Dec) the main talk has 18 slides and the appendix is A1–F5 = slides 20–47 (index on slide 19). The backup Q&A in the speaker notes uses the new numbers and the corrected wording (for example p99 ≤ 1.32 s, "no booking transaction" rather than "no SQL").

Likely questions with short answers. Each answer points to the main slide (1–13; live demos on 5, 9 and 12), the appendix slide (A1–F5 = slides 15–42; index on slide 14) or the document that supports it; the shortest versions are also in the PowerPoint notes under "IF ASKED". Answer in two or three sentences first; offer the detail only if asked.

## Architecture and design

**1. Why one container for the Angular app and the API?**
One URL, no CORS setup, one deploy command (decision 1). The static files are tiny compared with the API load. If the frontend grew, I'd move it to Cloud Storage + Cloud CDN and keep the API on Cloud Run.

**2. Why Cloud Run and not GKE or Compute Engine?**
Cloud Run was required by the brief, and it also fits: the workload is one stateless HTTP service with a daily spike, and Cloud Run gives HTTPS, autoscaling, revisions and rollback without running a cluster. GKE would add a cluster to operate; on Compute Engine I would build autoscaling and rollouts myself. That is my reasoning; I did not prototype either. The limits I hit were quotas (20 vCPUs, 10 instances with Direct VPC egress), not missing features (slide 11, appendix A1, slide 15).

**3. If PostgreSQL already prevents double booking, why add Redis at all?**
For fairness and to protect the database. Without coordination, who wins depends on luck, and every instance sends its whole burst to PostgreSQL. With Redis, each space has a FIFO queue across instances, and a global semaphore caps booking transactions at 10 whatever the instance count. Other database work (deposits, board reads, the occasional lookup before a lot sells out) still scales with instances × pool, which is why the connection budget matters. Correctness still comes only from PostgreSQL (slides 7–8; appendix A3, slide 17).

**4. Why not just `SELECT … FOR UPDATE` or SERIALIZABLE isolation?**
They would also prevent double booking, but they don't give FIFO order, and SERIALIZABLE turns contention into retries. The unique constraints plus `INSERT … ON CONFLICT DO NOTHING` and a conditional `UPDATE` are correct at READ COMMITTED with no retries and no explicit row locks. `ON CONFLICT` waits for an in-flight conflicting transaction, so a conflict always means a committed booking.

**5. Why `ON CONFLICT DO NOTHING` instead of catching the unique-violation error?**
In PostgreSQL a unique violation aborts the whole transaction, so the follow-up lookup (is this a retry of my own booking?) couldn't run in it. `ON CONFLICT` keeps the transaction usable and doesn't fill the logs with errors (decisions 14 and 23).

**6. Is it really first come, first served?**
Per space, yes: requests are served in the order Redis receives their lock requests, across all instances. Four integration tests prove it (passed 29 Nov): FIFO across instances, waiters served in arrival order until one can pay, the next in line gets the space when the holder cannot pay, and waiters behind a booking are answered without a transaction. Before the lock request reaches Redis there is no guarantee: network paths, the load balancer, cold starts and each instance's clock at 20:00. There is also no global order across different spaces. This is written down in docs/design/architecture.md, "Ordering guarantees" (appendix B4, slide 22). If asked about the GCP race: 41 of 80 spaces went to the first request Cloud Run received, and the other winners were received a median of 2 ms later; that is an observation, not proof either way, because request logs cannot show the Redis queue order.

## Reliability and consistency

**7. What happens if Redis goes down at 8 PM?**
Bookings fail closed: they answer 503 with `Retry-After: 1` and never reach PostgreSQL uncoordinated. Deposits, login and the board keep working. That trades availability for fairness, and it's a real risk because Memorystore Basic has no replica. Two improvements: Memorystore Standard tier (automatic failover), or a configurable fallback to database-only competition, which is still correct but not FIFO (decision 28; appendix B5, slide 23).

**8. What if a lock lease expires while the holder is still working?**
The next request may enter. PostgreSQL then serializes the two, so the result stays correct; only the strict order is lost for that moment. Expired leases are counted in a metric, and the scenario has an integration test.

**9. How do you prevent double charges when a client retries after a timeout?**
A reservation is identified by vehicle + date: an identical retry returns the original reservation with 201 and charges nothing. Deposits have no natural key, so the client must send an `Idempotency-Key` UUID; the ledger has `UNIQUE (user_id, idempotency_key)`, and the same key with a different amount is rejected with 422 (appendix B3, slide 21). In the benchmark, 111 HTTP 201 answers came back for 80 reservations: the extra ones were safe repeats, and the audit found no extra charge.

**10. How do you know the money is right after a load test?**
A SQL audit runs after every load test and after every integration test. It checks five rules: every balance equals its ledger total; every booking was charged exactly once at its price; no charge without a booking; no space booked twice; no vehicle with two spaces. The benchmark, the GCP race, the local runs and both Demo 2 rehearsals all had 0 violations; the race adds 13 checks of its own (winners charged $10 once, losers never, board and Redis match PostgreSQL). Honest caveat: rules 4 and 5 are guaranteed by the unique constraints themselves; rules 1–3 (balances, charges) are the stronger evidence.

**11. How does the 20:00 gate work with several instances and clock skew?**
Each instance checks its own clock (NTP-synchronized) in Asia/Ho_Chi_Minh before any database work, so "closed" answers at 19:59 cost nothing. Skew between instances is milliseconds; the date is always set by the server, never the client. The timezone and window are still pending mentor confirmation (B).

## GCP, security and cost

**12. How is the network secured?**
Only Cloud Run accepts traffic from the internet. Cloud SQL and Memorystore have private IPs only, reached through Direct VPC egress (private ranges) and Private Services Access. Cloud SQL accepts encrypted connections only, through the Java connector. The VPC lets nothing in except IAP SSH: the admin bastion has no external IP, and the load-test VM `lt-k6` has an ephemeral external IP for outbound traffic only (appendix A2, slide 16).

**13. Why is Redis not using TLS?**
It's on a private network with AUTH, and the Redis client config had no TLS settings yet (decision 35). The Memorystore TLS mode is fixed at creation, but recreating it is cheap because Redis holds only disposable coordination state. Enabling in-transit encryption is on the list.

**14. Why BCrypt and then KMS? Isn't that double work?**
BCrypt makes brute-forcing slow; KMS encryption means a database dump alone is useless without access to the key, with the username as additional authenticated data. It's my interpretation of "passwords encrypted with AES/RSA", and it's pending your confirmation (A). Only `PasswordCipher` / `AuthService` would change.

**15. Why HS256 tokens and not RS256?**
There is one service that both issues and verifies tokens, so a symmetric key in Secret Manager is enough. If other services had to verify tokens, I'd switch to RS256 so they only need the public key.

**16. How did you choose pool 10 and 10 permits?**
From the local load tests: the best configuration (5 instances × 2 CPU, pool 10, permits 10) reached 1,223 req/s with a consistent audit, and I used it as the starting point. On GCP the same settings carried the 1,500 req/s benchmark with every k6 threshold passed, Cloud SQL at 22% CPU and 42 of 300 connections, so I kept them. The connection budget is 10 instances × 10 × 2 + 10 = 210 ≤ 300, and the deploy script refuses anything larger. Pool must be at least the permit count, because one instance may hold every permit.

**17. What does it cost?**
At November 2026 list prices, about $225 per month standing: Cloud SQL ~$138, Memorystore ~$47, Cloud Run at min 1 ~$37. A load-test hour adds ~$2–3 for Cloud Run, plus about $0.24 per hour for the load-test VM while it runs. Running min 3 when idle, as in the benchmark, adds about $73 per month by my estimate (2 extra instances × ~$36), so it goes back to 1 after tests, or is raised only around 20:00. These are list-price estimates from docs/operations/m3-gcp-setup.md and the VM runbook, not the billing report (appendix E4, slide 37).

**18. Why no high availability?**
Cost and scope: a zonal Cloud SQL and Basic Memorystore were enough for the probation scope. For production I'd add Cloud SQL HA (regional), Memorystore Standard, automated backups with point-in-time recovery, and alerts.

## Scaling and capacity

**19. Why min 3 and max 10 instances?**
Max 10 is the regional quota for Cloud Run with Direct VPC egress in this project (10 instances, 20 vCPUs); the database connection budget (210 of 300) would only bind at 15. Min 3 is what the benchmark ran with: the three running instances carried the opening while Cloud Run added two more (in that minute CPU p99 63%, 125 of 200 requests per instance), and three carried the steady 1,500 req/s at a server p95 of 10 ms. Each extra idle instance costs about $36 a month at list prices, so outside the 20:00 window the minimum goes back to 1.

**20. How does Cloud Run decide to add instances?**
On its own signals, mainly CPU utilization and the number of requests in progress per instance; it aims at about 60% of each. In the benchmark the scale-up minute shows CPU p99 63% and concurrency p99 125 of 200 (62%), so both are consistent with the scale-up; one-minute monitoring data cannot show the exact trigger (appendix D4, slide 32).

**21. How do you know the database can handle the workload?**
Three things. The benchmark: Cloud SQL peaked at 22% CPU, 42 of 300 connections and 317 transactions per second while Cloud Run scaled 3 → 5 → 3. The design: booking transactions are capped at 10 by the global permits however many instances run, and "already taken" answers come from the cache without SQL. The budget: every instance's pool counts against `max_connections`, and the deploy script refuses a configuration above 300.

**22. Autoscaling is slower than the burst. How do you handle 20:00?**
With the minimum instance count: the instances that are already running carry the first seconds. In the benchmark, the three running instances served the opening with 0 capacity answers while Cloud Run added two more in that minute, and removed them once the burst had passed. To avoid paying for idle instances all day, the minimum can be raised only around 20:00, for example with a Cloud Scheduler job that sets `--min 3` at 19:50 and `--min 1` at 20:30.

**23. CPU is throttled outside requests (`--cpu-throttling`). Is that a problem?**
Not in the benchmark: with request-based billing, the running instances took the opening burst with 0 capacity answers and a server p99 of 496 ms in that minute. Background threads (Redisson, Hikari) get little CPU between requests; if that ever mattered, instance-based billing (always-on CPU) around 20:00 only would be the option, at a higher cost for that window.

## Performance results

**24. Did you meet the 1,500 requests per second target?**
Yes. The benchmark run `vm-1500-180s-min3` (29 Nov, k6 on a VM in the same region) averaged 1,499.4 req/s for 180 seconds, 99.96% of the target, and passed every k6 threshold (exit code 0): 0 dropped, 0 unanswered, 0 HTTP 503. p95 / p99: reservation 25 / 1,225 ms, spaces 21 / 1,129 ms, deposit 46 / 1,320 ms, all under the 1 s / 2 s limits. The audit found 0 violations (slide 10; appendix D3, slide 31, and D4, slide 32).

**25. What exactly did k6 check?**
Ten limits, all passed: started iterations ≥ 99% of 270,000 (269,914 started); dropped ≤ 270 (0); failures = 0; failed-request rate < 1% (0); and p95 < 1 s and p99 < 2 s for each of the three endpoints. Business rejections (409 "already taken") are expected answers, not failures; 503 and 429 would count as failures. The other thresholds in the k6 summary only record counts.

**26. Most booking requests were rejections. Is 1,500 TPS real?**
Yes, and it is the 8 PM scenario: the lot sells out within seconds, but people keep clicking, and every click must get a correct answer quickly. In the benchmark, 189,030 booking requests made 80 bookings; the rest were correct "already taken" answers, mostly from the cache without SQL, which is the point of the design. The other 30% were real work: board reads (20%) and deposits (10%, each a database write); Cloud SQL ran up to 317 transactions per second. The audit checked every booking and balance afterwards.

**27. Where did the load generator run, and why?**
On a Compute Engine VM, `lt-k6` (n2-standard-4), in the same region as Cloud Run, driven from my laptop over IAP SSH. A load generator next to the service measures the service, not one person's internet connection. I tried Cloud Build first (`run-load-test.ps1 -InGcp`), but this project may only use its default 2-vCPU machine there, which tops out near 500 req/s. The VM's capacity report for the benchmark: CPU peak 53%, memory 17%, 0.01% TCP retransmits, 0 connection failures, so it was not the bottleneck (appendix D2, slide 30).

**28. Is a load test from a VM in the same region fair? Real users are on the internet.**
It measures the system, not one person's connection: from the VM, the client-side numbers match what Cloud Run measured (steady booking p95 13 ms at the client, 10 ms at the server). A real user adds their own network time on top, which no backend change can remove.

**29. How did the 1,000-user race go on GCP?**
It passed (`race-1000-vm`, 29 Nov, k6 on the same VM, Cloud Run min 4). 1,000 racers were ready before the race moment and sent their first clicks within 30 ms. 80 won, 920 got a clean "lot full" answer, and there were no technical errors in the final outcomes (four "busy" 503 answers were retried successfully). The board showed 80 of 80 spaces with 80 different plate suffixes, matching PostgreSQL; the audit found 0 violations, and no Redis entry contradicted PostgreSQL. The last racer had a final answer after 5.4 s. The opening was simulated with the demo profile; the 20:00 rule has its own tests (slide 10; appendix D5, slide 33).

**30. Is the server or the network the bottleneck?**
Nothing limited the benchmark. Cloud Run CPU p99 peaked at 63% in the opening minute and stayed at or below 51% afterwards; concurrency p99 peaked at 125 of 200 per instance; Cloud SQL at 22% CPU and 42 of 300 connections; Redis was almost idle with 0 rejected connections; the load generator stayed below 55% CPU. The capacity report rates the load generator, network, virtual users and backend all as OK.

**31. What are the dips in the throughput chart?**
At about 55, 110, 150 and 180 seconds the 5-second sample drops to about 1,220–1,260 req/s. It is a sampling effect, not missing load: the neighbouring samples are slightly above 1,500, and k6 started 269,914 of the 270,000 scheduled iterations (99.97%) with 0 dropped. The spike at 10 seconds (about 1,650 per second) is the opening answers completing together.

## Testing

**32. How do you test concurrency?**
Integration tests run against real PostgreSQL 17 and Redis 7.2 in Testcontainers: a 150-user race, 100 users on one space over real HTTP, FIFO order across instances and the handoff to the next in line, the global permit budget, 300 waiters on one space, Redis down, an exhausted pool and expired leases. A money and booking audit runs after every test. Total: 80 unit + 81 integration tests, 0 failures (unit run 28 Nov, integration run 29 Nov, both re-run on 30 Nov on `develop` with the same result); the deploy script runs both before every deploy (appendix D1, slide 29).

**33. Why no frontend tests?**
A deliberate scope decision: all rules are enforced by the backend and covered there; the UI is a thin client. With more time I'd add a few Playwright end-to-end tests for the main flow.

## AI usage and process

**34. How much of the code did AI write?**
Most first drafts: plans, backend and frontend code, tests, scripts and docs, using Claude Code. I set the constraints, reviewed each plan (often 2–3 revisions), asked for corrections, and ran every GCP command myself. The AI usage log records what AI did and what I decided for each step (docs/project/ai-log.md).

**35. How did you make sure AI output was correct?**
By evidence, not by trust: tests (161, including concurrency), the SQL audit after every load test, Cloud Monitoring data, the load generator's own capacity report, and reading the code and plans. Review caught real issues: the first deploy at 12 instances hit the regional quota; scripts needed fixes for Windows PowerShell 5.1; a bug in the seeding check; and requested fixes such as no secrets in logs, the right timezone and immutable migrations.

**36. What would you do differently?**
Set up an in-region load generator on day one, so every measurement describes the service and not my network. Ask for the mentor decisions (A–E) on day one. And keep the docs in sync as the work moves fast: the architecture document's header still says milestone 3 is local only, and the AI log doesn't yet cover the VM work.

**37. What's next if you had another week?**
1) Memorystore Standard and Cloud SQL HA, or a database-only fallback for Redis outages. 2) Per-user rate limiting. 3) Export the custom metrics (lock wait, permit wait, resolution path) to Cloud Monitoring with alerts. 4) A CI pipeline and deploys with `--no-traffic` plus a smoke test before switching traffic. 5) Schedule the minimum instances around 20:00 (3 from 19:50, 1 from 20:30) to cut idle cost.

**38. Are the custom metrics visible on GCP?**
The app records them (`parking.space_lock.wait`, `parking.db_permit.wait`, `parking.reservation.resolution`, Hikari metrics), but on GCP Actuator exposes only `health`, so they aren't exported to Cloud Monitoring yet. The load tests on GCP use Cloud Run, Cloud SQL and Memorystore's built-in metrics. Exporting them is item 3 above.

## Harder follow-ups

**39. Virtual threads with concurrency 200 and a pool of 10: where is the backpressure?**
Requests beyond what the pool can serve wait at most 3 s for a connection, then get 503 with Retry-After; booking transactions are additionally capped by the 10 permits. Risks I'd check: pinning in `synchronized` code inside libraries, and CPU-heavy BCrypt during registration bursts (registration is not on the 20:00 path: users register beforehand).

**40. How safe is a deploy?**
Tests and budget checks run first, but traffic moves to the new revision at 100% at once, Flyway migrates at startup (so migrations must stay backward compatible, as V4 was), and deploys run from my laptop's working tree with no CI pipeline or image scan. Next steps: deploy with `--no-traffic` and a tagged revision for a smoke test before switching, a CI pipeline, and infrastructure as code instead of scripts plus a hand-made bastion.

**41. Cancellation is "pending". Is it really a small change?**
No. The reservation cache relies on bookings never being cancelled (committed facts only grow), and manual deletes already need a Redis flush plus an instance restart. Cancellation would need cache invalidation, refunds in the ledger, and a decision on who gets a freed space. That's a feature, not a toggle.

**42. Why did you load-test the live demo environment?**
To save cost and keep one environment in sync (decision 33). The tests used separate seeded users and never touched demo data (checked after each run); `run-load-test.ps1 cleanup` removes them (the last batch is still to be cleaned up before the demo). In a real team I'd use a separate staging project.

**43. What happens when the JWT key rotates, and is localStorage safe?**
Rotating the HS256 key logs everyone out (all tokens become invalid), so it should not happen near 20:00; supporting two keys during rotation is the fix. Tokens in localStorage are readable by any script on the page, so XSS matters; an HttpOnly cookie would be safer but needs CSRF protection.

**44. Does Memorystore maintenance threaten 20:00?**
Yes: Basic tier has no replica and restarts empty after maintenance. Bookings would fail closed during the restart. Set the maintenance window away from 20:00 (Asia/Ho_Chi_Minh) or move to Standard tier.

**45. Each instance has its own memory cache. Can two instances disagree?**
They can know different amounts, never different facts. Memory only holds what can never change: the space ids, which user owns a vehicle, and a sold-out day's 80 bookings (once every space is taken, the unique constraint means no booking can be added). Everything else is asked from the shared Redis hash or PostgreSQL, and a missing entry is treated as unknown, never as "free". The weak spot is a manual delete in the database: then Redis must be flushed and the instances restarted, as the README runbook says (appendix C4, slide 27).

## Technology choices, alternatives and configuration

**46. Why Java 21 and Spring Boot?**
The brief allowed any language, so this was my choice. The work is transactions, security and SQL: Spring gives declarative transactions, a ready JWT resource server and JPA, all well tested. Java 21 virtual threads make waiting cheap: a request that waits for a space lock, a permit or a connection does not hold an operating-system thread, which matters with 200 concurrent requests per instance. Other stacks were not evaluated (slide 4; appendix A1, slide 15).

**47. Why not JVM locks, or just HikariCP?**
A JVM lock (`synchronized`, `ReentrantLock`) only orders requests inside one instance. With 3–10 Cloud Run instances, two requests for the same space on different instances would still race: PostgreSQL keeps the result correct, but first come, first served is lost. HikariCP limits connections per instance, so the total database load grows with every new instance (10 × 10 = 100 at max), and a pool knows nothing about arrival order. The Redis fair lock gives one queue per space across instances, and the global semaphore keeps booking transactions at 10 whatever the instance count; HikariCP stays as the hard limit inside each instance (slide 8; appendix C2, slide 25, and C3, slide 26).

**48. Which alternatives did you actually try, and which are only reasoning?**
Tried or measured, and recorded: separate semaphores for deposits and reads (removed, decision 27); a 3 s lock wait (53% "busy" answers locally, now 10 s, decision 30); one Redisson retry (left waiters asleep, now 3); `TransactionTemplate` (replaced by `@Transactional` beans, decision 37); Cloud Build as the load generator (tops out near 500 req/s, replaced by a VM); the first deploy at max 12 (hit the quota, now 10). Reasoning only, not built: `SELECT … FOR UPDATE` or SERIALIZABLE, GKE or Compute Engine for the app, Cloud Storage + CDN for the frontend. Not evaluated: other languages, MySQL (appendix A1, slide 15, and C5, slide 28).

**49. Which configuration is live right now?**
I don't quote it on the slides, because the minimum instance count changes between sessions. Appendix E1 (slide 34) keeps the sources apart: the code default (`application.yaml`: pool 10, permits 4), the deploy default (`deploy-cloud-run.ps1`: min 1 / max 10, pool 10, permits 10), the benchmark (min 3) and the race (min 4). Before the talk I check the live service with `gcloud run services describe` (demo-checklist.md).

**50. Is 1,500 TPS the number of bookings?**
No: it is HTTP requests per second (70% booking attempts, 20% board reads, 10% deposits). The benchmark answered 269,898 requests; 189,030 were booking attempts, and they made exactly 80 bookings, because the lot has 80 spaces. Every other attempt got the correct "already taken" answer (slide 10; see also question 26).

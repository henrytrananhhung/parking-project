# Mentor Q&A preparation

Likely questions with short, honest answers. Each answer points to the backup slide or document that supports it. Answer in two or three sentences first; offer the detail only if asked.

## Architecture and design

**1. Why one container for the Angular app and the API?**
One URL, no CORS setup, one deploy command (decision 1). The static files are tiny compared with the API load. If the frontend grew, I'd move it to Cloud Storage + Cloud CDN and keep the API on Cloud Run.

**2. Why Cloud Run and not GKE?**
The workload is one stateless HTTP service with a daily spike. Cloud Run gives HTTPS, autoscaling, revisions and rollback without running a cluster. The limits I hit were quotas (20 vCPUs, 10 instances with Direct VPC egress), not missing features.

**3. If PostgreSQL already prevents double booking, why add Redis at all?**
For fairness and to protect the database. Without coordination, who wins depends on luck, and every instance sends its whole burst to PostgreSQL. With Redis, each space has a FIFO queue across instances, and a global semaphore caps booking transactions at 10 whatever the instance count. Other database work (deposits, board reads, the occasional lookup before a lot sells out) still scales with instances × pool, which is why the connection budget matters. Correctness still comes only from PostgreSQL (slides 9–10, backup "One reservation request, step by step").

**4. Why not just `SELECT … FOR UPDATE` or SERIALIZABLE isolation?**
They would also prevent double booking, but they don't give FIFO order, and SERIALIZABLE turns contention into retries. The unique constraints plus `INSERT … ON CONFLICT DO NOTHING` and a conditional `UPDATE` are correct at READ COMMITTED with no retries and no explicit row locks. `ON CONFLICT` waits for an in-flight conflicting transaction, so a conflict always means a committed booking.

**5. Why `ON CONFLICT DO NOTHING` instead of catching the unique-violation error?**
In PostgreSQL a unique violation aborts the whole transaction, so the follow-up lookup (is this a retry of my own booking?) couldn't run in it. `ON CONFLICT` keeps the transaction usable and doesn't fill the logs with errors (decisions 14 and 23).

**6. Is it really first come, first served?**
Per space, yes: requests are served in the order Redis receives their lock requests, across all instances. Before that point there is no guarantee: network paths, the load balancer, cold starts and each instance's clock at 20:00. There is also no global order across different spaces. This is written down in docs/architecture.md, "Ordering guarantees" (backup "First come, first served: what is guaranteed").

## Reliability and consistency

**7. What happens if Redis goes down at 8 PM?**
Bookings fail closed: they answer 503 with `Retry-After: 1` and never reach PostgreSQL uncoordinated. Deposits, login and the board keep working. That trades availability for fairness, and it's a real risk because Memorystore Basic has no replica. Two improvements: Memorystore Standard tier (automatic failover), or a configurable fallback to database-only competition, which is still correct but not FIFO (decision 28, backup "When things go wrong").

**8. What if a lock lease expires while the holder is still working?**
The next request may enter. PostgreSQL then serializes the two, so the result stays correct; only the strict order is lost for that moment. Expired leases are counted in a metric, and the scenario has an integration test.

**9. How do you prevent double charges when a client retries after a timeout?**
A reservation is identified by vehicle + date: an identical retry returns the original reservation with 201 and charges nothing. Deposits have no natural key, so the client must send an `Idempotency-Key` UUID; the ledger has `UNIQUE (user_id, idempotency_key)`, and the same key with a different amount is rejected with 422 (backup "Safe retries and double clicks").

**10. How do you know the money is right after a load test?**
A SQL audit runs after every load test and after every integration test. It checks five rules: every balance equals its ledger total; every booking was charged exactly once at its price; no charge without a booking; no space booked twice; no vehicle with two spaces. Every audited GCP run, the local runs and both Demo 2 rehearsals had 0 violations (two GCP runs, v4 and v5, ended without an audit). Honest caveat: rules 4 and 5 are guaranteed by the unique constraints themselves; rules 1–3 (balances, charges) are the stronger evidence.

**11. How does the 20:00 gate work with several instances and clock skew?**
Each instance checks its own clock (NTP-synchronized) in Asia/Ho_Chi_Minh before any database work, so "closed" answers at 19:59 cost nothing. Skew between instances is milliseconds; the date is always set by the server, never the client. The timezone and window are still pending mentor confirmation (B).

## GCP, security and cost

**12. How is the network secured?**
Only Cloud Run is public. Cloud SQL and Memorystore have private IPs only, reached through Direct VPC egress (private ranges) and Private Services Access. Cloud SQL accepts encrypted connections only, through the Java connector. Admin access goes through a bastion with no external IP, using an IAP SSH tunnel (slide 5).

**13. Why is Redis not using TLS?**
It's on a private network with AUTH, and the Redis client config had no TLS settings yet (decision 35). The Memorystore TLS mode is fixed at creation, but recreating it is cheap because Redis holds only disposable coordination state. Enabling in-transit encryption is on the list.

**14. Why BCrypt and then KMS? Isn't that double work?**
BCrypt makes brute-forcing slow; KMS encryption means a database dump alone is useless without access to the key, with the username as additional authenticated data. It's my interpretation of "passwords encrypted with AES/RSA", and it's pending your confirmation (A). Only `PasswordCipher` / `AuthService` would change.

**15. Why HS256 tokens and not RS256?**
There is one service that both issues and verifies tokens, so a symmetric key in Secret Manager is enough. If other services had to verify tokens, I'd switch to RS256 so they only need the public key.

**16. How did you choose pool 10 and 10 permits?**
From the local load tests: the best run (5 instances × 2 CPU, pool 10, permits 10) reached 1,223 req/s with a consistent audit. It was a short 10-second run that dropped 18% of its requests and failed its own latency thresholds, so it's a starting point, not a proof; I'd re-tune on GCP with an in-region load generator. On GCP the connection budget is 10 instances × 10 × 2 + 10 = 210 ≤ 300, and the deploy script refuses anything larger. Pool must be at least the permit count, because one instance may hold every permit.

**17. What does it cost?**
At November 2026 list prices, about $225 per month standing: Cloud SQL ~$138, Memorystore ~$47, Cloud Run at min 1 ~$37. A load-test hour adds ~$2–3. Running min 4 when idle adds about $110 per month by my estimate, so it should go back to 1 after tests, or be raised only around 20:00. These are list-price estimates from docs/m3-gcp-setup.md, not the billing report (backup "Cost at list prices").

**18. Why no high availability?**
Cost and scope: a zonal Cloud SQL and Basic Memorystore were enough for the probation scope. For production I'd add Cloud SQL HA (regional), Memorystore Standard, automated backups with point-in-time recovery, and alerts.

## Performance results

**19. Did you meet the 1,500 requests per second target?**
No run passed every threshold. The best (27 Nov) reached 1,497 req/s with a reservation p95 of 338 ms and zero errors, and failed only because 293 requests were not sent on time (limit 270). The latest (28 Nov) reached 98.9% of the target and failed the latency, dropped-request and failure thresholds. Correctness held in every audited run (slide 14, backup "GCP runs at 1,500 req/s for 180 s").

**20. Why do you think the latest run was worse, and how sure are you?**
In two parts. Steady state: no backend code changed in git between the runs and the settings were the same, but my laptop's link was 247 Mbit/s with 11% TCP retransmissions in v7, against 1,513 Mbit/s and 1.5% in v2, and 1,265 requests hit k6's 30-second timeout while Cloud Run's own p99 stayed at or under 63 ms in the steady minutes. So the client network is the likely cause, not proven. The opening burst is slow in every full-rate run: the first-10-second reserve p95 was over 1 s in all nine (1.3–12.5 s; about 2.3 s in both v2 and v7), and in v7 Cloud Run's own p95 was 1,164 ms in the opening minute, so it is not only the client. v2 also had a separate warm-up run, which warmed the server instances, not only the client. And v2 is the best of several wired min-4 runs; the others failed on dropped requests too.

**21. Why not run the load generator in GCP?**
I built that (`run-load-test.ps1 -InGcp` on Cloud Build), but this project may only use Cloud Build's default 2-vCPU machine in asia-southeast1, which saturates at about 500 req/s. Larger machine types are blocked by a quota. The next step is a Compute Engine VM in the same region, or k6 distributed over several workers.

**22. Why is the 1,000-user race slow (p95 about 5 seconds)?**
I don't know for sure: the race run recorded neither server-side nor load-generator metrics. All 1,000 got correct answers. Hypotheses: (1) 1,000 requests at once exceed 4 warm instances × 200 concurrent requests, and new instances arrive after the burst; (2) idle instances with CPU throttling need time to speed up; (3) the per-space fair lock adds waiting. Against (3) alone: board reads take no lock and still had a p95 of 952 ms, and ~12 racers per space at ~3 ms per waiter is only tens of milliseconds. The 4.5 s average lock wait I measured locally came from a sustained stress test with CPU-saturated containers, not from a race. Next: pre-warm before 20:00, rerun the race with Cloud Monitoring and the lock-wait metric, and only then tune.

**23. Is the server or the network the bottleneck?**
Both, at different moments. In steady state, Cloud Run CPU p99 peaked at 57%, Cloud SQL at 22% CPU with 74 of 300 connections, Redis used almost nothing, and server p95 was 10–24 ms: headroom; the slow numbers came from the client side. In the opening minute the server side was at its limit: p95 1,164 ms, and concurrency p99 reached 190 of 200 per instance in the scale-up minute. So my next steps are both: an in-region load generator, and warm capacity before the burst.

## Testing

**24. How do you test concurrency?**
Integration tests run against real PostgreSQL 17 and Redis 7.2 in Testcontainers: a 150-user race, 100 users on one space over real HTTP, FIFO order across instances, the global permit budget, 300 waiters on one space, Redis down, an exhausted pool and expired leases. A money and booking audit runs after every test. Total: 79 unit + 75 integration tests, 0 failures on 2026-11-28; the deploy script runs both before every deploy (backup "154 automated tests, 0 failures").

**25. Why no frontend tests?**
A deliberate scope decision: all rules are enforced by the backend and covered there; the UI is a thin client. With more time I'd add a few Playwright end-to-end tests for the main flow.

## AI usage and process

**26. How much of the code did AI write?**
Most first drafts: plans, backend and frontend code, tests, scripts and docs, using Claude Code. I set the constraints, reviewed each plan (often 2–3 revisions), asked for corrections, and ran every GCP command myself. The AI usage log records what AI did and what I decided for each step (docs/ai-log.md).

**27. How did you make sure AI output was correct?**
By evidence, not by trust: tests (154, including concurrency), the SQL audit after every load test, Cloud Monitoring data, and reading the code and plans. Review caught real issues: the first deploy at 12 instances hit the regional quota; scripts needed fixes for Windows PowerShell 5.1; a bug in the seeding check; and requested fixes such as no secrets in logs, the right timezone and immutable migrations.

**28. What would you do differently?**
Set up an in-region load generator early, so performance numbers measure the system, not my connection. Ask for the mentor decisions (A–E) on day one. And keep the docs in sync as the work moves fast: the architecture document's header still says milestone 3 is local only.

**29. What's next if you had another week?**
1) A load generator inside GCP and a full 1,500 req/s rerun. 2) Measure and reduce the race latency. 3) Memorystore Standard and Cloud SQL HA, or a database-only fallback for Redis outages. 4) Per-user rate limiting. 5) Export the custom metrics (lock wait, permit wait, resolution path) to Cloud Monitoring with alerts.

**30. Are the custom metrics visible on GCP?**
The app records them (`parking.space_lock.wait`, `parking.db_permit.wait`, `parking.reservation.resolution`, Hikari metrics), but on GCP Actuator exposes only `health`, so they aren't exported to Cloud Monitoring yet. The load tests on GCP use Cloud Run, Cloud SQL and Memorystore's built-in metrics. Exporting them is item 5 above.


## Harder follow-ups

**31. Autoscaling reacts in tens of seconds, but the burst lasts seconds. How do you handle 20:00?**
The data agrees with you: in the latest run the scale-out to 7 instances came after the opening burst, so the burst was served by the 4 warm instances. The fix is to pre-warm: raise the minimum instances shortly before 20:00 (for example a Cloud Scheduler job that sets `--min 8` at 19:50 and `--min 1` at 20:30), and measure instance start-up time so the margin is right.

**32. CPU is throttled outside requests (`--cpu-throttling`). Is that a problem?**
Possibly, for idle warm instances: Redisson and Hikari background threads get little CPU between requests, and the first burst hits cold JIT code. Instance-based billing (always-on CPU) around 20:00 only, combined with pre-warming, is the option to test; it costs more only during that window.

**33. Virtual threads with concurrency 200 and a pool of 10: where is the backpressure?**
Requests beyond what the pool can serve wait at most 3 s for a connection, then get 503 with Retry-After; booking transactions are additionally capped by the 10 permits. Risks I'd check: pinning in `synchronized` code inside libraries, and CPU-heavy BCrypt during registration bursts (the open 503 investigation in infra/load-test/README.md).

**34. How safe is a deploy?**
Tests and budget checks run first, but traffic moves to the new revision at 100% at once, Flyway migrates at startup (so migrations must stay backward compatible, as V4 was), and deploys run from my laptop's working tree with no CI pipeline or image scan. Next steps: deploy with `--no-traffic` and a tagged revision for a smoke test before switching, a CI pipeline, and infrastructure as code instead of scripts plus a hand-made bastion.

**35. Cancellation is "pending". Is it really a small change?**
No. The reservation cache relies on bookings never being cancelled (committed facts only grow), and manual deletes already need a Redis flush plus an instance restart. Cancellation would need cache invalidation, refunds in the ledger, and a decision on who gets a freed space. That's a feature, not a toggle.

**36. Why did you load-test the live demo environment?**
To save cost and keep one environment in sync (decision 33). The tests used separate seeded users and never touched demo data (checked after each run); `run-load-test.ps1 cleanup` removes them (the last batch is still to be cleaned up before the demo). In a real team I'd use a separate staging project.

**37. What happens when the JWT key rotates, and is localStorage safe?**
Rotating the HS256 key logs everyone out (all tokens become invalid), so it should not happen near 20:00; supporting two keys during rotation is the fix. Tokens in localStorage are readable by any script on the page, so XSS matters; an HttpOnly cookie would be safer but needs CSRF protection.

**38. Does Memorystore maintenance threaten 20:00?**
Yes: Basic tier has no replica and restarts empty after maintenance. Bookings would fail closed during the restart. Set the maintenance window away from 20:00 (Asia/Ho_Chi_Minh) or move to Standard tier.

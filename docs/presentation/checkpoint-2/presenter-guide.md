# Checkpoint 2: presenter guide

Deck: `checkpoint-2.pptx` (38 slides, final): slide 1 = title slide, slides 2–12 = the 11 main slides (about 20 min with the live walkthrough), slide 13 = appendix index, slides 14–38 = appendix zones A–G. Then 10–15 min of questions.
Slide numbers in this guide are those of the 38-slide deck. They were checked on 5 Dec 2026 against the slide titles of the delivered file: each of the 37 earlier slides is now one higher, and slide 1 is new (the generator's build has no title slide). The slide-by-slide script in section 5 keeps the build's numbering (see its note).
The full words are in the PowerPoint speaker notes. This page is the one-sheet version, plus the Q&A lookup.

## 1. Flow and timing

| # | Slide | Target | Ends at | Point it makes |
|---|---|---|---|---|
| 1 | Parking Space Reservation System (title slide, added in PowerPoint) | 0:25 | 0:25 | Objective and presenter; the notes are in the PowerPoint file (not in section 5) |
| 2 | Parking Space Reservation System (what checkpoint 1 proved) | 1:00 | 1:25 | The brief (incl. 1,500 TPS for 3 min); 80/920/0; 1,499.4 req/s; 161 tests; about −$69/month (estimate) |
| 3 | Today: two parts, then questions | 0:30 | 1:55 | Part 1 answers five feedback points, part 2 is cost |
| 4 | Redis coordinates, PostgreSQL decides (overview picture) | 1:30 | 3:25 | The whole system in one sentence, then the picture: fair lock per space → 10 shared permits → one PostgreSQL transaction; Redis wakes Alice. Leads into chapter 1, the Redis keys |
| 5 | **Live:** one reservation, step by step | 7:30 | 10:55 | Four chapters: keys, structures, stale board, FIFO (+ optional lost cache write) |
| 6 | What is guaranteed, and where the limits are | 1:15 | 12:10 | PostgreSQL guarantees; four known limits |
| 7 | Infrastructure cost optimization | 0:40 | 12:50 | Adopted: −$69.02/month, $828.24/year, −23.1%. Potential: −$82.82/month, $993.84/year, −27.8% (+$13.80 only after more validation). Estimated standing cost, not bills |
| 8 | Cloud SQL: why did we downsize? | 1:15 | 14:05 | Side-by-side table, Original (grey) vs Current (teal): CPU 25.1% → 33.8%, memory 51% → 33%, shared_buffers 2,480 → 1,222 MB, connections 102 → 100 of 300, $140.44 → $71.42. A/B = different test sets (like-for-like: CPU 21.8% → 33.8%). Estimate: ≈ 50% of 1 vCPU. Monitoring justified a test; load testing was required |
| 9 | Validation after Cloud SQL downsizing, with **Video 04** | 3:00 | 17:05 | Side-by-side table, Original vs Current: throughput, race and correctness unchanged; race 4.87 → 6.90 s, opening −2 pts, sustained reservation p99 +9% (▲). Video 04 (1:53, you open it): one recorded spike run, not proof it is faster. Why we kept it |
| 10 | Cloud Run: further savings, with trade-offs | 1:45 | 18:50 | +$13.80/month. Side-by-side table, Current 2 GiB (teal) vs Tested 1.5 GiB (amber), with Met / Needs validation / Needs review beside the values: sustained p99 1,330 → 3,869 ms, steady spike p99 49 → 867 ms, opening 98.0 / 78.4%. ≈ 47% measured → ≈ 63% estimated → ≤ 62% measured. Not adopted |
| 11 | Final optimization decisions | 0:35 | 19:25 | One decision per option (adopted, optional, not adopted ×2, retained). Measure → Optimize → Validate → Decide |
| 12 | Summary and questions | 0:45 | 20:10 | Three takeaways, appendix one click away (the next-steps card was removed in PowerPoint) |

Measured at build time (`build/qa/timing.txt`, 37-slide build): 1,719 spoken words. At 130 words per minute, plus about 3 minutes of demo handling (45 presses counted then, 5 tab switches, 13 stops), about 20 s of pointing on slide 4, and Video 04 with switching (1:53 + about 10 s), that is 18:36. The title slide adds 0:25 (its notes), so 19:01; the rest of the 20:10 is pauses and pointing. The cost section (slides 7–11) is 7:15, of which about 2:03 is the video. These targets are provisional: time a full rehearsal.

Where to save time, in this order, without cutting an explanation:
1. The optional `#lost` scenario (about 0:45).
2. Slide 10: drop the routing sentence (“In all three load runs, Cloud Run also stopped…”, about 10 s); it is in G10 and the Q&A.
3. Slide 8: drop the memory sentence (“Memory peaked at about half…”, about 8 s); the table shows it.
4. Video 04: narrate only the 0:47 report and the 1:40 comparison, and stay silent elsewhere. The video still runs 1:53; to save more, skip it and show G15 (about 1:30 saved).
5. Slide 9: say the regressions and the “why we kept it” sentence only; the table stays on screen.

**Checkpoint at the demo:** if the clock shows more than 10:10 when FIFO ends, skip `#lost` and go back to PowerPoint. Slide 6 (limit 2) still carries its message.

## 2. Demo card (slide 5)

**Before the talk:** open `docs/presentation/interactive/dist/parking-sequence-diagram-v2.html` in **five browser tabs**, in this order, with these endings: `#keys`, `#structures`, `#stale`, `#fifo`, `#lost`. Keep plain mode (no **T**) and the state panel on (**P** toggles it). Press **F11** for browser fullscreen: it stays on when you switch tabs (the page’s own **F** does not). Then go back to PowerPoint.

Keys: **→ / Enter** next · **←** back · **Home** restart the scenario · **Ctrl+Tab** next browser tab · **Alt+Tab** between PowerPoint and the browser.
The slide-5 button opens the same page without a `#` ending (then choose the scenario with **S**); use it only if the tabs are lost.

| Tab | Chapter / scenario | Presses | Stop at | What to say (short) | Time |
|---|---|---|---|---|---|
| 1 `#keys` | Ch 1 Redis key design | 1 | slide 1, slide 2 | Four key families, one naming rule; one hash per day, expires together | 1:15 |
| 2 `#structures` | Ch 2 Structures | 4 | slide 1, slide 5 | Alice’s booking in Redis (two fields); the same booking in PostgreSQL, with its rules | 1:15 |
| 3 `#stale` | 3A “Stale cache, then refresh” | 4 | 2, 4 | 75 s old > 60 s: refreshed from PostgreSQL before it is shown; one server at a time | 0:45 |
| 4 `#fifo` | 3B “Queue order (FIFO)” | 26 | 3, 8, 12, 14, 21, 25, 26 | see below | 3:15 |
| 5 `#lost` | 3B “Cache write lost” (**optional**) | 9 | 5, 7, 9 | No entry = unknown, not free; PostgreSQL refuses; cache reloaded; 409 | 0:45 |

**Chapter 2:** press through slides 2–4 without stopping and skip slide 6. Slide 2 shows Alice as the lock holder, a different example from the FIFO scenario and the pictures (Bob holds there): do not comment on it.
**Chapter 1:** skip slides 3 (lock), 4 (reload lock) and 5 (permits): the overview picture and 3A cover them.

FIFO stops:

| Stop at press | What the page shows | Say (short) |
|---|---|---|
| **3** | Bob takes space 15’s lock, nobody waiting | “Alice clicked first, but Bob reached Redis first. The line follows Redis order.” |
| **8** (then 12) | Alice waits, position 1 (12: Carol, position 2) | “They wait in Redis, not on the database.” |
| **14** | 13: pay $10 with $6 → 0 rows; 14: roll back | “Bob pays nothing; the space is still free.” |
| **21** | 15 release · 16 a message wakes Alice · 17 Bob 409 · 18 permit · 19 commit · 21 201 | “Redis wakes Alice; she asks again and gets the lock. Nothing is handed over. One transaction books the space and takes her $10.” |
| **25** (then 26) | 22–23 Carol woken, no transaction needed · 25 already taken, vehicle check · 26 409 | “No booking transaction; one quick read of her own car. Nothing charged.” |

Close: “First in line gets the first chance, not a guaranteed space. PostgreSQL has the final word.”

**Optional** (only if someone asks for one clean flow): “Successful reservation”, 7 presses: 3 lock · 4 permit · 5 commit · 6 release · 7 = 201.

These stops were re-checked on 4 Dec with a headless browser pressing → on each deep link (read-only, offline): every stop shows the title in this table. On 5 Dec 2026 the `fifo`, `stale` and `lost` stops were re-derived by a read-only replay of the v2 page's model (no browser): FIFO stops 3, 8, 12, 14, 21 and 25, the `#stale` stops 2 and 4 and the `#lost` stops 5, 7 and 9 are confirmed, and the last FIFO press is **26**, not 27. The v2 page has 26 FIFO presses (the original page has 27, which the deck notes still say).

### Video 04 (slide 9): you play it yourself

The deck does not embed or link the video. Before the talk, have `docs/presentation/demo/04-sql-downgrade-comparison.mp4` ready to open (1:53, silent: on-screen captions only).

At slide 9, after the table and the card: open and play Video 04, then return to PowerPoint, still on slide 9. Allow about 10 s for switching.

| Time | Scene | Say (short, optional) |
|---|---|---|
| 0:05 | Before excerpt (Video 03, 2 vCPU) | “The run before, on the old machine.” |
| 0:11 | Cloud SQL configuration read from GCP | “The new configuration: 1 vCPU, 3.75 GB.” |
| 0:26 | The run | “The same spike test on 1 vCPU.” |
| 0:47 | k6 report | “The report.” |
| 1:04 | Cloud Monitoring | “Database CPU and memory.” |
| 1:34 | Audit | “Bookings and money: consistent.” |
| 1:40 | Comparison card | “The comparison.” |

Back on slide 9, say the caveat: the start conditions differed (3 vs 4 instances up, 14 vs 8 min reset; one run each), so it does not prove the smaller database is faster.

## 3. Backup plan

| Problem | Do this |
|---|---|
| The tabs are gone | Click the slide-5 button (same page, offline) and pick the scenario with **S**, or add `#fifo` etc. to the address |
| No browser at all | Present slide 4 again, then C1 (slide 17, static sequence), D1 (slide 19, the fair-lock picture) and D2 (slide 20, what FIFO gives) |
| Lost your place in a scenario | **Home**, then press to the next stop. The counter shows “N of 26” |
| Running late | Skip `#lost`; in FIFO, keep stops 3, 14, 21, 25. In the cost section, see the time-saving list in section 1 |
| Video 04 does not play | Say its caveat in one sentence and show G15 (slide 38): the same before/after numbers as a table. Back to slide 9 with “Back to Q&A” or by typing 9 and Enter |
| A link in PowerPoint does nothing | Links work only in Slide Show mode. Or type the slide number and press Enter |

## 4. Limits to be ready for

Say them plainly. Each one is on a slide.

- **Fairness is per space**, by arrival at Redis. It is not click order and not a single line for the whole lot (slide 6, D2).
- **The wake-up message does not hand the lock over.** A full unlock deletes the lock; the message wakes the first waiter, who must take the lock itself (slide 4, D1).
- **A lock-wait timeout (10 s) loses the place in line.** The retry joins the back (D2).
- **Ten permits is the normal limit, not an absolute one.** If a permit’s lease (15 s) runs out early, one more transaction can start. If Redis loses the semaphore, the first requests wait the full 3 s, then it is re-created with 10 permits; holders still running are not counted, so briefly more than 10 can run. The permits limit bookings across all instances; Hikari only caps database connections per instance (10 each). The permit count never grows past 10 (slide 6, C2, F1).
- **Redis can turn a request away** without asking PostgreSQL about the space. A cached “taken” leads to one vehicle-only read; a sold-out day is answered from Redis or the server’s memory (E2).
- **A wrong “taken” entry is not repaired automatically.** The reload adds but never removes; there is no continuous comparison. Runbook: flush Redis **and restart the instances**, because each server may keep a sold-out day in memory, which a flush does not clear (slide 6, E2).
- **Cache repair after a failed write is best-effort:** the next board reload that finds the copy older than 60 s and wins the lock, or the next refused attempt on that space. No time bound, no retry, no alert (slide 6, E2).
- **Cancellation would need cache changes first.** Deleting the entry alone is not enough (E2).
- **Redis down = bookings paused (503).** The board and deposits keep working (slide 6, F1).
- **Untested:** Redis memory full, PostgreSQL disk full. A full PostgreSQL outage is handled (503) but not tested end to end. No alerts, no Redis replica, no Redis TLS (F1).
- **“0 × 503” in the sustained test is not “0 technical problems”.** Every request got a 2xx or an expected 409; the p99 tail was still about 1.1–1.3 s (G1).
- **1,500 TPS for 3 minutes is in the brief; the latency limits and the 90% opening bar are ours.** The brief sets no latency target (requirement-verification.md, N6).
- **N6 is shown at 2 GiB, not at 1.5 GiB.** 2 GiB: 1,499.4 req/s, 0 dropped, 0 errors, k6 passed. 1.5 GiB (one run, mem15-sus-1): scheduled 270,000 requests (1,500/s × 180 s); 519 never sent (dropped iterations: all 4,000 VUs waiting on the backend); 1,496.7 req/s answered (99.78%, inside the test’s 1% average tolerance, but only 1,398/s in the first 10 s); 19 × 503; k6 check failed. “TPS” is HTTP requests per second; Cloud SQL ran only about 153 transactions/s, because Redis refuses most bookings before PostgreSQL. So 1.5 GiB stays an option with trade-offs, not adopted (slide 10, G8).
- **Costs are estimates at list prices, not bills.** −$69.02 a month is an estimated saving, cross-checked with Google’s Pricing Calculator (G11, G12). 23.1% and 27.8% are shares of the estimated original standing cost ($298.27: Cloud SQL, three idle Cloud Run instances, Redis), not of a bill (slide 7).
- **Video 04 is not proof that 1 vCPU is faster.** It is one recorded spike run with different starting conditions (4 instances up instead of 3, 8 instead of 14 min reset; the load generator at 100% CPU in both openings). In the validation runs the opening was 2 points worse (slide 9, G6, G15).
- **Slide 10 shows plain assessments, not test verdicts.** The verdicts against our thresholds: race PASS, sustained FAIL (k6), both spikes FAIL. They are in the notes and G8. Nothing proves the smaller memory caused the slower openings or the routing drop (G9, G10).
- **Redis Basic 1 GB is the smallest Memorystore for Redis size.** A cheaper path would be a migration to Valkey shared-core-nano: about $23 a month at the us-west8 price; the Singapore price is not verified. Not evaluated (slide 11).
- **10 permits and concurrency 200 are not GCP-tuned optima.** Permits come from the best local test; values below 200 were not tested (G1).

## 5. Script

Generated from the speaker notes of the generator's **37-slide build**. Stage directions are in **[bold brackets]**; do not read them aloud.

> **Numbering (5 Dec 2026).** The delivered deck has 38 slides: the title slide was added in PowerPoint, so every heading and slide reference below is one lower than in the deck (for example “3 · …” is slide 4). The title slide's own notes are in the PowerPoint file. The paragraph of build slide 11 about next steps on the right refers to a card that was removed in PowerPoint; skip it. This section is not edited, so that it still matches the build's notes.

### 1 · Parking Space Reservation System (1:00)

A quick reminder of the project: the Parking Space Reservation System. We have 80 spaces at 10 dollars a day. Every evening at 8 PM, about a thousand people compete for tomorrow’s spaces. It must be first come, first served, take payment at once, and never double-book. The brief also asks for 1,500 transactions per second for three minutes.

At checkpoint 1 we showed that it works. In a 1,000-user race, exactly 80 won, 920 were told the lot was full, and no request ended with an error. Four got “busy, try again”, and their retries succeeded. Under load we held 1,499.4 requests per second for 180 seconds, with nothing dropped. Every audit was consistent, and 161 tests pass.

Since then, we cut the estimated cost by about 69 dollars a month.

> **Key:** We already have a working, tested system on GCP; today is about explaining it better and making it cheaper.  
> **Next:** Here is the plan for today.

### 2 · Today: two parts, then questions (0:30)

Today has two parts. Part 1 is how a reservation works. It answers five of your points: the sequence, the Redis keys, the data structures, first come first served, and the cache. One picture, a live walkthrough, then what we guarantee and where the limits are.

Part 2 is cost. Then questions; every detail is one click away in the appendix.

> **Key:** Every feedback point is answered in the talk and backed by a lettered appendix zone.  
> **Next:** Let us start with one picture of the whole design.

### 3 · PART 1  ·  HOW A RESERVATION WORKS (1:30)

Before the details, here is the whole system in one picture. People book through our app servers on Cloud Run. Redis keeps the 8 PM rush in order. PostgreSQL is the only place where a booking and a payment become real.

**[Point to the three people.]** Alice, Bob and Carol want space 15 at the same moment, each through a different server.

**[Point to the lock.]** Redis gives each space its own line. Bob is first, so he holds the lock. Alice and Carol wait in Redis, not in the database.

**[Point to the permits.]** Bob also needs one of ten shared permits, so normally at most ten bookings reach the database at once.

**[Point to PostgreSQL.]** Then one transaction books the space and takes the ten dollars, all or nothing.

**[Point to the bottom panel.]** When Bob is done, Redis wakes Alice, and she asks again. So first in line gets the first chance, not a guaranteed space.

> **Key:** Redis keeps the rush orderly and fast; PostgreSQL decides every booking and payment. The wake-up message never hands the lock over.  
> **Next:** All of this depends on a few well-named Redis keys. Let me open the live walkthrough: chapter 1 is the Redis key design.

### 4 · Live: one reservation, step by step (7:30)

Now let us watch it, instead of reading about it. The page has four chapters, and I will go through them in order.

**[Alt+Tab to the browser. Tab 1, #keys: chapter 1, slide 1 of 5.]** Chapter 1, the Redis keys. There are four key families, with one naming rule: every key starts with “parking”, says what it holds, and per-day keys name the day. Each job has its own key, so each one ends on its own schedule.

**[Press → once: slide 2 of 5.]** The most important one: bookings are grouped by date. The 8 PM competition is always for one day, so one hash per day holds what that day’s requests need, and the whole day expires together. The lock and the permits you saw in the picture; the exact names are in appendix A.

**[Ctrl+Tab. Tab 2, #structures: chapter 2, slide 1 of 6.]** Chapter 2, the structures. This is Alice’s booking in Redis. After her transaction commits, two fields are written together: one answers “who has space 15?”, the other “does car 7 already have a space?”. That is how most requests get a fast answer.

**[Press → four times without stopping: slide 5 of 6.]** And this is the same booking in PostgreSQL, the source of truth. One transaction writes the reservation, takes ten dollars and records the payment. Two unique rules and a balance check make a double booking or a negative balance impossible, whatever Redis says.

**[Ctrl+Tab. Tab 3, #stale: “Stale cache, then refresh”. Press → twice, stop at 2 of 4.]** Chapter 3A, reading the spaces. Alice’s page asks for the board. The last full copy is 75 seconds old, more than our 60-second limit, so this server first copies the day again from PostgreSQL. So here Alice gets the refreshed board, not the 75-second-old copy. **[Press → twice: 4 of 4.]** Only one server refreshes at a time, using a small reload lock, and the board redraws.

**[Ctrl+Tab. Tab 4, #fifo: “Queue order (FIFO)”. Press → to 3, stop.]** Chapter 3B, reserving: our three people and space 15. Alice clicked first, but Bob’s request reached Redis first, so Bob takes the lock. The line follows the order Redis sees, not the order people click.

**[Press → to 8, stop.]** Alice is waiting, first in line. **[Press → to 12.]** Carol is second. They wait in Redis, not on the database, so they cost it nothing.

**[Press → to 14, stop.]** Bob has a database permit and has claimed the space, but he has only six dollars. The payment changes nothing, so the whole transaction rolls back. He pays nothing, and the space is still free.

**[Press → to 21, stop.]** Bob releases the lock, and is told “insufficient balance”. Redis sends a message that wakes Alice, first in line. She asks for the lock again and gets it; nothing is handed over. She takes a permit, and one transaction books the space and takes her ten dollars. 201: space 15 is Alice’s.

**[Press → to 25, stop.]** Now Carol. Space 15 is already taken, so no booking transaction starts. PostgreSQL does one quick read: does Carol’s car already have a booking that day? It does not, so she is told the space is already reserved. **[Press → to 27.]** Nothing was charged.

**[Optional, only if the running time is under 9:45. Ctrl+Tab. Tab 5, #lost: “Cache write lost”. Press → to 5, stop.]** One more case. Bob’s booking of space 33 committed, but its cache write failed, so Redis does not know about it. No entry means “unknown”, not “free”, so Alice’s request goes to PostgreSQL, and its unique rule refuses the claim. **[Press → to 7, stop.]** It rolls back, and because PostgreSQL knew something the cache did not, the cache is reloaded. **[Press → to 9.]** Alice gets 409: already reserved.

So: first in line gets the first chance, not a guaranteed space, and PostgreSQL has the final word. **[Alt+Tab back to PowerPoint.]**

> **Key:** Keys are per job and per day; PostgreSQL holds the truth; the board refreshes a stale copy first; order is per space, by arrival at Redis; the first in line gets the first chance; PostgreSQL decides.  
> **Next:** So that is the behaviour. Now, what exactly can we guarantee, and where are the limits?

### 5 · What is guaranteed, and where the limits are (1:15)

So what can we promise? On the left, the guarantees. They come from PostgreSQL’s own rules, so they hold whatever the cache says: no double booking, one space per vehicle per day, no negative balance, and the booking, payment and ledger succeed together or not at all.

On the right, the limits. One: if the cache ever wrongly says “taken”, a valid booking is refused. The refresh only adds entries, and nothing compares Redis with PostgreSQL all the time. Normal operation should not create this; a manual change or a restore could. The fix is to clear Redis and restart the servers, because each server can also keep a sold-out day in memory.

Two: if a booking commits but its cache write fails, the customer keeps the space, and the copy catches up later. That repair is best-effort, with no time bound.

Three: fairness is per space and day, by arrival at Redis, not by click. Four: if Redis is down, bookings pause; the board and deposits keep working.

> **Key:** A wrong “free” is caught by PostgreSQL; a wrong “taken” is not. Cache repair after a failed write is best-effort.  
> **Next:** That is how a reservation works. Part 2: cost.

### 6 · Infrastructure cost optimization (0:40)

Part 2: cost. You asked us to reduce infrastructure cost while keeping performance and stability.

**[Point to the green card.]** The change we adopted, a smaller Cloud SQL machine, saves an estimated 69 dollars a month. That is 828 dollars a year, or 23 percent.

**[Point to the amber card.]** If a further Cloud Run change passes more performance testing, the saving could reach about 83 dollars a month, or 28 percent.

**[Point to the chart.]** These are standing costs at public list prices, not bills. Google’s Pricing Calculator agrees within two cents.

> **Key:** Adopted: −$69.02 a month (−23.1%, $828.24 a year). Potential: −$82.82 a month (−27.8%) if Cloud Run 1.5 GiB passes more validation. Estimated standing cost, not billing.  
> **Next:** How did we know Cloud SQL could be smaller? We measured first.

### 7 · Cloud SQL: why did we downsize? (1:15)

Why could Cloud SQL be smaller? We measured before changing anything.

**[Point to the grey Original column.]** On the old machine, CPU peaked at 25 percent of two vCPUs: about half a vCPU of real work. **[Point to the amber box.]** So we estimated about half of one vCPU, if the work stays the same. That was an estimate, not proof.

Memory peaked at about half, but most of it was PostgreSQL’s cache: 2.5 gigabytes for a 32-megabyte database. Connections peaked at 102 of 300.

**[Point to the teal Current column.]** After the change, CPU peaked at 34 percent of one vCPU, memory at 33 percent, and connections at 100, with the same limit of 300. It costs an estimated 69 dollars a month less.

**[Point to the line under the table.]** These peaks come from different test sets. On the same sustained test, CPU went from 22 to 34 percent.

So monitoring told us a smaller machine was worth testing. It did not tell us it was safe.

> **Key:** Monitoring justified testing a smaller configuration; load testing was required before adopting it.  
> **Next:** So we tested it, with the same tests.

### 8 · Validation after Cloud SQL downsizing (3:00)

We re-ran the same three tests on the smaller machine and audited money and bookings after each one.

**[Point to the grey and teal columns.]** Sustained load and the race did not change: 99.97 percent throughput, and exactly 80 winners with zero errors. Three things got worse: the race took 6.9 seconds instead of 4.9, the spike opening lost two points, and the sustained p99 rose 9 percent.

**[Point to the Video 04 card.]** Video 04 is one recorded spike test on the smaller database, separate from this table.

**[Open Video 04 yourself and play it: 1:53, silent. Narrate only at the scene changes: 0:05 “the run before, on the old machine”; 0:11 “the new Cloud SQL configuration, read from GCP”; 0:26 “the same spike test on 1 vCPU”; 0:47 “the k6 report”; 1:04 “Cloud Monitoring: database CPU and memory”; 1:34 “the database audit: consistent”; 1:40 “the comparison”. Then return to PowerPoint, slide 8.]**

Its starting conditions differed, so it does not prove the smaller database is faster.

Why keep it? Correctness and sustained load were unchanged, the race stayed inside our 10-second bound, and the opening stayed above our 90 percent bar. It saves an estimated 69 dollars a month.

> **Key:** Validated with the same tests and audits; regressions reported, not hidden. Video 04 is one recorded spike run with different starting conditions, not proof that the smaller database is faster. −$69.02 a month is an estimate.  
> **Next:** Next, an optional further step on Cloud Run.

### 9 · Cloud Run: further savings, with trade-offs (1:45)

The second option is optional: Cloud Run memory from 2 gigabytes down to 1.5. It would save another 13.80 a month, 27.8 percent in total.

Why try it? **[Point to the cream box.]** At 2 gigabytes we measured at most about 47 percent memory used. With a quarter less memory, we estimated about 63 percent. We measured at most 62 percent, below our 85 percent limit.

**[Point to the teal Current and amber Tested columns.]** Memory is met, with no out-of-memory errors. The 1,000-user race is met: 5.9 seconds instead of 6.9. Bookings and charges were correct in all four runs.

Performance is the open question. In the three-minute run at 1,500 requests per second, throughput fell slightly and the p99 rose from 1.3 to 3.9 seconds. So it needs validation. In the two spike tests, the opening was fine once and slow once, and the steady p99 rose from 49 to 867 milliseconds. That needs review.

In all three load runs, Cloud Run also stopped sending traffic to one healthy instance. We do not know why, and we do not claim the smaller memory caused it.

So 1.5 gigabytes is feasible with performance trade-offs, and not adopted for now.

> **Key:** Feasible with performance trade-offs — not currently adopted. Memory and correctness shown; performance needs more validation before adoption.  
> **Next:** So here are the decisions.

### 10 · Final optimization decisions (0:35)

To close part 2, every option and its decision. We adopted the smaller Cloud SQL machine. Cloud Run at 1.5 gigabytes stays optional until its performance is validated.

We rejected two minimum instances and 300 requests per instance: both failed the 8 PM opening. Redis stays at Basic 1 gigabyte, the smallest Memorystore for Redis size.

The method behind every decision: measure, optimize, validate, decide. We reduce cost only without sacrificing correctness or required performance.

> **Key:** One decision per option, each from measurements and validation: Cloud SQL adopted, Cloud Run 1.5 GiB optional, min 2 and concurrency 300 not adopted, Redis retained.  
> **Next:** To wrap up.

### 11 · Summary and questions (0:45)

To sum up. PostgreSQL’s rules guarantee that bookings and money are correct. Redis keeps the 8 PM rush orderly per space, and fast. And we cut an estimated 69 dollars a month at list prices, with the same tests and audits passing.

On the right are the next steps, not built yet. The most important is a cache refresh that can also remove wrong entries, before we ever add cancellation.

Questions are welcome. Every detail is one click away in the appendix.

> **Key:** Correct by design, orderly and fast, cheaper by an estimate we can prove; limits named, next steps listed.  
> **Next:** Open the floor. Use the index or the zone chips; every appendix slide has “Back to Q&A”.

## 6. Q&A lookup

Short answers are 15–30 seconds. The slide’s notes have the technical answer; appendix notes also have “More questions”.

| Question | Short answer | Slide | Scenario / evidence |
|---|---|---|---|
| **The two pictures (slide 4, D1)** | | | |
| What does the notification do? | It only wakes the first waiter. A full unlock deletes the lock and publishes 0 on Alice’s own channel; Alice tries the lock again and gets it because she is first. Nothing is handed over. | 4, D1 · 19 | `fifo` presses 15–16 |
| What is `client-B:73`? | Shorthand for the lock owner: Redisson’s client UUID plus the thread id. The live page shows the real form, e.g. `a83f27b4-…:73`. | D1 · 19 | `fifo` + T |
| What is the ZSET for? | A timeout timestamp per waiter, so Redisson can drop a waiter that has gone. Not the caller’s 10 s wait. | D1 · 19 | SpaceLocks, Redisson |
| Why is the hold count 1? | Bob holds the lock once; it would only go above 1 if the same thread locked again, which our code never does. | D1 · 19 | — |
| What happens if Redis restarts? | Bookings 503 while it is down. Afterwards locks and lines are gone, waiters retry, the cache is rebuilt from PostgreSQL. The semaphore is re-created with 10 permits after the first requests wait 3 s; holders still running are not counted, so briefly more than 10 can run; Hikari still caps each instance at 10 connections. | F1 · 23 | ConcurrencyControlIT.semaphoreRecreated… |
| Do different spaces wait for each other? | No: one lock per space and day. They share only the 10 permits and the database. | D2 · 20 | `parallel` |
| Is FIFO by click time? | No: by arrival of the lock request at Redis. In the race, 41 of 80 spaces went to the first request Cloud Run received; others to one about 2 ms later. | D2 · 20 | race-1000-vm.report.txt |
| Why 10 permits? | Best local load test (decision 33); not re-tuned on GCP. The normal limit, not an absolute cap. | C2 · 18 | deploy-cloud-run.ps1 |
| **A · Redis keys** | | | |
| What are the Redis keys? | Four families: one cache hash per day, one fair lock per space and day, one permit semaphore for the system, one reload lock per day. | A1 · 14 | ch1 `#keys` |
| Why a hash per day, not a key per space? | Not for round trips: MGET would also do one. One expiry per day, an atomic two-field write, a whole-day read, the vehicle index in the same key. | A1 · 14 | ReservationStateCache |
| Why is the permit count in the key name? | Redisson ignores a new size on an existing semaphore; a new name makes the new size take effect. | A1 · 14 | DbPermits.semaphoreName |
| **B · Structures** | | | |
| What is stored in Redis exactly? | `s:{space}` = vehicle:user:plate suffix; `v:{vehicle}` = space:user:reservation:price; `complete`; `final`. Example: `s:15 = 7:1:345`. | B1 · 15 | ch2 `#structures` |
| What does the fair lock look like inside? | A holder hash (owner → hold count), a waiting list in arrival order, a timeout sorted set, a wake-up channel per waiter. | B1 · 15, D1 · 19 | any 3B scenario + T |
| Which constraints stop double booking? | UNIQUE (space, date) and UNIQUE (vehicle, date); CHECK balance ≥ 0. | B2 · 16 | V1__schema.sql |
| Why no idempotency table? | A retry finds the existing (vehicle, date) row and returns it: 201 replay, charged once. | B2 · 16 | `retry` |
| **C · Flow and concurrency** | | | |
| Show me the sequence. | Cache check, lock, re-check, permit, one transaction, release permit, cache write, unlock. | C1 · 17 | `success`, `fifo` |
| Where exactly is the transaction? | Only the booking: vehicle read, insert, conditional debit, ledger. The Redis work is outside it. | C1 · 17 | ReservationBookingService.book |
| Which HTTP status for what? | 201 booked or replay; 409 business answers; 503 + Retry-After 1 when busy. | C1 · 17 | ErrorCode |
| Why not only PostgreSQL, with row locks? | Correct, but a thousand requests would wait inside the database holding connections; Redis keeps the waiting outside. | C2 · 18 | — |
| What if a lock lease expires? | The next waiter may enter; PostgreSQL’s unique constraints keep it correct. Tested. | C2 · 18 | `locktimeout` |
| How does READ COMMITTED behave here? | A second insert on the same key waits for the first transaction: commit → 409, rollback → the waiting insert goes ahead. | C2 · 18 | NativeQueryIT |
| **D · FIFO** | | | |
| Is it really first come, first served? | Yes, per space, by arrival at Redis, as long as waiters keep waiting. If the first cannot pay, the next one gets the opportunity to reserve it. | D2 · 20 | `fifo` |
| Is there a global queue? | No. One line per space and day. | D2 · 20 | `parallel` |
| What after a timeout? | After 10 s: 503; the retry joins the back. | D2 · 20 | `locktimeout` |
| **E · Cache** | | | |
| Can the cache be wrong? | Yes. Missing booking: PostgreSQL still refuses. Wrong “taken”: refused until expiry or flush. | E2 · 22 | `taken`, `lost` |
| How long can it be wrong? | Missing: until the next reload or refused attempt. Wrong “taken”: up to date + 3 days, or a flush. | E2 · 22 | ReservationStateCache |
| Why restart the servers after a flush? | Each server may keep a sold-out day in memory; a flush does not clear it. | E2 · 22 | ReservationStateCache javadoc runbook |
| Do you compare Redis with PostgreSQL? | Not continuously. A reload adds rows, never deletes. A periodic comparison is a listed improvement. | E2 · 22 | — |
| What would cancellation need? | Invalidation alone races with a reload; `final` and server memory must be cleared too. Versioned or atomic updates. | E2 · 22 | — |
| Cache stampede? | One reload lock per day, no waiting; losers use a 1 s per-server database copy. | E1 · 21 | `busy`, `instances` |
| Does the board show stale data? | Yes: a copy up to 60 s old is shown as is and can miss a booking; an older copy is refreshed first, if the refresh succeeds. A cached “taken” can refuse a reserve request without PostgreSQL checking that space. | E1 · 21 | `stale` |
| **F · Failures** | | | |
| What if Redis fails? | Bookings pause with 503; the board and deposits keep working. Tested. | F1 · 23 | `redisdown`, `redisdown3a` |
| What if a server crashes holding the lock? | Others wait at most lease + wait; then the next one goes. Tested. | F1 · 23 | `locktimeout` (the crashed holder is Dan) |
| What is not tested? | Redis memory full, PostgreSQL disk full; full PostgreSQL outage only via the handler. | F1 · 23 | `oom`, `diskfull` (labelled untested) |
| Alerts? Replica? | Not in place: no alerts, no Redis replica (Basic tier), no Redis TLS. | F1 · 23 | — |
| **G · Performance and cost** | | | |
| Zero technical errors, really? | Zero final errors; 4 transient 503s in the race, each retried successfully. | G1 · 24 | race-1000-vm |
| Does 0 × 503 mean no problems? | No: every request got a 2xx or expected 409, but the p99 tail was about 1.1–1.3 s. | G1 · 24 | vm-1500-180s-min3 |
| Is 1,500 TPS your own target? | No, it is in the brief (3 consecutive minutes). The latency limits and the 90% opening bar are our own thresholds. | 2, G1 · 24 | requirement-verification.md N6 |
| Did 1.5 GiB meet the requirements? | The functional ones, in all 4 runs. N6 is not shown: the one 3-minute run averaged 99.78% of 1,500 req/s but dropped 519 requests, had 19 × 503 and failed the k6 check. Adopting it would need a clean rerun first. | 10, G8 · 31 | mem15-study/mem15-race-sus-summary.md |
| Why min 3 and concurrency 200? | Min 2 reached 51–63% at the opening; 300 reached 71%; bar 90%. 200 fits ≈ 163 per instance; below 200 untested. | 11, G13 · 36 | prepared-spike |
| Are these real bills? | No: estimates at public list prices, 730 h/month, no discounts. Google’s Pricing Calculator agrees within $0.02; savings identical. | G11 · 34, G12 · 35 | pricing-calculator/ |
| Is a 42% slower race acceptable? | No time target in the requirements; 6.9 s, 80 winners, 0 errors; accepted provisionally. | G6 · 29 | sql-downgrade/ |
| Anything else to save? | Scheduled minimum instances, about $70 a month (estimate), not designed or tested. Redis: a migration to Valkey shared-core-nano, about $23 a month at the us-west8 price (Singapore not verified), not evaluated. | 11, 12 | cost notes |
| What exactly is 23.1% of? | Of the estimated original standing cost, $298.27 a month (Cloud SQL, three idle Cloud Run instances, Redis at list prices). Not a share of a bill. | 7, G11 · 34 | cost notes |
| Is the smaller database faster? Video 04 looks better. | No claim. Video 04’s opening looked better (97.8% vs 89%), but it started with 4 instances up instead of 3 and a shorter reset; one run each. In the validation runs the opening was 2 points worse. | 9, G15 · 38, G6 · 29 | vm-spike-sqldown-video04 |
| What do “Needs validation” and “Needs review” mean? | Sustained: N6 not shown (519 dropped, 19 × 503, k6 failed), so a clean 1,500/s rerun is needed. Spikes: both missed our own thresholds (spike-1 steady p99 796 ms; spike-2 opening 78.4%), with unexplained variance. | 10, G8 · 31 | mem15-study/ |

## 7. Feedback coverage

| Feedback topic | Main talk | Live walkthrough (slide 5) | Appendix |
|---|---|---|---|
| Sequence diagram | 4 (picture) | 3B `#fifo` (and `#lost`) | C1, C2 |
| Redis key design | 4 | ch 1 `#keys` | A1 |
| Redis & PostgreSQL structures | 4 | ch 2 `#structures` | B1, B2, D1 (picture) |
| FIFO / FCFS | 4 (picture, bottom panel), 6 (limit 3) | 3B `#fifo`, presses 3–21 | D1, D2 |
| Cache management | 6 | 3A `#stale`, 3B `#fifo` (Carol), `#lost` | E1, E2, F1 |
| Cost optimization | 7–11 | — | G1–G15 |

## 8. Corrections log

What changed from earlier material, and why.

| Earlier statement | Corrected to | Source |
|---|---|---|
| Checkpoint-1 deck: “1,500.1 req/s” (sustained) | 1,499.4 req/s (99.96%) | vm-1500-180s-min3.report.txt |
| “0 errors” in the race | 0 final technical errors; 4 transient 503s, each retried successfully | race-1000-vm.report.txt |
| “0 × 503 = no technical problems” | No request refused or unanswered; p99 still about 1.1–1.3 s | vm-1500-180s-min3.diagnostics.txt |
| “Carol does not touch the database” | No booking transaction; one PostgreSQL read of her vehicle; she waited in line for the lock | ReservationService.answerFromDatabase; FIFO press 25 |
| “Redis has no influence on decisions” | PostgreSQL decides bookings and money, but a cached “taken” or a sold-out flag can refuse a request without re-checking the space | ReservationService.answerFromCommittedFacts |
| “The cache is kept consistent with PostgreSQL” | Reload merges and never removes; no continuous comparison; repair after a failed write is conditional and best-effort | ReservationStateCache.reload, recordConfirmed |
| “Invalidate the cache on cancellation” | Invalidation alone races with a reload; `final` and the in-memory sold-out copy also need clearing | E2 |
| “Exactly 10 concurrent transactions” | 10 is the normal limit across all instances; an expired permit lease can admit one more; Hikari caps database connections per instance only | DbPermits javadoc; ConcurrencyControlIT |
| F1: “Redis loses the semaphore: nothing visible … never inflates” | The first requests wait the full 3 s, then it is re-created with 10 permits; holders still running are not counted, so briefly more than 10 can run (Hikari still caps each instance at 10); never grows past 10 | DbPermits.callWithPermit; ConcurrencyControlIT.semaphoreRecreatedAfterRedisDataLoss… |
| Demo notes: “The lock goes to the next in line, Alice” | Bob releases the lock; Redis wakes Alice, first in line; she asks again and gets it. Nothing is handed over | Redisson fair-lock unlock script; page presses 15–16 |
| Cost deck (slide and notes, Cloud Run 1.5 GiB): “Original requirements set no latency or throughput target” | The brief sets 1,500 TPS for three consecutive minutes but no latency target; p95/p99 limits and the ≥ 90% opening bar are our engineering acceptance thresholds. Corrected in this deck only (documented exception in `check_preserved.py`); the cost deck is unchanged | requirement-verification.md N6 |
| Slide 2 / summary: “−$69.02 a month” without a label | “estimate at list prices, not a bill” | cost notes, G11, G12 |
| A1 / B1 examples: date 2026-12-05, made-up values | 2026-12-04, space 15, `s:15 = 7:1:345`, `v:7 = 15:1:524:1000` (as in the page and the pictures) | interactive page |
| B1: “re-entry count”, “cleanup time” | “hold count”, “timeout timestamp” | Redisson RedissonFairLock |
| Overview picture: “A: waiting (2nd)”, “C: waiting (3rd)”, “User B proceeds (next in line after release)”, “App instance 1/2/3”, “User A/B/C” | “A: waiting (1st)”, “C: waiting (2nd)”, “Only the lock holder (B) continues”, “Instance A/B/C”, “Alice (A)”, “Bob (B)”, “Carol (C)” | first in the corrected copy `build/assets/overview.png` (fix_diagrams.py); slide 4 now shows the presenter’s current picture (`build/assets/overview-current.png`, with the same wording plus Redis badges), unchanged; original unchanged |
| Detail picture: “count is how many times the owner has acquired it”; “Unlock notification to the next waiter.”; title “Redis Detail 1” | “B holds the lock once. A full unlock deletes it; it is not handed to A.”; “Wakes A on unlock; A must retry the lock.”; title cropped (the slide has its own) | corrected copy `build/assets/fair-lock-detail.png`; original unchanged |
| “One hash per day saves 80 calls” | Removed: MGET or pipelining also read many keys in one round trip; the hash is chosen for expiry, atomic writes and snapshots | A1 |
| Diagram: transaction before the permit | Lock → re-check → permit → transaction → release permit → cache write → unlock | C1 |
| Diagram: the post-commit cache write sets `complete` / `final` | Only a reload sets them; a write that brings the hash to 160 fields triggers that reload | B1, E1 |
| Cost deck (Cloud Run 1.5 GiB slide, A7, notes): “original requirements met in all 4 runs” | Functional requirements met in all 4 runs; N6 not shown: the only 3-minute run averaged 99.78% but dropped 519, had 19 × 503 and failed the k6 check. Slide 10 now shows “Sustained performance: Needs validation”; the verdicts and N6 numbers are in its notes and G8. Corrected in this deck only (documented in `check_preserved.py`) | mem15-study/rs-sus.console.log, mem15-race-sus-summary.md |
| Cost deck (recommendation): “−$69.02/mo confirmed”; label “$69.02 is confirmed by validation” | The change is adopted and validated; −$69.02 a month is an estimated saving at list prices (slide 11, notes) | G11, G12 |
| Cost deck notes: Redis “the only cheaper path is a migration to a different product, for about 20 dollars a month” | Basic 1 GB is the smallest Memorystore for Redis size; Valkey shared-core-nano is about $23 a month at the us-west8 price, Singapore price not verified; a migration, not evaluated | docs/operations/cost-optimization.md §8 |
| Cost deck: “34% peak CPU after” | 34% in the validation runs (33.8%); 36.0% and 287 tx/s in the Video 04 run | G4, G15 |
| Cost deck, validation slide: “Same tests, only the machine changed” | “Validation after Cloud SQL downsizing”: the starting conditions also differed (instance age, instances up, reset gap) | G6, G15 |
| Cost deck, Cloud Run slide: PASS / FAIL / FAIL ×2 on the main slide | Plain assessments for a mixed audience (Met, Needs validation, Needs review) beside the measured 2 GiB and 1.5 GiB values; the verdicts, dropped iterations and 503s stay in the notes and G8 | G8 |
| Demo notes, limits Q&A: “A stale copy is never shown”, “A reserve request always checks for real” | In the 3A scenario the 75-s-old copy is refreshed first; in general a copy up to 60 s old is shown as is, and a cached “taken” can refuse a request without checking the space | ReservationStateCache.occupancy; ReservationService.answerFromDatabase |
| D2, F1: “the next waiter gets the space” | “the next waiter gets the opportunity to reserve it” | D2, F1 |
| E2: “the cache is then reloaded” (class GUARANTEED) | The refusal is guaranteed; the reload is cache repair, best-effort; a failed reload repairs nothing and is not retried | ReservationService.reloadQuietly |
| “The connection pool is the hard cap” | Hikari caps database connections per instance; the Redis semaphore normally limits booking transactions across all instances | C2 |
| “Fair queue = FIFO by click” | FIFO by arrival at Redis, per space, as long as waiters keep waiting; nothing before Redis is ordered | D2 |
| Presenter guide and deck notes: “27 presses” in the FIFO scenario, last stop 27 (corrected 5 Dec 2026) | The v2 page has 26 presses and the last stop is 26; the deck notes still say 27 (the deck is unchanged) | `interactive/test-output/sequence-v2/report.md` (“FIFO 39 -> 26 presses”); read-only replay of the v2 model |
| Presenter guide: slide numbers of the 37-slide build (corrected 5 Dec 2026) | One higher in the delivered 38-slide deck (new title slide 1), checked against the slide titles | `checkpoint-2.pptx` |

**Interactive page wording that differs from the deck** (the page is not changed; say the deck’s wording if asked):

| Page | Deck | Note |
|---|---|---|
| Chapter 2 slide 2: Alice holds the lock, Bob and Carol wait | FIFO scenario and both pictures: Bob holds, Alice 1st, Carol 2nd | A different example; skipped in the demo |
| Chapter 2: ZSET “Wait deadlines”; technical panel: “cleanup time” | “timeout timestamp” | Same thing: when Redisson drops a waiter that has gone, not the caller’s 10 s wait |
| Chapter 1 slide 5: “At most 10 reservation transactions” | “10 is the normal limit, not an absolute cap” | C2, F1 |
| Interactive README: FIFO “26 presses” | The deck notes and the original page: 27 presses | The v2 page, shown in the demo, has 26 (`test-output/sequence-v2/report.md`); the original page has 27. Say 26 |

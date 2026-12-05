# Interactive walkthrough: how a parking space gets reserved

A working model of the parking system for a mixed audience (developers, mentors, PMs, HR). It shows the real Angular
page, the Cloud Run instances, Redis and PostgreSQL, driven by a model that follows the backend code step by step.
**Prototype status:** chapters 3A (reading the board) and 3B (reserving a space). Chapters 1, 2, 4, 5 and 6 come after review.

## Open it

- **One file to share:** `dist/parking-walkthrough.html`. Double-click it. It works offline and needs no server or install.
- **Source version:** `index.html` (same behaviour, loads `css/` and `js/`).
- Best in fullscreen (`F`) on a 16:9 screen. The stage is a fixed 1920 × 1080 canvas scaled to fit, so a projector never reflows it.

## Sequence diagram page

The original page: `dist/parking-sequence-diagram.html` (source: `sequence.html`), also one offline file. The checkpoint-2 deck presents the improved **v2** page, `dist/parking-sequence-diagram-v2.html` (see "Sequence page v2" below).
It has four tabs and opens on chapter 1:

1. **Redis key design** (5 slides): the four key families (reservation cache, space lock, cache reload lock,
   reservation permits), with a real key, its purpose, why it is built that way and when it ends.
2. **Redis and PostgreSQL structures** (6 slides), one example: Alice reserves space 15 for $10. The Redis
   structures (hash, lock, waiting line, deadlines, permits), the tables (a simple ER diagram), the rows her
   transaction writes and the rules that protect them, and how the Redis copy relates to the PostgreSQL row.
3. **3A Reading spaces** and 4. **3B Reserving a space**: the sequence diagrams below.

Chapters 1 and 2 are short slide decks in the same player: Next/Previous/Autoplay/Reset, the menu lists the slides,
`T` adds the commands, column types, constraint names and Redisson keys. Their values come from the 3B
"Reserve a free space" run, so they match the diagram exactly. No new simulation, no animation.

- Two classic sequence diagrams: **3A Reading spaces** and **3B Reserving a space**. Participants, lifelines,
  activation bars, solid calls and dashed replies. One arrow is highlighted at a time; faint arrows show what is coming.
- Pick a scenario from the menu. It has two groups: **Main flows** and **Advanced scenarios**.
  "(untested)" marks the cases nobody has run against real systems.
- **One press, one idea.** In presentation mode, Next moves through groups of steps: consecutive steps of the same
  request in the same stage (checks, lock, transaction, clean-up), or requests sent at the same moment. All arrows of
  the group are highlighted together. A decision (waits in line, gets the lock, rolls back, commits, gives up…)
  always ends a group, so the caption names it. Execution order never changes. FIFO: 41 story steps → 27 presses on the original page (39 → 26 on v2).
  Technical mode keeps one step per press.
- The right panel (25 %) shows the Redis and PostgreSQL state after the current step. What changed comes first,
  under "Changed by this step"; the rest follows under "Redis: unchanged" / "PostgreSQL: unchanged".
  In Overview the panel shows the **Final state**.
- **Overview:** a short scenario fits on one screen at full size. A long one switches to compact rows and scrolls;
  the text is never scaled down.
- Technical (`T`) swaps the plain labels for the real calls. It also shows the raw keys, fields, TTLs and Redisson
  companion keys, and lists the step's Java method, source line, Redis commands, SQL and HTTP in full.
- The pills in the top bar say how each scenario is known: tested, read from the code, untested, or simulated timing.
  Hover a pill for the exact source.

| Key | Action |
|---|---|
| → / Enter, ← | next / previous step |
| Space | autoplay / pause |
| Home, End | reset / last step |
| O, Esc | whole sequence on one screen / back |
| T | technical layer |
| P | show / hide the state panel |
| S | focus the scenario menu |
| F | fullscreen |

### Sequence page v2 (improved state panel)

`dist/parking-sequence-diagram-v2.html` (source `sequence-v2.html`) is the same page with a visual state panel for
3A and 3B. It is a separate file; the original page is unchanged. It loads every original file plus
`js/seq/v2-scenarios.js`, `js/seq/v2-state.js` and `css/sequence-v2.css`:

- 3A: cache age against the 60 s refresh interval, the refresh lock (holder, lease left, the `tryLock(0 s, 10 s)`
  result, why there is no line), each server's local copy (age against 1 s, reused or queried, queries so far). In
  technical mode it also shows the `ReentrantLock` + double check path. "Refresh already running elsewhere" gets one
  more request 1.5 s later, so the local copy is seen expiring (query, reuse, query again). This is the only
  simulation change.
- 3B: the space lock's holder (lease left) and FIFO line (position, own 10 s wait); tryLock, unlock, sent messages,
  timeouts and ended leases; permits (in use, free, lease left, tryAcquire / tryRelease); the refresh lock during the
  "Cache write lost" repair.
- Technical mode: keys, HASH fields, LIST members, ZSET members and scores (the fair-lock score is Redisson's cleanup
  time, not the caller's deadline), the permit STRING, the channel of a sent message (`0`), and an identity table
  (user, Cloud Run instance, Redisson client, thread, permit id; client and thread ids are illustrative).

- Who is doing what (`js/seq/v2-focus.js`): each participant's header box, column, lifeline and activation bar show
  its state, worked out from the steps and snapshots: acting (box filled teal, white text; solid activation bar),
  involved, waiting (lock line or permit), notified, working, done, failed, idle. An infrastructure fault (Redis down
  or full, disk full, a crashed server) stays deep coral even while involved. Request colours stay the same. Under
  each header box, a short chip per request shows its state (a board request ends "✓ 200", read from its HTTP
  line). In plain mode the chips replace a Requests list; in technical mode the panel also has a Now / Requests /
  Next block.
- Plain mode does not draw the read-only check of the car that follows "Space N is already taken" (same space,
  queue order, space already taken): the SELECT and its "space taken" verdict are technical-layer steps, so plain
  mode shows the decision ("Space N is already taken. No booking transaction needed.", with the agreed note) and
  then the 409. The technical layer shows the SELECT, its arrows and PostgreSQL as before. A check that finds
  something else (not your car, the car holds another space, a repeat) stays visible. No step, snapshot, SQL or
  outcome changes.
- Technical mode stays short: structures the step did not touch show only their keys, with values in a fold.
- Chapter 2 has four interactive Redis demos (`js/seq/v2-redis.js` models the Redisson 4.8.0 scripts;
  `js/seq/v2-demos.js` draws them), each right after the slide it explains: cache, fair lock (12 main steps, plus
  three extra examples: a caller gives up, the lease ends, a waiter's server crashes), reload lock (wait 0, no line)
  and permits (lazy reclaim; counter + every ZSET entry = 10; no FIFO). Each demo has its own Previous / Next /
  Reset / Play buttons ("◀ Step", "Step ▶", in a framed "Demo step n of N" group). The acting caller's card is
  filled; changed structures are marked (old value struck through) and the others step back. The Pub/Sub lane
  (dashed: a channel stores nothing) is filled on a step that subscribes, unsubscribes or publishes, read from the
  step's listeners before and after and its message; the channel concerned is filled strongly and named (SUBSCRIBE,
  UNSUBSCRIBE, PUBLISH), the servers that receive a message are marked, and other channels step back. A message only
  wakes a server: it hands over no lock and no permit. The clock, the "What
  happens when" axis and the callers' time limits appear only on steps where a time explains something (giving up,
  a lease or permit ending, a stale entry, cache freshness). Owner ids, permit ids, Redis commands and score
  calculations are folded in technical mode. ← and → step the demo first; at its last step → goes to the next
  slide. The footer buttons always change slides and say so ("Previous slide / Next slide").

Tests: `node --test tests/model/sequence-v2.test.mjs tests/model/sequence-v2-demos.test.mjs` and
`../demo/.work/venv/Scripts/python.exe -I tests/browser/run_sequence_v2_tests.py` (runs the whole sequence suite on v2
plus the v2 checks, at 1920×1080 and 1366×768; screenshots of every scenario and every demo step go to
`test-output/sequence-v2/screens`).

`sequence.html#fifo` opens a scenario directly (any id from `js/seq/scenarios.js`); `#keys` and `#structures` open
chapters 1 and 2.

## Keys

| Key | Action |
|---|---|
| `→` / `Enter` | Next step (in presentation mode, the next story step; technical steps before it run silently) |
| `←` | Previous step (exact: the scenario is replayed to the step before) |
| `Space` | Play / pause |
| `Home` / `End` | Reset the scenario / jump to its end |
| `1`–`8`, `S` | Pick a scenario |
| `[` `]`, `O` | Previous / next chapter, overview |
| `T` | Technical layer: every step (incl. JWT, side SELECTs, mapper), method names, Redis commands, SQL, `file:line`, raw keys and constraints. Same simulation, only the view changes |
| `G` | All state (technical layer): instance memory, Redis and PostgreSQL side by side |
| `D` | Drawer: sequence diagram, decision ladder, step detail |
| `+` `-` | Speed (0.5× to 4×) |
| `F` | Fullscreen |
| `Esc` | Close panels |

Click a chip under the cards (Memory, Cache, Lock, Permits, ...) to pin that card. Click any free space on the replica to reserve it (as Alice, with the vehicle chosen under "Reserve with"). Clicking in
3A carries the same world into 3B, so the board you just read is the board you reserve from.

## Presenter guide (about 12 minutes)

How to read the screen: the **map** shows where the request is (unused parts fade); the **phase strip** under it shows
how far each request got (teal = done, amber = waiting, coral = failed, striped = skipped because a check made it
unnecessary); the **cards** show what this step reads or changes; the **outcome card** at the end says what it meant
for the person. Present in the default (presentation) mode; press `T` only for developer questions.

1. **Overview**: one sentence: "Everything you will see is driven by the same rules as the code."
2. **3A · Open the page** (`→` through it): the page asks for the board (three small reads go with it, shown faded);
   the server checks its own memory, then the shared Redis cache; fresh, so no database query. End on "from now on,
   only the board refreshes, every 15 seconds".
3. **3A · Cache stale / Another instance reloading**: "a stale cache is never served": reload, or ask PostgreSQL.
   *Three instances* shows all three answers side by side in the outcome card.
4. **3A · Redis unavailable**: the board still works, from PostgreSQL, at most once per second per instance.
5. **3B · Reserve a free space**: lock → permit → one transaction → cache → unlock. Pause on the commit: the page
   still shows $25.00 until the answer arrives; the wallet counts down when it does. Press `D` for the generated
   sequence diagram.
6. **3B · Same space, same moment**: Bob is 2 ms earlier; Alice waits in line (the lock card shows the queue), then
   loses without a transaction: her Permit, Transaction and Cache write phases stay "skipped".
7. **3B · Not enough money**: the conditional debit changes 0 rows, everything rolls back.
8. For developers: press `T` on any step for the method, the Redis command and the SQL; `G` for the full state.

Every scenario has an evidence button (bottom right): **Verified by test** names the test that proves the behaviour,
**From implementation** means read from the code but not covered by a test, **Simulated time** means durations are
illustrative, not measured.

## What is real and what is simulated

- **Real:** the decision order, branches, Redis key names and field formats, SQL text, HTTP statuses and messages,
  constraint names, the Angular page's wording, classes and behaviour (develop @ 99f1c7b, Flyway V1–V4).
- **Simulated:** time (network hops are fixed illustrative values), the people and plates (fictional), which instance
  a request lands on, and the injected failures (Redis down, a lost cache write).
- **Model scope:** deliberately small. It models only what this application uses (the cache hash, the fair lock with
  its queue, the reload lock, the permit counter, the six tables with their unique and check rules, transaction
  rollback). It is not a general Redis or PostgreSQL emulator.
- **Replica deviation (layout only):** the three cards sit in one row and the 8 rows of spaces share the remaining
  height, so all 80 spaces fit the stage. The real page uses `repeat(auto-fit, minmax(260px, 1fr))` and scrolls.

`FIDELITY.md` maps every scenario to the code and the tests.

## Folder

```
index.html            page shell (source version)
css/                  tokens, stage, Angular replica, system views
js/core/pw.js         namespace, time and DOM helpers
js/model/             constants (every value with its source), stores (app-focused Redis/PostgreSQL),
                      world (fictional seed data), flows (generators mirroring the Java/TS methods),
                      sched (discrete-event scheduler), scenarios
js/views/             replica, map, phase (phase strip), spot (spotlight cards + chips), outcome (end card),
                      board (full state, G), drawer
js/app.js             player, chapters, keyboard, scaling
sequence.html         sequence-diagram page shell (source version)
css/sequence.css      sequence-diagram page styles
js/seq/               scenarios (compose js/model; no business rules), diagram (SVG layout), state (panel),
                      chapters (slides of chapters 1-2), app (player)
css/chapters.css      chapter 1-2 slide styles
sequence-v2.html      improved sequence page shell (adds the three files below to the original page)
js/seq/v2-*.js        v2 only: the extra busy request (v2-scenarios), the visual state panel (v2-state),
                      participant highlighting (v2-focus), Redis-level model (v2-redis), chapter 2 demos (v2-demos)
css/sequence-v2.css   v2 only: state panel widgets
tools/inline.mjs      builds the three dist/ files
tests/model/          node --test (no dependencies)
tests/browser/        Playwright checks (uses the existing demo venv)
test-output/          screenshots and the last test report
```

## Build and test

From this folder:

```
node tools/inline.mjs                                    # the three single files -> dist/
node --test tests/model/model.test.mjs tests/model/sequence.test.mjs
                                                         # model: 12 + 11 checks
../demo/.work/venv/Scripts/python.exe -I tests/browser/run_browser_tests.py
                                                         # walkthrough: source + single file, offline
../demo/.work/venv/Scripts/python.exe -I tests/browser/run_sequence_tests.py
                                                         # sequence page: source + single file, offline
                                                         # -> test-output/sequence/
```

No dependencies are installed. The browser checks reuse the Playwright already in `docs/presentation/demo/.work/venv`.

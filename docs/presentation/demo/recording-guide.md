# Recording Videos 02 and 03

How the two technical demo videos are captured from real runs on Google Cloud and rendered into MP4s. Video 01 has its own script, [record-01-functional-demo.ps1](record-01-functional-demo.ps1), and is not covered here. **Video 04** (the Video 03 test on the smaller Cloud SQL tier) uses the Video 03 recorder for the run and adds [record-04-sql-downgrade.ps1](record-04-sql-downgrade.ps1) for the Cloud SQL capture and the render; its procedure is in [cost-optimization.md §5.1](../../operations/cost-optimization.md) and its raw evidence is in `raw/vm-spike-sqldown-video04/`.

| Video | Story | Output | Script |
|---|---|---|---|
| 02 | Board before → race configuration → 1,000-user race → results and FCFS evidence → board after → database audit | `02-concurrency-demo.mp4` | [record-02-concurrency-demo.ps1](record-02-concurrency-demo.ps1) |
| 03 | Cloud Run configuration → instances before → prepared spike configuration → 20 s read-only preparation (not measured) → 1,500 req/s × 180 s → results → Cloud Monitoring → database audit | `03-performance-demo.mp4` | [record-03-performance-demo.ps1](record-03-performance-demo.ps1) |

## What is real and what is added

- **Every number on screen comes from the run's own files.** That includes the terminal output, the report, the audit, the k6 dashboard export, the live app and the GCP Console. If a required file is missing, the render stops; nothing is filled in.
- **The tests are the existing ones, unchanged.** The race is `vm-load-test.ps1 race`. The spike is `vm-spike-test.ps1 run-prepared`: its built-in 20 s read-only preparation (200/s, 50 VUs, GET /api/spaces and GET /api/wallet, a separate k6 process, reported in section P and never counted), then the measured 70/20/10 workload at 1,500 requests/s for 180 s with 4,000 VUs. Not `run`. The audit is `booking-audit.sql`, run through `verify`. No new load-testing framework is used.
- **The terminal is replayed, not screen-recorded.** [tools/capture_run.py](tools/capture_run.py) runs the existing command in a child PowerShell and stores every output line with its timestamp. The video replays those lines in a terminal panel at their real spacing. Waits longer than 1.5 s are compressed to about 1 s and labelled `⏩ FAST-FORWARD xN`. The header always shows the real elapsed run time.
- **Live clips** are captured with Playwright at 1464×1080. A 456-pixel caption column is added beside them, in the same style as Video 01.
  - The app is opened as a seeded load-test user: the token is injected, nothing is typed, and only GET requests are made.
  - The GCP Console is opened in the recorder's own Chrome profile. Your account avatar is masked.
- **Presentation aids:** captions, highlight rings, a cursor, title and end cards, and the "SOURCE" box naming the file each scene comes from.
- **Masked in all captured output:** JWTs, bearer tokens, password/secret values and e-mail addresses (`preflight` prints the gcloud account).

## Before you start

- The Video 01 recorder environment, `.work\venv`: run [record-01-functional-demo.ps1](record-01-functional-demo.ps1) once, or create it as described there.
- Google Chrome. The Console scenes use it, through the recorder's own profile `.work\chrome-gcp` (git-ignored).
- For section B of the race report (the per-space FIFO tests), run the full local suite once, from `backend/`: `./gradlew test integrationTest`. It was run on 2026-12-01: 80 unit and 81 integration tests, 0 failures.

## The session, in order (run from the repository root)

**GCP** marks a step that reads or changes the live environment. **COST** marks the load tests.

```powershell
# 0. State (GCP, read-only)
.\infra\load-test\vm-gcp\vm-load-test.ps1 status                 # VM lt-k6, k6 on it, runs left on it
.\infra\load-test\gcp\run-load-test.ps1 preflight                # revision, CPU/memory, concurrency, min/max, CPU throttling

# 1. Session preparation (GCP; changes load-test data only, as in infra/load-test/vm-gcp/README.md)
.\infra\load-test\vm-gcp\vm-load-test.ps1 start                  # only if the VM is TERMINATED
.\infra\load-test\vm-gcp\vm-load-test.ps1 cleanup                # only if the old session's users are still there (type CLEANUP; min instances -> 1)
.\infra\load-test\gcp\run-load-test.ps1 seed                     # 5,000 load-test users, $100 each, 12-hour tokens
.\infra\load-test\vm-gcp\vm-load-test.ps1 reset -MinInstances 3  # lot 80/80 free, 3 instances ready (no new revision when nothing was reserved)

# 2. Video 02
.\docs\presentation\demo\record-02-concurrency-demo.ps1 before   # GCP read: the board, 80 of 80 free
.\docs\presentation\demo\record-02-concurrency-demo.ps1 race     # GCP COST: the race (~2 min) + collect (~6 min: audit, checks, logs, report)
.\docs\presentation\demo\record-02-concurrency-demo.ps1 after    # GCP read: the board after F5, 80 of 80 reserved
.\docs\presentation\demo\record-02-concurrency-demo.ps1 verify   # GCP read: the audit again, on screen
.\docs\presentation\demo\record-02-concurrency-demo.ps1 evidence # local: result copies into raw\

# 3. Between the two tests (GCP; changes data and creates a revision)
.\infra\load-test\vm-gcp\vm-spike-test.ps1 reset -MinInstances 3 # removes the race's reservations (refunded), clears their Redis cache,
                                                                 # NEW REVISION (same image and settings, env stamp only) to replace the instances

# 4. Video 03 (record-03 reset = the reset of step 3, with its output kept in raw\vm-spike-video03\)
.\docs\presentation\demo\record-03-performance-demo.ps1 login          # once: sign in to Google in the Chrome window, then close it
.\docs\presentation\demo\record-03-performance-demo.ps1 preflight      # GCP read
.\docs\presentation\demo\record-03-performance-demo.ps1 console-before # GCP read: the dashboard, last 20 min, the revision to be tested
.\docs\presentation\demo\record-03-performance-demo.ps1 run-prepared   # GCP COST: vm-spike-test.ps1 run-prepared NAME: 20 s preparation,
                                                                       # 180 s at 1,500/s, then collect (~6 min)
.\docs\presentation\demo\record-03-performance-demo.ps1 console-after  # GCP read: polls the Monitoring API until every recorded panel
                                                                       # has points to the end of the range, then the dashboard
.\docs\presentation\demo\record-03-performance-demo.ps1 verify         # GCP read
.\docs\presentation\demo\record-03-performance-demo.ps1 evidence       # local

# 5. End of the session (GCP)
.\infra\load-test\vm-gcp\vm-load-test.ps1 cleanup                # type CLEANUP: load-test data removed, min instances -> 1
.\infra\load-test\vm-gcp\vm-load-test.ps1 stop                   # the stopped VM costs only its disk
Remove-Item -Recurse .\docs\presentation\demo\.work\chrome-gcp    # forget the recorder's Google session

# 6. Render (local, repeatable, about 3 minutes each)
.\docs\presentation\demo\record-02-concurrency-demo.ps1 render
.\docs\presentation\demo\record-03-performance-demo.ps1 render
```

Notes:
- **Before the reset in step 3, every Video 02 step must be done.** The reset frees the lot, after which the board and the audit can no longer show the race's result. `reset` itself refuses until the race was audited.
- **Why the reset creates a revision.** Each instance keeps a sold-out date in memory (`ReservationStateCache`), and only new instances forget it. This is the existing benchmark procedure, not something added for the videos.
- **Minimum instances.** The spike's guard requires exactly 3 (`vm-spike-test.ps1 run-prepared` checks it). The README's race used 4. These videos use 3 for both, so the scaling setting does not change between the two tests.
- **The race moment simulates 8 PM.** The GCP service runs the `demo` profile, which keeps the booking window open all day. The 20:00 rule itself is shown in Video 01 and proven by `ReservationWindowTest` and `ReservationWindowIT`.

## Estimated cost of one session (estimate, not a quote)

- **Load-test VM:** n2-standard-4 for about 1.5 h, about $0.40.
- **Cloud Run:** 3 minimum instances for about 1.5 h, plus the spike's extra instances and about 300,000 requests: roughly $1. On 1 Dec CPU throttling is on (CPU only while serving requests), which costs less than that estimate.
- **Cloud SQL and Memorystore** run anyway.
- **Total extra:** about **$1–2**.

## Raw evidence and outputs

- `raw/race-1000-video02/` and `raw/vm-spike-video03/`, the raw evidence, kept apart from the MP4s:
  - `*.terminal.jsonl` / `.log` / `.meta.json`: every output line with its timestamp, the command, and the exit code;
  - `*.mp4` / `.png` / `.markers.json`: the live clips, without captions;
  - `*.board.json`: the API's answer for the board;
  - `results/`: copies of the run's own result files (report, audit, k6 log including dropped iterations and warnings, Monitoring CSV, k6 dashboard export).
- The originals stay in `infra/load-test/vm-gcp/results/` and `results/prepared-spike/`.
- `raw/vm-spike-video03/monitoring-ready.json`: the Cloud Monitoring API check made before the Console was recorded (each panel's latest point and the minute it had to reach).
- `.work/render/NAME/`: the render's intermediate segments (scratch).
- `02-concurrency-demo.mp4`, `03-performance-demo.mp4`: 1920×1080, H.264 High, 30 fps, BT.709, no audio.

## Re-render or change the scenes

The scene plans are [tools/video02.py](tools/video02.py) and [tools/video03.py](tools/video03.py), built on [tools/render_kit.py](tools/render_kit.py), which reuses Video 01's screencast and overlay unchanged. Captions, holds and highlights are edited there; `render` then rebuilds the MP4 from the same raw folder without touching GCP. The live captures are [tools/live_capture.py](tools/live_capture.py).

## Limitations

- The terminal is a replay of the captured log, in the same font and colours as the console. It is not a screen recording.
- Cloud Monitoring points are 1-minute aggregates. They are not comparable with k6's per-second numbers, and the video says so.
- The Console's markup is Google's. The revision filter is set through its UI, best effort: the capture prints whether it took effect. Where it did not, the caption names the revision and the time range shown.

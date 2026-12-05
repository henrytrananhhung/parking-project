# Video 04: the Video 03 test on the smaller Cloud SQL

**Video:** [04-sql-downgrade-comparison.mp4](04-sql-downgrade-comparison.mp4) · 1:53 · 1920×1080 · H.264 · silent, on-screen captions.

**What it shows:** Video 03's spike test (1,500 requests/s for 180 s) re-run on 3 Dec 2026 after Cloud SQL was sized down from `db-custom-2-7680` (2 vCPU / 7.5 GB) to `db-custom-1-3840` (1 vCPU / 3.75 GB).

**Same in both runs:**
- the command `vm-spike-test.ps1 run-prepared`;
- the workload: 70% reservations, 20% board reads, 10% deposits, 4,000 VUs;
- the Cloud Run image and settings;
- the n2-standard-4 load generator;
- a fresh seed of 5,000 users.

Run `vm-spike-sqldown-video04`, revision `parking-reservation-00065-bhk`, 12:21:56–12:30:16 UTC.

Every number comes from the two runs' own files. Video 03 is reused only as two labelled excerpts and is unchanged. Detailed metrics: appendix slide A14 of `docs/presentation/cost-optimization/cost-optimization.pptx`.

## Timeline

| Time | Scene | Source |
|---|---|---|
| 0:00 | Title: before / after tiers, dates, same test | both runs' env files |
| 0:05 | **BEFORE** excerpt of Video 03: preflight with `tier=db-custom-2-7680` | `03-performance-demo.mp4` 0:13.0–0:18.6 |
| 0:11 | Cloud SQL read from GCP: `db-custom-1-3840`, 1 vCPU, 3.75 GB, max_connections 300. Then the preflight: Cloud Run unchanged | `raw/vm-spike-sqldown-video04/sql-config.*`, `preflight.*` |
| 0:26 | The run, replayed: preparation, measured window (sent / completed per 10 s), collect | `run-prepared.*` |
| 0:47 | Report: sent, dropped, throughput, p95/p99, technical errors | `results/vm-spike-sqldown-video04.report.txt` |
| 1:04 | Cloud Monitoring (6 panels: requests, instances, CPU, memory, Cloud SQL connections, Cloud SQL CPU) | `console-after.*` (headless re-capture) |
| 1:25 | **BEFORE** excerpt of Video 03: its Cloud SQL panels | `03-performance-demo.mp4` 2:09.3–2:18.3 |
| 1:34 | Database audit: CONSISTENT, demo data unchanged | `verify.*` |
| 1:40 | Comparison card and disclosed differences | both reports, `sql-metrics.json`, `docs/operations/cost-optimization.md` |

A persistent chip on every new scene reads "AFTER · CLOUD SQL db-custom-1-3840 · 1 vCPU / 3.75 GB".

## The facts on screen

| | Before (Video 03, 1 Dec) | After (3 Dec) |
|---|---|---|
| Throughput, 180 s average / steady 10–180 s | 1,491.0/s (99.4%) / 1,500.1/s | 1,498.3/s (99.9%) / 1,500.2/s |
| p99 reserve / board / deposit | 1,385 / 1,257 / 1,383 ms | 909 / 727 / 771 ms |
| p99 after the first 10 s | 21 / 21 / 37 ms | 36 / 33 / 50 ms |
| Dropped (no free VU) | 1,607 | 286 |
| Technical errors | 12 of 268,394 (0.004%) | 6 of 269,715 (0.002%) |
| Cloud SQL CPU / memory / connections (1-minute peaks; connections of the `parking` database only: Video 03's own report shows 62 for all databases) | 21% of 2 vCPU / 3,741 MiB (50%) / 60 | 36% of 1 vCPU / 1,203 MiB (33%) / 80 |
| Database audit | CONSISTENT (0 violations) | CONSISTENT (0 violations) |
| Cloud SQL cost per month (list-price estimate) | $140.44 | $71.42 (−$69.02) |

## Disclosed differences and limits

- **Instances up before the window:** 3 (1 active / 2 idle) in Video 03, 4 (2 active / 2 idle) here. Min 3 in both; after this run's reset Cloud Run reported 4.
- **Reset to test start:** 14 min in Video 03, 8 min here.
- So this run's better opening is **not** evidence that the smaller database is faster. The regression evidence is in `docs/operations/cost-optimization.md` sections 5–6.
- **One run each.** Console values are 1-minute points.
- **Cloud SQL memory** is not on the dashboard; it was read from the Monitoring API (`sql-metrics.json`).
- **The first Console capture** after the run was distorted (headed Chrome window taller than the screen); the same range was re-recorded headless.

## Re-render (local, no GCP)

`.\docs\presentation\demo\record-04-sql-downgrade.ps1 render`. Capture steps and session order: `docs/operations/cost-optimization.md` section 5.1.

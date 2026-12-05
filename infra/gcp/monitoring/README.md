# Cloud Monitoring dashboard: Parking reservation - server side

[parking-dashboard.json](parking-dashboard.json) is one Cloud Monitoring dashboard with the **server-side** numbers of
the load tests: Cloud Run, Cloud SQL, Memorystore Redis and the Cloud Run request logs. It uses only built-in Google
Cloud metrics. Nothing is deployed and no infrastructure is added: it is a page in the Console.

**Open it:** https://console.cloud.google.com/monitoring/dashboards/custom/e0d2af4a-98d4-43a0-9917-30af64ea532c?project=parking-project-demo-2026
(created 2026-11-30; `projects/866340516434/dashboards/e0d2af4a-98d4-43a0-9917-30af64ea532c`).

Each chart that has a counterpart in the report's Cloud Monitoring part (the logs panel has none)
uses the same metric, aligner, reducer, group-by and 1-minute alignment as that part (`Get-MonitoringPoints` in [run-load-test.ps1](../../load-test/gcp/run-load-test.ps1)). If you change a query there,
change the matching chart here.

## What is on it, and what is not

| On the dashboard (server side, GCP metrics) | Not on the dashboard |
|---|---|
| **Cloud Run:** requests/s by response class, HTTP error rate (5xx and 4xx), server latency p95/p99, instances (active + idle), concurrent requests per instance, CPU, memory | **k6 client side:** sent rate, drops, achievement %, client latency p95/p99 per endpoint, failure rate. These are in `NAME.report.txt` sections B and C |
| **Cloud SQL:** CPU, connections, transactions/s | **Database audit:** reserved spaces, double bookings, charges, balances. These are in `NAME.report.txt` section D |
| **Redis:** CPU, memory used, connected clients, rejected connections | |
| **Logs panel:** Cloud Run request logs | |

**Filters** at the top. These are pinned filters: each one applies only to the charts whose data has that label. No
resource ID is written into the file; the drop-downs list the values found in the data.

| Filter | Applies to | Default |
|---|---|---|
| `service_name` | Cloud Run charts (and the request logs, to be confirmed in the Console) | `parking-reservation` |
| `revision_name` | Cloud Run charts (and the request logs, to be confirmed in the Console) | all revisions |
| `database_id` | Cloud SQL charts | all instances (today: `parking-project-demo-2026:parking-db`) |
| `instance_id` | Redis charts | all instances (today: `.../instances/parking-redis`) |

## Commands

Run them from the repository root in PowerShell.

```powershell
$P = 'parking-project-demo-2026'
$F = 'infra/gcp/monitoring/parking-dashboard.json'

# Does it exist already? (one line = yes; then update instead of create)
$D = gcloud monitoring dashboards list --project=$P --filter="displayName='Parking reservation - server side'" --format="value(name)"
$D

# Validate only. gcloud still prints "Created [...]", but nothing is saved (checked: the list stays empty)
gcloud monitoring dashboards create --project=$P --config-from-file=$F --validate-only

# Create (only if $D is empty; running it again makes a second copy)
gcloud monitoring dashboards create --project=$P --config-from-file=$F
```

**Update** after editing the JSON. The file replaces the whole dashboard, so changes made in the Console are lost. To
keep them, first copy the dashboard's JSON from the Console's JSON editor into `parking-dashboard.json`. The API
expects the current etag, so the commands add it to a temporary copy of the file.

```powershell
$etag = gcloud monitoring dashboards describe $D --format="value(etag)"
$json = (Get-Content $F -Raw -Encoding UTF8) -replace '^\{', "{`n  `"etag`": `"$etag`","
[IO.File]::WriteAllText("$env:TEMP\parking-dashboard.update.json", $json)
gcloud monitoring dashboards update $D --config-from-file="$env:TEMP\parking-dashboard.update.json"
```

**Delete** (asks for confirmation):

```powershell
gcloud monitoring dashboards delete $D
```

## View a past load test

1. Open the run's `NAME.env.txt` (`infra/load-test/gcp/results/` or `infra/load-test/vm-gcp/results/`) and note
   `run_started`, `run_ended` and the revision in the `cloud_run=revision=...` line.
2. Time picker → **Custom**: from `run_started` minus 2 minutes to `run_ended` plus 2 minutes. The report queries the
   same range. The Console shows your browser's time zone (UTC+7 here); env.txt is UTC.
3. `revision_name` filter: that revision. Leave it on all revisions to also see the old revision that `reset` replaced.
4. Read the points: a point at 14:53 is the minute 14:52-14:53. Keep the range short (minutes, not days), otherwise the
   chart may use bigger steps than 1 minute.

## How long GCP keeps the data

### Metrics (Cloud Monitoring)

Set by Google per metric type; it cannot be changed for these built-in metrics.

| Metrics | Kept | For the 29 Nov benchmark |
|---|---|---|
| Cloud Run (`run.googleapis.com/...`) | 6 weeks | until about **10 Jan 2027** |
| Memorystore Redis (`redis.googleapis.com/...`) | 6 weeks | until about **10 Jan 2027** |
| Cloud SQL (`cloudsql.googleapis.com/...`) | 24 months: 1-minute points for 6 weeks, then 10-minute points | 1-minute until about 10 Jan 2027, 10-minute until about Nov 2028 |

### Request logs (Cloud Logging)

Set per log bucket. Cloud Run request logs go to the `_Default` bucket. Checked on 2026-11-30 with
`gcloud logging buckets describe _Default --location=global`: **30 days** (the default). For the 29 Nov benchmark that
is until about **29 Dec 2026**. The `_Required` bucket (400 days) holds only audit logs, not request logs.

After these dates, the copies in `docs/presentation/evidence/` are the only record (next section).

## Benchmark evidence kept in the repository

All files of the official benchmark `vm-1500-180s-min3` are in
[docs/presentation/evidence/](https://github.com/henrytrananhhung/parking-project/tree/4586b361847b53f55dc18ebe7f4a5a8594591e9b/docs/presentation/evidence/) (develop branch, commit 4586b36). Its 13 original files are byte-identical copies of
`infra/load-test/vm-gcp/results/` (git-ignored there), and `vm-1500-180s-min3.SHA256SUMS.txt` lists their hashes
(`sha256sum -c vm-1500-180s-min3.SHA256SUMS.txt` from that folder).

| Kind | Files `vm-1500-180s-min3.*` |
|---|---|
| k6 client results | `report.txt`, `diagnostics.txt`, `json` (k6 summary), `k6.log`, `k6api.ndjson` (k6 metrics every 5 s), `timeseries.csv`, `dashboard.html` (k6 web dashboard), `capacity.txt`, `generator.csv` (VM CPU/memory), `env.txt` |
| GCP metrics | `monitoring.txt`, `monitoring.csv` (every 1-minute point the report read), `gcp-dashboard-metrics.json` (raw API answers for every chart of this dashboard, exported 2026-11-30) |
| Database audit | `audit.txt` |

## Verification (2026-11-30)

The dashboard as stored in GCP (read back with `describe`) is identical to `parking-dashboard.json`, apart from default
values the API leaves out. Then every chart's query was run through the Monitoring API with the dashboard's filters,
for the benchmark window (2026-11-29 07:49-07:58 UTC, revision `parking-reservation-00024-7qs`):

- **Charts:** 166 of 166 points the report saved on 29 Nov are identical (16 chart queries plus the 5xx and 4xx error
  rates). Five SQL and Redis charts also have 1-2 extra points at 07:57-07:58. These were not in the report; most
  likely they reached GCP after it was written (those metrics arrive a few minutes late).
- **Filters:** the right service, revision, database and Redis instance return data; a wrong value returns nothing.
  In that window only revision 00024 served, so "all revisions" shows the same data.
- **Legends:** all 11 legend templates use labels that exist in the returned data.
- **Request logs:** the logs panel query with the service and revision finds the benchmark's requests (07:52 UTC,
  `GET /api/wallet 200`).

Expected values:

| Point (UTC / UTC+7) | Req/s | 4xx % | 5xx % | p95 ms | p99 ms | Instances (active+idle) | Concurrency p99 | CPU p99 | Mem p99 | SQL CPU | SQL conn | SQL tx/s | Redis clients |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 07:52 / 14:52 | 52.9 | 0 | 0 | 10 | 88 | 1+2 | 4 | 3% | 45% | 7% | 32 | 81.9 | 89 |
| 07:53 / 14:53 | 1,379.1 | 68.7 | 0 | 72 | 496 | 5+0 | 125 | 63% | 47% | 16% | **42** | **316.8** | 117 |
| 07:54 / 14:54 | 1,500.4 | 70.1 | 0 | 10 | 11 | 3+0 | 46 | 51% | 46% | **22%** | 32 | 161.9 | 89 |
| 07:55 / 14:55 | 1,491.5 | 70.1 | 0 | 10 | 10 | 3+0 | 28 | 42% | 46% | 20% | 32 | 146.9 | 89 |
| 07:56 / 14:56 | 147.9 | 69.8 | 0 | 10 | 10 | 3+0 | 16 | 31% | 46% | 13% | 32 | 29.9 | 89 |

Redis: CPU 0.0058 cores at 07:53, about 0.0025 otherwise; memory 0.60% at 07:53, about 0.53% otherwise; rejected 0.

**Only visible in the Console** (an API check cannot show how the page draws): the legend text, that the
`service_name` / `revision_name` filters reach the logs panel and leave the SQL and Redis charts alone, and that the
Console uses the same whole-minute boundaries. Open the link with the window and revision above and compare with the
table.

**API reads with your own gcloud login:** add the header `x-goog-user-project: parking-project-demo-2026`. Without it,
the quota is charged to the gcloud SDK's shared client project, and on 2026-11-30 that returned
`429 Time series queries per minute` during the check.

## Why some numbers differ from the k6 report

Both are correct. They measure different things.

| You see | k6 report says | Why |
|---|---|---|
| 4xx about **70%** | reliability 100% | Once the 80 spaces are taken, almost every reservation (70% of the workload) gets `409` "already reserved". k6 counts these as expected business answers (report B: 188,919). Real server errors are the **5xx** line: 0. |
| 1,379 / 1,500 / 1,492 req/s per minute | **1,499.4** req/s | k6 counts only answers inside the exact 180-s window. The dashboard uses whole minutes, and the first minutes also contain the 20-s connect phase. |
| p99 496 ms (worst minute), 10-11 ms steady | p99 **1,225 ms** (reservation) | k6 measures the whole request from the VM (network, TLS, connection time included), per endpoint, over all 180 s. The dashboard is Cloud Run's own latency, all endpoints merged, per minute. The dashboard cannot reproduce 1,225 ms. |
| no average | section F "Average" | The report's average is the mean of the 4 one-minute points around the window. The dashboard shows the points only. |

## Cost

Expected extra cost: **$0** (based on Google's pricing page, not on a bill):

- Dashboards are free.
- Google Cloud metrics (Cloud Run, Cloud SQL, Memorystore) are free.
- Reads from Console charts are not charged (Cloud Monitoring pricing since 2 Oct 2025).
- The logs panel only reads logs Cloud Run already writes. Reading is not charged, and no new logs are written.
- API reads (the load-test report, the verification above) cost $0.50 per million time series after the first million
  each month. One report or one verification reads far less than a thousand.

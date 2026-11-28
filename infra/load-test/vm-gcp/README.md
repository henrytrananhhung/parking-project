# GCP load test with k6 on a Compute Engine VM

The sustained test (1,500 requests/s for 180 s against the deployed Cloud Run service) with k6 running on a small VM
in `asia-southeast1`, next to the service, instead of on the laptop (Wi-Fi) or on Cloud Build (only 2 vCPUs allowed
in this project). Same workload, thresholds, reports, database audit and Cloud Run autoscaling figures as
[`../gcp`](../gcp): this folder reuses those files unchanged and only replaces where k6 runs.

## Why

Evidence from `../gcp/results/` (runs v2-v7, min 4 instances, 2,000 VUs):

| Problem | Cause (measured) | What fixes it |
|---|---|---|
| Dropped iterations (293-6,732 per run) | All of them in the first 5-10 s of the window, none in steady state. Cloud Run itself was slow at the opening (server p95 0.67-1.16 s, p99 2.6 s, concurrency at the 200 limit) and 2,000 VUs only cover 1.33 s of latency at 1,500/s (Little's law) | Not the location of k6. More VUs (`-Vus 4000`) show whether the drops become latency (backend) or disappear (VU pool) |
| Requests without an answer, p99 failures (v7: 1,269 timeouts) | The laptop's Wi-Fi: 11% TCP retransmissions while Cloud Run answered in 10-24 ms | k6 inside GCP (this folder) |
| Cloud Build could not do 1,500/s | The default pool allows only e2-standard-2 in this project (larger types refused, not adjustable); k6 used 98% of it at 500/s | A VM sized for the job |

The VM removes the network and machine-size problems. The opening slowness is the application's own behaviour; the
capacity assessment (below) separates it from load-generator limits.

## How it works

```
Laptop (PowerShell)                                   VM lt-k6 (asia-southeast1-c, parking-vpc / parking-run-subnet)
  vm-load-test.ps1 run NAME                             Container-Optimized OS, no service account, SSH only via IAP
    1. checks (lot 80/80 free, no other k6)              ~/lt/NAME/  (mode 700, deleted after the download)
    2. env.txt with the Cloud Run settings     scp       gcp/sustained-load.js, shared/sustained-load-workload.js,
    3. upload k6 scripts + users.json  ----IAP SSH---->  run-k6.sh (from ../gcp/cloud-build, unchanged), users.json
    4. start k6 detached               ----IAP SSH---->  docker run -d grafana/k6:2.4.0 sh run-k6.sh
    5. follow progress (reconnects)    <---IAP SSH-----    k6 --HTTPS, Google network--> Cloud Run --> Cloud SQL, Redis
    6. collect: download results       <---IAP SSH-----    users.json deleted when k6 exits
    7. audit (bastion tunnel), Cloud Monitoring, report, capacity assessment: on the laptop, as in ../gcp
```

k6 runs in a container detached from the SSH session: a lost Wi-Fi connection, Ctrl+C or a closed laptop does not
stop the test. `attach` reconnects; `collect` fetches the results whenever the laptop is back.

## Files

| File | Purpose |
|---|---|
| [vm-load-test.ps1](vm-load-test.ps1) | Everything from the laptop: VM create/start/stop/delete/status/resize, reset, run, attach, collect, abort, report, cleanup |
| [vm-helper.sh](vm-helper.sh) | Runs on the VM; sent with every SSH call (nothing installed). One k6 run at a time: the container name `lt-k6` is the lock |
| `results/` | Results of VM runs (git-ignored), same files as `../gcp/results/` plus `NAME.capacity.txt` |
| `.session/` | Git-ignored: active run, last k6 end time, short-lived staging copies of the tokens |

Reused without changes: `../gcp/run-load-test.ps1` (its functions are loaded read-only for the lot check, service
info, audit, Cloud Monitoring and report; its `seed`, `reset` and `cleanup` actions run as they are),
`../gcp/observe.ps1`, `../gcp/sustained-load.js`, `../shared/sustained-load-workload.js`,
`../gcp/cloud-build/run-k6.sh`. The test users and tokens are the gcp session's (`../gcp/.session/users.json`).

## Prerequisites (once)

1. Everything `../gcp` needs ([README](../README.md#prerequisites-once), items 1, 3, 4): the deployed service, psql, the bastion SSH.
2. Your account: Compute Instance Admin (`roles/compute.instanceAdmin.v1`), IAP-secured Tunnel User
   (`roles/iap.tunnelResourceAccessor`) and OS Admin Login (`roles/compute.osAdminLogin`, for `sudo docker` on the VM).
   A project Owner has all three.
3. Nothing new in the network: the VM uses the existing `parking-vpc` / `parking-run-subnet` and the existing firewall
   rule `parking-allow-iap-ssh` (tcp:22 from `35.235.240.0/20`). `create` checks the rule and copies its target tags,
   if any. The VM gets an ephemeral external IP for **outbound** traffic only (Docker Hub, `*.run.app`); the VPC has no
   rule that lets anything in except IAP SSH.

## Commands (run from the repository root)

```powershell
# --- Once: create the VM (n2-standard-4: 4 vCPUs, 16 GB), accept its SSH host key, prepare it
.\infra\load-test\vm-gcp\vm-load-test.ps1 create
gcloud compute ssh lt-k6 --zone=asia-southeast1-c --tunnel-through-iap --project=parking-project-demo-2026 --command="echo ok"
.\infra\load-test\vm-gcp\vm-load-test.ps1 start          # sudo check, network tuning, pulls grafana/k6:2.4.0
.\infra\load-test\vm-gcp\vm-load-test.ps1 status

# --- Each session: start the VM, test users (12 h tokens), minimum instances as in the earlier runs
.\infra\load-test\vm-gcp\vm-load-test.ps1 start
.\infra\load-test\gcp\run-load-test.ps1 preflight
.\infra\load-test\gcp\run-load-test.ps1 seed             # skip if the gcp session's tokens are still valid

# --- VM capacity verification, step by step (each benchmark = reset + run; run collects at the end)
.\infra\load-test\vm-gcp\vm-load-test.ps1 reset -MinInstances 4
.\infra\load-test\vm-gcp\vm-load-test.ps1 run vm-500-30s -Rate 500 -Duration 30s
.\infra\load-test\vm-gcp\vm-load-test.ps1 reset
.\infra\load-test\vm-gcp\vm-load-test.ps1 run vm-1000-30s -Rate 1000 -Duration 30s
.\infra\load-test\vm-gcp\vm-load-test.ps1 reset
.\infra\load-test\vm-gcp\vm-load-test.ps1 run vm-1500-180s                      # 1,500/s for 180 s, 2,000 VUs
# Only if vm-1500-180s.capacity.txt shows "VUs: INSUFFICIENT" with the load generator below 70%:
.\infra\load-test\vm-gcp\vm-load-test.ps1 reset
.\infra\load-test\vm-gcp\vm-load-test.ps1 run vm-1500-180s-vu4000 -Vus 4000

# --- End of session
.\infra\load-test\vm-gcp\vm-load-test.ps1 cleanup        # VM files, then the gcp cleanup (all load-test data, minimum 1)
.\infra\load-test\vm-gcp\vm-load-test.ps1 stop           # stopped: only the disk is billed
# End of the project:
.\infra\load-test\vm-gcp\vm-load-test.ps1 delete
```

During a VM session use `vm-load-test.ps1 reset` and `cleanup`, not the gcp ones directly: they first make sure that
no k6 runs on the VM, that its last requests are done (60 s), and that the last run was audited.

| Command | What it does |
|---|---|
| `create [-MachineType n2-standard-4\|n2-standard-8]` | Checks the IAP firewall rule, creates the VM (Container-Optimized OS, 20 GB pd-balanced, OS Login, Shielded VM, no service account, labels `purpose=load-test`) |
| `start` / `stop` / `delete [-Force]` | Start + prepare (retries while the VM boots); stop (refuses while k6 runs); delete with its disk (asks to type `DELETE`) |
| `resize -MachineType n2-standard-8` | Changes the machine type of the stopped VM (then `start`) |
| `status` | VM state, machine, k6 on the VM (running / finished / none), run folders left there, this machine's active run, cost note |
| `reset [-MinInstances N]` | Guards above, then `../gcp/run-load-test.ps1 reset` unchanged |
| `run NAME [-Rate 1500] [-Duration 180s] [-Vus 2000] [-ConnectSeconds 20] [-OpenSeconds 10]` | Refuses unless the lot is 80/80 free, the VM is idle and no other load test runs (local k6, load-test Cloud Build). Writes `NAME.env.txt`, uploads, starts k6 detached (`PRE_VUS = MAX_VUS = -Vus`), follows it, then `collect` |
| `attach [NAME]` | Follows a running k6 again (default: the active run); then `collect` |
| `collect [NAME]` | Downloads the results, deletes the run folder and container on the VM, then audit, Cloud Monitoring wait (4 min after the run), monitoring, report, capacity assessment. Safe to repeat after a failure |
| `abort [NAME] [-Force]` | Stops k6 on the VM and deletes its folder and tokens (asks to type `ABORT`) |
| `report NAME`, `monitor NAME`, `verify [NAME]` | As in ../gcp, on `vm-gcp/results/` |
| `cleanup [-Force]` | Guards, VM run folders, local staging, then `../gcp/run-load-test.ps1 cleanup` |

## Monitoring a run

- The console shows the connect phase and, every 10 s, requests/s sent and completed (run-k6.sh's progress; its first
  line says "k6 on Cloud Build" because the script is reused unchanged).
- Wi-Fi drops: `run`/`attach` retries every 15 s for about 5 minutes. After that, or after Ctrl+C or a closed window:
  `.\infra\load-test\vm-gcp\vm-load-test.ps1 status`, then `attach` (or `collect` once k6 has finished).
- Nothing is lost while the laptop is away: results stay on the VM until `collect` downloads them.
- k6's live dashboard is also exported: `results/NAME.dashboard.html`.

## Results and how to read them

Same files as `../gcp/results/` (`env.txt`, `json`, `k6.log`, `generator.csv`, `k6api.ndjson`, `dashboard.html`,
`audit.txt`, `monitoring.txt/.csv`, `timeseries.csv`, `report.txt`, `diagnostics.txt`), with the generator labelled
"Compute Engine VM lt-k6 (machine, zone)". New: **`NAME.capacity.txt`**, the VM capacity assessment:

- **A. Load generator**: k6 CPU (% of the VM's vCPUs), machine CPU and memory (5-s samples, connect phase to drain)
  against the **70% headroom target**; network in/out and TCP retransmissions over the window, against the documented
  egress limit (2 Gbps per vCPU, 7 Gbps to addresses outside the VPC).
- **B. k6**: iteration duration (one request per iteration), peak active VUs per stage against the pool, dropped
  iterations, requests without an answer, and Little's law for the opening.
- **C. Cloud Run**: server-side p95/p99 of the opening minute and of the steady minutes, concurrency p99, 503/429.
- **D. Classification** and **E. Recommendation**:

| Finding | Evidence | Meaning |
|---|---|---|
| Load generator bottleneck | k6 or machine CPU, or memory, at or above 70% | Upgrade: `stop`, `resize -MachineType n2-standard-8`, `start`, rerun the same test. The only case where an upgrade is recommended |
| Network issue | TCP retransmissions >= 1%, requests without an answer, connection failures | Not expected inside GCP: rerun before drawing conclusions |
| Insufficient VUs | Drops where active VUs reached the pool | With slow server latency in the same minute: the backend kept the VUs waiting. Rerun with `-Vus 4000`: drops gone and latency within thresholds = VU pool; latency/429/503 instead = backend |
| Backend | Server p95 > 1 s or p99 > 2 s, concurrency at the limit, 503/429 | An application finding, not a load-generator one |

Acceptance for a VM run: the generator stays below 70% CPU and memory, retransmissions below 1%, every window request
answered. The application's pass criteria are unchanged (`shared/sustained-load-workload.js`: started >= 99%,
dropped <= 0.1%, failed < 1%, no unexpected failure, p95 < 1 s and p99 < 2 s per endpoint; audit consistent,
80/80 reserved). No threshold is relaxed for VM runs.

## Security

- **Tokens**: `users.json` is copied to a staging folder under `.session/` (git-ignored) only for the upload, then
  deleted. On the VM it lives in `~/lt/NAME` (mode 700, file 600), is deleted as soon as k6 exits, and the folder is
  deleted after the download (`abort`, `cleanup` and `delete` remove leftovers). Tokens never appear on command lines,
  in logs or in env.txt.
- **VM**: no service account (no Google API access from the VM), OS Login, Shielded VM, no inbound rule except IAP SSH.
- **One load test at a time**: the `lt-k6` container name on the VM, the active run on this machine, and checks for a
  local k6 and a load-test Cloud Build.

## Troubleshooting

- **"Cannot reach lt-k6 over IAP SSH" / host key prompt**: run the one-time interactive SSH above. `sudo` refused:
  your account needs `roles/compute.osAdminLogin`.
- **`create` fails on `constraints/compute.vmExternalIpAccess`** (an organization policy forbids external IPs): the VM
  then needs Cloud NAT on `parking-vpc` for outbound traffic. Not set up by this folder; ask before adding it (it adds
  a router and NAT, billed hourly).
- **`create` fails on quota** (`N2_CPUS`): request 8 N2 vCPUs in asia-southeast1, or use another zone of the region with `-Zone`.
- **"cannot pull grafana/k6:2.4.0"**: the VM has no outbound internet (see the external-IP point above).
- **`collect` stops after the download** (e.g. `gcloud auth login` expired before the audit): sign in, then
  `.\infra\load-test\vm-gcp\vm-load-test.ps1 collect NAME`. Do not `reset` before that: the reset deletes the
  reservations the audit checks (`reset` refuses until the run is audited; `-Force` overrides).
- **"k6 did not complete"**: `status` shows the container and the folder kept on the VM; `abort` deletes them.

## Cost (estimates, asia-southeast1 list prices; confirm in the Google Cloud pricing calculator)

| Item | Cost |
|---|---|
| n2-standard-4, on-demand (default) | about $0.24 per hour while running |
| n2-standard-8 (only if measured necessary) | about $0.48 per hour |
| Ephemeral external IPv4 while running | about $0.005 per hour |
| 20 GB pd-balanced boot disk | about $2-3 per month while the VM exists (also when stopped) |
| Traffic VM -> Cloud Run | about 0.3 GB per 180-s run: cents at most |
| **A 2-hour session** | **about $0.50 for the load generator**; Cloud Run, Cloud SQL and Redis cost what they cost with any generator |

Stop the VM after each session; delete it when the project's load testing is done. Spot VMs are not used: they can
be stopped at any moment, which a demo cannot afford.

## Offline verification (2026-11-28, no GCP)

Run against a scratch copy of `infra/load-test` with a fake `gcloud` (real Cloud SDK removed from PATH), Git Bash
standing in for the VM, the real Docker image `grafana/k6:2.4.0` with the unchanged `run-k6.sh`, and a local HTTPS
mock of the API:

- Helper: status, warm, prepare, start, logs, finish, abort, clean; bad names refused; second run refused while one
  runs (prepare and the Docker name lock); incomplete upload deleted; `users.json` gone after k6 exits.
- Full `run` (50/s, 15 s): upload, detached start, live progress, download, VM folder and container deleted, env.txt
  completed (k6 version, exit code, window); the audit step failed as expected offline (no bastion) with the recovery hint.
- Lost connection mid-stream plus two failed reconnects: resumed. Laptop process killed mid-run: k6 kept running;
  `attach` from a new window followed it to the end and collected.
- Guards: active run, load-test Cloud Build, k6 from another session on the VM, `reset`/`stop` while k6 runs,
  60-s quiet wait, `reset`/`cleanup` handing over to the unchanged gcp scripts.
- VM commands: create (arguments checked), stop, resize (refused while running), start, status, delete.
- Report and capacity assessment on real results (`gcp-1500-180s-min4-v3`, `-v7`): window figures match the existing
  diagnostics; classification as in the table above (drops: VUs exhausted while the backend was slow at the opening;
  v7 network issues; laptop memory at 92%).

Not verified yet (needs the real VM): IAP SSH and scp through gcloud on Windows, Docker and sudo on Container-Optimized
OS, and the VM's real capacity: that is what the 500 -> 1,000 -> 1,500 steps measure.

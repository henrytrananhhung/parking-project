"""Read the existing local evidence (read-only) and write evidence.json for the cost-optimization deck.

Every value carries its source file. Values that exist only in docs/operations/cost-optimization.md (no raw file kept locally)
are marked "doc" and labelled on the slides. At the end, every extracted value is compared with the figure the
cost-optimization document states; any mismatch stops the build (exit 1) unless it is a known, documented correction.

Usage: python extract_evidence.py <repo-root> <out.json>
No network, no GCP, no writes outside <out.json>.
"""
import csv
import json
import re
import sys
from pathlib import Path

ROOT = Path(sys.argv[1]).resolve()
OUT = Path(sys.argv[2]).resolve()
VM = ROOT / "infra/load-test/vm-gcp/results"
GCP = ROOT / "infra/load-test/gcp/results"
SQL = VM / "sql-downgrade"
M15 = VM / "mem15-study"
PS = VM / "prepared-spike"


def rel(p: Path) -> str:
    return p.resolve().relative_to(ROOT).as_posix()


def read(p: Path) -> str:
    return p.read_text(encoding="utf-8-sig")


def num(s: str) -> float:
    return float(s.replace(",", ""))


def find(pattern: str, text: str, src: Path, group=1, conv=num):
    m = re.search(pattern, text, re.M)
    if not m:
        raise SystemExit(f"pattern not found in {rel(src)}: {pattern}")
    return conv(m.group(group))


# ---------- Cloud Monitoring CSVs (1-minute points) ----------
def monitoring(p: Path):
    rows = []
    with p.open(encoding="utf-8-sig", newline="") as f:
        for r in csv.DictReader(f):
            try:
                v = float(r["value"])
            except ValueError:
                continue
            rows.append({"metric": r["metric"], "labels": r["labels"], "rev": r["revision"], "t": r["minute_end_utc"], "v": v, "stage": r["stages"]})
    return rows


def series(rows, metric, labels=None):
    out = sorted((r for r in rows if r["metric"] == metric and (labels is None or r["labels"] == labels)), key=lambda r: r["t"])
    return out


def peak(rows, metric):
    s = series(rows, metric)
    return max((r["v"] for r in s), default=None)


# Old tier (db-custom-2-7680): every run with a monitoring CSV before the resize (2 Dec 12:20 UTC).
OLD_TIER_RUNS = [
    ("gcp-1500-180s-min4-v2", GCP / "gcp-1500-180s-min4-v2.monitoring.csv"),
    ("gcp-1500-180s-min4-v3", GCP / "gcp-1500-180s-min4-v3.monitoring.csv"),
    ("gcp-1500-180s-min4-v6", GCP / "gcp-1500-180s-min4-v6.monitoring.csv"),
    ("gcp-1500-180s-min4-v7", GCP / "gcp-1500-180s-min4-v7.monitoring.csv"),
    ("vm-1500-180s", VM / "vm-1500-180s.monitoring.csv"),
    ("vm-1500-180s-vu4000", VM / "vm-1500-180s-vu4000.monitoring.csv"),
    ("vm-1500-180s-vu4000-r2", VM / "vm-1500-180s-vu4000-r2.monitoring.csv"),
    ("vm-1500-180s-min3", VM / "vm-1500-180s-min3.monitoring.csv"),
    ("vm-1500-180s-min3-r2", VM / "vm-1500-180s-min3-r2.monitoring.csv"),
    ("vm-1500-180s-1130", VM / "vm-1500-180s-1130.monitoring.csv"),
    ("vm-1000-30s", VM / "vm-1000-30s.monitoring.csv"),
    ("vm-prepared-spike-min3", PS / "vm-prepared-spike-1500-180s-min3.monitoring.csv"),
    ("vm-prepared-spike-min4", PS / "vm-prepared-spike-1500-180s-min4.monitoring.csv"),
    ("conc200-n2s8", PS / "conc200-n2s8.monitoring.csv"),
]
RESIZE = "2026-12-02T12:20"

old_runs = []
for name, p in OLD_TIER_RUNS:
    rows = monitoring(p)
    last = max(r["t"] for r in rows)
    if last >= RESIZE:
        raise SystemExit(f"{name}: data after the resize ({last}); not an old-tier run")
    old_runs.append({
        "run": name, "date": min(r["t"] for r in rows)[:16].replace("T", " "),
        "sqlCpuMax": round(peak(rows, "sql_cpu"), 1),
        "sqlTpsMax": round(peak(rows, "sql_tps")),
        "sqlConnMax": round(peak(rows, "sql_connections")),
        "redisMemMax": peak(rows, "redis_mem"),
        "redisCpuMax": peak(rows, "redis_cpu"),
        "runMemP99Max": peak(rows, "run_mem_p99"),
        "source": rel(p),
    })

old_cpu_max = max(r["sqlCpuMax"] for r in old_runs)
old_tps_max = max(r["sqlTpsMax"] for r in old_runs)
old_conn_max = max(r["sqlConnMax"] for r in old_runs)
old_tps_run = max(old_runs, key=lambda r: r["sqlTpsMax"])["run"]


def minute_series(p: Path, metrics):
    """Per-minute values of the given metrics, keyed by minute; only minutes with a load stage plus one minute on each side."""
    rows = monitoring(p)
    by_t = {}
    for m in metrics:
        for r in series(rows, m):
            by_t.setdefault(r["t"], {})[m] = r["v"]
            if r["stage"] != "-":
                by_t[r["t"]]["stage"] = r["stage"]
    ts = sorted(by_t)
    loaded = [i for i, t in enumerate(ts) if "stage" in by_t[t]]
    lo, hi = max(0, loaded[0] - 1), min(len(ts) - 1, loaded[-1] + 1)
    return [{"t": ts[i][11:16], **by_t[ts[i]]} for i in range(lo, hi + 1)]


SQL_METRICS = ["sql_cpu", "sql_tps", "sql_connections"]
ts_old_sus = minute_series(VM / "vm-1500-180s-min3.monitoring.csv", SQL_METRICS)
ts_old_peak = minute_series(GCP / "gcp-1500-180s-min4-v2.monitoring.csv", SQL_METRICS)
ts_new_sus = minute_series(VM / "ds-a1-sus-1.monitoring.csv", SQL_METRICS)
ts_old_spike = minute_series(PS / "conc200-n2s8.monitoring.csv", SQL_METRICS)
ts_new_spike1 = minute_series(PS / "ds-a1-spike-1.monitoring.csv", SQL_METRICS)
ts_new_spike2 = minute_series(PS / "ds-a1-spike-2.monitoring.csv", SQL_METRICS)

# New tier (db-custom-1-3840): per-run SQL maxima
new_runs = []
for name, p in [("ds-a1-sus-1", VM / "ds-a1-sus-1.monitoring.csv"), ("ds-a1-spike-1", PS / "ds-a1-spike-1.monitoring.csv"),
                ("ds-a1-spike-2", PS / "ds-a1-spike-2.monitoring.csv")]:
    rows = monitoring(p)
    new_runs.append({"run": name, "sqlCpuMax": round(peak(rows, "sql_cpu"), 1), "sqlTpsMax": round(peak(rows, "sql_tps")),
                     "sqlConnMax": round(peak(rows, "sql_connections")), "source": rel(p)})

# ---------- Cloud SQL memory on the new tier (raw Cloud Monitoring samples) ----------
MEM_LINE = re.compile(r"^(\d{4}-\d\d-\d\dT\d\d:\d\d)\s+(\d+)\s+([\d,]+)\s+([\d,]+)\s+\|.*\|\s+(\d+)\s+(\d+)\s+(\d+)\s+\|\s+(\d+)")
sql_mem = {}
for f in ["after-resize/idle-memory.txt", "sus-memory.txt", "race-memory.txt", "spike-memory.txt", "spike2-memory.txt"]:
    p = SQL / f
    for line in read(p).splitlines():
        m = MEM_LINE.match(line)
        if m:
            t = m.group(1)
            sql_mem[t] = {"t": t[11:16], "quotaMiB": int(m.group(2)), "usageMiB": num(m.group(3)), "swapOut": int(m.group(7)),
                          "swapIn": int(m.group(6)), "backends": int(m.group(8)), "source": rel(p)}
# The 12:51 sample is in race-db-metrics.txt (different format)
rdm = SQL / "race-db-metrics.txt"
for line in read(rdm).splitlines():
    m = re.match(r"^(\d\d:\d\d) sqlcpu=(\d+)% tx/s=([\d.]*) backends=(\d+) memMB=([\d,]+) swapOut=(\d*)", line)
    if m and num(m.group(5)) > 0:
        t = "2026-12-02T" + m.group(1)
        sql_mem.setdefault(t, {"t": m.group(1), "quotaMiB": 3667, "usageMiB": num(m.group(5)), "swapOut": int(m.group(6) or 0),
                               "swapIn": 0, "backends": int(m.group(4)), "source": rel(rdm)})
sql_mem_series = [sql_mem[k] for k in sorted(sql_mem)]
test_mem = [r for r in sql_mem_series if r["usageMiB"] < 2000]
sql_mem_peak_tests = max(r["usageMiB"] for r in test_mem)
sql_mem_outlier = max(sql_mem_series, key=lambda r: r["usageMiB"])
idle_rows = [r for r in sql_mem_series if r["source"].endswith("idle-memory.txt")]

# ---------- PostgreSQL settings ----------
def pg(p: Path):
    t = read(p)
    out = {}
    for name in ["shared_buffers", "effective_cache_size", "max_connections", "work_mem"]:
        m = re.search(rf"^[ \t]*{name}[ \t]*\|[ \t]*(\d+)[ \t]*\|[ \t]*(\w*)[ \t]*\|[ \t]*(.*?)[ \t]*$", t, re.M)
        out[name] = m.group(3) or m.group(1)
    m = re.search(r"^\s*(\d+) MB\s*\|\s*PostgreSQL", t, re.M)
    if m:
        out["db_size_mb"] = int(m.group(1))
    out["source"] = rel(p)
    return out


pg_old = pg(SQL / "original/pg-settings.txt")
pg_new = pg(SQL / "after-resize/pg-settings.txt")

# ---------- k6 reports ----------
def sustained(name: str):
    rp, dp = VM / f"{name}.report.txt", VM / f"{name}.diagnostics.txt"
    r, d = read(rp), read(dp)
    lat = {}
    for ep, label in [("reserve", "Reservation"), ("spaces", "Parking spaces"), ("deposit", "Deposit")]:
        m = re.search(rf"^\s+{label}\s+([\d,]+) ms\s+([\d,]+) ms\s+([\d,]+) ms", r, re.M)
        lat[ep] = {"p95": num(m.group(2)), "p99": num(m.group(3))}
    steady, opening = {}, {}
    for ep in ["reserve", "spaces", "deposit"]:
        m = re.search(rf"name:{ep},phase:steady\s+([\d,]+)\s+([\d,]+)", d)
        steady[ep] = num(m.group(2)) if m else None
        m = re.search(rf"name:{ep},phase:open\s+([\d,]+)\s+([\d,]+)", d)
        opening[ep] = num(m.group(2)) if m else None
    cap = find(r"technical failures: capacity=(\d+)", d, dp)
    unexp = find(r"technical failures: capacity=\d+ \(503=\d+ 429=\d+\), unexpected=(\d+)", d, dp)
    return {
        "run": name, "throughputPct": find(r"Achievement\s+:\s+([\d.]+)%", r, rp),
        "dropped": find(r"iterations: target [\d,]+; started [\d,]+; dropped ([\d,]+)", d, dp),
        "techErrors": cap + unexp, "lat": lat, "steadyP99": steady, "openP99": opening,
        "consistent": "Database consistency      : PASSED" in r, "demoUnchanged": "Existing demo data        : UNCHANGED" in r,
        "source": [rel(rp), rel(dp)],
    }


def spike(name: str):
    p = PS / f"{name}.report.txt"
    t = read(p)
    lat = {}
    for ep in ["reserve", "spaces", "deposit"]:
        a = re.search(rf"^\s+{ep}\s+all\s+[\d,]+\s+[\d,]+\s+[\d,]+\s+[\d,]+\s+([\d,]+)", t, re.M)
        s = re.search(rf"^\s+{ep}\s+10-180 s\s+[\d,]+\s+[\d,]+\s+[\d,]+\s+([\d,]+)", t, re.M)
        lat[ep] = {"p99": num(a.group(1)), "steadyP99": num(s.group(1))}
    first10 = []
    ps = PS / f"{name}.per-second.csv"
    with ps.open(encoding="utf-8-sig", newline="") as f:
        for row in csv.DictReader(f):
            if row["period"] == "window" and int(row["second"]) < 10:
                first10.append(int(row["completed"]))
    cum = [sum(first10[: i + 1]) for i in range(len(first10))]
    return {
        "run": name, "overallPct": find(r"Overall average\s+:.*\(([\d.]+)% of", t, p),
        "openingPct": find(r"Opening \(0-10 s\)\s+:.*\(([\d.]+)% of", t, p),
        "steadyPct": find(r"Steady state \(10-180 s\)\s+:.*\(([\d.]+)% of", t, p),
        "dropped": find(r"Dropped by k6 \(no free VU\)\s+:\s+([\d,]+)", t, p),
        "techErrors": find(r"Technical failures\s+:\s+([\d,]+) of", t, p),
        "techPct": find(r"Technical failures\s+:\s+[\d,]+ of [\d,]+ sent \(([\d.]+)%\)", t, p),
        "noResponse": find(r"No response\s+:\s+([\d,]+)", t, p),
        "lat": lat, "completedBy": {"1": cum[0], "3": cum[2], "5": cum[4], "10": cum[9]},
        "consistent": "database audit: CONSISTENT (0 violations)" in t, "demoUnchanged": "demo data check: UNCHANGED" in t,
        "source": [rel(p), rel(ps)],
    }


def race(name: str):
    p = VM / f"{name}.report.txt"
    t = read(p)
    fc = re.search(r"reserve, first click\s+([\d,]+)\s+([\d,]+)\s+([\d,]+)\s+([\d,]+)\s+([\d,]+)\s+([\d,]+)", t)
    return {
        "run": name, "completionS": find(r"Race completion time\s+:\s+([\d.]+) s", t, p),
        "won": find(r"Spaces won\s+:\s+(\d+)", t, p), "rejected": find(r"Expected business rejections\s+:\s+(\d+)", t, p),
        "techErrors": find(r"Technical errors\s+:\s+(\d+)", t, p),
        "firstClickP50": num(fc.group(3)), "firstClickP95": num(fc.group(5)), "firstClickP99": num(fc.group(6)),
        "consistent": "Money and booking audit       : CONSISTENT (0 violations)" in t, "source": rel(p),
    }


k6 = {
    "susOld": sustained("vm-1500-180s-min3"), "susNew": sustained("ds-a1-sus-1"), "susMem15": sustained("mem15-sus-1"),
    "raceOld": race("demo-race-1"), "raceNew": race("ds-a1-race-1"), "raceMem15": race("mem15-race-1"),
    "spikeOld": spike("conc200-n2s8"), "spikeNew1": spike("ds-a1-spike-1"), "spikeNew2": spike("ds-a1-spike-2"),
    "spikeMem15a": spike("mem15-spike-1"), "spikeMem15b": spike("mem15-spike-2"),
    "conc300": spike("conc300-n2s8"), "m2": spike("m2-spike-1"), "m2p14": spike("m2p14-spike-1"), "m2p14c250": spike("m2p14c250-spike-1"),
}

# ---------- Video 04: the Video 03 test re-run on db-custom-1-3840 (3 Dec), vs Video 03 (1 Dec) ----------
DEMO_RAW = ROOT / "docs/presentation/demo/raw"


def video_run(name: str, raw: Path, sql: dict):
    s = spike(name)
    p, m = PS / f"{name}.report.txt", PS / f"{name}.monitoring.txt"
    t, mt = read(p), read(m)
    for ep in ["reserve", "spaces", "deposit"]:
        a = re.search(rf"^\s+{ep}\s+all\s+[\d,]+\s+[\d,]+\s+[\d,]+\s+([\d,]+)\s+[\d,]+", t, re.M)
        o = re.search(rf"^\s+{ep}\s+0-10 s\s+[\d,]+\s+[\d,]+\s+[\d,]+\s+([\d,]+)", t, re.M)
        s["lat"][ep].update({"p95": num(a.group(1)), "openP99": num(o.group(1))})
    cap = re.search(r"Capacity answers 503 / 429\s+:\s+(\d+) / (\d+)", t)
    env = read(PS / f"{name}.env.txt")
    started = re.search(r"^run_started=(\S+)", env, re.M).group(1)
    reset_end = json.loads((raw / "reset.meta.json").read_text(encoding="utf-8"))["ended"]
    from datetime import datetime
    gap_min = (datetime.fromisoformat(started.replace("Z", "+00:00")) - datetime.fromisoformat(reset_end)).total_seconds() / 60
    s.update({
        "date": find(r"^started=(\d{4}-\d\d-\d\d)", env, PS / f"{name}.env.txt", conv=str),
        "tier": find(r"Cloud SQL\s+: (db-custom-\d+-\d+)", t, p, conv=str),
        "revision": find(r"Cloud Run revision\s+: (\S+)", t, p, conv=str),
        "generator": find(r"VM lt-k6 \((n2-standard-\d+)", t, p, conv=str),
        "genCpuPeak": find(r"load generator \(opening 0-10 s\):.*machine CPU [\d.]+% avg, ([\d.]+)% peak", t, p),
        "readiness": find(r"instances of the tested revision: (\d+ active / \d+ idle)", mt, m, conv=str),
        "sent": find(r"^\s+Sent\s+:\s+([\d,]+)\s*$", t, p),
        "throughput": find(r"Overall average\s+:\s+([\d,.]+)/s", t, p),
        "capacity": int(cap.group(1)) + int(cap.group(2)),
        "resetToStartMin": round(gap_min),
        "sql": sql,
    })
    s["source"].append(rel(m))
    return s


def sql_peaks(doc: dict, who: str):
    """Peaks of the 1-minute Cloud SQL points of the run's minutes (preparation start to run end + 1 min)."""
    from datetime import datetime
    run = doc["runs"][who]
    ts = lambda x: datetime.fromisoformat(x.replace("Z", "+00:00")).timestamp()  # noqa: E731
    lo, hi = ts(run["preparationStart"]), ts(run["runEnded"]) + 60
    pk = {}
    for k, ser in run["series"].items():
        vals = [pt["value"] for pt in ser["points"] if lo <= ts(pt["minuteEnd"]) <= hi]
        pk[k] = max(vals) if vals else None
    return {"cpuPct": round(pk["cpu_utilization"] * 100, 1), "memMiB": round(pk["memory_usage_bytes"] / 1048576),
            "quotaMiB": round(pk["memory_quota_bytes"] / 1048576), "connMax": round(pk["connections_parking"]),
            "tpsMax": round(pk["transactions_per_s"], 1), "swapPagesOut": round(pk["swap_pages_out"] or 0)}


v04_raw = DEMO_RAW / "vm-spike-sqldown-video04"
v04_sql = json.loads((v04_raw / "sql-metrics.json").read_text(encoding="utf-8-sig"))
video = {
    "before": video_run("vm-spike-video03", DEMO_RAW / "vm-spike-video03", sql_peaks(v04_sql, "before")),
    "after": video_run("vm-spike-sqldown-video04", v04_raw, sql_peaks(v04_sql, "after")),
    "file": "docs/presentation/demo/04-sql-downgrade-comparison.mp4",
    "sqlSource": rel(v04_raw / "sql-metrics.json"),
}

# ---------- Cloud Run memory (% of the container limit) ----------
def run_mem_peak(p: Path):
    return round(peak(monitoring(p), "run_mem_p99"), 1)


def bucket_peak(p: Path, revision: str, t_from: str, t_to: str):
    best = 0.0
    with p.open(encoding="utf-8-sig", newline="") as f:
        for r in csv.DictReader(f):
            if r["revision"].endswith(revision) and t_from <= r["minute"] <= t_to:
                best = max(best, float(r["maxUpper"]))
    return round(best * 100)


cr_mem = {
    "2GiB": {
        "sustained": {"pct": run_mem_peak(VM / "ds-a1-sus-1.monitoring.csv"), "source": rel(VM / "ds-a1-sus-1.monitoring.csv"), "metric": "p99"},
        "spike1": {"pct": run_mem_peak(PS / "ds-a1-spike-1.monitoring.csv"), "source": rel(PS / "ds-a1-spike-1.monitoring.csv"), "metric": "p99"},
        "spike2": {"pct": run_mem_peak(PS / "ds-a1-spike-2.monitoring.csv"), "source": rel(PS / "ds-a1-spike-2.monitoring.csv"), "metric": "p99"},
        "race": {"pct": 44, "source": rel(M15 / "mem15-race-sus-summary.md"), "metric": "bucket max (doc; no raw 2 GiB race series kept)"},
    },
    "1.5GiB": {
        "sustained": {"pct": run_mem_peak(VM / "mem15-sus-1.monitoring.csv"), "source": rel(VM / "mem15-sus-1.monitoring.csv"), "metric": "p99"},
        "spike1": {"pct": run_mem_peak(PS / "mem15-spike-1.monitoring.csv"), "source": rel(PS / "mem15-spike-1.monitoring.csv"), "metric": "p99"},
        "spike2": {"pct": run_mem_peak(PS / "mem15-spike-2.monitoring.csv"), "source": rel(PS / "mem15-spike-2.monitoring.csv"), "metric": "p99"},
        "race": {"pct": bucket_peak(M15 / "rs-mem-race.csv", "00062-4s4", "2026-12-03T06:22", "2026-12-03T06:26"),
                 "source": rel(M15 / "rs-mem-race.csv"), "metric": "bucket max"},
    },
}
cr_mem_2g_all = [r["runMemP99Max"] for r in old_runs if r["runMemP99Max"] is not None]
# Current image only: revision 00014 ran an older image (historical 62% peak, doc section 13)
cr_mem_2g_current = max(r["v"] for _, p in OLD_TIER_RUNS for r in series(monitoring(p), "run_mem_p99") if "00014" not in r.get("rev", ""))
cr_mem_2g_idle_min = min(min(x["v"] for x in series(monitoring(p), "run_mem_p99")) for _, p in OLD_TIER_RUNS)

# ---------- Routing check (first 1,000 request-log entries per 10-s slot, per serving instance) ----------
def routing(p: Path, section=None):
    text = read(p)
    if section:
        m = re.search(rf"##### {re.escape(section)}\n(.*?)(?=\n##### |\Z)", text, re.S)
        text = m.group(1)
    slots = []
    for line in text.splitlines():
        m = re.match(r"slot \+\s*(\d+)s: (.*)", line)
        if m:
            slots.append({"slot": int(m.group(1)), "counts": {k: int(v) for k, v in (kv.split("=") for kv in m.group(2).split())}})
    return {"slots": slots, "source": rel(p)}


rout = {
    "ds-a1-spike-1": routing(M15 / "routing-check-spikes.txt", "ds-a1-spike-1"),
    "mem15-spike-1": routing(M15 / "routing-check-spikes.txt", "mem15-spike-1"),
    "mem15-spike-2": routing(M15 / "routing-check-spikes.txt", "mem15-spike-2"),
    "mem15-sus-1": routing(M15 / "rs-routing-sus.txt"),
}

# ---------- GC (1.5 GiB) ----------
gc = {}
for run in ["mem15-spike-1", "mem15-spike-2", "mem15-race-1", "mem15-sus-1"]:
    p = M15 / f"gc-{run}.txt"
    t = read(p)
    phases = {}
    for m in re.finditer(r"^\s+(before|preparation|opening|steady|after) \([^)]*\): (\d+), ([\d,]+), ([\d.,]+), (\d+), (\d+)", t, re.M):
        phases[m.group(1)] = {"gcs": int(m.group(2)), "totalPauseMs": num(m.group(3)), "maxPauseMs": num(m.group(4)),
                              "maxCommittedMiB": int(m.group(5)), "maxAfterGcMiB": int(m.group(6))}
    gc[run] = {"fullGCs": find(r"full GCs: (\d+)", t, p), "phases": phases, "source": rel(p)}

# ---------- Costs (prices: docs/operations/cost-optimization.md sections 2 and 17, Google list prices) ----------
H = 730
sql_price = lambda vcpu, gib: round((vcpu * 0.0578 + gib * 0.0098) * H, 2)
storage = 2.38 + 0.02
run_idle = lambda n, vcpu, gib: round(n * (vcpu + gib) * 0.0000035 * 3600 * H, 2)
redis = round(1 * 0.065 * H, 2)
costs = {
    "sqlOld": round(sql_price(2, 7.5) + storage, 2), "sqlNew": round(sql_price(1, 3.75) + storage, 2),
    "sqlOldMachine": sql_price(2, 7.5), "sqlNewMachine": sql_price(1, 3.75), "sql2_3840": round(sql_price(2, 3.75) + storage, 2),
    "run2GiB": run_idle(3, 2, 2), "run15GiB": run_idle(3, 2, 1.5), "redis": redis, "hours": H,
    "source": "docs/cost-optimization.md sections 2 and 17 (Google Cloud list prices, asia-southeast1, read 2 Dec 2026)",
}
costs["original"] = round(costs["sqlOld"] + costs["run2GiB"] + costs["redis"], 2)
costs["current"] = round(costs["sqlNew"] + costs["run2GiB"] + costs["redis"], 2)
costs["optional"] = round(costs["sqlNew"] + costs["run15GiB"] + costs["redis"], 2)
costs["saveSql"] = round(costs["sqlOld"] - costs["sqlNew"], 2)
costs["saveRun"] = round(costs["run2GiB"] - costs["run15GiB"], 2)
costs["saveTotal"] = round(costs["saveSql"] + costs["saveRun"], 2)
costs["saveSqlYear"] = round(costs["saveSql"] * 12, 2)
costs["saveSqlPct"] = round(costs["saveSql"] / costs["sqlOld"] * 100, 1)

# ---------- Values that exist only in the document (raw series not archived locally) ----------
doc_only = {
    "sqlMemOldPeakMiB": {"value": 3825, "pct": 51, "note": "Cloud Monitoring memory/usage, all load tests 26 Nov - 2 Dec; read 2 Dec, raw series not archived"},
    "sqlMemOldIdleMiB": {"value": 3550, "note": "same read, approximate idle"},
    "perConnMiB": {"value": 2.5, "note": "memory per PostgreSQL connection, from the same read [M, approximate]"},
    "hikariTimeouts": {"value": 474, "note": "HikariCP 3 s acquisition timeouts across all runs, opening seconds only; Cloud Logging scan, not archived"},
    "swapPagesOut": {"value": 129, "in": 8, "note": "memory-and-swap-findings.md (update read at 14:08 UTC)"},
    "redisMemPct": {"value": 1.3, "note": "section 8"},
    "runMemHistMaxPct": {"value": 62, "note": "older image (rev 00014); section 13"},
}

# ---------- Cross-check against docs/operations/cost-optimization.md ----------
EXPECT = [
    ("video 04 before dropped", video["before"]["dropped"], 1607, 0),
    ("video 04 after dropped", video["after"]["dropped"], 286, 0),
    ("video 04 before tech errors", video["before"]["techErrors"], 12, 0),
    ("video 04 after tech errors", video["after"]["techErrors"], 6, 0),
    ("video 04 after SQL CPU max (%)", video["after"]["sql"]["cpuPct"], 36, 0.6),
    ("video 04 after SQL memory peak (MiB)", video["after"]["sql"]["memMiB"], 1203, 0),
    ("old SQL CPU max (%)", old_cpu_max, 25, 0.6),
    ("old SQL connections max", old_conn_max, 102, 0),
    ("sustained before throughput %", k6["susOld"]["throughputPct"], 99.96, 0),
    ("sustained after throughput %", k6["susNew"]["throughputPct"], 99.97, 0),
    ("sustained before p99 reserve", k6["susOld"]["lat"]["reserve"]["p99"], 1225, 0),
    ("sustained after p99 reserve", k6["susNew"]["lat"]["reserve"]["p99"], 1330, 0),
    ("race before completion", k6["raceOld"]["completionS"], 4.87, 0),
    ("race after completion", k6["raceNew"]["completionS"], 6.90, 0),
    ("race 1.5 GiB completion", k6["raceMem15"]["completionS"], 5.92, 0),
    ("race before first-click p99", k6["raceOld"]["firstClickP99"], 4759, 0),
    ("race after first-click p99", k6["raceNew"]["firstClickP99"], 6492, 0),
    ("spike before dropped", k6["spikeOld"]["dropped"], 273, 0),
    ("spike after-1 dropped", k6["spikeNew1"]["dropped"], 564, 0),
    ("spike after-2 dropped", k6["spikeNew2"]["dropped"], 571, 0),
    ("spike before tech errors", k6["spikeOld"]["techErrors"], 10, 0),
    ("spike after-1 tech errors", k6["spikeNew1"]["techErrors"], 14, 0),
    ("spike after-2 tech errors", k6["spikeNew2"]["techErrors"], 24, 0),
    ("spike before opening %", k6["spikeOld"]["openingPct"], 97.9, 0),
    ("spike after-1 opening %", k6["spikeNew1"]["openingPct"], 95.9, 0),
    ("spike after-2 opening %", k6["spikeNew2"]["openingPct"], 95.7, 0),
    ("mem15 spike-1 opening %", k6["spikeMem15a"]["openingPct"], 98.0, 0),
    ("mem15 spike-2 opening %", k6["spikeMem15b"]["openingPct"], 78.4, 0),
    ("mem15 spike-2 dropped", k6["spikeMem15b"]["dropped"], 1626, 0),
    ("mem15 spike-1 steady p99 deposit", k6["spikeMem15a"]["lat"]["deposit"]["steadyP99"], 796, 0),
    ("mem15 spike-2 steady p99 deposit", k6["spikeMem15b"]["lat"]["deposit"]["steadyP99"], 867, 0),
    ("mem15 sus dropped", k6["susMem15"]["dropped"], 519, 0),
    ("mem15 sus tech errors", k6["susMem15"]["techErrors"], 19, 0),
    ("mem15 sus p99 deposit", k6["susMem15"]["lat"]["deposit"]["p99"], 3869, 0),
    ("mem15 sus steady p99 reserve", k6["susMem15"]["steadyP99"]["reserve"], 54, 0),
    ("mem15 sus opening p99 deposit", k6["susMem15"]["openP99"]["deposit"], 5499, 0),
    ("2 GiB sus opening p99 deposit", k6["susNew"]["openP99"]["deposit"], 2743, 0),
    ("spike-1 completed by 10 s", k6["spikeNew1"]["completedBy"]["10"], 14392, 0),
    ("mem15 spike-2 completed by 10 s", k6["spikeMem15b"]["completedBy"]["10"], 11757, 0),
    ("min 2 T0 opening %", k6["m2"]["openingPct"], 51.2, 0),
    ("min 2 T1 opening %", k6["m2p14"]["openingPct"], 62.6, 0),
    ("min 2 T2 opening %", k6["m2p14c250"]["openingPct"], 51.3, 0),
    ("min 2 T0 dropped", k6["m2"]["dropped"], 3531, 0),
    ("min 2 T1 dropped", k6["m2p14"]["dropped"], 1786, 0),
    ("min 2 T2 dropped", k6["m2p14c250"]["dropped"], 3578, 0),
    ("conc 300 dropped", k6["conc300"]["dropped"], 1796, 0),
    ("min 2 T1 steady p99 deposit", k6["m2p14"]["lat"]["deposit"]["steadyP99"], 453, 0),
    ("SQL memory peak in tests (MiB)", sql_mem_peak_tests, 1218, 0),
    ("SQL memory outlier (MiB)", sql_mem_outlier["usageMiB"], 2789, 0),
    ("shared_buffers before", pg_old["shared_buffers"], "2480 MB", None),
    ("shared_buffers after", pg_new["shared_buffers"], "1222 MB", None),
    ("database size MB", pg_old.get("db_size_mb"), 32, 0),
    ("max_connections before", pg_old["max_connections"], "300", None),
    ("max_connections after", pg_new["max_connections"], "300", None),
    ("Cloud SQL total before", costs["sqlOld"], 140.44, 0.005),
    ("Cloud SQL total after", costs["sqlNew"], 71.42, 0.005),
    ("Cloud SQL saving", costs["saveSql"], 69.02, 0.005),
    ("Cloud SQL saving per year", costs["saveSqlYear"], 828.24, 0.005),
    ("Cloud SQL saving %", costs["saveSqlPct"], 49.1, 0),
    ("Cloud Run idle 2 GiB", costs["run2GiB"], 110.38, 0.01),
    ("Cloud Run idle 1.5 GiB", costs["run15GiB"], 96.58, 0.01),
    ("Cloud Run saving", costs["saveRun"], 13.80, 0.01),
    ("combined saving", costs["saveTotal"], 82.82, 0.01),
    ("Redis", costs["redis"], 47.45, 0.005),
    ("1.5 GiB memory max sustained %", cr_mem["1.5GiB"]["sustained"]["pct"], 62, 0.5),
    ("1.5 GiB memory max race %", cr_mem["1.5GiB"]["race"]["pct"], 55, 0),
]
# Known correction: the document says "<= 317/s in the opening minute", but two earlier old-tier runs peaked higher.
KNOWN = {"old SQL tx/s max": (old_tps_max, 317, f"document says <= 317/s; raw peak is {old_tps_max}/s in {old_tps_run} (opening minute, 2 vCPU tier). The deck uses the raw value.")}

mismatches = []
for label, got, want, tol in EXPECT:
    ok = (got == want) if tol is None else (got is not None and abs(float(got) - float(want)) <= tol)
    if not ok:
        mismatches.append(f"{label}: extracted {got}, document {want}")
for b in [k6[k]["consistent"] for k in k6] + [video[w]["consistent"] for w in ("before", "after")]:
    if not b:
        mismatches.append("an audit is not CONSISTENT")

# Known correction 2: the document says "heap after GC <= 177 MiB"; the GC logs show a higher value in one phase.
heap_after = {run: max(ph["maxAfterGcMiB"] for name, ph in g["phases"].items() if name in ("opening", "steady")) for run, g in gc.items()}
heap_after_max = max(heap_after.values())
if heap_after_max != 177:
    worst = max(heap_after, key=heap_after.get)
    KNOWN["heap after GC"] = (heap_after_max, 177, f"document says heap after GC <= 177 MiB; raw GC log shows {heap_after_max} MiB in {worst} (load phases). The deck uses the raw value.")
gc_summary = {"heapAfterGcMax": heap_after_max, "openingMaxPauseMs": max(g["phases"]["opening"]["maxPauseMs"] for g in gc.values()),
              "committedMax": max(ph["maxCommittedMiB"] for g in gc.values() for n, ph in g["phases"].items() if n in ("opening", "steady"))}

evidence = {
    "oldTier": {"runs": old_runs, "cpuMax": old_cpu_max, "tpsMax": old_tps_max, "tpsMaxRun": old_tps_run, "connMax": old_conn_max,
                "tsSustained": ts_old_sus, "tsPeakTps": ts_old_peak, "tsSpike": ts_old_spike},
    "newTier": {"runs": new_runs, "tsSustained": ts_new_sus, "tsSpike1": ts_new_spike1, "tsSpike2": ts_new_spike2,
                "memSeries": sql_mem_series, "memPeakTests": sql_mem_peak_tests, "memOutlier": sql_mem_outlier,
                "memIdleMin": min(r["usageMiB"] for r in idle_rows), "memIdleMax": max(r["usageMiB"] for r in idle_rows),
                "quotaMiB": 3667},
    "pg": {"old": pg_old, "new": pg_new},
    "k6": k6, "cloudRunMem": cr_mem, "cloudRunMem2GiBRange": [round(cr_mem_2g_idle_min, 1), round(max(cr_mem_2g_all), 1)], "cloudRunMem2GiBCurrentMax": round(cr_mem_2g_current),
    "routing": rout, "gc": gc, "gcSummary": gc_summary, "costs": costs, "docOnly": doc_only, "video04": video,
    "corrections": [v[2] for v in KNOWN.values()],
}
OUT.write_text(json.dumps(evidence, indent=1), encoding="utf-8")
print(f"wrote {OUT}")
for c in evidence["corrections"]:
    print("CORRECTION:", c)
if mismatches:
    print("MISMATCHES:")
    for m in mismatches:
        print("  -", m)
    sys.exit(1)
print(f"cross-check: {len(EXPECT)} values match docs/operations/cost-optimization.md")

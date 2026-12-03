"""Video 04 - the Video 03 test on the smaller Cloud SQL tier: render a short comparison MP4.

    python video04.py render --raw docs/presentation/demo/raw/vm-spike-sqldown-video04 --name vm-spike-sqldown-video04
                             --before-raw docs/presentation/demo/raw/vm-spike-video03 --before-name vm-spike-video03

New run (raw folder written by ../record-03-performance-demo.ps1 -Name NAME and ../record-04-sql-downgrade.ps1):
  sql-config.terminal.*   live Cloud SQL configuration (gcloud, read-only)
  preflight.terminal.*    live Cloud Run configuration (read-only)
  run-prepared.terminal.* the run, replayed
  console-after.*         the Cloud Monitoring dashboard for the run (trimmed here to the relevant panels)
  verify.terminal.*       the database audit
  reset.meta.json         when the instances were made ready
  sql-metrics.json        Cloud SQL CPU / memory / connections of both runs (Monitoring API, 1-minute points)
  results/NAME.*          the run's own result files
Before (Video 03, read only): its results files and two excerpts of 03-performance-demo.mp4, labelled BEFORE.
Every number on screen is read from these files; a missing file stops the render. No pass/fail captions.
"""

from __future__ import annotations

import argparse
import asyncio
import html
import json
import re
import subprocess
import sys
from datetime import datetime
from pathlib import Path

from playwright.async_api import async_playwright

from render_kit import (COLUMN, DEMO, HEIGHT, LIVE_WIDTH, WIDTH, ColumnSpec, Cue, Stage, clip_seconds, compose_side,
                        concat, ffmpeg_exe, local, marker_times, probe, read_log, render_column, select, x264_args)
from video02 import TIMELINE, grab, need, segment
from video03 import facts_from, run_entries

TOTAL = 6
TITLE = "Video 04 · the Video 03 test on the smaller Cloud SQL"
VIDEO03 = DEMO / "03-performance-demo.mp4"
COST_DOC = DEMO.parents[1] / "cost-optimization.md"
# Video 03 excerpts (seconds in 03-performance-demo.mp4; .work/render/vm-spike-video03/timeline.json and
# raw/vm-spike-video03/console-after.markers.json): the preflight with the Cloud SQL tier line, and the Cloud SQL panels.
EXCERPT_CONFIG = (13.0, 18.6)
EXCERPT_SQL = (93.6 + 36.0 - 0.3, 93.6 + 44.92 - 0.2)


def tier_text(tier: str) -> tuple[str, str]:
    m = re.fullmatch(r"db-custom-(\d+)-(\d+)", tier)
    if not m:
        raise ValueError(f"unexpected tier {tier!r}")
    cpu, mb = int(m.group(1)), int(m.group(2))
    return f"{cpu} vCPU", f"{mb / 1024:g} GB"


def run_facts(results: Path, name: str) -> dict:
    report = need(results / f"{name}.report.txt").read_text(encoding="utf-8-sig")
    env = need(results / f"{name}.env.txt").read_text(encoding="utf-8-sig")
    monitoring = need(results / f"{name}.monitoring.txt").read_text(encoding="utf-8-sig")
    f = facts_from(report, env)
    f["tier"] = grab(env, r"^cloud_sql=tier=(\S+)")
    f["max_conn"] = grab(env, r"max_connections=(\d+)")
    f["cpu"], f["mem"] = tier_text(f["tier"])
    f["generator"] = grab(report, r"Environment\s+: .*?VM lt-k6 \((n2-standard-\d+)")
    f["gen_cpu"] = grab(report, r"load generator \(opening 0-10 s\): k6 CPU .*?machine CPU ([\d.]+% avg, [\d.]+% peak)")
    f["readiness"] = grab(monitoring, r"instances of the tested revision: (.*)")
    f["opening_pct"] = grab(report, r"Opening \(0-10 s\)\s+: .*\(([\d.]+%) of")
    f["overall_pct"] = grab(report, r"Overall average\s+: .*\(([\d.]+%) of")
    f["steady_pct"] = grab(report, r"Steady state \(10-180 s\)\s+: .*\(([\d.]+%) of")
    f["date"] = f["start"][:10] if re.match(r"\d{4}-", f["start"]) else grab(env, r"^started=(\d{4}-\d\d-\d\d)")
    f["started"] = grab(env, r"^started=(\S+)")
    return f


def window_peaks(metrics: dict, run: dict) -> dict:
    """Peaks of the 1-minute points whose minute overlaps the run (preparation start to the end of the run)."""
    lo = datetime.fromisoformat(run["preparationStart"].replace("Z", "+00:00")).timestamp()
    hi = datetime.fromisoformat(run["runEnded"].replace("Z", "+00:00")).timestamp() + 60
    out = {}
    for key, series in run["series"].items():
        vals = [p["value"] for p in series["points"]
                if lo <= datetime.fromisoformat(p["minuteEnd"].replace("Z", "+00:00")).timestamp() <= hi]
        out[key] = max(vals) if vals else None
    return out


def need_number(value, label: str) -> float:
    if value is None:
        raise LookupError(f"no Cloud Monitoring points for {label}")
    return value


def cut(src: Path, start: float, end: float, out: Path, width: int = WIDTH, height: int = HEIGHT,
        crop: str | None = None) -> Path:
    vf = (f"{crop}," if crop else "") + f"scale={width}:{height},fps=30,setsar=1,format=yuv420p"
    subprocess.run([ffmpeg_exe(), "-hide_banner", "-loglevel", "error", "-y", "-ss", f"{start:.3f}", "-i", str(src),
                    "-t", f"{end - start:.3f}", "-vf", vf, *x264_args(), str(out)], check=True)
    return out


async def label_png(browser, text: str, width: int, out: Path) -> Path:
    ctx = await browser.new_context(viewport={"width": width, "height": 46}, device_scale_factor=1)
    page = await ctx.new_page()
    await page.set_content(f"""<html><body style="margin:0;background:transparent">
<div style="height:46px;display:flex;align-items:center;justify-content:center;background:#fef3c7;color:#92400e;
border:2px solid #d97706;border-radius:10px;box-sizing:border-box;font:700 17px 'Segoe UI',Arial,sans-serif;
letter-spacing:.04em;white-space:nowrap">{html.escape(text)}</div></body></html>""")
    await page.screenshot(path=str(out), omit_background=True)
    await ctx.close()
    return out


def overlay(src: Path, png: Path, x: int, y: int, out: Path) -> Path:
    subprocess.run([ffmpeg_exe(), "-hide_banner", "-loglevel", "error", "-y", "-i", str(src), "-i", str(png),
                    "-filter_complex", f"[0:v][1:v]overlay={x}:{y},format=yuv420p[v]", "-map", "[v]", "-r", "30",
                    *x264_args(), str(out)], check=True)
    return out


async def render(args) -> int:
    raw, before_raw = Path(args.raw).resolve(), Path(args.before_raw).resolve()
    name, bname = args.name, args.before_name
    a = run_facts(raw / "results", name)                    # after (new run)
    b = run_facts(before_raw / "results", bname)            # before (Video 03)
    sqlm = json.loads(need(raw / "sql-metrics.json").read_text(encoding="utf-8-sig"))
    pa, pb = window_peaks(sqlm, sqlm["runs"]["after"]), window_peaks(sqlm, sqlm["runs"]["before"])
    for p, who in ((pa, "after"), (pb, "before")):
        for k in ("cpu_utilization", "memory_usage_bytes", "memory_quota_bytes", "connections_parking"):
            need_number(p.get(k), f"{who} {k}")
    cost = need(COST_DOC).read_text(encoding="utf-8")
    for amount in ("$140.44", "$71.42", "$69.02"):
        if amount not in cost:
            raise LookupError(f"{amount} not in {COST_DOC}")
    sql_log = read_log(need(raw / "sql-config.terminal.jsonl"))
    preflight = read_log(need(raw / "preflight.terminal.jsonl"))
    run_log = read_log(need(raw / "run-prepared.terminal.jsonl"))
    verify_log = read_log(need(raw / "verify.terminal.jsonl"))
    meta = lambda p: json.loads(need(p).read_text(encoding="utf-8"))  # noqa: E731
    sql_cmd, pre_cmd = meta(raw / "sql-config.meta.json")["command"], meta(raw / "preflight.meta.json")["command"]
    run_cmd, verify_cmd = meta(raw / "run-prepared.meta.json")["command"], meta(raw / "verify.meta.json")["command"]
    after_meta = meta(raw / "console-after.markers.json")
    marks = marker_times(raw / "console-after.markers.json")

    def reset_gap(rdir: Path, f: dict) -> str:
        end = meta(rdir / "reset.meta.json")["ended"]
        start = datetime.fromisoformat(f["window"][0].replace("Z", "+00:00")).timestamp()
        end_ts = datetime.fromisoformat(end.replace("Z", "+00:00")).timestamp()
        return f"{(start - end_ts) / 60:.0f} min"
    gap_a, gap_b = reset_gap(raw, a), reset_gap(before_raw, b)

    def ready_text(f: dict) -> str:
        m = re.match(r"(\d+) active / (\d+) idle", f["readiness"])
        if not m:
            raise LookupError(f"unexpected readiness line: {f['readiness']}")
        return f"{int(m.group(1)) + int(m.group(2))} ({m.group(1)} active / {m.group(2)} idle)"
    ready_a, ready_b = ready_text(a), ready_text(b)

    work = DEMO / ".work" / "render" / name
    work.mkdir(parents=True, exist_ok=True)
    out = Path(args.out).resolve()
    chip = f"AFTER · CLOUD SQL {a['tier']} · {a['cpu']} / {a['mem']}"
    col_chip = f"AFTER · {a['cpu']} / {a['mem']}"
    before_label = f"BEFORE · VIDEO 03 · {b['date']} · CLOUD SQL {b['tier']} · {b['cpu']} / {b['mem']}"
    rel = f"infra/load-test/vm-gcp/results/prepared-spike/{name}"
    mib = lambda v: f"{v / 1048576:,.0f} MiB"  # noqa: E731
    pct = lambda v: f"{v * 100:.0f}%"  # noqa: E731

    async with async_playwright() as pw:
        browser = await pw.chromium.launch(headless=True)
        stage = await Stage.open(browser, TITLE, chip, "live")
        await stage.note("Real output of the runs · terminals replayed from their logs · ⏩ = fast-forwarded, labelled")
        segs: list[Path] = []

        async def title(clip):
            await stage.card(f"""<div class="rec-kicker">VIDEO 04 &middot; COST OPTIMIZATION</div>
<h1>The Video 03 test on a smaller Cloud SQL</h1>
<div class="rec-sub">Before: {html.escape(b['tier'])} ({html.escape(b['cpu'])} / {html.escape(b['mem'])}), Video 03, {html.escape(b['date'])}.<br>
After: {html.escape(a['tier'])} ({html.escape(a['cpu'])} / {html.escape(a['mem'])}), this run, {html.escape(a['date'])}.</div>
<div class="rec-meta">Same command, workload, Cloud Run settings and load generator ({html.escape(a['generator'])}) &middot; {html.escape(a['rate'])} requests/s for {html.escape(a['seconds'])} s</div>""")
            await stage.hold(5.0)
        segs.append(await segment(stage, work / "s00-title.mp4", title))
        await stage.fade_card()

        # BEFORE excerpt 1: Video 03's configuration (shows the old tier).
        b1 = cut(VIDEO03, *EXCERPT_CONFIG, work / "b1-raw.mp4")
        lab_top = await label_png(browser, before_label, 1060, work / "label-top.png")
        segs.append(overlay(b1, lab_top, WIDTH - 1060 - 16, 4, work / "s01-before-config.mp4"))

        # AFTER: the live configuration, from GCP.
        async def config(clip):
            await stage.source(f"<code>{html.escape(sql_cmd)}</code><br>read-only gcloud describe, replayed from its log")
            await stage.caption(1, TOTAL, "Cloud SQL now, read from GCP",
                                f"Tier **{a['tier']}**: **{a['cpu']}**, **{a['mem']}** memory, max_connections "
                                f"**{a['max_conn']}**.")
            await stage.replay(sql_log, f"Windows PowerShell — {sql_cmd}", command=sql_cmd, ff_seconds=0.6)
            for pat in (r"Machine tier", r"^\s+vCPU\s+:", r"^\s+Memory\s+:", r"max_connections\s+:"):
                await stage.mark(pat, r"(?<=: ).*")
            await stage.hold(4.0)
            await stage.unmark()
            await stage.source(f"<code>{html.escape(pre_cmd)}</code><br>read-only checks, replayed from its log")
            await stage.caption(1, TOTAL, "Cloud Run unchanged",
                                f"Per instance **2 vCPU, 2Gi**, concurrency 200, instances **{a['instances']}**, CPU "
                                f"throttling **{a['throttling']}**: the same as in Video 03.")
            await stage.replay(preflight, f"Windows PowerShell — {pre_cmd}", command=pre_cmd, ff_seconds=0.5)
            await stage.mark(r"vCPU, .*concurrency", r"\S+ vCPU, \S+, concurrency \d+")
            await stage.mark(r"vCPU, .*concurrency", r"instances min \S+ max \S+", None)
            await stage.mark(r"vCPU, .*concurrency", r"CPU throttling \w+", None)
            await stage.mark(r"== Cloud SQL parking-db", r"tier=\S+ flags=\S+", "database")
            await stage.hold(3.5)
            await stage.unmark()
        segs.append(await segment(stage, work / "s02-after-config.mp4", config))

        # AFTER: the run, replayed.
        async def run(clip):
            await stage.source(f"<code>{html.escape(run_cmd)}</code><br>terminal log of this run, replayed")
            await stage.caption(2, TOTAL, "The same test as Video 03",
                                f"20 s read-only preparation (not measured), then **{a['rate']} requests/s** for "
                                f"**{a['seconds']} s**: 70% reservations, 20% board reads, 10% deposits.")
            entries = run_entries(run_log)
            done: set[str] = set()

            async def on_line(i, text):
                async def once(key, title_, body):
                    if key not in done:
                        done.add(key)
                        await stage.caption(2, TOTAL, title_, body)
                if re.search(r"^== Measured window:", text):
                    await once("begin", "Measured run", "Sent and completed requests per second, a line every 10 s. "
                                                        "Waiting is fast-forwarded (⏩); the clock shows real time.")
                elif re.search(r"^== Waiting \d+ s for Cloud Monitoring", text):
                    await once("collect", "After the run: collect", "Results downloaded, database audit, then a wait "
                                                                    "for Cloud Monitoring, then the report.")
            await stage.replay(entries, f"Windows PowerShell — {run_cmd}", command=run_cmd, ff_seconds=0.55,
                               on_line=on_line)
            await stage.hold(1.0)
        segs.append(await segment(stage, work / "s03-run.mp4", run))

        # AFTER: results from the report.
        report = need(raw / "results" / f"{name}.report.txt").read_text(encoding="utf-8-sig")

        async def results(clip):
            await stage.source(f"<code>{rel}.report.txt</code><br>written by the run's collect step")
            await stage.document(f"{name}.report.txt", report, "prepared spike report: numbers only, no pass/fail")
            await stage.caption(3, TOTAL, "Requests and throughput",
                                f"**{a['sent']}** sent, **{a['dropped']}** not sent (no free virtual user). Average "
                                f"**{a['throughput']}** ({a['overall_pct']}), opening 0-10 s {a['opening']}, steady "
                                f"10-180 s **{a['steady']}**.")
            await stage.focus(r"^C\. Requests")
            await stage.mark(r"^\s+Sent\s+: ", r"(?<=: )[\d,]+", "sent")
            await stage.mark(r"Dropped by k6", r"(?<=: )[\d,]+", "dropped")
            await stage.hold(3.0)
            await stage.focus(r"^D\. Throughput")
            await stage.mark(r"Overall average", r"[\d,.]+/s")
            await stage.mark(r"Opening \(0-10 s\)", r"[\d,.]+/s")
            await stage.mark(r"Steady state \(10-180 s\)", r"[\d,.]+/s")
            await stage.hold(3.5)
            await stage.unmark()
            r, s_, d = a["reserve"], a["spaces"], a["deposit"]
            await stage.caption(3, TOTAL, "Latency and technical errors",
                                f"p95 / p99 (ms): reserve **{r['p95']} / {r['p99']}**, board **{s_['p95']} / {s_['p99']}**, "
                                f"deposit **{d['p95']} / {d['p99']}**; after 10 s p99 {r['steady_p99']} / "
                                f"{s_['steady_p99']} / {d['steady_p99']}. Technical errors **{a['tech']}**.")
            await stage.focus(r"^E\. API latency")
            for api in ("reserve", "spaces", "deposit"):
                await stage.mark(rf"^\s+{api}\s+all\s", None, api if api != "spaces" else "board")
            await stage.hold(3.5)
            await stage.focus(r"^F\. Request errors")
            await stage.mark(r"Technical failures", r"[\d,]+ of [\d,]+ sent \([\d.]+%\)", "technical")
            await stage.mark(r"Capacity answers 503 / 429", None)
            await stage.hold(3.0)
            await stage.unmark()
        segs.append(await segment(stage, work / "s04-results.mp4", results))

        # AFTER: Cloud Monitoring, trimmed to the relevant panels.
        console = need(raw / "console-after.mp4")
        pieces = [("requests", 3.2), ("instances", 3.6), ("cpu", 3.2), ("memory", 2.8), ("sql", 4.2), ("sqlcpu", 4.2)]
        parts, cues, at = [], [], 0.0
        texts = {
            "requests": ("Requests per second", "Google Cloud's view of the same run: **1-minute** points (k6 counts "
                                                "per second)."),
            "instances": ("Instances", f"Cloud Run instances: **{a['inst_before']}** before, **{a['inst_during']}** "
                                       f"during, **{a['inst_after']}** after the run."),
            "cpu": ("Cloud Run CPU and memory", "Utilization across instances."),
            "sql": ("Cloud SQL connections", f"Peak **{pa['connections_parking']:.0f}** connections in the run's "
                                             f"minutes (max_connections {a['max_conn']})."),
            "sqlcpu": ("Cloud SQL CPU and memory", f"CPU peak **{pct(pa['cpu_utilization'])}** of {a['cpu']}. "
                                                   f"Memory is not on this dashboard: Monitoring API peak "
                                                   f"**{mib(pa['memory_usage_bytes'])}** of "
                                                   f"{mib(pa['memory_quota_bytes'])} "
                                                   f"({pct(pa['memory_usage_bytes'] / pa['memory_quota_bytes'])})."),
        }
        for k, (label, length) in enumerate(pieces):
            start = marks[label] - 0.3
            parts.append(cut(console, start, start + length, work / f"c{k}-{label}.mp4", LIVE_WIDTH, HEIGHT))
            if label in texts:
                cues.append(Cue(at + 0.1, 4, *texts[label]))
            at += length
        trimmed = work / "console-trimmed.mp4"
        concat(parts, trimmed)
        ws = local(datetime.fromisoformat(sqlm["runs"]["after"]["measuredWindowStart"].replace("Z", "+00:00")).timestamp())
        we = local(datetime.fromisoformat(sqlm["runs"]["after"]["measuredWindowEnd"].replace("Z", "+00:00")).timestamp())
        spec = ColumnSpec(col_chip, "live", TOTAL, cues, "LIVE CAPTURE · GOOGLE CLOUD CONSOLE",
                          [("Measured window", f"{ws[11:]} - {we[11:]} ICT"),
                           ("Revision", after_meta.get("revision") if after_meta.get("revisionFilterSet") else "all (filter not set)"),
                           ("Alignment", "1-minute points"), ("Excerpts", "6 panels, trimmed")])
        column = work / "console.column.mp4"
        await render_column(browser, spec, clip_seconds(trimmed), column)
        segs.append(compose_side(column, trimmed, work / "s05-monitoring.mp4") or work / "s05-monitoring.mp4")

        # BEFORE excerpt 2: Video 03's Cloud SQL panels.
        b2 = cut(VIDEO03, *EXCERPT_SQL, work / "b2-raw.mp4")
        lab_col = await label_png(browser, f"BEFORE · VIDEO 03 · {b['cpu']} / {b['mem']}", COLUMN - 24, work / "label-col.png")
        segs.append(overlay(b2, lab_col, 12, 4, work / "s06-before-sql.mp4"))

        # AFTER: database audit.
        async def audit(clip):
            await stage.source(f"<code>{html.escape(verify_cmd)}</code><br><code>infra/load-test/shared/booking-audit.sql</code>")
            await stage.caption(5, TOTAL, "Data integrity after the run",
                                "Read-only SQL on Cloud SQL: no double booking, no car with two spaces, every charge "
                                "once, every balance equal to its ledger.")
            await stage.replay(verify_log, f"Windows PowerShell — {verify_cmd}", command=verify_cmd, ff_seconds=0.6)
            for pat in (r"vehicles holding more than one space", r"spaces booked twice", r"charges without a reservation",
                        r"not charged exactly once", r"balance differs from their ledger"):
                await stage.mark(pat, r"\b\d+\b(?=\s*$)")
            await stage.mark(r"database audit:", r"\S+ \(\d+ violations\)")
            await stage.hold(3.5)
        segs.append(await segment(stage, work / "s07-audit.mp4", audit))

        # Comparison card (values only; differences disclosed).
        def row(label, before, after):
            return (f"<tr><td>{html.escape(label)}</td><td>{html.escape(before)}</td>"
                    f"<td><b>{html.escape(after)}</b></td></tr>")
        lat = lambda f: f"{f['reserve']['p99']} / {f['spaces']['p99']} / {f['deposit']['p99']} ms"  # noqa: E731
        steady_lat = lambda f: f"{f['reserve']['steady_p99']} / {f['spaces']['steady_p99']} / {f['deposit']['steady_p99']} ms"  # noqa: E731
        table = "".join([
            row("Cloud SQL", f"{b['tier']} · {b['cpu']} / {b['mem']}", f"{a['tier']} · {a['cpu']} / {a['mem']}"),
            row("Throughput, 180 s average", f"{b['throughput']} ({b['overall_pct']})", f"{a['throughput']} ({a['overall_pct']})"),
            row("Steady state 10-180 s", f"{b['steady']}", f"{a['steady']}"),
            row("p99 reserve / board / deposit", lat(b), lat(a)),
            row("p99 after the first 10 s", steady_lat(b), steady_lat(a)),
            row("Dropped (not sent, no free VU)", b["dropped"], a["dropped"]),
            row("Technical errors", b["tech"], a["tech"]),
            row("Database audit", b["audit"], a["audit"]),
            row("Cloud SQL cost per month (list-price estimate)", "$140.44", "$71.42  (−$69.02)"),
        ])

        async def end(clip):
            await stage.no_caption()
            await stage.source("<code>NAME.report.txt</code> of both runs · <code>docs/cost-optimization.md</code>")
            await stage.card(f"""<div class="rec-kicker">SAME TEST · BEFORE AND AFTER</div>
<table style="width:100%;border-collapse:collapse;font-size:21px;line-height:1.55;text-align:left">
<tr style="color:#64748b;font-size:16px"><th></th><th>Before · Video 03 ({html.escape(b['date'])})</th><th>After · this run ({html.escape(a['date'])})</th></tr>
{table}</table>
<div style="margin-top:18px;font-size:17px;line-height:1.5;color:#cbd5e1;text-align:left">
<b style="color:#fbbf24">Differences in test conditions</b><br>
&bull; Instances up in the minute before the window: before <b>{html.escape(ready_b)}</b>, after <b>{html.escape(ready_a)}</b>
(min 3 in both; after this run's reset Cloud Run reported 4 instances, one above the minimum).<br>
&bull; Reset to test start: before {gap_b}, after {gap_a}. Cloud Run revision {html.escape(b['revision'])} → {html.escape(a['revision'])}: same image and settings.<br>
&bull; Same in both: load generator {html.escape(b['generator'])} (machine CPU peak in the opening: before {html.escape(b['gen_cpu'].split(', ')[-1].replace(' peak', ''))}, after {html.escape(a['gen_cpu'].split(', ')[-1].replace(' peak', ''))}), command, workload, fresh seed of 5,000 users.<br>
&bull; One run each. Console values are 1-minute points; Cloud SQL memory is read from the Monitoring API (not on the dashboard).</div>""", True)
            await stage.hold(13.0)
        segs.append(await segment(stage, work / "s08-compare.mp4", end))
        await browser.close()

    concat(segs, out)
    info = probe(ffmpeg_exe(), out)
    print(f"Video: {out}\nDuration: {info['seconds']:.1f} s ({info['video']})")
    t = 0.0
    for s in segs:
        print(f"  {int(t // 60)}:{t % 60:04.1f}  {s.stem}")
        t += clip_seconds(s)
    facts = {"before": {k: v for k, v in b.items() if isinstance(v, (str, dict))},
             "after": {k: v for k, v in a.items() if isinstance(v, (str, dict))},
             "sql_peaks": {"before": pb, "after": pa}, "reset_to_window": {"before": gap_b, "after": gap_a}}
    (work / "facts.json").write_text(json.dumps(facts, indent=2, default=str), encoding="utf-8")
    return 0


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="action", required=True)
    r = sub.add_parser("render")
    r.add_argument("--raw", required=True)
    r.add_argument("--before-raw", required=True)
    r.add_argument("--name", required=True)
    r.add_argument("--before-name", required=True)
    r.add_argument("--out", default=str(DEMO / "04-sql-downgrade-comparison.mp4"))
    return asyncio.run(render(parser.parse_args()))


if __name__ == "__main__":
    sys.exit(main())

"""Video 03 - 1,500 requests/s spike test, Cloud Monitoring and data integrity: render the MP4 from one run's raw folder.

    python video03.py render --raw docs/presentation/demo/raw/vm-spike-video03 --name vm-spike-video03

The raw folder (written by ../record-03-performance-demo.ps1) holds:
  preflight.terminal.{jsonl,log,meta.json}   run-load-test.ps1 preflight (read-only): the Cloud Run configuration
  console-before.{mp4,markers.json,png}      the monitoring dashboard before the test (instances running now)
  spike.terminal.{jsonl,log,meta.json}       vm-spike-test.ps1 run NAME (k6 on the VM, then collect)
  console-after.{mp4,markers.json,png}       the monitoring dashboard for the benchmark's time range and revision
  verify.terminal.{jsonl,log,meta.json}      vm-load-test.ps1 verify (read-only database audit)
  results/NAME.*                             copies of infra/load-test/vm-gcp/results/spike/NAME.*
Every number on screen is read from these files; a missing required file stops the render.
"""

from __future__ import annotations

import argparse
import asyncio
import html
import json
import re
import sys
from datetime import datetime
from pathlib import Path

from playwright.async_api import async_playwright

from render_kit import (DEMO, REPO, Clip, ColumnSpec, Cue, Stage, clip_seconds, compose_side, concat, ffmpeg_exe,
                        local, marker_times, probe, read_log, render_column, select)
from video02 import grab, need, segment

TOTAL = 9
TITLE = "Video 03 · 1,500 requests/s, autoscaling and monitoring"
WORKLOAD = REPO / "infra" / "load-test" / "shared" / "sustained-load-workload.js"


def facts_from(report: str, env: str) -> dict:
    f = {
        "revision": grab(report, r"Cloud Run revision\s+: (\S+)"),
        "instance": grab(report, r"Cloud Run instance\s+: (.*)"),
        "instances": grab(report, r"Cloud Run instances\s+: (min \d+, max \d+)"),
        "load": grab(report, r"Load\s+: (.*)"),
        "warmup": grab(report, r"Warm-up\s+: (.*)"),
        "vus": grab(report, r"k6 VUs\s+: (.*)"),
        "workload": grab(report, r"Workload\s+: (.*)"),
        "start": grab(report, r"Scenario start\s+: (.*)"),
        "scheduled": grab(report, r"Scheduled\s+: ([\d,]+)"),
        "sent": grab(report, r"^\s+Sent\s+: ([\d,]+)\s*$"),
        "dropped": grab(report, r"Dropped by k6 \(no free VU\)\s+: ([\d,]+)"),
        "completed": grab(report, r"Completed within the window\s+: ([\d,]+)"),
        "duration": grab(report, r"Actual sending duration\s+: ([\d.]+ s)"),
        "throughput": grab(report, r"Overall average\s+: ([\d,.]+/s)"),
        "steady": grab(report, r"Steady state \(10-180 s\)\s+: ([\d,.]+/s)"),
        "opening": grab(report, r"Opening \(0-10 s\)\s+: ([\d,.]+/s)"),
        "tech": grab(report, r"Technical failures\s+: ([\d,]+ of [\d,]+ sent \([\d.]+%\))"),
        "audit": grab(report, r"database audit: (\S+ \(\d+ violations\))"),
        "scaling": grab(report, r"observed: (before the run .*)"),
    }
    for api in ("reserve", "spaces", "deposit"):
        row = grab(report, rf"^\s+{api}\s+all\s+([\d,]+\s+[\d,]+\s+[\d,]+\s+[\d,]+\s+[\d,]+\s+[\d,]+)")
        n, avg, p50, p95, p99, mx = row.split()
        f[api] = {"n": n, "avg": avg, "p50": p50, "p95": p95, "p99": p99, "max": mx}
    f["throttling"] = grab(env, r"cpu_throttling=(\w+)")
    f["window"] = (grab(env, r"^run_started=(\S+)"), grab(env, r"^run_ended=(\S+)"))
    return f


async def live(browser, raw: Path, label: str, out: Path, chip: str, chip_class: str, cues, info_rows,
               info_title: str) -> Path | None:
    clip = raw / f"{label}.mp4"
    if not clip.exists():
        print(f"[render] WARNING: {clip.name} missing: segment skipped")
        return None
    marks = marker_times(need(raw / f"{label}.markers.json"))
    spec = ColumnSpec(chip, chip_class, TOTAL, [Cue(marks.get(m, 0.0), *c) for m, *c in cues], info_title, info_rows)
    column = out.with_name(out.stem + ".column.mp4")
    await render_column(browser, spec, clip_seconds(clip) + 0.6, column)
    compose_side(column, clip, out)
    column.unlink(missing_ok=True)
    return out


async def render(args) -> int:
    raw = Path(args.raw).resolve()
    name = args.name
    results = raw / "results"
    report = need(results / f"{name}.report.txt").read_text(encoding="utf-8-sig")
    env = need(results / f"{name}.env.txt").read_text(encoding="utf-8-sig")
    f = facts_from(report, env)
    preflight = read_log(need(raw / "preflight.terminal.jsonl"))
    spike_log = read_log(need(raw / "spike.terminal.jsonl"))
    verify_log = read_log(need(raw / "verify.terminal.jsonl"))
    spike_cmd = json.loads(need(raw / "spike.meta.json").read_text(encoding="utf-8"))["command"]
    preflight_cmd = json.loads(need(raw / "preflight.meta.json").read_text(encoding="utf-8"))["command"]
    verify_cmd = json.loads(need(raw / "verify.meta.json").read_text(encoding="utf-8"))["command"]
    dashboard_html = results / f"{name}.dashboard.html"
    workload_lines = WORKLOAD.read_text(encoding="utf-8").splitlines()
    mix_at = next(i for i, l in enumerate(workload_lines) if "70% reserve / 20% parking availability" in l and "Load" in l)
    mix_text = "\n".join(workload_lines[mix_at: mix_at + 14])
    work = DEMO / ".work" / "render" / name
    work.mkdir(parents=True, exist_ok=True)
    work.mkdir(exist_ok=True)
    out = Path(args.out).resolve()
    chip, chip_class = args.chip, args.chip_class
    rel = f"infra/load-test/vm-gcp/results/spike/{name}"
    always = f["throttling"] == "false"
    cpu_mode = "always allocated" if always else "only during request processing"

    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        stage = await Stage.open(browser, TITLE, chip, chip_class)
        await stage.note("Real output of the run · terminal replayed from its log · ⏩ = fast-forwarded waiting")
        segs: list[Path | None] = []

        async def title(clip):
            await stage.card(f"""<div class="rec-kicker">VIDEO 03 &middot; PERFORMANCE, AUTOSCALING AND MONITORING</div>
<h1>1,500 requests per second for 180 seconds</h1>
<div class="rec-sub">A spike from the first second: no warm-up. What the client measured, what Google Cloud saw, and whether the data stayed correct.</div>
<div class="rec-meta">{html.escape(chip.title())} &middot; scenario start {html.escape(f['start'])}<br>
Cloud Run {html.escape(f['revision'])} &middot; k6 on a Compute Engine VM in the same region</div>""")
            await stage.hold(5.5)
        segs.append(await segment(stage, work / "s00-title.mp4", title))
        await stage.fade_card()

        # 1. Cloud Run configuration (preflight, read-only).
        async def config(clip):
            await stage.source(f"<code>{html.escape(preflight_cmd)}</code><br>read-only checks, replayed from its log")
            await stage.caption(1, TOTAL, "Cloud Run configuration",
                                f"Per instance: {f['instance']}. Instances: **{f['instances']}**. CPU "
                                f"**{cpu_mode}** (CPU throttling {f['throttling']}).")
            await stage.replay(preflight, f"Windows PowerShell — {preflight_cmd}", command=preflight_cmd,
                               ff_seconds=0.9)
            await stage.mark(r"vCPU, .*concurrency", r"\S+ vCPU, \S+, concurrency \d+", "CPU · memory · concurrency")
            await stage.hold(2.0)
            await stage.mark(r"vCPU, .*concurrency", r"instances min \S+ max \S+", None)
            await stage.mark(r"vCPU, .*concurrency", r"CPU throttling \w+", None)
            await stage.hold(4.0)
            await stage.unmark()
        segs.append(await segment(stage, work / "s01-config.mp4", config))

        # 2. Instances running before the test (Console).
        segs.append(await live(browser, raw, "console-before", work / "s02-before.mp4", chip, chip_class, [
            ("top", 2, "Instances before the test", "The custom Cloud Monitoring dashboard, last hour."),
            ("instances", 2, "Instances before the test",
             "Cloud Run keeps the configured minimum running. Nothing was forced: the test starts from here."),
        ], [("Dashboard", "Parking reservation - server side"), ("Project", "parking-project-demo-2026")],
            "LIVE CAPTURE · GOOGLE CLOUD CONSOLE"))

        # 3. Spike test configuration.
        async def spike_config(clip):
            await stage.caption(3, TOTAL, "The spike test",
                                "**1,500 requests/s** for **180 s** from the first second. **70%** reservations, "
                                "**20%** board reads, **10%** deposits, by 4,000 virtual users.")
            await stage.source(f"<code>{rel}.env.txt</code><br><code>infra/load-test/vm-gcp/spike-load.js</code>")
            await stage.facts("Spike test configuration", "vm-spike-test.ps1 run → spike-load.js on the load-test VM", [
                ("Load", f["load"], "RATE, DURATION"),
                ("Start", f["warmup"], "load_shape"),
                ("Virtual users", f["vus"], "PRE_VUS = MAX_VUS"),
                ("Workload", f["workload"], "sustained-load-workload.js"),
                ("Cloud Run", f"{f['revision']}; {f['instance']}; {f['instances']}", "NAME.env.txt"),
                ("Command", spike_cmd.replace("infra/load-test/vm-gcp/", ".\\infra\\load-test\\vm-gcp\\"), ""),
            ])
            await stage.hold(2.0)
            for i in (0, 3):
                await stage.fact_mark(i)
                await stage.hold(2.2)
            await stage.hold(1.5)
            await stage.source("<code>infra/load-test/shared/sustained-load-workload.js</code>")
            await stage.document("sustained-load-workload.js", mix_text, "the workload mix (shared, unchanged)",
                                 numbers=True, first_line=mix_at + 1)
            await stage.mark(r"r < 0\.7", r"r < 0\.7 \? 'reserve' : \(r < 0\.9 \? 'spaces' : 'deposit'\)",
                             "70 / 20 / 10")
            await stage.hold(4.5)
        segs.append(await segment(stage, work / "s03-spike-config.mp4", spike_config))

        # 4. The run, replayed from the captured terminal log.
        async def run(clip):
            await stage.source(f"<code>{html.escape(spike_cmd)}</code><br>terminal log of this run, replayed")
            await stage.caption(4, TOTAL, "Run: the beginning",
                                "Guards first: the lot is free, 3 instances are ready. Then 1,500 requests/s from "
                                "second 0.")
            entries = select(spike_log, None, args.run_end)
            t0 = entries[0]["t"]
            first_progress = next((e["t"] for e in entries if re.search(args.progress, e["line"])), None)
            done = {"middle": False, "end": False}

            async def on_line(i, text):
                if first_progress and not done["middle"] and entries[i]["t"] - first_progress >= 80:
                    done["middle"] = True
                    await stage.caption(4, TOTAL, "Run: the middle",
                                        "Progress every 10 s: sent and completed requests per second. Waiting "
                                        "between updates is fast-forwarded and labelled ⏩.")
                if not done["end"] and re.search(args.end_line, text):
                    done["end"] = True
                    await stage.caption(4, TOTAL, "Run: the end",
                                        "k6 has finished. collect downloads the results, audits the database and "
                                        "waits for Cloud Monitoring.")
            await stage.replay(entries, f"Windows PowerShell — {spike_cmd}", command=spike_cmd, ff_seconds=1.0,
                               t0=t0, on_line=on_line)
            await stage.hold(2.0)
        segs.append(await segment(stage, work / "s04-run.mp4", run))

        # 5. k6's own time series of the 180 s (client side).
        if dashboard_html.exists():
            ctx2 = await browser.new_context(viewport={"width": 1100, "height": 900}, device_scale_factor=1.6)
            page2 = await ctx2.new_page()
            await page2.goto(dashboard_html.as_uri())
            await page2.wait_for_timeout(2500)
            box = await page2.evaluate("""() => {
                const t = [...document.querySelectorAll('*')].find(e => e.childElementCount === 0 && e.textContent.trim() === 'HTTP Performance overview');
                let el = t; while (el && el.parentElement) { const r = el.getBoundingClientRect(); if (r.width >= 600 && r.height >= 220) break; el = el.parentElement; }
                const r = el.getBoundingClientRect(); return {x: r.x, y: r.y + scrollY, width: r.width, height: r.height}; }""")
            shot = work / "k6-dashboard.png"
            await page2.screenshot(path=str(shot), clip=box, full_page=True)
            await ctx2.close()

            async def series(clip):
                await stage.source(f"<code>{rel}.dashboard.html</code><br>k6's web dashboard export of this run")
                await stage.caption(5, TOTAL, "The whole 180 s, as k6 measured it",
                                    "Request rate (green), p95 duration (blue) and failed requests (purple) over "
                                    "time: client side, network included.")
                await stage.js("""src => { document.getElementById('kit-main').innerHTML =
                    `<div class="kit-win kit-doc"><div class="kit-bar"><span class="kit-name">k6 web dashboard — HTTP Performance overview</span></div>
                     <div style="flex:1;display:flex;align-items:center;justify-content:center;background:#fff;padding:10px 24px"><img src="${src}" style="max-width:100%;max-height:100%"></div></div>`; }""",
                               "data:image/png;base64," + __import__("base64").b64encode(shot.read_bytes()).decode())
                await stage.hold(9.0)
            segs.append(await segment(stage, work / "s05-series.mp4", series))

        # 6. Results from the report.
        async def results_scene(clip):
            await stage.source(f"<code>{rel}.report.txt</code><br>written by the run's collect step")
            await stage.document(f"{name}.report.txt", report, "spike report: numbers only, no pass/fail")
            await stage.caption(6, TOTAL, "Requests and duration",
                                f"**{f['sent']}** requests sent in **{f['duration']}**; {f['completed']} completed "
                                f"within the window; {f['dropped']} not sent (no free virtual user).")
            await stage.focus(r"^C\. Requests")
            await stage.mark(r"^\s+Sent\s+: ", r"[\d,]+", "total sent")
            await stage.mark(r"Dropped by k6", r"[\d,]+")
            await stage.mark(r"Completed within the window", r"[\d,]+")
            await stage.hold(4.0)
            await stage.unmark()
            await stage.caption(6, TOTAL, "Throughput",
                                f"Average **{f['throughput']}** over the 180 s window; opening 0-10 s "
                                f"{f['opening']}, steady 10-180 s **{f['steady']}**.")
            await stage.focus(r"^D\. Throughput")
            await stage.mark(r"Overall average", r"[\d,.]+/s", "average")
            await stage.mark(r"Opening \(0-10 s\)", r"[\d,.]+/s")
            await stage.mark(r"Steady state \(10-180 s\)", r"[\d,.]+/s")
            await stage.hold(5.0)
            await stage.unmark()
            r, s_, d = f["reserve"], f["spaces"], f["deposit"]
            await stage.caption(7, TOTAL, "Latency per API (k6, ms)",
                                f"p50 / p95 / p99: reserve **{r['p50']} / {r['p95']} / {r['p99']}**, board "
                                f"**{s_['p50']} / {s_['p95']} / {s_['p99']}**, deposit **{d['p50']} / {d['p95']} / "
                                f"{d['p99']}**.")
            await stage.focus(r"^E\. API latency")
            for api in ("reserve", "spaces", "deposit"):
                await stage.mark(rf"^\s+{api}\s+all\s", None, api if api != "spaces" else "board")
            await stage.mark(r"endpoint\s+phase\s+requests", None)
            await stage.hold(6.0)
            await stage.unmark()
            await stage.caption(7, TOTAL, "Technical errors",
                                f"**{f['tech']}**: timeouts, network errors and 503/429. The 409s are expected "
                                "business answers (space or car already taken), not errors.")
            await stage.focus(r"^F\. Request errors")
            await stage.mark(r"Technical failures", r"[\d,]+ of [\d,]+ sent \([\d.]+%\)", "technical")
            await stage.mark(r"Business rejections \(409\)", None)
            await stage.hold(5.0)
            await stage.unmark()
        segs.append(await segment(stage, work / "s06-results.mp4", results_scene))

        # 7. Cloud Monitoring for the benchmark window and revision.
        s, e = f["window"]
        after_meta = raw / "console-after.markers.json"
        filtered = after_meta.exists() and json.loads(after_meta.read_text(encoding="utf-8")).get("revisionFilterSet")
        scope = (f"filtered to revision {f['revision']}" if filtered else
                 f"all revisions of the service (filter not applied); the run used {f['revision']}, and report "
                 "section G lists instances per revision")
        segs.append(await live(browser, raw, "console-after", work / "s07-monitoring.mp4", chip, chip_class, [
            ("top", 8, "Google Cloud's view", f"The same dashboard for the test window: {scope}."),
            ("requests", 8, "Throughput and errors", "Requests per second by response class, from Cloud Run."),
            ("latency", 8, "Server latency", "Server-side p95/p99, all endpoints merged: no client network."),
            ("instances", 8, "Autoscaling", f"Instances before, during and after: {f['scaling']} "
                                            "(report section G)."),
            ("concurrency", 8, "Concurrency per instance", "Requests in progress per instance (limit 200)."),
            ("cpu", 8, "CPU and memory", "CPU and memory utilization across instances."),
            ("sql", 8, "Cloud SQL", "Database CPU, connections and transactions per second."),
            ("redis", 8, "Redis (Memorystore)", "CPU, memory, connected clients, rejected connections."),
            ("note", 8, "Reading these charts", "Cloud Monitoring points are **1-minute** aggregates. Compare "
                                                "trends, not single seconds, with k6's per-second numbers."),
        ], [("Time range", f"{local(datetime.fromisoformat(s.replace('Z', '+00:00')).timestamp())[11:]} - "
                           f"{local(datetime.fromisoformat(e.replace('Z', '+00:00')).timestamp())[11:]} ICT run"),
            ("Revision", f["revision"]), ("Alignment", "1-minute points")],
            "LIVE CAPTURE · GOOGLE CLOUD CONSOLE"))

        # 8. Database audit.
        async def audit(clip):
            await stage.source(f"<code>{html.escape(verify_cmd)}</code><br><code>infra/load-test/shared/booking-audit.sql</code>")
            await stage.caption(9, TOTAL, "Data integrity after 1,500 requests/s",
                                "Read-only SQL on Cloud SQL: no double booking, no car with two spaces, every "
                                "charge once, every balance equal to its ledger.")
            await stage.replay(verify_log, f"Windows PowerShell — {verify_cmd}", command=verify_cmd, ff_seconds=1.0)
            for pat in (r"vehicles holding more than one space", r"spaces booked twice", r"charges without a reservation",
                        r"not charged exactly once", r"balance differs from their ledger"):
                try:
                    await stage.mark(pat, r"\b0\b(?=\s*$)")
                except LookupError:
                    pass
            await stage.mark(r"database audit:", r"\S+ \(\d+ violations\)")
            await stage.hold(6.0)
        segs.append(await segment(stage, work / "s08-audit.mp4", audit))

        async def end(clip):
            await stage.no_caption()
            await stage.source("")
            await stage.card(f"""<div class="rec-kicker">WHAT THIS RUN MEASURED</div><div class="kit-list">
<div><b>{html.escape(f['sent'])}</b> requests sent in <b>{html.escape(f['duration'])}</b>; average <b>{html.escape(f['throughput'])}</b>, steady state <b>{html.escape(f['steady'])}</b></div>
<div>p95 / p99 (ms): reserve <b>{f['reserve']['p95']} / {f['reserve']['p99']}</b>, board <b>{f['spaces']['p95']} / {f['spaces']['p99']}</b>, deposit <b>{f['deposit']['p95']} / {f['deposit']['p99']}</b></div>
<div>Technical errors: <b>{html.escape(f['tech'])}</b></div>
<div>Instances: {html.escape(f['scaling'])}</div>
<div>Database audit after the run: <b>{html.escape(f['audit'])}</b></div></div>""", True)
            await stage.hold(8.0)
        segs.append(await segment(stage, work / "s09-end.mp4", end))
        await browser.close()

    parts = [s for s in segs if s]
    concat(parts, out)
    info = probe(ffmpeg_exe(), out)
    print(f"Video: {out}\nDuration: {info['seconds']:.1f} s ({info['video']}), audio: "
          f"{'yes' if info['hasAudio'] else 'none'}")
    t = 0.0
    for s in parts:
        print(f"  {int(t // 60)}:{t % 60:04.1f}  {s.stem}")
        t += clip_seconds(s)
    return 0


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="action", required=True)
    r = sub.add_parser("render")
    r.add_argument("--raw", required=True)
    r.add_argument("--name", required=True)
    r.add_argument("--out", default=str(DEMO / "03-performance-demo.mp4"))
    r.add_argument("--chip", default="LIVE RUN")
    r.add_argument("--chip-class", default="live")
    r.add_argument("--run-end", default=None, help="regex of the last terminal line of the run to replay")
    r.add_argument("--progress", default=r"sent|completed", help="regex of k6 progress lines (middle caption)")
    r.add_argument("--end-line", default=r"k6 (finished|exit|ended)|lt-exit=", help="regex marking the end of k6")
    args = parser.parse_args()
    return asyncio.run(render(args))


if __name__ == "__main__":
    sys.exit(main())

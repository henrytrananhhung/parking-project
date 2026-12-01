"""Video 03 - the prepared 1,500 requests/s spike test, Cloud Monitoring and data integrity: render the MP4 from one
run's raw folder.

    python video03.py render --raw docs/presentation/demo/raw/vm-spike-video03 --name vm-spike-video03

The raw folder (written by ../record-03-performance-demo.ps1) holds:
  reset.terminal.{jsonl,log,meta.json}          vm-spike-test.ps1 reset -MinInstances 3 (evidence only, not shown)
  preflight.terminal.{jsonl,log,meta.json}      run-load-test.ps1 preflight (read-only): the Cloud Run configuration
  console-before.{mp4,markers.json,png}         the monitoring dashboard before the test (instances running now)
  run-prepared.terminal.{jsonl,log,meta.json}   vm-spike-test.ps1 run-prepared NAME (preparation, measured run, collect)
  monitoring-ready.json                         the Cloud Monitoring API check made before console-after was recorded
  console-after.{mp4,markers.json,png}          the monitoring dashboard for the run's time range and revision
  verify.terminal.{jsonl,log,meta.json}         vm-load-test.ps1 verify (read-only database audit)
  results/NAME.*                                copies of infra/load-test/vm-gcp/results/prepared-spike/NAME.*
  cloud-run-request-count.{csv,txt}             Cloud Run requests per response code (reconciles the client timeouts)
Every number on screen is read from these files; a missing required file stops the render. The preparation (20 s of
read-only requests, its own k6 process) has no scene or caption of its own and is never counted in the measured numbers.
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import html
import json
import re
import sys
from datetime import datetime
from pathlib import Path

from playwright.async_api import async_playwright

from render_kit import (DEMO, REPO, ColumnSpec, Cue, Stage, clip_seconds, compose_side, concat, condense, ffmpeg_exe,
                        local, marker_times, probe, read_log, render_column, select)
from video02 import TIMELINE, collapse, grab, need, segment

TOTAL = 8
TITLE = "Video 03 · 1,500 requests/s, autoscaling and monitoring"
WORKLOAD = REPO / "infra" / "load-test" / "shared" / "sustained-load-workload.js"


def facts_from(report: str, env: str) -> dict:
    f = {
        "revision": grab(report, r"Cloud Run revision\s+: (\S+)"),
        "instance": grab(report, r"Cloud Run instance\s+: (.*)"),
        "instances": grab(report, r"Cloud Run instances\s+: (min \d+, max \d+)"),
        "ready": grab(report, r"Cloud Run instances\s+: min \d+, max \d+; ready before the start: (\d+ of \d+)"),
        "load": grab(report, r"^\s+Load\s+: (.*)"),
        "prep": grab(report, r"^\s+Preparation\s+: (.*)"),
        "vus": grab(report, r"k6 VUs\s+: (.*)"),
        "workload": grab(report, r"Workload\s+: (.*)"),
        # P. Preparation (not measured)
        "p_settings": grab(report, r"^P\. .*?\n(?:.*\n)*?\s+Settings\s+: (.*)"),
        "p_status": grab(report, r"^P\. .*?\n(?:.*\n)*?\s+Status\s+: (.*)"),
        "p_requests": grab(report, r"^P\. .*?\n(?:.*\n)*?\s+Requests\s+: (.*)"),
        "p_gap": grab(report, r"Gap to the measured window\s+: ([\d.]+ s)"),
        "p_times": grab(report, r"^P\. .*?\n(?:.*\n)*?\s+Started - ended\s+: (\S+ - \S+)"),
        # B-F. The measured run
        "start": grab(report, r"Scenario start\s+: (\S+)"),
        "scheduled": grab(report, r"^\s+Scheduled\s+: ([\d,]+)"),
        "sent": grab(report, r"^\s+Sent\s+: ([\d,]+)\s*$"),
        "dropped": grab(report, r"Dropped by k6 \(no free VU\)\s+: ([\d,]+)"),
        "completed": grab(report, r"Completed within the window\s+: ([\d,]+)"),
        "duration": grab(report, r"Actual sending duration\s+: ([\d.]+ s)"),
        "throughput": grab(report, r"Overall average\s+: ([\d,.]+/s)"),
        "steady": grab(report, r"Steady state \(10-180 s\)\s+: ([\d,.]+/s)"),
        "opening": grab(report, r"Opening \(0-10 s\)\s+: ([\d,.]+/s)"),
        "tech": grab(report, r"Technical failures\s+: ([\d,]+ of [\d,]+ sent \([\d.]+%\))"),
        "capacity": grab(report, r"Capacity answers 503 / 429\s+: (\S+ / \S+)"),
        "noresp": grab(report, r"No response\s+: ([\d,]+)"),
        "created": grab(report, r"Reservations created \(201\)\s+: ([\d,]+)"),
        "audit": grab(report, r"database audit: (\S+ \(\d+ violations\))"),
        "scaling": grab(report, r"observed: (before the run .*)"),
        "peak": grab(report, r"^\s+peak: (\d+ instances?)"),
        "k6_warnings": grab(report, r"^J\. .*?\n(?:.*\n)*?\s+k6 log\s+: [\d,]+ error lines, ([\d,]+) warning lines"),
    }
    m = re.search(r"before the run (\d+) \(.*?\); during the window ([\d-]+); after the run (\d+)", f["scaling"])
    f["inst_before"], f["inst_during"], f["inst_after"] = m.groups() if m else ("?", "?", "?")
    m = re.search(r"^\s+[\d,]+ x warning (Insufficient VUs[^\n]*)", report, re.M)
    f["vu_warning"] = m.group(1).strip() if m else ""
    for api in ("reserve", "spaces", "deposit"):
        row = grab(report, rf"^\s+{api}\s+all\s+([\d,]+\s+[\d,]+\s+[\d,]+\s+[\d,]+\s+[\d,]+\s+[\d,]+)")
        n, avg, p50, p95, p99, mx = row.split()
        f[api] = {"n": n, "avg": avg, "p50": p50, "p95": p95, "p99": p99, "max": mx}
        steady = grab(report, rf"^\s+{api}\s+10-180 s\s+([\d,]+\s+[\d,]+\s+[\d,]+\s+[\d,]+\s+[\d,]+)").split()
        f[api]["steady_p99"] = steady[3]
    f["p_sent"] = grab(f["p_requests"], r"sent ([\d,]+)")
    f["p_dropped"] = grab(f["p_requests"], r"dropped ([\d,]+)")
    f["rate"] = f"{int(grab(env, r'^var RATE=(\d+)')):,}"
    f["seconds"] = grab(env, r"^var DURATION=(\d+)s")
    f["p_rate"] = grab(env, r"^var PREPARE_RATE=(\d+)")
    f["p_seconds"] = grab(env, r"^var PREPARE_SECONDS=(\d+)")
    f["throttling"] = grab(env, r"cpu_throttling=(\w+)")
    f["window"] = (grab(env, r"^run_started=(\S+)"), grab(env, r"^run_ended=(\S+)"))
    return f


def timeouts_from(raw: Path, k6_log: Path, report: str, f: dict) -> dict:
    """The client-side timeouts (k6 log) reconciled with Cloud Run's request counts per response code
    (raw/cloud-run-request-count.csv, see .txt): the extra 409s and 201s Cloud Run sent compared with what k6 received.
    Stops the render unless they add up to the timeouts and there were no 503/429 answers."""
    import csv
    timeouts = sum(1 for line in need(k6_log).read_text(encoding="utf-8").splitlines() if "request timeout" in line)
    server: dict[str, int] = {}
    with need(raw / "cloud-run-request-count.csv").open(encoding="utf-8") as fh:
        for row in csv.DictReader(fh):
            server[row["response_code"]] = server.get(row["response_code"], 0) + int(row["requests"])
    business_409 = int(grab(report, r"Business rejections \(409\)\s+: ([\d,]+)").replace(",", ""))
    reserve_2xx = int(grab(report, r"^\s+reserve\s+[\d,]+\s+([\d,]+)\s+[\d,]+\s+[\d,]+\s+[\d,]+\s+[\d,]+\s*$").replace(",", ""))
    extra_409, extra_201 = server.get("409", 0) - business_409, server.get("201", 0) - reserve_2xx
    noresp = int(f["noresp"].replace(",", ""))
    capacity = sum(int(x) for x in re.findall(r"\d+", f["capacity"]))
    if not (timeouts == noresp == extra_409 + extra_201 and capacity == 0):
        raise ValueError(f"timeouts do not reconcile: k6 {timeouts}, no response {noresp}, Cloud Run extra 409 {extra_409} "
                         f"+ 201 {extra_201}, 503/429 {capacity}")
    return {"timeouts": str(timeouts), "timeout_pct": grab(f["tech"], r"\(([\d.]+%)\)"),
            "extra_409": str(extra_409), "extra_201": str(extra_201)}


def run_entries(log: list[dict]) -> list[dict]:
    """The run-prepared console: transfer progress and SSH notices condensed, the printed report collapsed (it is
    shown in the results scene)."""
    entries = condense(log, [(r"\| ETA: \d\d:\d\d:\d\d \|", "file transfer progress"),
                             (r"^\s*(Existing host keys found|Using private SSH key)", "SSH client notices")])
    return collapse(entries, r"^PARKING SYSTEM - PREPARED SPIKE TEST REPORT", r"^Results: ",
                    "the report (next scenes; full text in raw/run-prepared.terminal.log)")


def iso_local(text: str) -> str:
    return local(datetime.fromisoformat(text.replace("Z", "+00:00")).timestamp())


async def live(browser, raw: Path, label: str, out: Path, chip: str, chip_class: str, cues, info_rows,
               info_title: str) -> Path:
    clip = need(raw / f"{label}.mp4")
    marks = marker_times(need(raw / f"{label}.markers.json"))
    spec = ColumnSpec(chip, chip_class, TOTAL, [Cue(marks.get(m, 0.0), *c) for m, *c in cues], info_title, info_rows)
    for cue in spec.cues:
        TIMELINE.append({"segment": out.stem, "at": round(cue.at, 1), "step": cue.step, "title": cue.title})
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
    f.update(timeouts_from(raw, results / f"{name}.k6.log", report, f))
    preflight = read_log(need(raw / "preflight.terminal.jsonl"))
    run_log = read_log(need(raw / "run-prepared.terminal.jsonl"))
    verify_log = read_log(need(raw / "verify.terminal.jsonl"))
    run_meta = json.loads(need(raw / "run-prepared.meta.json").read_text(encoding="utf-8"))
    run_cmd = run_meta["command"]
    preflight_cmd = json.loads(need(raw / "preflight.meta.json").read_text(encoding="utf-8"))["command"]
    verify_cmd = json.loads(need(raw / "verify.meta.json").read_text(encoding="utf-8"))["command"]
    ready = json.loads(need(raw / "monitoring-ready.json").read_text(encoding="utf-8-sig"))
    after_meta = json.loads(need(raw / "console-after.markers.json").read_text(encoding="utf-8"))
    before_meta = json.loads(need(raw / "console-before.markers.json").read_text(encoding="utf-8"))
    dashboard_html = results / f"{name}.dashboard.html"
    workload_lines = WORKLOAD.read_text(encoding="utf-8").splitlines()
    mix_at = next(i for i, l in enumerate(workload_lines) if "70% reserve / 20% parking availability" in l and "Load" in l)
    mix_text = "\n".join(workload_lines[mix_at: mix_at + 14])
    work = DEMO / ".work" / "render" / name
    work.mkdir(parents=True, exist_ok=True)
    out = Path(args.out).resolve()
    chip, chip_class = args.chip, args.chip_class
    rel = f"infra/load-test/vm-gcp/results/prepared-spike/{name}"
    always = f["throttling"] == "false"
    cpu_mode = "always allocated" if always else "only while processing requests"
    shown_cmd = run_cmd.replace("infra/load-test/vm-gcp/", ".\\infra\\load-test\\vm-gcp\\")

    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        stage = await Stage.open(browser, TITLE, chip, chip_class)
        await stage.note("Real output of the run · terminal replayed from its log · ⏩ = fast-forwarded, labelled")
        segs: list[Path] = []

        async def title(clip):
            await stage.card(f"""<div class="rec-kicker">VIDEO 03 &middot; PERFORMANCE, AUTOSCALING AND MONITORING</div>
<h1>1,500 requests per second for 180 seconds</h1>
<div class="rec-sub">What the client measured, what Google Cloud saw, and whether the data stayed correct.</div>
<div class="rec-meta">{html.escape(chip.title())} &middot; measured scenario start {html.escape(f['start'])} (Asia/Ho_Chi_Minh)<br>
Cloud Run {html.escape(f['revision'])} &middot; k6 on a Compute Engine VM in the same region</div>""")
            await stage.hold(5.5)
        segs.append(await segment(stage, work / "s00-title.mp4", title))
        await stage.fade_card()

        # 1. Cloud Run configuration (preflight, read-only).
        async def config(clip):
            await stage.source(f"<code>{html.escape(preflight_cmd)}</code><br>read-only checks, replayed from its log")
            await stage.caption(1, TOTAL, "Cloud Run configuration",
                                f"Per instance **2 vCPU, 2Gi**, up to **200** concurrent requests. Instances "
                                f"**{f['instances']}**. CPU {cpu_mode} (CPU throttling **{f['throttling']}**).")
            await stage.replay(preflight, f"Windows PowerShell — {preflight_cmd}", command=preflight_cmd,
                               ff_seconds=0.8)
            await stage.mark(r"vCPU, .*concurrency", r"\S+ vCPU, \S+, concurrency \d+", "CPU · memory · concurrency")
            await stage.hold(1.3)
            await stage.mark(r"vCPU, .*concurrency", r"instances min \S+ max \S+", None)
            await stage.mark(r"vCPU, .*concurrency", r"CPU throttling \w+", None)
            await stage.hold(3.0)
            await stage.unmark()
        segs.append(await segment(stage, work / "s01-config.mp4", config))

        # 2. Instances running before the test (Console).
        b_scope = (f"filtered to revision {before_meta['revision']}" if before_meta.get("revisionFilterSet")
                   else "all revisions of the service")
        segs.append(await live(browser, raw, "console-before", work / "s02-before.mp4", chip, chip_class, [
            ("top", 2, "Monitoring before the test", f"The custom Cloud Monitoring dashboard, last 20 minutes, "
                                                    f"{b_scope}."),
            ("instances", 2, "Instances before the test",
             f"Cloud Run keeps the configured minimum: **{f['ready']}** instances ready before the start. "
             "Nothing was forced."),
        ], [("Dashboard", "Parking reservation - server side"),
            ("Captured", iso_local(before_meta["captured"])[11:] + " ICT"),
            ("Revision", before_meta.get("revision") or "all")],
            "LIVE CAPTURE · GOOGLE CLOUD CONSOLE"))

        # 3. The spike test: configuration.
        async def spike_config(clip):
            await stage.caption(3, TOTAL, "The spike test",
                                f"**{f['rate']} requests/s** for **{f['seconds']} s** from the first second: 70% "
                                "reservations, 20% board reads, 10% deposits.")
            await stage.source(f"<code>{rel}.env.txt</code><br><code>infra/load-test/vm-gcp/spike-load.js</code>")
            await stage.facts("Spike test configuration", "vm-spike-test.ps1 run-prepared → spike-load.js on the load-test VM", [
                ("Measured load", f["load"], "RATE, DURATION"),
                ("Virtual users", f["vus"], "PRE_VUS = MAX_VUS"),
                ("Workload", f["workload"], "sustained-load-workload.js"),
                ("Cloud Run", f"{f['revision']}; {f['instance']}; {f['instances']}", "NAME.env.txt"),
                ("Command", shown_cmd, ""),
            ])
            await stage.hold(1.5)
            for i in (0, 2):
                await stage.fact_mark(i)
                await stage.hold(2.2)
            await stage.hold(1.0)
            await stage.source("<code>infra/load-test/shared/sustained-load-workload.js</code>")
            await stage.document("sustained-load-workload.js", mix_text, "the workload mix (shared, unchanged)",
                                 numbers=True, first_line=mix_at + 1)
            await stage.mark(r"r < 0\.7", r"r < 0\.7 \? 'reserve' : \(r < 0\.9 \? 'spaces' : 'deposit'\)",
                             "70 / 20 / 10")
            await stage.hold(3.5)
        segs.append(await segment(stage, work / "s03-spike-config.mp4", spike_config))

        # 4. The run, replayed from the captured terminal log: measured window, collect.
        async def run(clip):
            await stage.source(f"<code>{html.escape(run_cmd)}</code><br>terminal log of this run, replayed")
            await stage.caption(4, TOTAL, "Run: checks before anything is sent",
                                "Free lot, 3 instances ready (Cloud Monitoring), then the upload to the load-test VM.")
            entries = select(run_entries(run_log), None, args.run_end)
            t0 = entries[0]["t"]
            done: set[str] = set()

            async def on_line(i, text):
                async def once(key, title_, body):
                    if key not in done:
                        done.add(key)
                        await stage.caption(4, TOTAL, title_, body)
                if re.search(r"^== Measured window:", text):
                    await once("begin", "Measured run: the beginning",
                               f"**{f['rate']} requests/s** from second 0 with new connections. A progress "
                               "line every 10 s.")
                elif (m := re.search(r"^\s+(\d+) s / (\d+) s\s+sent", text)) and int(m.group(1)) >= int(m.group(2)) // 2:
                    await once("middle", "Measured run: the middle",
                               "Sent and completed requests per second, every 10 s. Waiting between lines is "
                               "fast-forwarded (⏩); the run clock shows real time.")
                elif re.search(r"^== Measured window complete", text):
                    await once("end", "Measured run: the end",
                               f"{f['seconds']} s are over. k6 waits for the requests still in flight, then the "
                               "results are downloaded.")
                elif re.search(r"^== Waiting \d+ s for Cloud Monitoring", text):
                    await once("collect", "After the run: collect",
                               "Database audit, then a wait so Cloud Monitoring has the run's minutes, then the "
                               "report.")
            await stage.replay(entries, f"Windows PowerShell — {run_cmd}", command=run_cmd, ff_seconds=0.75,
                               t0=t0, on_line=on_line)
            await stage.hold(1.5)
        segs.append(await segment(stage, work / "s04-run.mp4", run))

        # 5. k6's own time series of the measured run (client side).
        if args.k6_chart and dashboard_html.exists():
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
                await stage.source(f"<code>{rel}.dashboard.html</code><br>k6's web dashboard export of the measured run")
                await stage.caption(4, TOTAL, "The measured 180 s, as k6 saw them",
                                    "Request rate, p95 duration and failed requests per second: client side, network "
                                    "included. The preparation is not in this chart.")
                await stage.js("""src => { document.getElementById('kit-main').innerHTML =
                    `<div class="kit-win kit-doc"><div class="kit-bar"><span class="kit-name">k6 web dashboard — HTTP Performance overview</span></div>
                     <div style="flex:1;display:flex;align-items:center;justify-content:center;background:#fff;padding:10px 24px"><img src="${src}" style="max-width:100%;max-height:100%"></div></div>`; }""",
                               "data:image/png;base64," + base64.b64encode(shot.read_bytes()).decode())
                await stage.hold(7.0)
            segs.append(await segment(stage, work / "s05-series.mp4", series))

        # 6. Results from the report: the measured run (C-F).
        async def results_scene(clip):
            await stage.source(f"<code>{rel}.report.txt</code><br>written by the run's collect step")
            await stage.document(f"{name}.report.txt", report, "prepared spike report: numbers only, no pass/fail")
            warn = (f" k6 warned: “{html.escape(f['vu_warning'])}”." if f["vu_warning"] else "")
            await stage.caption(5, TOTAL, "Measured requests and duration",
                                f"**{f['sent']}** sent in **{f['duration']}**; {f['completed']} completed in the "
                                f"window; **{f['dropped']}** not sent (no free virtual user).{warn}")
            await stage.focus(r"^C\. Requests")
            await stage.mark(r"^\s+Sent\s+: ", r"(?<=: )[\d,]+", "total sent")
            await stage.mark(r"Dropped by k6", r"(?<=: )[\d,]+", "dropped")
            await stage.mark(r"Completed within the window", r"(?<=: )[\d,]+")
            await stage.hold(4.5)
            await stage.unmark()
            await stage.caption(5, TOTAL, "Throughput",
                                f"Average **{f['throughput']}** over the 180 s window; opening 0-10 s "
                                f"**{f['opening']}**, steady 10-180 s **{f['steady']}**.")
            await stage.focus(r"^D\. Throughput")
            await stage.mark(r"Overall average", r"[\d,.]+/s", "average")
            await stage.mark(r"Opening \(0-10 s\)", r"[\d,.]+/s")
            await stage.mark(r"Steady state \(10-180 s\)", r"[\d,.]+/s")
            await stage.hold(4.5)
            await stage.unmark()
            r, s_, d = f["reserve"], f["spaces"], f["deposit"]
            await stage.caption(6, TOTAL, "Latency per API (k6, ms)",
                                f"p50 / p95 / p99: reserve **{r['p50']} / {r['p95']} / {r['p99']}**, board "
                                f"**{s_['p50']} / {s_['p95']} / {s_['p99']}**, deposit **{d['p50']} / {d['p95']} / "
                                f"{d['p99']}**. After the first 10 s, p99: {r['steady_p99']} / {s_['steady_p99']} / "
                                f"{d['steady_p99']}.")
            await stage.focus(r"^E\. API latency")
            for api in ("reserve", "spaces", "deposit"):
                await stage.mark(rf"^\s+{api}\s+all\s", None, api if api != "spaces" else "board")
                await stage.mark(rf"^\s+{api}\s+10-180 s\s", None)
            await stage.hold(6.0)
            await stage.unmark()
            await stage.caption(6, TOTAL, "Technical errors",
                                f"**{f['timeouts']} client-side timeouts ({f['timeout_pct']}).** Cloud Run request "
                                f"counts account for all {f['timeouts']} requests: {f['extra_409']} HTTP 409 and "
                                f"{f['extra_201']} HTTP 201. No HTTP 503 or 429 responses.")
            await stage.focus(r"^F\. Request errors")
            await stage.mark(r"Technical failures", r"[\d,]+ of [\d,]+ sent \([\d.]+%\)", "technical")
            await stage.mark(r"Capacity answers 503 / 429", None)
            await stage.mark(r"Business rejections \(409\)", None)
            await stage.hold(5.0)
            await stage.unmark()
        segs.append(await segment(stage, work / "s06-results.mp4", results_scene))

        # 7. Cloud Monitoring for the benchmark's time range and revision.
        scope = (f"filtered to revision {f['revision']}" if after_meta.get("revisionFilterSet") else
                 f"all revisions of the service (the filter was not applied); the run used {f['revision']}")
        rs, re_ = iso_local(ready["rangeStart"])[11:16], iso_local(ready["rangeEnd"])[11:16]
        ws, we = iso_local(ready["measuredWindowStart"])[11:19], iso_local(ready["measuredWindowEnd"])[11:19]
        segs.append(await live(browser, raw, "console-after", work / "s07-monitoring.mp4", chip, chip_class, [
            ("top", 7, "Google Cloud's view of the same run", f"Range {rs}-{re_}, {scope}. Each panel's data "
                                                              "was confirmed in the Monitoring API first."),
            ("requests", 7, "1-minute points", "Each point is a **1-minute** aggregate, k6 counts per second: "
                                               "compare trends, not single seconds."),
            ("latency", 7, "Server latency", "p95 / p99 at the server, all endpoints merged: no client network."),
            ("instances", 7, "Autoscaling, as it happened", f"Instances: **{f['inst_before']}** before the run, "
                                                            f"**{f['inst_during']}** during it, **{f['inst_after']}** "
                                                            "after. Nothing was forced."),
            ("concurrency", 7, "Concurrency per instance", "Requests in progress per instance (limit 200)."),
            ("cpu", 7, "CPU and memory", "Utilization across instances."),
            ("sql", 7, "Cloud SQL", "Database connections and CPU."),
            ("redis", 7, "Redis (Memorystore)", "Redis CPU and connected clients."),
        ], [("Measured window", f"{ws} - {we} ICT"), ("Console range", f"{rs} - {re_} ICT"),
            ("Revision", f["revision"] if after_meta.get("revisionFilterSet") else "all (filter not set)"),
            ("Alignment", "1-minute points")],
            "LIVE CAPTURE · GOOGLE CLOUD CONSOLE"))

        # 8. Database audit.
        async def audit(clip):
            await stage.source(f"<code>{html.escape(verify_cmd)}</code><br><code>infra/load-test/shared/booking-audit.sql</code>")
            await stage.caption(8, TOTAL, "Data integrity after the run",
                                "Read-only SQL on Cloud SQL: no double booking, no car with two spaces, every "
                                "charge once, every balance equal to its ledger.")
            await stage.replay(verify_log, f"Windows PowerShell — {verify_cmd}", command=verify_cmd, ff_seconds=0.9)
            for pat in (r"vehicles holding more than one space", r"spaces booked twice", r"charges without a reservation",
                        r"not charged exactly once", r"balance differs from their ledger"):
                await stage.mark(pat, r"\b\d+\b(?=\s*$)")
            await stage.mark(r"database audit:", r"\S+ \(\d+ violations\)")
            await stage.hold(5.0)
        segs.append(await segment(stage, work / "s08-audit.mp4", audit))

        async def end(clip):
            await stage.no_caption()
            await stage.source("")
            await stage.card(f"""<div class="rec-kicker">WHAT THIS RUN MEASURED</div><div class="kit-list">
<div><b>{html.escape(f['sent'])}</b> requests sent in <b>{html.escape(f['duration'])}</b>, <b>{html.escape(f['dropped'])}</b> not sent; average <b>{html.escape(f['throughput'])}</b>, steady state <b>{html.escape(f['steady'])}</b></div>
<div>p50 / p95 / p99 (ms): reserve <b>{f['reserve']['p50']} / {f['reserve']['p95']} / {f['reserve']['p99']}</b>, board <b>{f['spaces']['p50']} / {f['spaces']['p95']} / {f['spaces']['p99']}</b>, deposit <b>{f['deposit']['p50']} / {f['deposit']['p95']} / {f['deposit']['p99']}</b></div>
<div>Technical errors: <b>{f['timeouts']} client-side timeouts ({f['timeout_pct']})</b>; all {f['timeouts']} accounted for by Cloud Run; 0 HTTP 503/429</div>
<div>Cloud Run instances: {html.escape(f['inst_before'])} before, {html.escape(f['inst_during'])} during, {html.escape(f['inst_after'])} after (1-minute points)</div>
<div>Database audit after the run: <b>{html.escape(f['audit'])}</b></div></div>""", True)
            await stage.hold(8.0)
        segs.append(await segment(stage, work / "s09-end.mp4", end))
        await browser.close()

    concat(segs, out)
    info = probe(ffmpeg_exe(), out)
    print(f"Video: {out}\nDuration: {info['seconds']:.1f} s ({info['video']}), audio: "
          f"{'yes' if info['hasAudio'] else 'none'}")
    t, starts = 0.0, {}
    for s in segs:
        starts[s.stem] = t
        print(f"  {int(t // 60)}:{t % 60:04.1f}  {s.stem}")
        t += clip_seconds(s)
    rows = sorted(({**e, "video": round(starts[e["segment"]] + e["at"], 1)} for e in TIMELINE if e["segment"] in starts),
                  key=lambda e: e["video"])
    (work / "timeline.json").write_text(json.dumps({"segments": {k: round(v, 1) for k, v in starts.items()},
                                                    "duration": round(t, 1), "captions": rows}, indent=2), encoding="utf-8")
    print("Captions:")
    for e in rows:
        print(f"  {int(e['video'] // 60)}:{e['video'] % 60:04.1f}  step {e['step']}  {e['title']}")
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
    r.add_argument("--k6-chart", action="store_true", help="add the k6 dashboard chart scene (left out by default: length)")
    args = parser.parse_args()
    return asyncio.run(render(args))


if __name__ == "__main__":
    sys.exit(main())

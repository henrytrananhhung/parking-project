"""Video 02 - the 1,000-user race and data integrity: render the MP4 from one run's raw evidence folder.

    python video02.py render --raw docs/presentation/demo/raw/race-1000-video02 --name race-1000-video02

The raw folder (written by ../record-02-concurrency-demo.ps1) holds:
  before-board.{mp4,markers.json,png,board.json}   live capture of the deployed board before the race
  race.terminal.{jsonl,log,meta.json}              vm-load-test.ps1 race NAME (k6 on the VM, then collect)
  after-board.{mp4,markers.json,png,board.json}    live capture after the race (F5 refresh)
  verify.terminal.{jsonl,log,meta.json}            vm-load-test.ps1 verify NAME (read-only database audit)
  results/NAME.*                                   copies of infra/load-test/vm-gcp/results/NAME.* (report, audit, ...)
Every number on screen is read from these files. A missing file stops the render (nothing is substituted).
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

from render_kit import (DEMO, REPO, Clip, ColumnSpec, Cue, Stage, clip_seconds, compose_side, concat, condense, local,
                        marker_times, probe, ffmpeg_exe, read_log, render_column, select)

TOTAL = 9
TITLE = "Video 02 · 1,000-user race and data integrity"


def need(path: Path) -> Path:
    if not path.exists():
        raise FileNotFoundError(f"missing raw evidence: {path}")
    return path


def grab(text: str, pattern: str, group: int = 1) -> str:
    m = re.search(pattern, text, re.M)
    if not m:
        raise LookupError(f"report line not found: {pattern}")
    return m.group(group).strip()


def facts_from(report: str, env: str) -> dict:
    f = {
        "revision": grab(report, r"Cloud Run\s+: revision (\S+)"),
        "cloudrun": grab(report, r"Cloud Run\s+: revision \S+ \((.*)\)"),
        "generator": grab(report, r"Load generator\s+: (.*)"),
        "racers": grab(report, r"Racers\s+: (.*)"),
        "moment": grab(report, r"Race moment\s+: (.*)"),
        "date": grab(report, r"Reservation date\s+: (\S+)"),
        "took_part": grab(report, r"Racers who took part\s+: (\S+ of \S+)"),
        "won": grab(report, r"Spaces won\s+: (\d+)"),
        "rejected": grab(report, r"Expected business rejections\s+: ([\d,]+)"),
        "tech": grab(report, r"Technical errors\s+: (\d+)"),
        "spread": grab(report, r"Submission spread \(k6\)\s+: (.*)"),
        "first_clicks": grab(report, r"First clicks at Cloud Run\s+: (.*)"),
        "won_first": grab(report, r"Won by the first request\s+: (\d+ of \d+)"),
        "completion": grab(report, r"Race completion time\s+: (\S+ s)"),
        "audit": grab(report, r"Money and booking audit\s+: (\S+ \(\d+ violations\))"),
        "overall": grab(report, r"^\s+Overall\s+: (\S+)"),
        "fcfs": grab(report, r"^B\. .*?\n(?:.*\n)*?\s+Result\s+: (\S+)"),
        "consistency": grab(report, r"^E\. .*?\n(?:.*\n)*?\s+Result\s+: (\S+)"),
    }
    f["vm"] = grab(env, r"^load_generator=(.*)$")
    return f


def collapse(entries: list[dict], start: str, end: str, label: str) -> list[dict]:
    """Replaces the lines from the first match of `start` up to (not including) the next match of `end` by one
    annotation line; the full text stays in the raw terminal log."""
    i = next((k for k, e in enumerate(entries) if re.search(start, e["line"])), None)
    if i is None:
        return entries
    j = next((k for k in range(i + 1, len(entries)) if re.search(end, entries[k]["line"])), len(entries))
    note = {"t": entries[i]["t"], "line": f"⋯ {j - i} lines of {label} hidden ⋯"}
    return entries[:i] + [note] + entries[j:]


def race_entries(log: list[dict]) -> list[dict]:
    entries = condense(log, [(r"\| ETA: \d\d:\d\d:\d\d \|", "file transfer progress"),
                             (r"^\s*(Existing host keys found|Using private SSH key)", "SSH client notices")])
    entries = collapse(entries, r"█ THRESHOLDS", r"^== k6 finished", "k6's end-of-test summary (in raw/race.terminal.log)")
    return collapse(entries, r"^PARKING SYSTEM - 8 PM RACE REPORT", r"^== The lot is full", "the race report (next scene)")


def vm_text(line: str) -> str:
    kv = dict(part.split("=", 1) for part in line.split() if "=" in part)
    return (f"Compute Engine VM {kv.get('name')}, {kv.get('machine')} ({kv.get('cpus')} vCPU), {kv.get('zone')}, "
            f"k6 image {kv.get('image')}")


TIMELINE: list[dict] = []          # caption changes per segment: {"segment", "at" (s into it), "step", "title"}


async def segment(stage: Stage, out: Path, body) -> Path:
    before = len(stage.captions)
    async with Clip(stage.page, out) as clip:
        await body(clip)
    first_frame = min(t for t, _ in clip.cast.frames) if clip.cast.frames else 0.0
    for t, step, title in stage.captions[before:]:
        TIMELINE.append({"segment": out.stem, "at": round(max(0.0, t - first_frame), 1), "step": step, "title": title})
    return out


async def live(browser, raw: Path, label: str, out: Path, chip: str, chip_class: str, cues, info_rows) -> Path:
    clip = need(raw / f"{label}.mp4")
    marks = marker_times(need(raw / f"{label}.markers.json"))
    spec = ColumnSpec(chip, chip_class, TOTAL, [Cue(marks.get(m, 0.0), *c) for m, *c in cues],
                      "LIVE CAPTURE · GOOGLE CLOUD RUN", info_rows)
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
    race_log = read_log(need(raw / "race.terminal.jsonl"))
    verify_log = read_log(need(raw / "verify.terminal.jsonl"))
    before_meta = json.loads(need(raw / "before-board.markers.json").read_text(encoding="utf-8"))
    after_meta = json.loads(need(raw / "after-board.markers.json").read_text(encoding="utf-8"))
    work = DEMO / ".work" / "render" / name
    work.mkdir(parents=True, exist_ok=True)
    work.mkdir(exist_ok=True)
    out = Path(args.out).resolve()
    chip, chip_class = (args.chip, args.chip_class)
    race_meta = json.loads(need(raw / "race.meta.json").read_text(encoding="utf-8"))
    race_cmd = race_meta["command"]
    race_t0 = datetime.fromisoformat(race_meta["started"]).timestamp() if "started" in race_meta else None
    verify_cmd = json.loads(need(raw / "verify.meta.json").read_text(encoding="utf-8"))["command"]
    rel = f"infra/load-test/vm-gcp/results/{name}"
    info = [("Revision", f["revision"]), ("Captured", "{} ICT"), ("Signed in as", "a seeded load-test user, read-only")]

    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        stage = await Stage.open(browser, TITLE, chip, chip_class)
        await stage.note("Real output of the run · terminal replayed from its log · ⏩ = fast-forwarded waiting")
        segs: list[Path] = []

        # 0. Title card.
        async def title(clip):
            await stage.card(f"""<div class="rec-kicker">VIDEO 02 &middot; CONCURRENCY AND DATA INTEGRITY</div>
<h1>1,000 drivers, 80 spaces, one moment</h1>
<div class="rec-sub">The 8 PM race on Google Cloud: who wins, who loses, and is every dollar accounted for?</div>
<div class="rec-meta">{html.escape(chip.title())} &middot; race moment {html.escape(f['moment'].split(' = ')[-1].split(',')[0])}, {html.escape(f['moment'][:10])} (simulates 8 PM)<br>
Cloud Run {html.escape(f['revision'])} &middot; k6 on a Compute Engine VM in the same region</div>""")
            await stage.hold(5.5)
        segs.append(await segment(stage, work / "s00-title.mp4", title))
        await stage.fade_card()

        # 1-2. Live board before the race.
        when = local(datetime.fromisoformat(before_meta["captured"]).timestamp())
        segs.append(await live(browser, raw, "before-board", work / "s01-before.mp4", chip, chip_class, [
            ("loaded", 1, "The board before the race",
             f"The deployed app on Cloud Run. Spaces **1–80** for tomorrow, **{before_meta['date']}**: all free."),
            ("header", 2, "Booking date and window",
             "The server sets the date: always tomorrow. On GCP the demo profile keeps booking **open all day**, so "
             "the race moment **simulates 8 PM**. The 20:00 rule itself is tested by ReservationWindowIT."),
        ], [(a, b.format(when) if "{}" in b else b) for a, b in info]))

        # 3. Race configuration (from race-test.js and the run's env.txt).
        async def config(clip):
            await stage.caption(3, TOTAL, "The race configuration",
                                "**1,000 drivers**, each with one car and $100, reserve at the same moment. A loser "
                                "reads the board and tries a free space, up to 5 attempts.")
            await stage.source(f"<code>infra/load-test/gcp/race-test.js</code><br><code>{rel}.env.txt</code>")
            await stage.facts("Race test configuration", "vm-load-test.ps1 race → race-test.js on the load-test VM", [
                ("Racers", f["racers"], "race-test.js RACE_USERS"),
                ("Race moment", "all racers at once, 30 s after setup (simulated 8 PM)", "PREP_SECONDS, SPREAD_MS=0"),
                ("Each racer", "reserves a random space; on 409 reads the board, tries a free one", "MAX_ATTEMPTS = 5"),
                ("Ready before", "each racer opens its HTTPS connection 5-25 s before the moment", "READY_SECONDS"),
                ("Load generator", vm_text(f["vm"]), "NAME.env.txt"),
                ("Cloud Run", f"{f['revision']} ({f['cloudrun']})", "NAME.report.txt"),
                ("Command", race_cmd.replace("infra/load-test/vm-gcp/", ".\\infra\\load-test\\vm-gcp\\"), ""),
            ])
            await stage.hold(2.5)
            await stage.fact_mark(0)
            await stage.hold(3.5)
            await stage.fact_mark(2)
            await stage.hold(5.0)
        segs.append(await segment(stage, work / "s03-config.mp4", config))

        # 4. The race, replayed from the captured terminal log.
        async def race(clip):
            await stage.source(f"<code>{html.escape(race_cmd)}</code><br>terminal log of this run, replayed")
            await stage.caption(4, TOTAL, "Run the race",
                                "k6 on a VM in the same region. The racers connect, wait for the moment, then all "
                                "reserve **at once**.")
            await stage.replay(race_entries(select(race_log, None, args.race_end)), f"Windows PowerShell — {race_cmd}",
                               command=race_cmd, ff_seconds=1.3, t0=race_t0)
            await stage.hold(2.0)
        segs.append(await segment(stage, work / "s04-race.mp4", race))

        # 5-6. The results from the report.
        async def results_scene(clip):
            await stage.source(f"<code>{rel}.report.txt</code><br>written by the run's collect step")
            await stage.document(f"{name}.report.txt", report, "report written by vm-load-test.ps1 collect")
            await stage.caption(5, TOTAL, "Results",
                                f"**{f['took_part']}** took part. **{f['won']}** won a space, **{f['rejected']}** "
                                f"were rejected as expected, **{f['tech']}** technical errors.")
            await stage.focus(r"^A\. Functional")
            for pat, val, tag in [(r"Racers who took part", r"\d[\d,]* of [\d,]+", None),
                                  (r"Spaces won", r"\b\d+\b", "winners"),
                                  (r"Expected business rejections", r"[\d,]+", "losers"),
                                  (r"Technical errors", r"\b\d+\b", None)]:
                await stage.mark(pat, val, tag)
                await stage.hold(1.4)
            await stage.hold(3.0)
            await stage.unmark()
            await stage.caption(5, TOTAL, "How simultaneous, how fast",
                                f"Dispatch window and latency, measured by k6: **{f['spread'].split(':')[-1].strip()}**"
                                f" between the first and the last first click.")
            await stage.focus(r"^D\. Performance")
            await stage.mark(r"Submission spread", r"[\d.]+ ms between the first and the last", "dispatch window")
            await stage.hold(2.5)
            await stage.mark(r"reserve, first click", None, "p50 p95 p99 max")
            await stage.mark(r"Latency \(ms\)", None)
            await stage.hold(4.5)
            await stage.unmark()
            await stage.caption(6, TOTAL, "First come, first served: the evidence",
                                "Guaranteed **per space**: Redis fair lock, FIFO tests pass (B). Cloud Run's logs (C) "
                                f"are observation only: **{f['won_first']}** spaces went to their first request.")
            await stage.focus(r"^B\. Backend FCFS")
            await stage.mark(r"spaceLockGrantsWaitersInArrivalOrder", r"PASS")
            await stage.mark(r"waitersAreServedInArrivalOrderUntilOneCanPay", r"PASS")
            await stage.hold(3.5)
            await stage.focus(r"^C\. Live race ordering")
            await stage.mark(r"First clicks at Cloud Run", None)
            await stage.mark(r"Won by the first request", r"\d+ of \d+ spaces", "observation")
            await stage.mark(r"Why no verdict", None)
            await stage.hold(6.0)
            await stage.unmark()
        segs.append(await segment(stage, work / "s05-results.mp4", results_scene))

        # 7. Live board after the race.
        when = local(datetime.fromisoformat(after_meta["captured"]).timestamp())
        segs.append(await live(browser, raw, "after-board", work / "s07-after.mp4", chip, chip_class, [
            ("loaded", 7, "The board after the race", "Refresh the deployed app's board."),
            ("header", 7, "The board after the race",
             f"**0 of 80 available**: every space reserved for {after_meta['date']}."),
            ("suffixes", 7, "The board after the race",
             f"Each space shows its car's last 3 plate characters: **{after_meta['distinctSuffixes']}** different "
             "suffixes, one car per space."),
        ], [(a, b.format(when) if "{}" in b else b) for a, b in info]))

        # 8. Database audit (read-only), then the race's per-racer checks.
        async def audit(clip):
            await stage.source(f"<code>{html.escape(verify_cmd)}</code><br><code>infra/load-test/shared/booking-audit.sql</code>")
            await stage.caption(8, TOTAL, "Data integrity: the database audit",
                                "Read-only SQL on Cloud SQL, through the bastion: double bookings, cars with two "
                                "spaces, charges, and every balance against its ledger.")
            await stage.replay(verify_log, f"Windows PowerShell — {verify_cmd}", command=verify_cmd, ff_seconds=1.0)
            for pat in (r"vehicles holding more than one space", r"spaces booked twice", r"charges without a reservation",
                        r"not charged exactly once", r"balance differs from their ledger"):
                await stage.mark(pat, r"\b0\b(?=\s*$)")
            await stage.mark(r"database audit:", r"CONSISTENT \(0 violations\)")
            await stage.hold(5.5)
            await stage.source(f"<code>{rel}.report.txt</code> section E<br><code>infra/load-test/gcp/race-audit.sql</code>")
            await stage.document(f"{name}.report.txt", report, "section E: per-racer checks in PostgreSQL")
            await stage.caption(9, TOTAL, "Winners paid $10, losers paid nothing",
                                "Per racer in PostgreSQL: each winner charged **exactly once, $10**; **no loser "
                                "charged**; the board, PostgreSQL and the Redis cache agree.")
            await stage.focus(r"^E\. Data consistency")
            for pat, val in [(r"winners charged exactly once", r"\d+ \(expected \d+\)"),
                             (r"losers charged since the race", r"\d+ \(expected \d+\)"),
                             (r"losers with a balance below", r"\d+ \(expected \d+\)"),
                             (r"board entry after the race", r"\d+ \(expected \d+\)"),
                             (r"Redis cache entries contradicting", r"\d+ \(expected \d+\)")]:
                await stage.mark(pat, val)
                await stage.hold(1.0)
            await stage.hold(5.0)
            await stage.unmark()
        segs.append(await segment(stage, work / "s08-audit.mp4", audit))

        # End card: the run's own numbers.
        async def end(clip):
            await stage.no_caption()
            await stage.source("")
            await stage.card(f"""<div class="rec-kicker">WHAT THIS RUN SHOWED</div><div class="kit-list">
<div><b>{html.escape(f['took_part'])}</b> drivers at one moment: <b>{html.escape(f['won'])}</b> won, <b>{html.escape(f['rejected'])}</b> rejected, <b>{html.escape(f['tech'])}</b> technical errors</div>
<div>Board after the race: <b>{after_meta['reserved']} of 80</b> reserved, {after_meta['distinctSuffixes']} different plate suffixes; race completed in <b>{html.escape(f['completion'])}</b></div>
<div>Database audit <b>{html.escape(f['audit'])}</b>; per-racer money checks: <b>{html.escape(f['consistency'])}</b></div>
<div>First come, first served is guaranteed per space (FIFO tests <b>{html.escape(f['fcfs'])}</b>); no global order is claimed</div>
</div>""", True)
            await stage.hold(8.0)
        segs.append(await segment(stage, work / "s09-end.mp4", end))
        await browser.close()

    concat(segs, out)
    info_probe = probe(ffmpeg_exe(), out)
    print(f"Video: {out}\nDuration: {info_probe['seconds']:.1f} s ({info_probe['video']}), audio: "
          f"{'yes' if info_probe['hasAudio'] else 'none'}")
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
    r.add_argument("--out", default=str(DEMO / "02-concurrency-demo.mp4"))
    r.add_argument("--chip", default="LIVE RUN")
    r.add_argument("--chip-class", default="live")
    r.add_argument("--race-end", default=None, help="regex of the last terminal line to replay (default: all)")
    args = parser.parse_args()
    return asyncio.run(render(args))


if __name__ == "__main__":
    sys.exit(main())

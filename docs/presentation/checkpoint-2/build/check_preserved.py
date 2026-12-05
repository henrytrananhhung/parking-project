"""Read-only check: the cost-optimization deck survives in checkpoint-2.pptx.

1. Appendix (cost A1–A14 -> checkpoint-2 G2–G15, slides 24–37): compared shape by shape, word for word. Allowed
   differences: appendix labels (A1–A14 -> G2–G15), slide numbers, the kicker, the layout footer, the zone badge and
   footer links. Every note line must appear in the new notes; only headings may differ.
2. Main cost slides (cost 1–5 -> checkpoint-2 6–10): redesigned for checkpoint 2 (approved 4 Dec revision: financial
   result first, simplified Cloud Run slide, decision table). They are not compared shape by shape. Instead:
   a. FACTS: every number of the old slides keeps its metric, unit, test and configuration context. Each fact names
      numbers and context patterns that must occur together in ONE unit of the new deck: one text shape, one table row,
      one chart, or one speaker-note line of slides 6–10, on slides 6–10 or the G zone (23–37). A number that is
      merely somewhere in the deck does not count. Charts: the same series values (and the same run dates).
      Coverage: every significant number of the old slides (a decimal, a thousands separator, or >= 10), and every
      chart value, must be claimed by a fact of that slide, so nothing is dropped silently. Small integers (0–9, as
      in "2 vCPU", "1 GB") are context words and are checked inside the facts' patterns.
   b. Notes: every old label, Q&A and evidence line must appear in the new notes of the same slide. Only the spoken
      SAY lines and the target time were rewritten (new SAY, SHOW, KEY, TIME for the redesign).
Documented corrections, made in the checkpoint-2 copy only (the cost deck itself is not changed):
  N6 (docs/presentation/requirement-verification.md: "maintain normal operation under 1,500 TPS for three consecutive
  minutes"): the cost deck said the original requirements set "no latency or throughput target", and that every
  original requirement was met in all four 1.5 GiB runs. The functional requirements were, but N6 was not shown: the
  only 3-minute run (mem15-sus-1) averaged 99.78% of 1,500 req/s yet dropped 519 requests, had 19 x 503 and failed the
  k6 check. Corrected: the run15 requirements label, two Q&A answers, the A7 (G8) bullet and the A7 point.
  "Confirmed": the rec label "$69.02 is confirmed by validation" -> the change is validated; the saving is an estimate.
The check requires the corrected text instead of the original (SLIDE_CORRECTIONS, NOTE_CORRECTIONS).
Usage: python check_preserved.py <cost-optimization.pptx> <checkpoint-2.pptx>
"""
import re
import sys

from pptx import Presentation

sys.stdout.reconfigure(encoding="utf-8")
old = list(Presentation(sys.argv[1]).slides)
new = list(Presentation(sys.argv[2]).slides)
APPENDIX_PAIRS = list(zip(range(7, 21), range(24, 38)))
MAIN_PAIRS = list(zip(range(1, 6), range(6, 11)))
FACT_SLIDES = list(range(6, 11)) + list(range(23, 38))

# old slide text -> corrected slide text (cost A7 = G8 bullets)
SLIDE_CORRECTIONS = {
    "Original requirements met in all 4 runs: audit consistent, exactly 80 reservations, demo data unchanged, 0 OOM, memory ≤ 85% in every minute. Configuration: 2 vCPU / 1,536 MiB, explicit G1 (Java chooses G1 by itself only from about 1,792 MiB), heap max 1,152 MiB; everything else as the 2 GiB baseline. Spike-1 technical failures include 13 requests that never reached an instance (k6 30 s timeout) [H: lost in front of the instances].":
    "Functional requirements met in all 4 runs (audit consistent, exactly 80 reservations, demo data unchanged, 0 OOM, memory ≤ 85%). N6 not shown: the 3-minute run averaged 99.78% of 1,500/s but dropped 519 and had 19 × 503. Configuration: 2 vCPU / 1,536 MiB, explicit G1 (Java chooses G1 by itself only from about 1,792 MiB), heap max 1,152 MiB; everything else as the 2 GiB baseline. Spike-1 technical failures include 13 requests that never reached an instance (k6 30 s timeout) [H: lost in front of the instances].",
}
# old note line (normalized) -> the corrected line it must be replaced by in checkpoint-2
NOTE_CORRECTIONS = {
    # N6: the brief does set a throughput requirement; it sets no latency target
    "Original requirements (CLAUDE.md): 80 spaces, 1,000 users, FCFS, one space per vehicle, immediate payment, correctness. They set no latency or throughput target.":
    "Original requirements (CLAUDE.md and the brief): 80 spaces, 1,000 users, FCFS, one space per vehicle, immediate payment, correctness, and 1,500 TPS for three consecutive minutes (N6, requirement-verification.md). They set no latency target: the p95/p99 limits and the opening >= 90% threshold are our own engineering acceptance thresholds.",
    # N6: functional requirements met in all four runs, N6 not shown at 1.5 GiB
    "A: It met every original requirement. It missed our additional consistency thresholds in 3 of 4 runs. That is why we call it feasible with performance trade-offs, not adopted yet.":
    "A: It met the functional requirements in all 4 runs: correct bookings and charges, consistent audits. N6, 1,500 TPS for three minutes, is not shown: the one sustained run averaged 99.78% of the target, but dropped 519 requests, returned 19 × 503, and failed the k6 check we use for N6. It also missed our additional consistency thresholds in 3 of 4 runs. That is why it stays an option with performance trade-offs, not adopted.",
    "A: An explanation or fix for the routing drop, repeated runs showing the opening variance is not tied to 1.5 GiB, or a decision that the original requirements alone are the bar.":
    "A: An explanation or fix for the routing drop, repeated runs showing the opening variance is not tied to 1.5 GiB, or a decision that the original requirements alone are the bar. In every case, a 1,500/s rerun that shows N6 first.",
    "Each 1.5 GiB run beside its 2 GiB baseline, with the verdict against our thresholds. All original requirements are met in every run.":
    "Each 1.5 GiB run beside its 2 GiB baseline, with the verdict against our thresholds. The functional requirements are met in every run; N6 (1,500 TPS for 3 min) is not shown by the one sustained run (519 dropped, 19 × 503, k6 failed).",
    # "confirmed": the configuration is validated, the saving is a list-price estimate
    "$69.02 is confirmed by validation; $13.80 is possible but not adopted.":
    "The Cloud SQL change is validated by the same tests; its $69.02 a month is an estimated saving at list prices, not a billing figure. $13.80 is possible but not adopted.",
}

# (old slides, numbers, context patterns): the numbers and every pattern must occur in one unit of the new deck.
FACTS = [
    # cost slide 1: standing cost, opportunities, objective
    ((1, 5), ["298.27"], [r"Original"]),
    ((1,), ["730"], [r"list prices", r"asia-southeast1", r"not billing"]),
    ((1, 2), ["25.1"], [r"peak CPU", r"2 vCPU"]),
    ((1, 2), ["51"], [r"peak memory"]),
    ((1, 2), ["2,480", "32"], [r"shared_buffers cache", r"database"]),
    ((1, 4), ["47"], [r"2 GiB", r"under load"]),
    ((1, 5), ["1.3"], [r"Redis", r"memory used"]),
    ((1, 3), ["1,500", "180", "99.96", "99.97"], [r"Sustained", r"throughput"]),
    ((1, 3), ["1,000", "80", "920"], [r"Race", r"won"]),
    ((1, 5), ["47.45"], [r"Memorystore Redis Basic 1 GB"]),
    ((1, 5), ["110.38"], [r"Cloud Run, 3 idle min instances, 2 vCPU / 2 GiB"]),
    ((1, 2, 3, 5), ["140.44"], [r"Cloud SQL", r"2 vCPU / 7\.5 GB"]),
    # cost slide 2: why downgrade
    ((2,), ["14", "27"], [r"run files", r"Nov", r"2 vCPU"]),
    ((2,), ["0.5", "50"], [r"25\.1% × 2 vCPU", r"of 1 vCPU", r"work"]),
    ((2,), ["102", "300"], [r"connections"]),
    ((2,), ["210"], [r"connections", r"budget"]),
    ((2,), ["398"], [r"busiest minute"]),
    ((2,), ["150", "185"], [r"steady", r"transactions|tx/s"]),
    ((2, 5), ["7.5"], [r"Cloud SQL 2 vCPU / 7\.5 GB"]),
    ((2,), ["3.75", "113.62"], [r"2 vCPU", r"fallback"]),
    ((2, 3, 5), ["3.75", "71.42"], [r"1 vCPU"]),
    ((2,), ["1.7", "38.17"], [r"shared core", r"no SLA"]),
    # cost slide 3: validation
    ((3,), ["69"], [r"Cloud SQL|dollars a month"]),
    ((3,), ["1,225", "1,129", "1,320", "1,330", "1,309", "1,329", "16"], [r"p99 reserve / spaces / deposit"]),
    ((3,), ["4.87", "6.90", "42"], [r"Race completion"]),
    ((3,), ["10", "97.9", "95.9", "95.7"], [r"Spike", r"opening", r"0–10 s"]),
    ((3,), ["273", "10", "564", "571", "14", "24"], [r"Spike", r"dropped", r"errors"]),
    ((3,), ["10", "180", "45", "49"], [r"Spike", r"steady p99"]),
    ((3,), ["80"], [r"Correctness", r"bookings"]),
    ((3,), ["1,500", "180"], [r"Prepared spike"]),
    ((3,), ["34", "33"], [r"After", r"peak CPU", r"memory"]),
    ((3, 5), ["69.02"], [r"Cloud SQL", r"month"]),
    ((3,), ["828.24", "69.02"], [r"year", r"month"]),
    ((3,), ["49.1", "140.44", "71.42", "69.02"], [r"of Cloud SQL"]),
    ((3,), ["129", "76"], [r"swap", r"memory sample"]),
    # cost slide 4: Cloud Run 1.5 GiB
    ((4, 5), ["1.5", "13.80"], [r"Cloud Run", r"month"]),
    ((4,), ["75", "1,536", "1,152"], [r"heap limit", r"2 GiB", r"1\.5 GiB"]),
    ((4,), ["1,000", "6.90", "5.92"], [r"race", r"2 GiB", r"1\.5 GiB", r"errors"]),
    ((4,), ["1,500", "180", "49", "2.7", "519", "19", "503", "78", "5.5"], [r"sustained", r"2 GiB", r"1\.5 GiB", r"steady p99", r"opening p99"]),
    ((4,), ["95.9", "95.7", "564", "571", "49", "98.0", "78.4", "257", "1,626", "796", "867"], [r"spike", r"2 GiB", r"1\.5 GiB", r"steady p99"]),
    ((4,), ["100", "90"], [r"thresholds", r"steady p99", r"opening"]),
    ((4,), ["110.38", "96.58", "12.5"], [r"Cloud Run idle"]),
    ((4,), ["3", "0"], [r"3 of 3", r"0 of 3", r"routing|traffic", r"1\.5 GiB", r"2 GiB"]),
    # cost slide 5: recommendation
    ((5,), ["0.02"], [r"lower", r"backup"]),
    ((5,), ["229.25"], [r"Current"]),
    ((5,), ["215.45"], [r"Potential|Optional"]),
    ((5,), ["13.80", "82.82"], [r"month", r"total"]),
    ((5,), ["96.58"], [r"Cloud Run, 3 idle min instances, 2 vCPU / 1\.5 GiB"]),
]
# (old slide, chart title pattern in the old deck, chart title pattern in the new deck): same series values; for the
# CPU chart also the same run dates (the category text after the date may be shortened).
CHART_FACTS = [
    (2, r"Peak Cloud SQL CPU in every load test", r"Peak CPU in each of 14 load tests", True),
    (3, r"Cloud SQL CPU per minute, sustained test", r"Cloud SQL CPU per minute, sustained", False),
    (4, r"Container memory peak", r"Container memory peak", False),
]

NUM = re.compile(r"(?<![A-Za-z\d.,])\d+(?:,\d{3})*(?:\.\d+)?")


def norm(t):
    t = re.sub(r"\b[AG]\d{1,2}\b", "LBL", t)
    t = re.sub(r"slides? \d+", "slide N", t)
    return re.sub(r"\s+", " ", t).strip()


def fnum(v):
    return f"{v:g}" if v != int(v) else str(int(v))


def chart_text(ch):
    title = ch.chart_title.text_frame.text if ch.has_title else ""
    cats = list(ch.plots[0].categories)
    series = [(s.name, list(s.values)) for p in ch.plots for s in p.series]
    return title, cats, series


def units(slide):
    """(kind, text) for every text shape, table row and chart of a slide."""
    out = []
    for sh in slide.shapes:
        if sh.has_text_frame:
            out.append(("text", re.sub(r"\s+", " ", sh.text_frame.text).strip()))
        elif sh.has_table:
            for r in sh.table.rows:
                out.append(("row", re.sub(r"\s+", " ", " | ".join(c.text for c in r.cells)).strip()))
        elif sh.has_chart:
            title, cats, series = chart_text(sh.chart)
            body = " | ".join(f"{n}: " + ", ".join(f"{c} {fnum(v)}" for c, v in zip(cats, vals)) for n, vals in series)
            out.append(("chart", f"{title} | {body}"))
    return [u for u in out if u[1]]


def shape_texts(slide):
    out = []
    for sh in slide.shapes:
        if sh.name.startswith(("badge-", "zone-band")):
            continue
        if sh.has_text_frame:
            t = sh.text_frame.text
        elif sh.has_table:
            t = " | ".join(c.text for r in sh.table.rows for c in r.cells)
        elif sh.has_chart:
            ch = sh.chart
            t = "CHART " + (ch.chart_title.text_frame.text if ch.has_title else "") + " " + " ".join(
                f"{s.name}:{list(s.values)}" for p in ch.plots for s in p.series)
        else:
            continue
        t = norm(t)
        if t and not t.startswith(("◂ Appendix index", "Appendix index", "◂ Appendix index Back to Q&A")):
            out.append(t)
    return out


def raw_note_lines(slide):
    return slide.notes_slide.notes_text_frame.text.split("\n") if slide.has_notes_slide else []


def note_lines(slide):
    return [norm(re.sub(r"^• ", "", l)) for l in raw_note_lines(slide) if l.strip()]


HEAD = re.compile(r"^(TARGET TIME|SAY|WHAT IS MEASURED|IF ASKED|EVIDENCE|APPENDIX|USE WHEN ASKED|ANSWER|BACK|Click \"◂ Appendix index\"|─)")
problems = []

# ---------- 1. appendix: word for word ----------
fixed = {norm(k): norm(v) for k, v in SLIDE_CORRECTIONS.items()}
for o, n in APPENDIX_PAIRS:
    ot, nt = shape_texts(old[o - 1]), shape_texts(new[n - 1])
    missing = [t for t in ot if t not in nt]
    extra = [t for t in nt if t not in ot]
    allowed_missing = [t for t in missing if t.startswith("APPENDIX LBL") or t.isdigit() or fixed.get(t) in nt]
    allowed_extra = [t for t in extra if t.startswith("ZONE G") or t.isdigit() or t in fixed.values()]
    for t in missing:
        if fixed.get(t) in nt:
            print(f"  documented correction on new slide {n}: 1 slide text (SLIDE_CORRECTIONS)")
    if set(missing) - set(allowed_missing) or set(extra) - set(allowed_extra):
        problems.append(f"old slide {o} -> new slide {n}: missing {[m for m in missing if m not in allowed_missing]} extra {[e for e in extra if e not in allowed_extra]}")
    nl = set(note_lines(new[n - 1]))
    want = [norm(NOTE_CORRECTIONS.get(l, l)) for l in note_lines(old[o - 1])]
    lost = [l for l in want if not HEAD.match(l) and l not in nl]
    corrected = [l for l in note_lines(old[o - 1]) if l in NOTE_CORRECTIONS]
    if corrected:
        print(f"  documented correction on new slide {n}: {len(corrected)} note line (NOTE_CORRECTIONS)")
    if lost:
        problems.append(f"old slide {o} -> new slide {n}: notes lines not found: {lost[:3]}")
    print(f"old {o:>2} -> new {n:>2}: {len(ot)} text shapes, {len(note_lines(old[o - 1]))} note lines compared word for word")

# ---------- 2a. main cost slides: every number keeps its context ----------
search = [(n, k, t) for n in FACT_SLIDES for k, t in units(new[n - 1])]
search += [(n, "note", norm(re.sub(r"^• ", "", l))) for n in range(6, 11) for l in raw_note_lines(new[n - 1]) if l.strip()]
new_charts = [(n, chart_text(sh.chart)) for n in FACT_SLIDES for sh in new[n - 1].shapes if sh.has_chart]


def tokens(t):
    return set(NUM.findall(t))


def where(nums, pats):
    for n, kind, t in search:
        if set(nums) <= tokens(t) and all(re.search(p, t, re.I) for p in pats):
            return n, kind, t
    return None


claimed = {o: set() for o, _ in MAIN_PAIRS}
for olds, nums, pats in FACTS:
    hit = where(nums, pats)
    if not hit:
        problems.append(f"fact not found with its context: {nums} with {pats} (old slide {olds})")
    for o in olds:
        claimed[o] |= set(nums)
n_charts = 0
for o, old_pat, new_pat, same_dates in CHART_FACTS:
    oc = next(chart_text(sh.chart) for sh in old[o - 1].shapes if sh.has_chart and re.search(old_pat, chart_text(sh.chart)[0]))
    hit = None
    for n, (title, cats, series) in new_charts:
        if not re.search(new_pat, title):
            continue
        if sorted(v for _, v in series) == sorted(v for _, v in oc[2]) and [s for s, _ in series] == [s for s, _ in oc[2]]:
            if not same_dates or [c.split(" · ")[0] for c in cats] == [c.split(" · ")[0] for c in oc[1]]:
                hit = n
    if hit is None:
        problems.append(f"chart of old slide {o} ({old_pat}): same series values not found on the new slides")
    else:
        n_charts += 1
        claimed[o] |= {fnum(v) for _, vals in oc[2] for v in vals}
for o, n in MAIN_PAIRS:
    sig = set()
    for kind, t in units(old[o - 1]):
        if kind == "text" and (t.isdigit() or re.match(r"^(MENTOR FEEDBACK|\d · )", t)):
            continue  # slide number, kicker
        if kind == "chart":
            title, cats, series = next(chart_text(sh.chart) for sh in old[o - 1].shapes if sh.has_chart and chart_text(sh.chart)[0] == t.split(" | ")[0])
            sig |= {fnum(v) for _, vals in series for v in vals}
            t = title
        sig |= {x for x in tokens(t) if "." in x or "," in x or int(x) >= 10}
    unclaimed = sorted(sig - claimed[o])
    if unclaimed:
        problems.append(f"old slide {o}: numbers without a context fact (dropped?): {unclaimed}")
    print(f"old {o:>2} -> new {n:>2}: redesigned; {len(sig)} numbers of the old slide checked with their context")

# ---------- 2b. main cost slides: every label, Q&A and evidence line of the old notes survives ----------
n_lines = n_rewritten = 0
for o, n in MAIN_PAIRS:
    nl = set(note_lines(new[n - 1]))
    section, lost = None, []
    for raw in raw_note_lines(old[o - 1]):
        line = norm(re.sub(r"^• ", "", raw))
        if not line:
            continue
        if HEAD.match(line):
            section = line.split()[0]
            continue
        if section == "SAY":
            n_rewritten += 1
            continue
        n_lines += 1
        want = norm(NOTE_CORRECTIONS.get(line, line))
        if line in NOTE_CORRECTIONS:
            print(f"  documented correction on new slide {n}: 1 note line (NOTE_CORRECTIONS)")
        if want not in nl:
            lost.append(want)
    if lost:
        problems.append(f"old slide {o} -> new slide {n}: notes lines not found: {lost[:3]}")

if problems:
    print("PRESERVATION CHECK FAILED:")
    for p in problems:
        print("  -", p)
    sys.exit(1)
print(f"preservation check OK: G2–G15 keep every text, chart, table and note line; slides 6–10 (redesigned) keep "
      f"{len(FACTS)} number facts and {n_charts} charts in context and all {n_lines} label, Q&A and evidence note lines "
      f"({n_rewritten} SAY lines rewritten); {len(SLIDE_CORRECTIONS)} documented slide-text and {len(NOTE_CORRECTIONS)} note corrections")

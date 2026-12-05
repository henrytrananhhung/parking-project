"""Read-only link check for checkpoint-2.pptx. Exit 1 on any problem.

Checks every hyperlink (text runs and pictures):
  - internal links point to an existing slide; a link labelled with a zone label (e.g. "E2") lands on the slide whose
    badge shows that label; a "(slide N)" or "Go to slide N" text lands on slide N;
  - every appendix slide links to the appendix index and to the summary slide ("Back to Q&A");
  - the appendix index links to every appendix slide; the summary slide links to the index and to every zone's first slide;
  - the demo slide's file link resolves to an existing file next to the deck;
  - the cost slides (6–10) carry their appendix links (6: G11, G12 · 7: G4 · 8: G6, G15 · 9: G8 · 10: G6, G8, G13) and
    no external link, video link or embedded media (Video 04 is opened by the presenter, not from the deck).
Writes a link table to qa/links.txt. Usage: python check_links.py <deck.pptx>
"""
import re
import sys
from pathlib import Path

from pptx import Presentation
from pptx.enum.shapes import PP_PLACEHOLDER
from pptx.oxml.ns import qn

sys.stdout.reconfigure(encoding="utf-8")

deck = Path(sys.argv[1]).resolve()
prs = Presentation(str(deck))
slides = list(prs.slides)
index_of = {s.part.partname: i + 1 for i, s in enumerate(slides)}
problems, rows = [], []


def title(s):
    for sh in s.shapes:
        if sh.is_placeholder and sh.placeholder_format.type == PP_PLACEHOLDER.TITLE:
            return sh.text_frame.text.strip()
    return ""


def badge(s):
    for sh in s.shapes:
        if sh.name.startswith("badge-"):
            return sh.name[len("badge-"):]
    return None


titles = {i + 1: title(s) for i, s in enumerate(slides)}
badges = {i + 1: badge(s) for i, s in enumerate(slides)}
label_slide = {b: n for n, b in badges.items() if b}
IDX = next(n for n, t in titles.items() if t.startswith("Appendix index"))
SUMMARY = next(n for n, t in titles.items() if t == "Summary and questions")
DEMO = next(n for n, t in titles.items() if t.startswith("Live:"))
appendix = sorted(label_slide.values())


def links(slide):
    """(kind, text, target slide number or None, url or None) for every hlinkClick on the slide."""
    out = []
    rels = slide.part.rels
    for el in slide._element.iter(qn("a:hlinkClick")):
        rid = el.get(qn("r:id"))
        action = el.get("action") or ""
        tooltip = el.get("tooltip") or ""
        parent = el.getparent()
        if parent.tag == qn("a:rPr"):
            run = parent.getparent()
            text = "".join(t.text or "" for t in run.iter(qn("a:t")))
            kind = "text"
        else:
            text = tooltip
            kind = "picture"
        target_slide, url = None, None
        if "hlinksldjump" in action:
            part = rels[rid].target_part
            target_slide = index_of.get(part.partname)
        elif rid:
            url = rels[rid].target_ref
        out.append((kind, text.strip(), tooltip, target_slide, url))
    return out


all_links = {}
for n, s in enumerate(slides, start=1):
    all_links[n] = links(s)
    for kind, text, tooltip, tgt, url in all_links[n]:
        rows.append(f"{n:>3}  {kind:<7}  {text[:58]:<58}  -> {('slide ' + str(tgt) + '  ' + titles.get(tgt, '?')[:50]) if tgt else url}")
        if tgt is None and url is None:
            problems.append(f"slide {n}: link '{text}' has no target")
            continue
        if tgt is None:
            continue
        m = re.match(r"^([A-G]\d{1,2})\b", text)
        if m and m.group(1) in label_slide and label_slide[m.group(1)] != tgt:
            problems.append(f"slide {n}: '{text}' goes to slide {tgt} ({badges.get(tgt)}), expected {label_slide[m.group(1)]}")
        for pat in (r"\(slide (\d+)\)", r"Go to slide (\d+)", r"^slide (\d+)$"):
            mm = re.search(pat, text) or re.search(pat, tooltip)
            if mm and int(mm.group(1)) != tgt:
                problems.append(f"slide {n}: '{text or tooltip}' goes to slide {tgt}, says {mm.group(1)}")

for n in appendix:
    t = {tgt for _, _, _, tgt, _ in all_links[n]}
    if IDX not in t or SUMMARY not in t:
        problems.append(f"appendix slide {n} ({badges[n]}): missing index or Back to Q&A link")
idx_targets = {tgt for _, _, _, tgt, _ in all_links[IDX]}
missing = [badges[n] for n in appendix if n not in idx_targets]
if missing:
    problems.append(f"index does not link to {missing}")
if SUMMARY not in idx_targets:
    problems.append("index has no Back to Q&A link")
firsts = {}
for n in appendix:
    firsts.setdefault(badges[n][0], n)
sum_targets = {tgt for _, _, _, tgt, _ in all_links[SUMMARY]}
for z, n in firsts.items():
    if n not in sum_targets:
        problems.append(f"summary slide does not link to zone {z} (slide {n})")
if IDX not in sum_targets:
    problems.append("summary slide does not link to the index")
urls = [url for _, _, _, _, url in all_links[DEMO] if url and url.endswith(".html")]
if not urls:
    problems.append("demo slide has no link to the interactive page")
for u in urls:
    if not (deck.parent / u).resolve().is_file():
        problems.append(f"demo link {u} does not resolve next to the deck")

COST_LINKS = {6: {"G11", "G12"}, 7: {"G4", "G5", "G6"}, 8: {"G6", "G15"}, 9: {"G8"}, 10: {"G6", "G8", "G13"}}
for n, want in COST_LINKS.items():
    got = {badges.get(tgt) for _, _, _, tgt, _ in all_links[n] if tgt}
    if want - got:
        problems.append(f"cost slide {n}: missing links to {sorted(want - got)}")
    if any(url for _, _, _, _, url in all_links[n]):
        problems.append(f"cost slide {n}: has an external link {[u for *_, u in all_links[n] if u]}")
    media = [r.reltype.rsplit('/', 1)[-1] for r in slides[n - 1].part.rels.values() if r.reltype.rsplit('/', 1)[-1] in ("video", "media", "audio")]
    if media or slides[n - 1]._element.findall(".//" + qn("p:video")) or "a:videoFile" in slides[n - 1]._element.xml:
        problems.append(f"cost slide {n}: embedded media found {media}")

qa = deck.parent / "build" / "qa"
qa.mkdir(parents=True, exist_ok=True)
(qa / "links.txt").write_text("\n".join(rows) + "\n", encoding="utf-8")
n_internal = sum(1 for v in all_links.values() for l in v if l[3])
n_external = sum(1 for v in all_links.values() for l in v if l[4])
print(f"{len(slides)} slides; {n_internal} internal links, {n_external} external links; appendix slides {appendix[0]}–{appendix[-1]}, index {IDX}, summary {SUMMARY}, demo {DEMO}")
print(f"zone first slides: {firsts}")
if problems:
    print("LINK CHECK FAILED:")
    for p in problems:
        print("  -", p)
    sys.exit(1)
print("link check OK")

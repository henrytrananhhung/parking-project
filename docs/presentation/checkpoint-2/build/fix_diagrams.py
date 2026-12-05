"""Make the two Redis diagrams used by the deck from copies of the user's originals (the Desktop files are never read
or written here: build/assets/originals/ holds byte-identical copies).

Corrections, so both pictures match the interactive FIFO scenario (space 15; Bob, instance B, holds the lock; Alice,
instance A, is first in line; Carol, instance C, second) and never suggest that a notification hands the lock over:
  overview   "User A/B/C" -> "Alice (A)" / "Bob (B)" / "Carol (C)"; "App instance 1/2/3" -> "Instance A/B/C";
             "A: waiting (2nd)" -> "(1st)", "C: waiting (3rd)" -> "(2nd)";
             "User B proceeds (next in line after release)" -> "Only the lock holder (B) continues";
             "(App instance 2/1)" -> "(Instance B/A)"; the picture's own title is cropped (the slide has one).
  detail     hold-count note rewritten (no reentrancy wording; unlock deletes the key, nothing is handed over);
             Pub/Sub caption -> "Wakes A on unlock; A must retry the lock."; the "Redis Detail 1" title is cropped.
Each patch paints the label's own background colour over the old text and draws the new text in Segoe UI at the
size measured from the old text. Usage: python fix_diagrams.py  (writes assets/overview.png, assets/fair-lock-detail.png)
"""
import statistics as st
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).resolve().parent
SRC = HERE / "assets" / "originals"
OUT = HERE / "assets"
FONTS = Path("C:/Windows/Fonts")
BOLD, SEMI, REG = FONTS / "segoeuib.ttf", FONTS / "seguisb.ttf", FONTS / "segoeui.ttf"


def ring_colour(px, box, grow=4):
    x0, y0, x1, y1 = box[0] - grow, box[1] - grow, box[2] + grow, box[3] + grow
    ring = [px[x, y0] for x in range(x0, x1)] + [px[x, y1] for x in range(x0, x1)] + \
           [px[x0, y] for y in range(y0, y1)] + [px[x1, y] for y in range(y0, y1)]
    return tuple(int(st.median(c[i] for c in ring)) for i in range(3))


def fill(img, box, bg, tol=45):
    """Paint box row by row, blending the colours just left and right of it (keeps soft vertical gradients and
    pill fills invisible). A sample that is not background (text, a border) falls back to bg."""
    px = img.load()
    x0, y0, x1, y1 = [int(round(v)) for v in box]
    near = lambda c: sum(abs(c[i] - bg[i]) for i in range(3)) <= tol
    for y in range(y0, y1 + 1):
        lc, rc = px[x0 - 2, y], px[x1 + 2, y]
        lc, rc = (lc if near(lc) else bg), (rc if near(rc) else bg)
        for x in range(x0, x1 + 1):
            f = (x - x0) / max(1, x1 - x0)
            px[x, y] = tuple(int(round(lc[i] * (1 - f) + rc[i] * f)) for i in range(3))


def text_bbox(px, region, bg, thresh=90):
    x0, y0, x1, y1 = region
    hits = [(x, y) for y in range(y0, y1) for x in range(x0, x1)
            if sum(abs(px[x, y][i] - bg[i]) for i in range(3)) > thresh]
    if not hits:
        raise SystemExit(f"no text found in {region}")
    return min(x for x, _ in hits), min(y for _, y in hits), max(x for x, _ in hits) + 1, max(y for _, y in hits) + 1


def ink_colour(px, box, bg):
    cs = [px[x, y] for y in range(box[1], box[3]) for x in range(box[0], box[2])]
    cs.sort(key=lambda c: -sum(abs(c[i] - bg[i]) for i in range(3)))
    top = cs[: max(5, len(cs) // 12)]
    return tuple(int(st.median(c[i] for c in top)) for i in range(3))


def fit_font(path, ref, height=None, width=None):
    """Font size whose rendering of ref has the given ink height (or width)."""
    best = None
    for size in range(8, 80):
        f = ImageFont.truetype(str(path), size)
        l, t, r, b = f.getbbox(ref)
        v = (b - t) if height else (r - l)
        if best is None or abs(v - (height or width)) < abs(best[1] - (height or width)):
            best = (f, v)
    return best[0]


def patch(img, region, lines, font_path, ref, align="center", pitch=None):
    """Replace the text found in region (ref = the old text) by lines, at the old size and position."""
    px = img.load()
    old = text_bbox(px, region, ring_colour(px, region, grow=0))
    bg = ring_colour(px, old)
    ink = ink_colour(px, old, bg)
    pitch = pitch or (old[3] - old[1])
    font = fit_font(font_path, ref, width=old[2] - old[0])  # the old text's width gives the old size
    for line in lines:  # never taller than the old text (e.g. parentheses where the old text had none)
        while font.size > 8 and (lambda b: b[3] - b[1])(font.getbbox(line)) > (old[3] - old[1]) + 1:
            font = ImageFont.truetype(str(font_path), font.size - 1)
    d = ImageDraw.Draw(img)
    cx = (old[0] + old[2]) / 2
    boxes = []
    for i, line in enumerate(lines):
        l, t, r, b = font.getbbox(line)
        w = r - l
        x = (cx - w / 2 - l) if align == "center" else (old[0] - l)
        y = old[1] + i * pitch - t + ((old[3] - old[1]) - (b - t)) / 2 if len(lines) == 1 else old[1] + i * pitch - t
        boxes.append((x + l, y + t, x + r, y + b, x, y, line))
    fx0 = min(old[0], *(bx[0] for bx in boxes)) - 3
    fx1 = max(old[2], *(bx[2] for bx in boxes)) + 3
    fy0 = min(old[1], *(bx[1] for bx in boxes)) - 3
    fy1 = max(old[3], *(bx[3] for bx in boxes)) + 3
    fill(img, (fx0, fy0, fx1, fy1), bg)
    for *_, x, y, line in boxes:
        d.text((x, y), line, font=font, fill=ink)
    return old


def overview():
    img = Image.open(SRC / "redis_fair_lock_and_global_semaphore_overview.png").convert("RGB")
    for region, new in [((290, 80, 480, 108), "Alice (A)"), ((740, 80, 930, 108), "Bob (B)"), ((1190, 80, 1390, 108), "Carol (C)")]:
        patch(img, region, [new], BOLD, ref="User A")
    for region, new in [((280, 114, 455, 141), "Instance A"), ((730, 114, 905, 141), "Instance B"), ((1185, 114, 1360, 141), "Instance C")]:
        patch(img, region, [new], BOLD, ref="App instance 1")
    patch(img, (735, 322, 1000, 352), ["A: waiting (1st)"], BOLD, ref="A: waiting (2nd)")
    patch(img, (1068, 322, 1322, 352), ["C: waiting (2nd)"], BOLD, ref="C: waiting (3rd)")
    patch(img, (820, 385, 1290, 412), ["Only the lock holder (B) continues"], BOLD, ref="User B proceeds (next in line after release)")
    patch(img, (240, 795, 450, 818), ["(Instance B)"], SEMI, ref="(App instance 2)")
    patch(img, (1200, 795, 1410, 818), ["(Instance A)"], SEMI, ref="(App instance 1)")
    img = img.crop((0, 70, img.width, img.height))  # the slide carries the title
    # Readability at slideshow size: drop the "Key takeaways" row (the speaker says it) and close the FIFO frame
    # with its own rounded bottom edge, then trim the white side margins.
    d = ImageDraw.Draw(img)
    frame, r, bottom = (176, 196, 214), 8, 853
    d.rectangle([56, 845, 1480, img.height], fill=(254, 254, 254))
    d.arc([61, bottom - 2 * r, 61 + 2 * r, bottom], 90, 180, fill=frame, width=2)
    d.arc([1474 - 2 * r, bottom - 2 * r, 1474, bottom], 0, 90, fill=frame, width=2)
    d.line([61 + r, bottom - 1, 1474 - r, bottom - 1], fill=frame, width=2)
    img = img.crop((50, 0, 1486, 860))
    img.save(OUT / "overview.png", optimize=True)
    return img.size


def detail():
    img = Image.open(SRC / "redis_fair_lock_details_1.png").convert("RGB")
    px = img.load()
    # hold-count note: three lines, left-aligned, same size and line pitch as before
    region = (1040, 195, 1325, 290)
    bg = ring_colour(px, region, grow=0)
    old = text_bbox(px, region, bg)
    line2 = text_bbox(px, (1040, 226, 1325, 250), bg)
    font = fit_font(REG, "count is how many times", width=line2[2] - line2[0])
    ink = ink_colour(px, old, bg)
    d = ImageDraw.Draw(img)
    fill(img, (old[0] - 3, old[1] - 3, old[2] + 3, old[3] + 3), bg)
    pitch = (old[3] - old[1]) / 3 + 0.5
    first_top = old[1]
    for i, line in enumerate(["B holds the lock once.", "A full unlock deletes it;", "it is not handed to A."]):
        l, t, r, b = font.getbbox("The lock is held, and the")
        d.text((old[0] - font.getbbox(line)[0], first_top + i * pitch - t), line, font=font, fill=ink)
    patch(img, (820, 725, 1315, 760), ["Wakes A on unlock; A must retry the lock."], BOLD, ref="Unlock notification to the next waiter.")
    img = img.crop((0, 100, img.width, img.height))  # the slide carries the title
    img.save(OUT / "fair-lock-detail.png", optimize=True)
    return img.size


if __name__ == "__main__":
    print("overview.png", overview())
    print("fair-lock-detail.png", detail())

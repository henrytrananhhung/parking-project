"""Recording kit for presentation Videos 02 and 03.

Reused unchanged from Video 01: record_functional_demo.py's CDP screencast (frames + compositor timestamps,
cut intervals, scene markers) and overlay.js, both in this folder (step captions, highlight rings, zoom insets, title/end cards,
visible cursor). Added here:

- Stage: a 1920x1080 page in Video 01's style (white top bar, left caption panel, a SOURCE box) with one main panel:
  a terminal replay of a captured run log (real timing, long waits fast-forwarded and labelled), a document viewer
  (reports, audit tables, configuration files) with highlighted values, or a fact card.
- Live clips (the app on Cloud Run, the GCP Console) are recorded at 1464x1080 without captions; compose_side()
  puts the 456-px caption column next to them, so the raw clip stays as recorded.
- encode_clip() (Video 01's encoder settings, any size) and concat() for the final MP4.

Everything shown comes from files written by the real runs: nothing here computes or invents a result.
"""

from __future__ import annotations

import asyncio
import html
import json
import re
import shutil
import subprocess
import sys
import time
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
DEMO = HERE.parent
REPO = HERE.parents[3]
sys.path.insert(0, str(HERE))  # record_functional_demo.py sits next to this file
from record_functional_demo import Screencast, probe  # noqa: E402  (Video 01, unchanged)

WIDTH, HEIGHT, FPS = 1920, 1080, 30
COLUMN = 456                      # caption column width; live clips are WIDTH - COLUMN wide
LIVE_WIDTH = WIDTH - COLUMN
ICT = timezone(timedelta(hours=7))  # Asia/Ho_Chi_Minh, no DST
OVERLAY = (HERE / "overlay.js").read_text(encoding="utf-8")


def ffmpeg_exe() -> str:
    import imageio_ffmpeg
    return imageio_ffmpeg.get_ffmpeg_exe()


# ---------------------------------------------------------------------------------------------------------------
# Encoding (Video 01's settings: H.264 High, CRF 18, BT.709 limited range, 30 fps, no audio)
# ---------------------------------------------------------------------------------------------------------------

def encode_clip(placed, total: float, out: Path, width: int, height: int) -> None:
    lines = ["ffconcat version 1.0"]
    for i, (start, path) in enumerate(placed):
        end = placed[i + 1][0] if i + 1 < len(placed) else total
        if end - start < 0.001:
            continue
        lines += [f"file '{path.as_posix()}'", f"duration {end - start:.4f}"]
    lines.append(f"file '{placed[-1][1].as_posix()}'")
    concat_file = out.with_suffix(".ffconcat")
    concat_file.write_text("\n".join(lines) + "\n", encoding="utf-8")
    out.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run([
        ffmpeg_exe(), "-hide_banner", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", str(concat_file),
        "-vf", (f"scale={width}:{height}:flags=lanczos:in_range=full:out_range=limited:in_color_matrix=bt601"
                f":out_color_matrix=bt709,format=yuv420p,setsar=1,fps={FPS}"),
        *x264_args(), "-t", f"{total:.3f}", str(out)], check=True)
    concat_file.unlink(missing_ok=True)


def x264_args() -> list[str]:
    return ["-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
            "-c:v", "libx264", "-preset", "slow", "-crf", "18", "-profile:v", "high", "-level:v", "4.1",
            "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-an"]


def compose_side(column: Path, live: Path, out: Path) -> None:
    """[caption column 456 px][live clip 1464 px] -> 1920x1080 (durations already equal)."""
    subprocess.run([
        ffmpeg_exe(), "-hide_banner", "-loglevel", "error", "-y", "-i", str(column), "-i", str(live),
        "-filter_complex", "[0:v][1:v]hstack=inputs=2:shortest=1,setsar=1,format=yuv420p[v]", "-map", "[v]",
        "-r", str(FPS), *x264_args(), str(out)], check=True)


def concat(segments: list[Path], out: Path) -> None:
    """Joins 1920x1080 segments; re-encoded once so every boundary is clean."""
    lst = out.with_suffix(".segments.txt")
    lst.write_text("".join(f"file '{s.as_posix()}'\n" for s in segments), encoding="utf-8")
    subprocess.run([
        ffmpeg_exe(), "-hide_banner", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", str(lst),
        "-vf", f"fps={FPS},setsar=1,format=yuv420p", *x264_args(), str(out)], check=True)
    lst.unlink(missing_ok=True)


class Clip:
    """Screencasts one page into an MP4 of the page's viewport size (async context manager)."""

    def __init__(self, page, out: Path, width: int = WIDTH, height: int = HEIGHT):
        self.page, self.out, self.width, self.height = page, out, width, height
        self.frames = out.parent / f".frames-{out.stem}"
        self.markers: list[tuple[float, str]] = []
        self.total = 0.0

    async def __aenter__(self) -> "Clip":
        shutil.rmtree(self.frames, ignore_errors=True)
        self.frames.mkdir(parents=True)
        self.cdp = await self.page.context.new_cdp_session(self.page)
        self.cast = Screencast(self.cdp, self.frames)
        await self.cast.start()
        await asyncio.sleep(0.25)
        return self

    def mark(self, label: str) -> None:
        self.cast.mark(label)

    def trim(self):
        return self.cast.trim()

    async def __aexit__(self, exc_type, exc, tb):
        await self.cast.stop()
        try:
            if exc_type is None:
                placed, self.total, self.markers = self.cast.build_timeline()
                encode_clip(placed, self.total, self.out, self.width, self.height)
        finally:
            shutil.rmtree(self.frames, ignore_errors=True)
        return False


# ---------------------------------------------------------------------------------------------------------------
# The stage page (render scenes)
# ---------------------------------------------------------------------------------------------------------------

STAGE_CSS = r"""
:root { --bg: #f5f6f8; --text: #1d2330; --muted: #5b6475; --border: #d9dde5; }
* { box-sizing: border-box; }
html, body { margin: 0; height: 100%; overflow: hidden; background: var(--bg); color: var(--text);
  font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; }
.kit-top { position: fixed; left: 0; right: 0; top: 0; height: 52px; background: #fff; border-bottom: 1px solid var(--border);
  display: flex; align-items: center; gap: 16px; padding: 0 16px; }
.kit-top h1 { margin: 0; font-size: 1.25rem; }
.kit-top .kit-title { color: var(--muted); font-size: 1.02rem; }
.kit-top .kit-chip { margin-left: auto; font-size: 0.9rem; font-weight: 700; letter-spacing: .06em; padding: 5px 12px;
  border-radius: 999px; }
.kit-chip.live { background: #dcfce7; color: #166534; }
.kit-chip.historical { background: #fef3c7; color: #92400e; }
.kit-chip.draft { background: #fee2e2; color: #991b1b; }
#kit-source { position: fixed; left: 32px; width: 392px; bottom: 26px; font-size: 14.5px; line-height: 1.45;
  color: #475569; background: #fff; border: 1px solid var(--border); border-radius: 10px; padding: 12px 14px; }
#kit-source b { display: block; font-size: 12.5px; letter-spacing: .12em; color: #64748b; margin-bottom: 4px; }
#kit-source code { font-family: Consolas, monospace; font-size: 13.5px; color: #1e293b; word-break: break-all; }
#kit-main { position: fixed; left: 456px; top: 84px; width: 1432px; bottom: 40px; }
.kit-win { position: absolute; inset: 0; border-radius: 12px; overflow: hidden; display: flex; flex-direction: column;
  box-shadow: 0 10px 30px rgba(15,23,42,.18); }
.kit-bar { height: 46px; flex: none; display: flex; align-items: center; gap: 14px; padding: 0 18px; font-size: 15.5px; }
.kit-bar .kit-name { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.kit-bar .kit-right { margin-left: auto; display: flex; gap: 10px; align-items: center; white-space: nowrap; }
.kit-term { background: #0c0c0c; }
.kit-term .kit-bar { background: #1f1f1f; color: #e5e5e5; border-bottom: 1px solid #333; }
.kit-term .kit-body { color: #cccccc; }
.kit-doc { background: #fff; border: 1px solid var(--border); }
.kit-doc .kit-bar { background: #f1f5f9; color: #0f172a; border-bottom: 1px solid var(--border); }
.kit-body { flex: 1; overflow: hidden; position: relative; padding: 14px 20px 18px; font-family: Consolas, monospace;
  font-size: 15.5px; line-height: 1.42; }
.kit-lines { position: relative; will-change: transform; transition: transform 650ms cubic-bezier(.3,.7,.2,1); }
.kit-line { white-space: pre-wrap; word-break: break-word; min-height: 1.42em; position: relative; border-radius: 4px; padding-left: 8px; }
.kit-line .ln { display: inline-block; width: 3.4em; color: #94a3b8; user-select: none; }
.kit-term .c-head { color: #61d6d6; }
.kit-term .c-ok { color: #16c60c; }
.kit-term .c-warn { color: #f9f1a5; }
.kit-term .c-err { color: #e74856; }
.kit-term .c-dim { color: #8a8a8a; }
.kit-term .c-cmd { color: #f2f2f2; font-weight: 700; }
.kit-term .c-cmd::before { content: 'PS D:\\parking-project> '; color: #f9f1a5; font-weight: 400; }
.kit-gap { color: #fbbf24 !important; font-style: italic; }
.kit-doc .c-comment { color: #64748b; }
.kit-doc .c-head { color: #0f172a; font-weight: 700; }
.kit-line.kit-hl { background: rgba(245,158,11,.16); box-shadow: inset 4px 0 0 #f59e0b; }
.kit-term .kit-line.kit-hl { background: rgba(245,158,11,.22); }
mark.kit-val { background: #fde68a; color: #111827; border-radius: 3px; padding: 0 2px; box-shadow: 0 0 0 2px #f59e0b; }
.kit-term mark.kit-val { background: #f59e0b; color: #111; }
.kit-tag { position: absolute; right: 6px; top: -2px; background: #f59e0b; color: #1c1917; font-family: 'Segoe UI', sans-serif;
  font-size: 14.5px; font-weight: 700; padding: 1px 9px; border-radius: 6px; white-space: nowrap; }
.kit-clock { font-family: Consolas, monospace; font-variant-numeric: tabular-nums; background: #333; color: #fff;
  border-radius: 6px; padding: 3px 9px; }
.kit-doc .kit-clock { background: #e2e8f0; color: #0f172a; }
.kit-speed { font-weight: 700; border-radius: 6px; padding: 3px 9px; background: #14532d; color: #dcfce7; }
.kit-speed.ff { background: #f59e0b; color: #1c1917; }
.kit-facts { position: absolute; inset: 0; background: #fff; border: 1px solid var(--border); border-radius: 12px;
  padding: 26px 34px; box-shadow: 0 10px 30px rgba(15,23,42,.12); overflow: hidden; }
.kit-facts h2 { margin: 0 0 4px; font-size: 27px; }
.kit-facts .sub { color: var(--muted); font-size: 17px; margin-bottom: 18px; }
.kit-facts table { border-collapse: collapse; width: 100%; font-size: 21px; }
.kit-facts td { padding: 9px 12px; border-bottom: 1px solid #eef2f7; vertical-align: top; }
.kit-facts td.k { color: var(--muted); width: 19%; }
.kit-facts td.v { font-weight: 600; }
.kit-facts td.s { color: #94a3b8; font-family: Consolas, monospace; font-size: 14px; width: 21%; }
.kit-facts tr.kit-hl td { background: rgba(245,158,11,.14); }
#rec-card .kit-list { margin-top: 34px; text-align: left; }
#rec-card .kit-list div { font-size: 29px; line-height: 1.35; margin: 14px 0; padding-left: 34px; position: relative; color: #e2e8f0; }
#rec-card .kit-list div::before { content: ''; position: absolute; left: 4px; top: 15px; width: 12px; height: 12px; border-radius: 50%; background: #fbbf24; }
#rec-card .kit-list b { color: #fff; }
"""

STAGE_JS = r"""
(() => {
  const main = () => document.getElementById('kit-main');
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  let lines = null, body = null, kind = null;
  function classify(text) {
    if (/^\s*==/.test(text)) return 'c-head';
    if (/\b(FAIL|FAILED|ERROR|INCONSISTENT)\b|error:/i.test(text) && !/\b0 (errors|failures)\b/.test(text)) return 'c-err';
    if (/\b(PASS|PASSED|CONSISTENT|OK|UNCHANGED|VERIFIED|DONE)\b|✓/.test(text)) return 'c-ok';
    if (/\b(WARNING|WARN|note:)\b/i.test(text)) return 'c-warn';
    return '';
  }
  function frame(cls, name, right) {
    main().innerHTML = `<div class="kit-win ${cls}"><div class="kit-bar"><span class="kit-name">${esc(name)}</span>
      <span class="kit-right">${right}</span></div><div class="kit-body"><div class="kit-lines"></div></div></div>`;
    body = main().querySelector('.kit-body');
    lines = main().querySelector('.kit-lines');
  }
  function follow() {
    // Keep the last line in view (terminal) by translating the line block.
    const overflow = lines.scrollHeight - (body.clientHeight - 58);
    lines.style.transform = `translateY(${-Math.max(0, overflow)}px)`;
  }
  function lineEl(text, cls, n) {
    const div = document.createElement('div');
    div.className = `kit-line ${cls || ''}`;
    const k6 = /^(time="[^"]*" level=\w+ msg=")(.*?)(" source=\w+)$/.exec(text);
    div.innerHTML = (n != null ? `<span class="ln">${n}</span>` : '') +
      (k6 ? `<span class="c-dim">${esc(k6[1])}</span>${esc(k6[2])}<span class="c-dim">${esc(k6[3])}</span>` : esc(text));
    div.dataset.text = text;
    return div;
  }
  function find(pattern, nth) {
    const re = new RegExp(pattern);
    const all = [...lines.children].filter((d) => re.test(d.dataset.text || ''));
    return nth === -1 ? all[all.length - 1] : all[nth || 0];
  }
  window.__kit = {
    terminal(name, right) { kind = 'term'; frame('kit-term', name, right || ''); lines.style.transition = 'transform 260ms ease-out'; },
    document(name, right, text, opts) {
      kind = 'doc'; frame('kit-doc', name, right || '');
      const numbered = opts && opts.numbers;
      const start = (opts && opts.firstLine) || 1;
      text.split('\n').forEach((t, i) => {
        const cls = /^\s*(\/\/|\*|\/\*|#)/.test(t) ? 'c-comment' : (/^[A-Z][A-Z0-9 .,:()\/-]{6,}$/.test(t.trim()) || /^[A-J]\. /.test(t) ? 'c-head' : '');
        lines.appendChild(lineEl(t, cls, numbered ? start + i : null));
      });
    },
    append(batch) {
      for (const t of batch) lines.appendChild(lineEl(t, kind === 'term' ? classify(t) : ''));
      if (kind === 'term') follow();
    },
    command(text) { lines.appendChild(lineEl(text, 'c-cmd')); follow(); },
    gap(text) { lines.appendChild(lineEl(text, 'kit-gap')); follow(); },
    clear() { lines.innerHTML = ''; lines.style.transform = 'translateY(0)'; },
    setRight(htmlText) { main().querySelector('.kit-right').innerHTML = htmlText; },
    focus(pattern, nth, fraction) {
      const el = find(pattern, nth);
      if (!el) return false;
      const target = el.offsetTop - body.clientHeight * (fraction == null ? 0.22 : fraction);
      const max = Math.max(0, lines.scrollHeight - body.clientHeight + 40);
      lines.style.transform = `translateY(${-Math.min(max, Math.max(0, target))}px)`;
      return true;
    },
    mark(pattern, value, tag, nth) {
      const el = find(pattern, nth);
      if (!el) return false;
      el.classList.add('kit-hl');
      if (value) {
        // Marks accumulate: every value marked on this line so far is wrapped (all matches).
        const vals = JSON.parse(el.dataset.vals || '[]'); vals.push(value); el.dataset.vals = JSON.stringify(vals);
        const text = el.dataset.text;
        const spans = [];
        for (const v of vals) {               // the first match of each marked value, never overlapping
          const m = new RegExp(v).exec(text);
          if (m && m[0] && !spans.some((p) => m.index < p[1] && m.index + m[0].length > p[0])) spans.push([m.index, m.index + m[0].length]);
        }
        spans.sort((x, y) => x[0] - y[0]);
        const ln = el.querySelector('.ln');
        const tags = [...el.querySelectorAll('.kit-tag')].map((t) => t.outerHTML).join('');
        let out = '', last = 0;
        for (const [a, b] of spans) { out += esc(text.slice(last, a)) + `<mark class="kit-val">${esc(text.slice(a, b))}</mark>`; last = b; }
        el.innerHTML = (ln ? ln.outerHTML : '') + out + esc(text.slice(last)) + tags;
      }
      if (tag) { const t = document.createElement('span'); t.className = 'kit-tag'; t.textContent = tag; el.appendChild(t); }
      return true;
    },
    unmark() {
      for (const el of [...lines.querySelectorAll('.kit-hl')]) {
        el.classList.remove('kit-hl');
        delete el.dataset.vals;
        const ln = el.querySelector('.ln');
        el.innerHTML = (ln ? ln.outerHTML : '') + esc(el.dataset.text);
      }
    },
    facts(title, sub, rows) {
      kind = 'facts';
      main().innerHTML = `<div class="kit-facts"><h2>${esc(title)}</h2><div class="sub">${esc(sub || '')}</div><table>${rows.map((r, i) =>
        `<tr data-i="${i}"><td class="k">${esc(r[0])}</td><td class="v">${esc(r[1])}</td><td class="s">${esc(r[2] || '')}</td></tr>`).join('')}</table></div>`;
    },
    factMark(i) { main().querySelector(`tr[data-i="${i}"]`)?.classList.add('kit-hl'); },
    source(text) { const s = document.getElementById('kit-source'); s.style.display = text ? 'block' : 'none'; s.innerHTML = text ? `<b>SOURCE</b>${text}` : ''; },
    chip(text, cls) { const c = document.querySelector('.kit-chip'); c.textContent = text; c.className = `kit-chip ${cls}`; },
  };
})();
"""


def stage_html(title: str, chip: str, chip_class: str) -> str:
    return f"""<!doctype html><html><head><meta charset="utf-8"><style>{STAGE_CSS}</style></head><body>
<header class="kit-top"><h1>Parking Reservation</h1><span class="kit-title">{html.escape(title)}</span>
<span class="kit-chip {chip_class}">{html.escape(chip)}</span></header>
<div id="kit-main"></div><div id="kit-source" style="display:none"></div>
<script>{STAGE_JS}</script><script>{OVERLAY}</script></body></html>"""


def column_html(chip: str, chip_class: str) -> str:
    """The 456-px caption column placed left of a live clip: top bar piece, caption (overlay.js), info box."""
    return f"""<!doctype html><html><head><meta charset="utf-8"><style>{STAGE_CSS}
.kit-top {{ border-right: 1px solid var(--border); }}
#kit-info {{ position: fixed; left: 32px; width: 392px; bottom: 26px; background: #fff; border: 2px solid #16a34a;
  border-radius: 12px; padding: 14px 16px; font-size: 15px; line-height: 1.45; color: #14532d; }}
#kit-info b.t {{ display: block; font-size: 13px; letter-spacing: .12em; color: #15803d; margin-bottom: 6px; }}
#kit-info .row {{ display: flex; gap: 8px; }} #kit-info .row span:first-child {{ color: #4d7c0f; min-width: 92px; }}
</style></head><body>
<header class="kit-top"><span class="kit-chip {chip_class}" style="margin-left:0">{html.escape(chip)}</span></header>
<div id="kit-info" style="display:none"></div>
<script>{OVERLAY}</script>
<script>window.__info = (title, rows) => {{ const e = document.getElementById('kit-info'); e.style.display = 'block';
 e.innerHTML = '<b class="t">' + title + '</b>' + rows.map(r => '<div class="row"><span>' + r[0] + '</span><span>' + r[1] + '</span></div>').join(''); }};</script>
</body></html>"""


class Stage:
    """One browser page at 1920x1080 for render scenes, recorded into one or more clips."""

    def __init__(self, page):
        self.page = page
        self.captions: list[tuple[float, int, str]] = []   # (unix time, step, title) for the script's timeline

    @classmethod
    async def open(cls, browser, title: str, chip: str, chip_class: str) -> "Stage":
        context = await browser.new_context(viewport={"width": WIDTH, "height": HEIGHT}, device_scale_factor=1)
        page = await context.new_page()
        await page.set_content(stage_html(title, chip, chip_class))
        await page.wait_for_function("() => window.__rec && __rec.ready() && window.__kit")
        return cls(page)

    async def js(self, script: str, arg=None):
        return await self.page.evaluate(script, arg)

    async def caption(self, step: int, total: int, title: str, body: str) -> None:
        await self.js("c => __rec.setCaption(c)", {"step": step, "total": total, "title": title, "body": body})
        self.captions.append((time.time(), step, title))

    async def no_caption(self) -> None:
        await self.js("() => __rec.setCaption(null)")

    async def note(self, text: str) -> None:
        await self.js("n => __rec.setNote(n)", text)

    async def source(self, text_html: str) -> None:
        await self.js("t => __kit.source(t)", text_html)

    async def card(self, html_text: str, fade_in: bool = False) -> None:
        await self.js("([c, f]) => __rec.showCard(c, f)", [html_text, fade_in])

    async def fade_card(self) -> None:
        await self.js("() => __rec.fadeCard()")

    async def document(self, name: str, text: str, right: str = "", numbers: bool = False, first_line: int = 1):
        await self.js("([n, r, t, o]) => __kit.document(n, r, t, o)",
                      [name, right, text, {"numbers": numbers, "firstLine": first_line}])

    async def focus(self, pattern: str, nth: int = 0, fraction: float = 0.22) -> None:
        if not await self.js("([p, n, f]) => __kit.focus(p, n, f)", [pattern, nth, fraction]):
            raise LookupError(f"focus: no line matches {pattern!r}")
        await asyncio.sleep(0.7)

    async def mark(self, pattern: str, value: str | None = None, tag: str | None = None, nth: int = 0) -> None:
        if not await self.js("([p, v, t, n]) => __kit.mark(p, v, t, n)", [pattern, value, tag, nth]):
            raise LookupError(f"mark: no line matches {pattern!r}")

    async def unmark(self) -> None:
        await self.js("() => __kit.unmark()")

    async def facts(self, title: str, sub: str, rows: list[tuple[str, str, str]]) -> None:
        await self.js("([t, s, r]) => __kit.facts(t, s, r)", [title, sub, [list(r) for r in rows]])

    async def fact_mark(self, index: int) -> None:
        await self.js("i => __kit.factMark(i)", index)

    @staticmethod
    async def hold(seconds: float) -> None:
        await asyncio.sleep(seconds)

    # --- terminal replay --------------------------------------------------------------------------------------------

    async def replay(self, entries: list[dict], name: str, command: str | None = None, *, real_gap: float = 1.5,
                     ff_seconds: float = 1.6, max_burst: int = 400, start_elapsed: float | None = None,
                     t0: float | None = None, stop_after: float | None = None, on_line=None) -> None:
        """Plays captured lines with their real spacing. A gap longer than real_gap is fast-forwarded in ff_seconds:
        the run clock (real elapsed time since the command started) runs fast and a 'FAST-FORWARD xN' badge shows.
        t0 = the command's start (clock zero); on_line(index, text) is awaited after each line (for highlights)."""
        if not entries:
            return
        t0 = entries[0]["t"] if t0 is None else t0
        await self.js("([n]) => __kit.terminal(n, '')", [name])
        await self._clock(entries[0]["t"] - t0 if start_elapsed is None else start_elapsed, None)
        if command:
            await self.js("c => __kit.command(c)", command)
            await asyncio.sleep(0.9)
        i, prev = 0, entries[0]["t"]
        played = 0.0
        while i < len(entries):
            gap = entries[i]["t"] - prev
            if gap > real_gap:
                await self._fast_forward(prev - t0, entries[i]["t"] - t0, ff_seconds)
                played += ff_seconds
            elif gap > 0:
                await self._tick(prev - t0, gap)
                played += gap
            batch, j = [], i
            while j < len(entries) and entries[j]["t"] - entries[i]["t"] < 0.03 and len(batch) < max_burst:
                batch.append(entries[j]["line"])
                j += 1
            plain: list[str] = []
            for text in batch:                       # keep the captured order: annotations in place
                if text.startswith("⋯"):
                    if plain:
                        await self.js("b => __kit.append(b)", plain)
                        plain = []
                    await self.js("t => __kit.gap(t)", "   " + text)
                else:
                    plain.append(text)
            if plain:
                await self.js("b => __kit.append(b)", plain)
            if on_line:
                for k in range(i, j):
                    await on_line(k, entries[k]["line"])
            prev = entries[j - 1]["t"]
            i = j
            if stop_after is not None and prev - t0 >= stop_after:
                break
        await self._clock(prev - t0, None)

    async def _clock(self, elapsed: float, speed: str | None) -> None:
        badge = (f'<span class="kit-speed ff">⏩ FAST-FORWARD {speed}</span>' if speed
                 else '<span class="kit-speed">REAL TIME</span>')
        await self.js("h => __kit.setRight(h)", f'{badge}<span class="kit-clock">run time {fmt_elapsed(elapsed)}</span>')

    async def _tick(self, start: float, gap: float) -> None:
        end = time.monotonic() + gap
        shown = start
        while True:
            left = end - time.monotonic()
            if left <= 0:
                break
            await asyncio.sleep(min(0.25, left))
            now = start + gap - max(0.0, end - time.monotonic())
            if int(now) != int(shown):
                shown = now
                await self._clock(now, None)

    async def _fast_forward(self, a: float, b: float, seconds: float) -> None:
        factor = (b - a) / seconds
        if b - a >= 20:
            await self.js("t => __kit.gap(t)", f"   ⏩ {fmt_duration(b - a)} of waiting fast-forwarded (x{factor:.0f})")
        steps = max(4, int(seconds / 0.1))
        for k in range(1, steps + 1):
            await self._clock(a + (b - a) * k / steps, f"x{factor:.0f}")
            await asyncio.sleep(seconds / steps)
        await self._clock(b, None)


def fmt_elapsed(seconds: float) -> str:
    seconds = max(0, int(seconds))
    return f"{seconds // 60:02d}:{seconds % 60:02d}"


def fmt_duration(seconds: float) -> str:
    seconds = int(round(seconds))
    return f"{seconds // 60} min {seconds % 60:02d} s" if seconds >= 60 else f"{seconds} s"


def read_log(path: Path) -> list[dict]:
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def select(entries: list[dict], start: str | None = None, end: str | None = None, *, include_end: bool = True,
           after: int = 0) -> list[dict]:
    """Lines from the first match of `start` (regex) to the first later match of `end`."""
    i = 0
    if start:
        i = next((k for k, e in enumerate(entries) if re.search(start, e["line"])), None)
        if i is None:
            raise LookupError(f"no line matches {start!r}")
        i += after
    j = len(entries)
    if end:
        k = next((k for k in range(i, len(entries)) if re.search(end, entries[k]["line"])), None)
        if k is None:
            raise LookupError(f"no line after {start!r} matches {end!r}")
        j = k + 1 if include_end else k
    return entries[i:j]


def condense(entries: list[dict], rules: list[tuple[str, str]]) -> list[dict]:
    """Collapses runs of console noise (regex, label) into one annotation line "⋯ N lines of LABEL hidden ⋯", shown in
    the replay's annotation style, so nothing disappears silently. Blank lines are dropped."""
    out: list[dict] = []
    run_label, run_count, run_t = None, 0, 0.0

    def flush():
        nonlocal run_label, run_count
        if run_label:
            out.append({"t": run_t, "line": f"⋯ {run_count} line{'s' if run_count > 1 else ''} of {run_label} hidden ⋯"})
        run_label, run_count = None, 0

    for e in entries:
        text = e["line"]
        if not text.strip():
            continue
        label = next((lab for rx, lab in rules if re.search(rx, text)), None)
        if label:
            if label != run_label:
                flush()
                run_label, run_t = label, e["t"]
            run_count += 1
            continue
        flush()
        out.append(e)
    flush()
    return out


def local(ts: float) -> str:
    return datetime.fromtimestamp(ts, ICT).strftime("%Y-%m-%d %H:%M:%S")


@dataclass
class Cue:
    at: float          # seconds into the live clip
    step: int
    title: str
    body: str


@dataclass
class ColumnSpec:
    chip: str
    chip_class: str
    total_steps: int
    cues: list[Cue]
    info_title: str = ""
    info_rows: list[tuple[str, str]] = field(default_factory=list)


async def render_column(browser, spec: ColumnSpec, duration: float, out: Path) -> None:
    """Renders the caption column (456x1080) for a live clip of `duration` seconds, captions changing at the cues."""
    context = await browser.new_context(viewport={"width": COLUMN, "height": HEIGHT}, device_scale_factor=1)
    page = await context.new_page()
    await page.set_content(column_html(spec.chip, spec.chip_class))
    await page.wait_for_function("() => window.__rec && __rec.ready()")
    if spec.info_rows:
        await page.evaluate("([t, r]) => __info(t, r)", [html.escape(spec.info_title),
                                                         [[html.escape(a), html.escape(b)] for a, b in spec.info_rows]])
    cues = sorted(spec.cues, key=lambda c: c.at)
    async with Clip(page, out, COLUMN, HEIGHT):
        start = time.monotonic()
        for cue in cues:
            await asyncio.sleep(max(0.0, cue.at - (time.monotonic() - start)))
            await page.evaluate("c => __rec.setCaption(c)", {"step": cue.step, "total": spec.total_steps,
                                                             "title": cue.title, "body": cue.body})
        await asyncio.sleep(max(0.0, duration - (time.monotonic() - start)))
    await context.close()


def clip_seconds(path: Path) -> float:
    return probe(ffmpeg_exe(), path)["seconds"]


def marker_times(markers_file: Path) -> dict[str, float]:
    return {m["label"]: m["at"] for m in json.loads(markers_file.read_text(encoding="utf-8"))["markers"]}

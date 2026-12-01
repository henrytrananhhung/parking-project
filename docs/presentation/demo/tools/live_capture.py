"""Live captures for Videos 02 and 03, recorded at 1464x1080 without captions (render_kit adds the caption column).

  board          the deployed app's parking board, signed in as a seeded load-test user (token from the gcp session's
                 users.json, injected into the page's localStorage: nothing typed, no account created, read-only).
                 Before the race: expects 80 of 80 free. After it: reloads (F5) and expects 80 of 80 reserved.
  console-login  opens Chrome with the recorder's own profile (docs/presentation/demo/.work/chrome-gcp, git-ignored)
                 for a one-time Google sign-in. Delete that folder after the recordings to forget the session.
  console        records a GCP Console page with that profile: the custom monitoring dashboard (time range from the
                 URL, optional revision filter) or any other Console URL. The account avatar is masked.

Every capture writes RAW/LABEL.mp4 (the clip), RAW/LABEL.markers.json (scene markers for the captions), RAW/LABEL.png
(last frame as a still) and, for the board, RAW/LABEL.board.json (the API's answer, read with the same token).
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import json
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

from playwright.async_api import async_playwright, expect

from render_kit import DEMO, HEIGHT, ICT, LIVE_WIDTH, OVERLAY, Clip, REPO

USERS_FILE = REPO / "infra" / "load-test" / "gcp" / ".session" / "users.json"
CHROME_PROFILE = DEMO / ".work" / "chrome-gcp"
DASHBOARD = ("https://console.cloud.google.com/monitoring/dashboards/custom/e0d2af4a-98d4-43a0-9917-30af64ea532c"
             "?project=parking-project-demo-2026")


def jwt_username(token: str) -> str:
    payload = token.split(".")[1]
    payload += "=" * (-len(payload) % 4)
    return json.loads(base64.urlsafe_b64decode(payload))["username"]


def save_markers(path: Path, markers, extra: dict) -> None:
    path.write_text(json.dumps({"markers": [{"at": t, "label": label} for t, label in markers], **extra}, indent=2),
                    encoding="utf-8")


async def ring(page, key: str, locator, tag: str | None = None, below: bool = False) -> None:
    await locator.evaluate("(el, a) => __rec.highlight(a.k, el, a.t, a.b)", {"k": key, "t": tag, "b": below})


# ---------------------------------------------------------------------------------------------------------------
# The app's board (Video 02)
# ---------------------------------------------------------------------------------------------------------------

async def board(args) -> int:
    seeded = json.loads(Path(args.users_file).read_text(encoding="utf-8"))
    users = seeded["users"]
    index = args.viewer if args.viewer > 0 else len(users)            # 1-based; default: the last seeded user
    token = users[index - 1]["t"]
    username = jwt_username(token)
    base_url = (args.base_url or seeded["baseUrl"]).rstrip("/")
    out = Path(args.out).resolve()
    out.mkdir(parents=True, exist_ok=True)
    label = args.label

    async with async_playwright() as p:
        api = await p.request.new_context(base_url=base_url, extra_http_headers={"Authorization": f"Bearer {token}"})
        before_api = await (await api.get("/api/spaces")).json()
        reserved = sum(1 for s in before_api["spaces"] if s["reserved"])
        print(f"[board] {label}: {base_url} as seeded user #{index} ({username}); API: {reserved}/80 reserved for "
              f"{before_api['date']}, open={before_api['open']}")
        if args.expect == "free" and reserved != 0:
            print(f"[board] refused: expected 80 of 80 free, the API shows {reserved} reserved")
            return 2
        browser = await p.chromium.launch(headless=True)
        context = await browser.new_context(viewport={"width": LIVE_WIDTH, "height": HEIGHT}, device_scale_factor=1,
                                            locale="en-US", timezone_id="Asia/Ho_Chi_Minh")
        await context.add_init_script(
            f"try {{ localStorage.setItem('parking.token', {json.dumps(token)}); "
            f"localStorage.setItem('parking.username', {json.dumps(username)}); }} catch (e) {{}}")
        await context.add_init_script(OVERLAY)
        page = await context.new_page()
        await page.goto(base_url + "/")
        grid = page.locator(".grid button.space")
        await expect(grid).to_have_count(80, timeout=20000)
        await page.wait_for_function("() => window.__rec && __rec.ready()")
        header = page.locator(".board-header p")
        badge = page.locator(".board-header .badge")
        started = time.time()
        clip_path = out / f"{label}.mp4"
        async with Clip(page, clip_path, LIVE_WIDTH, HEIGHT) as clip:
            clip.mark("loaded")
            await asyncio.sleep(2.5)
            if args.expect == "reserved":
                clip.mark("refresh")
                await page.evaluate("([k, t]) => __rec.keycap(k, t)", ["F5", "Refresh"])
                await asyncio.sleep(0.8)
                async with clip.trim():
                    await page.reload()
                    await expect(grid).to_have_count(80, timeout=20000)
                    await page.wait_for_function("() => window.__rec && __rec.ready()")
                await asyncio.sleep(1.2)
            clip.mark("header")
            await ring(page, "hdr", header)
            await asyncio.sleep(4.5)
            await page.evaluate("() => __rec.clearHighlights()")
            clip.mark("grid")
            await ring(page, "grid", page.locator(".grid"))
            await asyncio.sleep(3.5)
            await page.evaluate("() => __rec.clearHighlights()")
            if args.expect == "reserved":
                clip.mark("suffixes")
                for n in (1, 15, 80):
                    tile = grid.nth(n - 1)
                    suffix = (await tile.locator(".space-info").inner_text()).strip()
                    await ring(page, f"s{n}", tile, f"{n}: {suffix}", below=n > 70)
                await asyncio.sleep(5.0)
                await page.evaluate("() => __rec.clearHighlights()")
            await asyncio.sleep(1.0)
        await page.screenshot(path=str(out / f"{label}.png"))
        shown = await (await api.get("/api/spaces")).json()
        (out / f"{label}.board.json").write_text(json.dumps(shown, indent=2), encoding="utf-8")
        header_text = (await header.inner_text()).strip()
        await browser.close()
        await api.dispose()
    taken = sum(1 for s in shown["spaces"] if s["reserved"])
    suffixes = {s["plateSuffix"] for s in shown["spaces"] if s["reserved"]}
    save_markers(out / f"{label}.markers.json", clip.markers, {
        "captured": datetime.fromtimestamp(started, timezone.utc).isoformat(), "baseUrl": base_url,
        "viewer": f"seeded load-test user #{index}", "boardHeader": header_text, "reserved": taken,
        "distinctSuffixes": len(suffixes), "date": shown["date"], "open": shown["open"], "seconds": clip.total})
    print(f"[board] {label}: {clip_path} ({clip.total:.1f} s); board now {taken}/80 reserved, {len(suffixes)} distinct "
          f"suffixes; header: {header_text}")
    if args.expect == "reserved" and taken != 80:
        print("[board] WARNING: expected 80 of 80 reserved")
        return 3
    return 0


# ---------------------------------------------------------------------------------------------------------------
# GCP Console (Video 03)
# ---------------------------------------------------------------------------------------------------------------

async def chrome(p, headless: bool = False):
    CHROME_PROFILE.mkdir(parents=True, exist_ok=True)
    return await p.chromium.launch_persistent_context(
        str(CHROME_PROFILE), channel="chrome", headless=headless,
        viewport={"width": LIVE_WIDTH, "height": HEIGHT}, device_scale_factor=1, locale="en-US",
        timezone_id="Asia/Ho_Chi_Minh", ignore_default_args=["--enable-automation"],
        args=["--disable-blink-features=AutomationControlled", f"--window-size={LIVE_WIDTH + 40},{HEIGHT + 160}"])


async def console_login(args) -> int:
    async with async_playwright() as p:
        context = await chrome(p)
        page = context.pages[0] if context.pages else await context.new_page()
        await page.goto(DASHBOARD)
        print("[console] Sign in to Google in the Chrome window, open the dashboard once, then close the window.")
        while context.pages:
            await asyncio.sleep(1)
        await context.close()
    print(f"[console] profile kept in {CHROME_PROFILE} (git-ignored); delete it to forget the session")
    return 0


MASK_JS = r"""
(selectors) => {
  for (const sel of selectors) {
    for (const el of document.querySelectorAll(sel)) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      const m = document.createElement('div');
      Object.assign(m.style, { position: 'fixed', left: r.x - 4 + 'px', top: r.y - 4 + 'px', width: r.width + 8 + 'px',
        height: r.height + 8 + 'px', background: '#dadce0', borderRadius: '50%', zIndex: 2147483001, pointerEvents: 'none' });
      m.className = 'rec-mask';
      document.body.appendChild(m);
    }
  }
}
"""
ACCOUNT = ['a[aria-label^="Google Account"]', '[aria-label^="Google Account:"]', 'img.gb_P', 'a.gb_B']

TILE_JS = r"""
(title) => {
  const all = [...document.querySelectorAll('*')].filter((e) => e.childElementCount === 0 && e.textContent.trim() === title);
  if (!all.length) return null;
  let el = all[0];
  while (el && el.parentElement) {
    const r = el.getBoundingClientRect();
    if (r.width >= 260 && r.height >= 170) break;
    el = el.parentElement;
  }
  el.setAttribute('data-rec-tile', title);
  return true;
}
"""


async def console(args) -> int:
    out = Path(args.out).resolve()
    out.mkdir(parents=True, exist_ok=True)
    plan = json.loads(Path(args.plan_file).read_text(encoding="utf-8-sig")) if args.plan_file else []
    url = args.url or DASHBOARD
    if args.start and args.end:
        url += f"&startTime={args.start}&endTime={args.end}"
    async with async_playwright() as p:
        context = await chrome(p, headless=args.headless)
        await context.add_init_script(OVERLAY)
        page = context.pages[0] if context.pages else await context.new_page()
        await page.goto(url)
        if "accounts.google.com" in page.url:
            print("[console] not signed in: run live_capture.py console-login first")
            await context.close()
            return 2
        await page.wait_for_load_state("domcontentloaded")
        await asyncio.sleep(args.settle)
        await page.evaluate(MASK_JS, ACCOUNT)
        ok = False
        if args.revision:
            ok = await set_revision_filter(page, args.revision)
            print(f"[console] revision filter {args.revision}: {'set' if ok else 'NOT set (left at all revisions)'}")
            await asyncio.sleep(6)
        started = time.time()
        clip_path = out / f"{args.label}.mp4"
        async with Clip(page, clip_path, LIVE_WIDTH, HEIGHT) as clip:
            clip.mark("top")
            await asyncio.sleep(args.hold_top)
            for step in plan:          # [{"title": "...", "mark": "...", "hold": 5}, ...]
                found = await page.evaluate(TILE_JS, step["title"])
                if not found:
                    print(f"[console] panel not found: {step['title']}")
                    continue
                tile = page.locator(f'[data-rec-tile="{step["title"]}"]').first
                await tile.evaluate("el => el.scrollIntoView({behavior: 'smooth', block: 'center'})")
                await asyncio.sleep(1.1)
                clip.mark(step.get("mark", step["title"]))
                await ring(page, "tile", tile)
                await asyncio.sleep(step.get("hold", 5))
                await page.evaluate("() => __rec.clearHighlights()")
            await asyncio.sleep(0.8)
        await page.screenshot(path=str(out / f"{args.label}.png"))
        await context.close()
    save_markers(out / f"{args.label}.markers.json", clip.markers, {
        "captured": datetime.fromtimestamp(started, timezone.utc).isoformat(), "url": url,
        "revision": args.revision or "", "revisionFilterSet": ok, "seconds": clip.total})
    print(f"[console] {clip_path} ({clip.total:.1f} s)")
    return 0


async def set_revision_filter(page, revision: str) -> bool:
    """Best effort: open the pinned revision_name filter, choose the revision. Returns whether it took effect."""
    try:
        chip = page.get_by_text("revision_name", exact=False).first
        await chip.click(timeout=5000)
        await asyncio.sleep(1.0)
        option = page.get_by_text(revision, exact=True).first
        await option.click(timeout=5000)
        await asyncio.sleep(0.8)
        await page.keyboard.press("Escape")
        return await page.get_by_text(revision, exact=False).count() > 0
    except Exception as error:  # the Console's markup is not ours: report, never fail the capture
        print(f"[console] revision filter: {type(error).__name__}: {str(error)[:120]}")
        await page.keyboard.press("Escape")
        return False


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="action", required=True)
    b = sub.add_parser("board")
    b.add_argument("--out", required=True)
    b.add_argument("--label", required=True)
    b.add_argument("--expect", choices=["free", "reserved"], required=True)
    b.add_argument("--users-file", default=str(USERS_FILE))
    b.add_argument("--viewer", type=int, default=0, help="seeded user number (1-based); default: the last one")
    b.add_argument("--base-url", default="")
    sub.add_parser("console-login")
    c = sub.add_parser("console")
    c.add_argument("--out", required=True)
    c.add_argument("--label", required=True)
    c.add_argument("--url", default="")
    c.add_argument("--start", default="", help="ISO time, e.g. 2026-12-01T07:40:00Z")
    c.add_argument("--end", default="")
    c.add_argument("--revision", default="")
    c.add_argument("--plan-file", default="", help='JSON file: list of {"title", "mark", "hold"} panels to visit')
    c.add_argument("--settle", type=float, default=14.0, help="seconds to let the charts load before recording")
    c.add_argument("--hold-top", type=float, default=4.0)
    c.add_argument("--headless", action="store_true")
    args = parser.parse_args()
    return asyncio.run({"board": board, "console-login": console_login, "console": console}[args.action](args))


if __name__ == "__main__":
    sys.exit(main())

"""Records presentation Video 01 (functional demonstration) from the real application.

Run by ../record-01-functional-demo.ps1, which starts the recording backend first (real app, throwaway
Testcontainers PostgreSQL/Redis, simulated business clock at /recording/clock). This script:

1. checks the backend runs the production booking rule (opens 20:00, Asia/Ho_Chi_Minh) and seeds the second driver
   through the public API;
2. drives headless Chromium through the 13 scenes like a user (visible cursor, typing, clicks) while a CDP screencast
   captures 1920x1080 frames of the page;
3. asserts every functional result on screen (messages, balances, board), so a broken run produces no video;
4. builds the MP4 with FFmpeg (H.264, 30 fps, silent), cutting only page-load waits, and writes the scene timeline.

Overlays (captions, clock panel, cursor, highlights, the redrawn confirm dialog) come from overlay.js; nothing in the
application is changed or mocked.
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import json
import random
import re
import shutil
import subprocess
import sys
import time
import uuid
from contextlib import asynccontextmanager
from datetime import datetime, timedelta
from math import hypot
from pathlib import Path

from playwright.async_api import Locator, Page, async_playwright, expect

HERE = Path(__file__).resolve().parent
WIDTH, HEIGHT, FPS = 1920, 1080, 30
TOTAL_STEPS = 13

# Synthetic accounts for a throwaway database (never a real credential).
DRIVER1, DRIVER2 = "demo.driver1", "demo.driver2"
PASSWORD = "Demo-Pass-2026"
PLATE1, PLATE1_STORED, PLATE1_SUFFIX = "51A-12345", "51A12345", "345"
PLATE2 = "51B-67890"
SPACE, OTHER_SPACE = 15, 16

EXPECTED_OPEN_TIME, EXPECTED_ZONE = "20:00", "Asia/Ho_Chi_Minh"


# ---------------------------------------------------------------------------------------------------------------
# Screencast capture and assembly
# ---------------------------------------------------------------------------------------------------------------


class Screencast:
    """Collects CDP screencast frames (JPEG + compositor timestamp), cut intervals and scene markers."""

    def __init__(self, cdp, frames_dir: Path):
        self.cdp = cdp
        self.dir = frames_dir
        self.frames: list[tuple[float, Path]] = []
        self.cuts: list[tuple[float, float]] = []
        self.markers: list[tuple[float, str]] = []
        self.t_end = 0.0

    async def start(self) -> None:
        self.cdp.on("Page.screencastFrame", self._on_frame)
        await self.cdp.send("Page.startScreencast",
                            {"format": "jpeg", "quality": 95, "maxWidth": WIDTH, "maxHeight": HEIGHT, "everyNthFrame": 1})

    def _on_frame(self, params: dict) -> None:
        ts = params.get("metadata", {}).get("timestamp") or time.time()
        path = self.dir / f"f{len(self.frames):06d}.jpg"
        path.write_bytes(base64.b64decode(params["data"]))
        self.frames.append((ts, path))
        asyncio.ensure_future(self._ack(params["sessionId"]))

    async def _ack(self, session_id) -> None:
        try:
            await self.cdp.send("Page.screencastFrameAck", {"sessionId": session_id})
        except Exception:
            pass

    async def stop(self) -> None:
        self.t_end = time.time()
        await self.cdp.send("Page.stopScreencast")

    @asynccontextmanager
    async def trim(self):
        """Everything inside is cut from the video (page loads); the state at the end of the cut is kept."""
        start = time.time()
        try:
            yield
        finally:
            self.cuts.append((start, time.time()))

    def mark(self, label: str) -> None:
        self.markers.append((time.time(), label))

    def build_timeline(self):
        """Returns [(frame path, output start seconds)], output duration, and mapped markers."""
        frames = sorted(self.frames, key=lambda f: f[0])
        if not frames:
            raise RuntimeError("No screencast frames were captured.")
        t0 = frames[0][0]
        cuts = sorted(self.cuts)

        def shift_before(t: float) -> float:
            return sum(min(b, t) - a for a, b in cuts if a < t)

        def out_time(t: float) -> float:
            return t - t0 - shift_before(t)

        placed: list[tuple[float, Path]] = []
        for index, (ts, path) in enumerate(frames):
            cut = next(((a, b) for a, b in cuts if a < ts < b), None)
            if cut is None:
                placed.append((out_time(ts), path))
            else:
                later = frames[index + 1][0] if index + 1 < len(frames) else float("inf")
                if later >= cut[1]:  # last frame inside the cut: it is what the page shows when the cut ends
                    placed.append((out_time(cut[1]), path))
        total = out_time(self.t_end)
        markers = [(round(max(0.0, out_time(t)), 2), label) for t, label in self.markers]
        return placed, total, markers


def encode(placed, total: float, work: Path, out: Path, ffmpeg: str) -> None:
    lines = ["ffconcat version 1.0"]
    for i, (start, path) in enumerate(placed):
        end = placed[i + 1][0] if i + 1 < len(placed) else total
        if end - start < 0.001:
            continue
        lines.append(f"file '{path.as_posix()}'")
        lines.append(f"duration {end - start:.4f}")
    lines.append(f"file '{placed[-1][1].as_posix()}'")  # the concat demuxer needs the last file twice
    concat = work / "frames.ffconcat"
    concat.write_text("\n".join(lines) + "\n", encoding="utf-8")
    out.parent.mkdir(parents=True, exist_ok=True)
    cmd = [ffmpeg, "-hide_banner", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", str(concat),
           # Chrome's JPEG frames are full-range BT.601; H.264 HD video is limited-range BT.709.
           "-vf", (f"scale={WIDTH}:{HEIGHT}:flags=lanczos:in_range=full:out_range=limited:in_color_matrix=bt601"
                   f":out_color_matrix=bt709,format=yuv420p,setsar=1,fps={FPS}"),
           "-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
           "-c:v", "libx264", "-preset", "slow", "-crf", "18", "-profile:v", "high", "-level:v", "4.1",
           "-movflags", "+faststart", "-an", "-t", f"{total:.3f}", str(out)]
    subprocess.run(cmd, check=True)


def probe(ffmpeg: str, video: Path) -> dict:
    """Duration and stream line from `ffmpeg -i` (this FFmpeg build ships without ffprobe)."""
    result = subprocess.run([ffmpeg, "-hide_banner", "-i", str(video)], capture_output=True, text=True)
    text = result.stderr
    duration = re.search(r"Duration: (\d+):(\d+):(\d+\.\d+)", text)
    stream = re.search(r"Stream #0:0.*?: Video: (.*)", text)
    audio = "Audio:" in text
    seconds = int(duration[1]) * 3600 + int(duration[2]) * 60 + float(duration[3]) if duration else None
    return {"seconds": seconds, "video": stream[1].strip() if stream else None, "hasAudio": audio}


# ---------------------------------------------------------------------------------------------------------------
# The scripted user
# ---------------------------------------------------------------------------------------------------------------


class Demo:
    def __init__(self, page: Page, cast: Screencast, api, base_url: str):
        self.page = page
        self.cast = cast
        self.api = api
        self.base_url = base_url
        self.origin = base_url.split("//", 1)[1].rstrip("/")
        self.rng = random.Random(15)
        self.mx, self.my = WIDTH * 0.62, HEIGHT * 0.70
        self.checks: list[dict] = []
        self.clock_state: dict | None = None
        self.tick_task: asyncio.Task | None = None
        self.dialog_mode = "dismiss"
        self.dialog_message: str | None = None
        self.dialog_seen = asyncio.Event()
        page.on("dialog", self._on_dialog)

    # --- overlay -------------------------------------------------------------------------------------------------

    async def ov(self, script: str, arg=None):
        return await self.page.evaluate(script, arg)

    async def caption(self, step: int, title: str, body: str) -> None:
        self.cast.mark(f"{step}|{title}")
        await self.ov("c => __rec.setCaption(c)", {"step": step, "total": TOTAL_STEPS, "title": title, "body": body})

    async def highlight(self, key: str, target: Locator, label: str | None = None, below: bool = False) -> None:
        await target.evaluate("(el, a) => __rec.highlight(a.key, el, a.label, a.below)",
                              {"key": key, "label": label, "below": below})

    async def zoom(self, target: Locator, label: str, scale: float = 3) -> None:
        await target.evaluate("(el, a) => __rec.zoom(el, a.label, a.scale)", {"label": label, "scale": scale})

    async def clear_highlights(self) -> None:
        await self.ov("() => __rec.clearHighlights()")

    # --- simulated business clock (moved through the backend, shown from the backend's answer) -------------------

    async def set_clock(self, business_time: datetime) -> dict:
        response = await self.api.put("/recording/clock",
                                      data={"businessTime": business_time.strftime("%Y-%m-%dT%H:%M:%S")})
        if not response.ok:
            raise RuntimeError(f"PUT /recording/clock failed: {response.status} {await response.text()}")
        self.clock_state = await response.json()
        await self.show_clock(self.clock_state)
        return self.clock_state

    async def show_clock(self, state: dict) -> None:
        now = datetime.fromisoformat(state["businessTime"])
        view = dict(state, dateLabel=now.strftime("%a %d %b %Y"), timeLabel=now.strftime("%H:%M:%S"))
        try:
            await self.ov("c => __rec.setClock(c)", view)
        except Exception:
            pass  # page navigating: the overlay restores its last state from sessionStorage

    async def start_ticking(self, start: datetime, cap: datetime | None = None) -> None:
        """Advances the backend clock one second per real second (capped), like a running clock."""
        await self.stop_ticking()

        async def tick() -> None:
            anchor, k = time.monotonic(), 0
            while True:
                business_time = start + timedelta(seconds=k)
                await self.set_clock(min(business_time, cap) if cap else business_time)
                k += 1
                await asyncio.sleep(max(0.0, anchor + k - time.monotonic()))

        self.tick_task = asyncio.create_task(tick())
        await asyncio.sleep(0.15)

    async def stop_ticking(self) -> None:
        if self.tick_task:
            self.tick_task.cancel()
            try:
                await self.tick_task
            except asyncio.CancelledError:
                pass
            self.tick_task = None

    # --- mouse and keyboard ------------------------------------------------------------------------------------

    async def move(self, x: float, y: float, duration: float | None = None) -> None:
        sx, sy = self.mx, self.my
        dist = hypot(x - sx, y - sy)
        if dist < 1:
            return
        duration = duration or min(1.05, max(0.38, dist / 1500))
        steps = max(10, int(duration * 60))
        nx, ny = -(y - sy) / dist, (x - sx) / dist
        bend = dist * 0.10 * self.rng.choice((-1, 1))
        cx, cy = (sx + x) / 2 + nx * bend, (sy + y) / 2 + ny * bend
        start = time.monotonic()
        for i in range(1, steps + 1):
            t = i / steps
            e = 4 * t ** 3 if t < 0.5 else 1 - (-2 * t + 2) ** 3 / 2  # ease in-out cubic
            px = (1 - e) ** 2 * sx + 2 * (1 - e) * e * cx + e ** 2 * x
            py = (1 - e) ** 2 * sy + 2 * (1 - e) * e * cy + e ** 2 * y
            await self.page.mouse.move(px, py)
            await asyncio.sleep(max(0.0, start + duration * t - time.monotonic()))
        self.mx, self.my = x, y

    async def point_at(self, target: Locator, jitter: float = 0.16, at: tuple[float, float] = (0.5, 0.5)) -> None:
        box = await target.bounding_box()
        if box is None:
            raise RuntimeError(f"Not visible: {target}")
        x = box["x"] + box["width"] * (at[0] + self.rng.uniform(-jitter, jitter))
        y = box["y"] + box["height"] * (at[1] + self.rng.uniform(-jitter, jitter))
        await self.move(x, y)

    async def park(self) -> None:
        """Moves the cursor off the board (a message above it shifts the board down), as a reader would."""
        await self.move(1290 + self.rng.uniform(-30, 30), 228 + self.rng.uniform(-12, 12))

    async def click(self, target: Locator, settle: float = 0.18, at: tuple[float, float] = (0.5, 0.5),
                    jitter: float = 0.16) -> None:
        await self.point_at(target, jitter=jitter, at=at)
        await asyncio.sleep(settle)
        await self.page.mouse.down()
        await asyncio.sleep(0.09)
        await self.page.mouse.up()

    async def type_into(self, target: Locator, text: str) -> None:
        await self.click(target)
        await asyncio.sleep(0.25)
        await self.page.keyboard.type(text, delay=85)

    @staticmethod
    async def hold(seconds: float) -> None:
        await asyncio.sleep(seconds)

    # --- application helpers ------------------------------------------------------------------------------------

    def space(self, number: int) -> Locator:
        return self.page.locator(".grid button.space").nth(number - 1)

    @property
    def message(self) -> Locator:
        return self.page.locator("p.message")

    @property
    def balance(self) -> Locator:
        return self.page.locator(".card .balance")

    async def check(self, name: str, locator: Locator, text: str) -> None:
        await expect(locator).to_have_text(text, timeout=8000)
        self.checks.append({"check": name, "observed": (await locator.inner_text()).strip()})

    async def check_true(self, name: str, condition: bool, observed) -> None:
        if not condition:
            raise AssertionError(f"{name}: observed {observed!r}")
        self.checks.append({"check": name, "observed": observed})

    async def _on_dialog(self, dialog) -> None:
        self.dialog_message = dialog.message
        if self.dialog_mode == "accept":
            await dialog.accept()
        else:
            await dialog.dismiss()
        self.dialog_seen.set()

    async def reserve(self, number: int, read_time: float) -> int:
        """Clicks a space like a user. The native confirm() is captured (and cancelled), its exact text is redrawn
        for the video, OK is clicked on the redraw, then the same click is replayed and the real dialog accepted."""
        target = self.space(number)
        self.dialog_mode, self.dialog_message = "dismiss", None
        self.dialog_seen.clear()
        await self.click(target)
        await asyncio.wait_for(self.dialog_seen.wait(), 5)
        expected = f"Reserve space {number} on {self.clock_state['targetDate']} for {PLATE1_STORED}? $10.00 will be deducted."
        await self.check_true(f"confirm dialog for space {number}", self.dialog_message == expected, self.dialog_message)
        await self.ov("([o, m]) => __rec.showConfirm(o, m)", [self.origin, self.dialog_message])
        await self.hold(read_time)
        await self.click(self.page.locator("#rec-confirm-ok"), settle=0.25)
        await self.hold(0.12)
        await self.ov("() => __rec.hideConfirm()")
        self.dialog_mode = "accept"
        self.dialog_seen.clear()
        async with self.page.expect_response(
                lambda r: r.url.endswith("/api/reservations") and r.request.method == "POST") as info:
            await target.dispatch_event("click")
        response = await info.value
        self.dialog_mode = "dismiss"
        return response.status


# ---------------------------------------------------------------------------------------------------------------
# Scenes
# ---------------------------------------------------------------------------------------------------------------

TITLE_CARD = """
<div class="rec-kicker">VIDEO 01 &middot; FUNCTIONAL DEMONSTRATION</div>
<h1>Parking Space Reservation System</h1>
<div class="rec-sub">80 spaces &middot; $10 per day &middot; bookings for tomorrow open at 8 PM</div>
<div class="rec-meta">Real application UI on an isolated local environment with synthetic data<br>
Business time is simulated: Asia/Ho_Chi_Minh (UTC+07:00)</div>
"""

END_CARD = """
<div class="rec-kicker">BUSINESS RULES DEMONSTRATED</div>
<ul>
<li>Bookings for tomorrow open at 20:00 Asia/Ho_Chi_Minh time</li>
<li>$10 per space per day, paid from the wallet at booking time</li>
<li>Insufficient balance: booking rejected, nothing charged</li>
<li>One space per vehicle per day</li>
<li>A reserved space is unavailable to everyone else; the board shows only the last 3 plate characters</li>
</ul>
"""


async def run_scenes(demo: Demo, page: Page, cast: Screencast, start_date: str) -> None:
    d = demo
    day = datetime.fromisoformat(f"{start_date}T19:58:00")
    badge = page.locator(".board-header .badge")
    board_text = page.locator(".board-header p")

    # Title card over the login page (loaded before the screencast starts).
    await d.ov("c => __rec.showCard(c)", TITLE_CARD)
    await cast.start()
    await d.set_clock(day)
    target = d.clock_state["targetDate"]
    await d.ov("n => __rec.setNote(n)",
               "Real application UI · isolated local environment · synthetic demo data")
    await d.hold(5.5)

    # 1. Open the application.
    await d.ov("() => __rec.fadeCard()")
    await d.start_ticking(day, cap=day.replace(minute=59, second=30))
    await d.caption(1, "Open the application",
                    "The app runs on this laptop with a fresh, empty database. Signed-out visitors land on the "
                    "**login page**.")
    await page.mouse.move(d.mx, d.my)
    await d.hold(4.6)

    # 2. Register a new driver with a vehicle plate.
    await d.caption(2, "Register a new driver",
                    f"Create the account **{DRIVER1}**. Registering signs the driver in.")
    await d.hold(0.8)
    await d.click(page.get_by_role("button", name="Create one"))
    await expect(page.get_by_role("heading", name="Create an account")).to_be_visible()
    await d.hold(0.6)
    await d.type_into(page.locator("input[name=username]"), DRIVER1)
    await d.type_into(page.locator("input[name=password]"), PASSWORD)
    await d.hold(0.5)
    async with page.expect_response(lambda r: r.url.endswith("/api/auth/register")) as info:
        await d.click(page.get_by_role("button", name="Register"))
    registered = await info.value
    await d.check_true("register status", registered.ok, registered.status)
    await expect(page.locator(".grid button.space")).to_have_count(80)
    await d.hold(2.2)
    await d.caption(2, "Register a new driver",
                    f"Add the vehicle plate **{PLATE1}**. Plates are stored without separators "
                    f"({PLATE1_STORED}) and are unique across all users.")
    await d.hold(1.0)
    await d.type_into(page.locator("input[name=plate]"), PLATE1)
    await d.hold(0.5)
    await d.click(page.get_by_role("button", name="Add"))
    await d.check("vehicle registered message", d.message, f"Vehicle {PLATE1_STORED} registered.")
    await d.highlight("vehicle", page.locator("select[name=vehicle]"))
    await d.highlight("message", d.message)
    await d.hold(4.4)
    await d.clear_highlights()

    # 3. Log in with the registered account.
    await d.caption(3, "Log in", f"Log out, then log in again as **{DRIVER1}**.")
    await d.click(page.get_by_role("button", name="Log out"))
    await expect(page.get_by_role("heading", name="Log in")).to_be_visible()
    await d.hold(0.9)
    await d.type_into(page.locator("input[name=username]"), DRIVER1)
    await d.type_into(page.locator("input[name=password]"), PASSWORD)
    await d.hold(0.4)
    async with page.expect_response(lambda r: r.url.endswith("/api/auth/login")) as info:
        await d.click(page.locator("button[type=submit]"))
    logged_in = await info.value
    await d.check_true("login status", logged_in.ok, logged_in.status)
    await expect(page.locator(".grid button.space")).to_have_count(80)
    await expect(page.locator(".topbar-user")).to_contain_text(DRIVER1)
    await d.move(1580, 760)

    # 4. Initial balance and the board of 80 spaces.
    await d.caption(4, "Starting point",
                    f"Balance **$0.00**. The board shows spaces **1–80** for tomorrow, **{target}**: "
                    "all 80 are free.")
    await d.check("initial balance", d.balance, "$0.00")
    await d.highlight("balance", d.balance, "Balance $0.00")
    await d.hold(3.2)
    await d.check_true("80 of 80 available", "80 of 80 available" in await board_text.inner_text(),
                       await board_text.inner_text())
    await d.highlight("grid", page.locator(".grid"), "80 numbered spaces", below=True)
    await d.highlight("count", board_text)
    await d.hold(4.6)
    await d.clear_highlights()

    # 5. Before 8 PM reservations are unavailable.
    await d.caption(5, "Before 8 PM: closed",
                    "The board says **Opens at 20:00**. A click on a space is refused; the API enforces the "
                    "same rule.")
    await d.check("closed badge", badge, f"Opens at {EXPECTED_OPEN_TIME} ({EXPECTED_ZONE})")
    await d.highlight("badge", badge)
    await d.zoom(badge, "BOARD STATUS", 3)
    await d.hold(3.4)
    await d.click(d.space(SPACE))
    await d.check("closed message", d.message,
                  f"Reservations for {target} open at {EXPECTED_OPEN_TIME} ({EXPECTED_ZONE}).")
    await d.highlight("message", d.message)
    await d.park()
    await d.hold(4.4)
    await d.clear_highlights()

    # 6. 8 PM: the reservation window opens for the next day.
    await d.caption(6, "8 PM: the window opens",
                    "Fast-forward the simulated clock to just before **20:00**, then refresh the page.")
    await d.move(1560, 600)
    await d.hold(0.6)
    await d.start_ticking(day.replace(minute=59, second=56))
    for _ in range(160):
        if d.clock_state and d.clock_state["open"]:
            break
        await asyncio.sleep(0.05)
    await d.check_true("backend window open at 20:00", d.clock_state["open"], d.clock_state["businessTime"])
    await d.hold(1.6)
    await d.ov("([k, t]) => __rec.keycap(k, t)", ["F5", "Refresh"])
    await d.hold(0.6)
    async with cast.trim():
        await page.reload()
        await expect(page.locator(".grid button.space")).to_have_count(80)
        await page.wait_for_function("() => window.__rec && __rec.ready()")
    await d.check("open badge", badge, "Open")
    await d.caption(6, "8 PM: the window opens",
                    f"At **20:00** bookings for tomorrow, **{target}**, are open. The server computes the date; "
                    "the browser cannot choose it.")
    await d.highlight("badge", badge)
    await d.zoom(badge, "BOARD STATUS", 3)
    await d.hold(5.0)
    await d.clear_highlights()

    # 7. Insufficient balance.
    await d.caption(7, "Insufficient balance",
                    f"A space costs **$10**. Try to reserve space **{SPACE}** with $0.00 in the wallet.")
    await d.hold(2.0)
    status = await d.reserve(SPACE, read_time=2.2)
    await d.check_true("insufficient balance HTTP status", status == 409, status)
    await d.check("insufficient balance message", d.message, "Insufficient balance. A reservation costs $10.")
    await d.caption(7, "Insufficient balance",
                    f"Rejected by the server: nothing is charged and space **{SPACE}** stays free.")
    await d.highlight("message", d.message)
    await d.highlight("balance", d.balance, "Still $0.00")
    await d.check("balance after rejection", d.balance, "$0.00")
    await d.check("space still free", d.space(SPACE).locator(".space-info"), "Free")
    await d.hold(5.0)
    await d.clear_highlights()

    # 8. Deposit $20.
    await d.caption(8, "Deposit $20", "Top up the wallet by typing an amount. No withdrawals.")
    await d.hold(0.8)
    await d.type_into(page.locator("input[name=amount]"), "20")
    await d.hold(0.5)
    await d.click(page.get_by_role("button", name="Deposit"))
    await d.check("deposit message", d.message, "Deposited $20.00.")
    await d.check("balance after deposit", d.balance, "$20.00")
    await d.highlight("balance", d.balance, "$20.00")
    await d.highlight("message", d.message)
    await d.park()
    await d.hold(3.8)
    await d.clear_highlights()

    # 9. Reserve space 15.
    await d.caption(9, f"Reserve space {SPACE}",
                    "First come, first served. The $10 is taken in the same transaction as the booking.")
    await d.hold(1.6)
    status = await d.reserve(SPACE, read_time=1.6)
    await d.check_true("reservation HTTP status", status in (200, 201), status)
    await d.check("reservation message", d.message,
                  f"Space {SPACE} reserved for {PLATE1_STORED} on {target}. $10.00 deducted.")
    await d.highlight("message", d.message)
    await d.hold(4.4)
    await d.clear_highlights()

    # 10. Remaining balance $10.
    await d.caption(10, "Remaining balance", "**$20.00 − $10.00 = $10.00**")
    await d.check("balance after reservation", d.balance, "$10.00")
    await d.highlight("balance", d.balance, "$10.00 left")
    await d.hold(3.6)
    await d.clear_highlights()

    # 11. Space 15 shows the plate suffix.
    await d.caption(11, "The board shows the plate suffix",
                    f"Space **{SPACE}** is now mine and shows only the last 3 plate characters: "
                    f"**…{PLATE1_SUFFIX}**.")
    await d.check("space shows suffix", d.space(SPACE).locator(".space-info"), f"…{PLATE1_SUFFIX}")
    await d.check_true("space marked mine", "mine" in (await d.space(SPACE).get_attribute("class")),
                       await d.space(SPACE).get_attribute("class"))
    await d.highlight("space", d.space(SPACE))
    await d.zoom(d.space(SPACE), f"SPACE {SPACE}", 3)
    reservations = page.locator(".card", has=page.get_by_role("heading", name="My reservations"))
    await d.check("my reservations list", reservations.locator("li"),
                  f"Space {SPACE} · {target} · {PLATE1_STORED}")
    await d.hold(1.4)
    await d.highlight("mine", reservations.locator("li"), "My reservations", below=True)
    await d.hold(4.6)
    await d.clear_highlights()

    # 12. A second space for the same vehicle and day is refused.
    await d.caption(12, "One space per vehicle per day",
                    f"Try a second space, **{OTHER_SPACE}**, for the same car on {target}.")
    await d.hold(1.6)
    status = await d.reserve(OTHER_SPACE, read_time=1.4)
    await d.check_true("second reservation HTTP status", status == 409, status)
    await d.check("second reservation message", d.message, "This vehicle already has a reservation for that date.")
    await d.caption(12, "One space per vehicle per day",
                    "Rejected: **one space per vehicle per day**. No charge; the balance stays $10.00.")
    await d.highlight("message", d.message)
    await d.highlight("balance", d.balance, "Still $10.00")
    await d.check("balance unchanged", d.balance, "$10.00")
    await d.check("other space still free", d.space(OTHER_SPACE).locator(".space-info"), "Free")
    await d.hold(5.0)
    await d.clear_highlights()

    # 13. Second driver: space 15 is unavailable.
    await d.caption(13, "Another driver's view",
                    f"Log in as a second driver, **{DRIVER2}**, who has $50.00 and a car.")
    await d.click(page.get_by_role("button", name="Log out"))
    await expect(page.get_by_role("heading", name="Log in")).to_be_visible()
    await d.hold(0.5)
    await d.type_into(page.locator("input[name=username]"), DRIVER2)
    await d.type_into(page.locator("input[name=password]"), PASSWORD)
    await d.hold(0.3)
    await d.click(page.locator("button[type=submit]"))
    await expect(page.locator(".grid button.space")).to_have_count(80)
    await expect(page.locator(".topbar-user")).to_contain_text(DRIVER2)
    await d.check("second driver balance", d.balance, "$50.00")
    await d.highlight("balance", d.balance, "$50.00")
    await d.highlight("user", page.locator(".topbar-user"), below=True)
    await d.hold(2.2)
    await d.clear_highlights()
    await d.caption(13, "Another driver's view",
                    f"Space **{SPACE}** is reserved (**…{PLATE1_SUFFIX}**) and disabled: no other driver can "
                    "select it, even with enough money.")
    await d.check("space reserved for others", d.space(SPACE).locator(".space-info"), f"…{PLATE1_SUFFIX}")
    await d.check_true("space disabled for others", await d.space(SPACE).is_disabled(), "disabled")
    await d.check_true("space shown as reserved", "reserved" in (await d.space(SPACE).get_attribute("class")),
                       await d.space(SPACE).get_attribute("class"))
    await d.highlight("space", d.space(SPACE))
    await d.zoom(d.space(SPACE), f"SPACE {SPACE}", 3)
    await d.hold(1.2)
    # Hover low and right on the tile, so the cursor does not hide its number and plate suffix.
    await d.click(d.space(SPACE), at=(0.84, 0.82), jitter=0.03)
    await d.hold(1.0)
    await d.check_true("no message after clicking a disabled space", await d.message.count() == 0,
                       await d.message.count())
    await d.hold(4.4)
    await d.clear_highlights()
    await d.stop_ticking()

    # End card.
    cast.mark("end|Business rules demonstrated")
    await d.ov("c => __rec.showCard(c, true)", END_CARD)
    await d.hold(7.5)
    await cast.stop()


async def seed_and_verify(api) -> None:
    clock = await (await api.get("/recording/clock")).json()
    if clock["openTime"] != EXPECTED_OPEN_TIME or clock["zone"] != EXPECTED_ZONE:
        raise RuntimeError(f"Backend does not run the production booking rule: {clock}")
    register = await api.post("/api/auth/register", data={"username": DRIVER2, "password": PASSWORD})
    if not register.ok:
        raise RuntimeError(f"Seeding {DRIVER2} failed ({register.status}): is the database fresh? {await register.text()}")
    headers = {"Authorization": f"Bearer {(await register.json())['token']}"}
    for response in (
            await api.post("/api/vehicles", data={"plate": PLATE2}, headers=headers),
            await api.post("/api/wallet/deposits", data={"amount": 50},
                           headers={**headers, "Idempotency-Key": str(uuid.uuid4())})):
        if not response.ok:
            raise RuntimeError(f"Seeding failed ({response.status}): {await response.text()}")


async def record(args) -> int:
    work = Path(args.work).resolve()
    frames_dir = work / "frames"
    shutil.rmtree(frames_dir, ignore_errors=True)
    frames_dir.mkdir(parents=True)
    out = Path(args.out).resolve()
    overlay = (HERE / "overlay.js").read_text(encoding="utf-8")

    async with async_playwright() as p:
        api = await p.request.new_context(base_url=args.base_url)
        await seed_and_verify(api)
        start_date = (await (await api.get("/recording/clock")).json())["businessTime"][:10]

        browser = await p.chromium.launch(headless=True)
        context = await browser.new_context(viewport={"width": WIDTH, "height": HEIGHT}, device_scale_factor=1,
                                            locale="en-US", timezone_id=EXPECTED_ZONE)
        await context.add_init_script(overlay)
        page = await context.new_page()
        console = []
        page.on("console", lambda m: console.append(f"{m.type}: {m.text}") if m.type in ("error", "warning") else None)
        page.on("pageerror", lambda e: console.append(f"pageerror: {e}"))
        cdp = await context.new_cdp_session(page)
        cast = Screencast(cdp, frames_dir)
        demo = Demo(page, cast, api, args.base_url)

        await page.goto(args.base_url + "/")
        await expect(page.get_by_role("heading", name="Log in")).to_be_visible()
        await page.wait_for_function("() => window.__rec && __rec.ready()")
        try:
            await run_scenes(demo, page, cast, start_date)
        except Exception:
            await demo.stop_ticking()
            await page.screenshot(path=str(work / "failure.png"))
            (work / "console.log").write_text("\n".join(console), encoding="utf-8")
            raise
        finally:
            await demo.stop_ticking()
        await browser.close()
        await api.dispose()

    placed, total, markers = cast.build_timeline()
    ffmpeg = args.ffmpeg or __import__("imageio_ffmpeg").get_ffmpeg_exe()
    encode(placed, total, work, out, ffmpeg)
    info = probe(ffmpeg, out)
    summary = {
        "output": str(out), "probe": info, "frames": len(placed),
        "cutSeconds": round(sum(b - a for a, b in cast.cuts), 2),
        "businessDate": start_date, "targetDate": demo.clock_state["targetDate"],
        "timeline": [{"at": t, "scene": label} for t, label in markers],
        "checks": demo.checks, "browserConsole": console,
    }
    (work / "run-summary.json").write_text(json.dumps(summary, indent=2, ensure_ascii=False), encoding="utf-8")
    if not args.keep_frames:
        shutil.rmtree(frames_dir, ignore_errors=True)

    print(f"Video:    {out}")
    print(f"Duration: {info['seconds']:.1f} s  ({info['video']})  audio: {'yes' if info['hasAudio'] else 'none'}")
    print(f"Checks:   {len(demo.checks)} passed; page-load time cut: {summary['cutSeconds']} s")
    print("Timeline:")
    last = None
    for t, label in markers:
        step, title = label.split("|", 1)
        if (step, title) != last:
            print(f"  {int(t // 60)}:{t % 60:04.1f}  {step:>3}  {title}")
            last = (step, title)
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--base-url", default="http://127.0.0.1:18080")
    parser.add_argument("--out", required=True, help="MP4 to write")
    parser.add_argument("--work", required=True, help="scratch folder (frames, timeline, logs)")
    parser.add_argument("--ffmpeg", help="FFmpeg executable (default: the one bundled with imageio-ffmpeg)")
    parser.add_argument("--keep-frames", action="store_true")
    args = parser.parse_args()
    return asyncio.run(record(args))


if __name__ == "__main__":
    sys.exit(main())

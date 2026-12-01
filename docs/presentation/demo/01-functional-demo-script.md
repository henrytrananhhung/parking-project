# Video 01: Functional demonstration — speaking script

**Video:** [01-functional-demo.mp4](01-functional-demo.mp4) · 2:18 · 1920×1080 · H.264 · silent, with on-screen captions.

**Where it fits:** slide 5, *Live Demo 1: Application Functionality*. Play it full screen and speak over it, or keep it as the fallback for the live demo. It runs 18 s longer than the 2:00 slot; if you are behind, skip the lines marked *(optional)*.

**What the audience sees:** the real application (production Angular build and Spring Boot backend) on a local, isolated environment with synthetic data. Captions are in the left margin. The **simulated business clock** is in the right margin: it shows the time the backend reads (Asia/Ho_Chi_Minh, UTC+07:00). The operating system clock is never changed.

In the recording, the business day is **Mon 30 Nov 2026**, so bookings are for **2026-12-01**. If you record the video again, these dates change to the recording day.

## Timeline

About 245 spoken words at 130 words per minute, so you have room to pause. Times are video time (m:ss).

| Time | On screen | Say |
|---|---|---|
| 0:00 | Title card | "This is a two-minute recording of the real application, running locally on my laptop." |
| 0:06 | **1 · Open the application.** Login page; clock at 19:58 | "It starts with a fresh database. Nobody is signed in, so we start at the login page." |
| 0:10 | **2 · Register.** *Create one* → `demo.driver1` → Register → the dashboard opens | "A new driver registers with a username and a password. Registering also signs them in." |
| 0:20 | Plate `51A-12345` → Add → "Vehicle 51A12345 registered." | "Then the car: plate 51A-12345. The backend removes the separators and keeps every plate unique." |
| 0:29 | **3 · Log in.** Log out → log in again | "I log out and log in again, to show that the account works like any normal login." |
| 0:37 | **4 · Starting point.** Balance **$0.00** ringed; then the 80-space grid and "80 of 80 available" | "This is the starting point: zero dollars, and a board of 80 spaces for tomorrow, all free." |
| 0:45 | **5 · Before 8 PM.** Badge *Opens at 20:00* (zoom); click space 15 → "Reservations for 2026-12-01 open at 20:00" | "On the right, the business time is 7:58 PM. Booking is closed, so a click on a space is refused." |
| 0:54 | **6 · 8 PM.** Clock jumps to 19:59:56 and ticks past **20:00:00**; status turns **OPEN** | "Now I move the backend's clock forward to just before eight. The laptop's own clock is not changed." |
| 1:01 | F5 → the board badge says **Open** (zoom) | "After a refresh, the board says Open, for tomorrow's date." |
| 1:06 | **7 · Insufficient balance.** Space 15 → browser confirmation → OK | "First booking attempt: space 15, with no money in the wallet." |
| 1:12 | "Insufficient balance. A reservation costs $10." Balance still $0.00 | "The server rejects it. Nothing is charged, and space 15 stays free." |
| 1:17 | **8 · Deposit $20.** Type 20 → Deposit → **$20.00** | "Now a deposit of 20 dollars, typed in. The balance updates immediately." |
| 1:25 | **9 · Reserve space 15.** Confirm → "Space 15 reserved for 51A12345 on 2026-12-01. $10.00 deducted." | "Space 15 again. This time it works. The booking and the ten-dollar payment happen in one transaction." |
| 1:34 | **10 · Remaining balance** **$10.00** | "Twenty minus ten: ten dollars left." |
| 1:37 | **11 · Plate suffix.** Space 15 is blue (mine), shows **…345** (zoom); *My reservations* lists it | "Space 15 is now blue, so it is mine. Other drivers see only the last three characters of the plate." |
| 1:44 | **12 · One space per vehicle per day.** Space 16 → confirm → OK | "Can the same car take a second space tomorrow?" |
| 1:48 | "This vehicle already has a reservation for that date." Balance still $10.00 | "No. It is one space per vehicle per day, and again there is no charge." |
| 1:54 | **13 · Another driver.** Log out → `demo.driver2` logs in; balance **$50.00** | "Finally, a second driver logs in. This driver has fifty dollars and a car." |
| 2:03 | Space 15 is red **…345** (zoom); the cursor shows *not allowed*; the click does nothing | "For this driver, space 15 is red and disabled. First come, first served." |
| 2:10 | End card: the five rules | "That is the product and its rules. Now, why is eight o'clock the hard part?" → **next slide (6)** |

*(optional)* If you have time at 0:45, add: "The API checks the same rule, so a script cannot book early."

## If asked

- **"Is the 8 PM real?"** Yes, the rule is the production code: bookings open at 20:00 Asia/Ho_Chi_Minh for the next day. For the recording, only the clock the backend reads is simulated. I used the same movable clock that the integration tests use, and a test-only launcher that is not part of the deployed jar. The operating system clock was not changed. On Google Cloud the same code reads the real clock.
- **"Is the confirmation dialog real?"** The app uses the browser's own `confirm()` dialog. A page recording cannot capture native browser dialogs, so the recorder draws it again on screen with the exact text the app produced, and then accepts the real dialog.
- **"Why press F5 at 8 PM?"** The board also refreshes by itself every 15 seconds. The refresh in the video only avoids that wait.
- **"Is the before-8-PM check only in the browser?"** No. The browser shows the message because the server sends `open: false` with the board. A direct API call before 20:00 gets HTTP 409 `RESERVATION_CLOSED`. The integration test `ReservationWindowIT` covers this; the video does not show it.
- **"What if two drivers click space 15 at the same moment?"** The database and the Redis lock make sure only one of them wins. That is the next part of the talk (slides 6–8) and Demo 2.
- **"Is this the deployed app?"** No. It is the same code and the production UI build, running on my laptop with throwaway PostgreSQL 17 and Redis 7.2 containers. Demo 3 shows Google Cloud.

## Record it again

Requirements: Windows PowerShell, Docker Desktop running, Java 21, Node.js and Python 3, and port 18080 free. Run it from the repository root:

```powershell
.\docs\presentation\demo\record-01-functional-demo.ps1
# Options: -BusinessDate 2026-12-02  -Port 18090  -Output <path.mp4>  -SkipFrontendBuild  -KeepFrames
```

It takes about 4–5 minutes. The first run takes longer, because it downloads Chromium and Python packages and compiles the backend. The script:

1. Creates `docs/presentation/demo/.work/venv` with Playwright and imageio-ffmpeg, the FFmpeg build that includes H.264. Nothing is installed system-wide.
2. Builds the Angular production bundle into `.work/frontend`.
3. Starts `gradlew bootRecordingRun`. This is the real application, with throwaway Testcontainers PostgreSQL and Redis and a simulated business clock, listening on 127.0.0.1 only. The test-only launcher is `backend/src/integrationTest/java/com/parking/recording/FunctionalDemoRecordingApplication.java`.
4. Runs `recorder/record_functional_demo.py`. It creates the second driver through the public API (`demo.driver2`, plate `51B-67890`, $50). Then it plays the 13 scenes in headless Chromium and checks 33 on-screen results. If any check fails, it writes no video and saves `.work/run/failure.png` instead. Finally it encodes the MP4.
5. Stops the backend. Testcontainers removes both containers.

The scene timeline and every check result are in `.work/run/run-summary.json`, and the backend log is in `.work/backend.log`. Everything in `.work/` is git-ignored. If you record again, the scene times can move by about half a second, so check the timeline before rehearsing.

## Limitations

- The **confirmation dialog**, the **mouse cursor**, the captions, the clock panel, the highlight rings and the **zoom insets** are drawn by the recorder on top of the page. The zoom insets are labelled "ZOOM" and are scaled copies of the app's own element, with the same markup and CSS. Everything inside the app area is the real UI and comes from real API responses.
- The **simulated clock** moves only when the recorder sets it: one update per second, and one jump to 19:59:56.
- **Trimmed waits:** only the 0.09 s page reload at 8 PM is cut. Everything else plays in real time.
- **Dates** follow the recording day. To keep the same dates, record on the same day or use `-BusinessDate`. Past dates are refused, because the login token's expiry follows the simulated clock.

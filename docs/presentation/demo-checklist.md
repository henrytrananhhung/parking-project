# Demo and rehearsal checklist

Tick these off before the presentation. Commands marked **GCP** change or read the live project: run them yourself (they are not part of the talk). Details for each demo: [demo-guide.md](demo-guide.md).

## 2–3 days before

- [ ] **Rehearse the whole talk with a timer**, demos and screen switches included, using [speaking-script.md](speaking-script.md). Planned: 28 minutes + ~1.5 minutes of switching. Cut words, not slides, if you run long (slides 14 and 17: headlines only).
- [ ] **Confirm with the organizer whether questions are inside or after the 30 minutes.** The plan assumes after; if inside, drop the Demo 3 Memorystore and Secret Manager steps and say only the headlines on slides 6 and 7.
- [ ] Open `parking-presentation.pptx` in PowerPoint: fonts are Arial and Calibri, speaker notes are on every slide, and Presenter View works on your screen setup. Keep `parking-presentation.pdf` as a backup.
- [ ] **GCP: clean up the load-test data** left by the last runs (5,000 `gcplt-…` users; 80 reservations for 2026-11-29). The command also clears the Redis cache and replaces the instances; it asks for confirmation (or pass `-Force`):
  ```powershell
  .\infra\load-test\gcp\run-load-test.ps1 cleanup
  ```
- [ ] **GCP: check the live service is in demo mode** (read-only). The output must contain `SPRING_PROFILES_ACTIVE` with `gcp,demo`:
  ```powershell
  gcloud run services describe parking-reservation --region asia-southeast1 --project parking-project-demo-2026 --format "value(spec.template.spec.containers[0].env)"
  ```
  If it shows only `gcp`, decide whether to redeploy with `-Profiles gcp,demo` (README → Deployment) well before the talk, or use the Demo 1 local fallback.
- [ ] **Rehearse Demo 1 on the live URL** with fresh plates; note which spaces you will use.
- [ ] **Rehearse Demo 2** end to end (setup, race, audit, reset). Expect about 65 s for the race.
- [ ] **Rehearse Demo 3** and **take screenshots** of each console view (Cloud Run metrics with 4 → 7 → 4, revision settings, Cloud SQL insights, Memorystore, Secret Manager list). These are your fallback.
- [ ] Re-read [mentor-qa.md](mentor-qa.md); practise the five hardest answers out loud (fail-closed Redis, race latency, why the load generator matters, why not SERIALIZABLE, how much AI wrote).

## The day before

- [ ] Re-run the tests: `cd backend; .\gradlew.bat test integrationTest` (Docker running). Last run: 2026-11-28, 79 + 75, 0 failures.
- [ ] Pull the images so nothing downloads during the talk: `docker pull postgres:17-alpine`, `docker pull redis:7.2-alpine`, `docker pull grafana/k6:1.3.0`.
- [ ] Check that the Demo 3 graphs still load (Cloud Monitoring keeps them for about 6 weeks after 2026-11-28).
- [ ] Plan for a wired network connection if possible; have a phone hotspot as a backup.
- [ ] Copy the PDF and the `evidence/` folder to a USB stick.

## 1 hour before

- [ ] Docker Desktop running; close heavy apps (the race uses the CPU).
- [ ] Stop any app on port 8080. **Demo 2 setup:** throwaway PostgreSQL and Redis, then `bootRun` with the three environment variables (demo-guide.md; the third sets 10 permits as on GCP). Wait for `Started ParkingReservationApplication`.
- [ ] Terminal 3 at the repo root, large font, race command typed and **not** sent; audit command ready in the history or a text file.
- [ ] **Demo 1 windows:** Window A (normal) on the live URL, logged out; Window B (private) logged in as `demo2`, board loaded; `demo2` holds no reservation for tomorrow.
- [ ] **Demo 3 tabs** open with the time range 2026-11-28 10:45–11:05 (UTC+7) already set; you're signed in to the right Google account.
- [ ] Notifications off (Slack, Teams, email, Windows); browser bookmarks bar and other tabs hidden; no password manager pop-ups on screen.
- [ ] Presenter View on the laptop, slides on the projector; demo-guide.md open on the laptop screen.
- [ ] **Put the demo windows on the projector display** (Window A and B side by side, Terminal 3, the Console tabs). With an extended display they open on the laptop by default, and the full-screen slideshow can hide them. Practise the six switches (slide → demo → slide) until each takes under 15 seconds; Alt+Tab, then Esc / F5 in PowerPoint.

## 5 minutes before

- [ ] The live URL loads and shows tomorrow's board; the space you'll use (e.g. 7) is free in both windows, and `demo2` holds no booking for tomorrow.
- [ ] Local app healthy: `curl.exe -s http://localhost:8080/actuator/health` shows `"status":"UP"` (use `curl.exe`: in Windows PowerShell 5.1, `curl` is Invoke-WebRequest).
- [ ] Water nearby, a timer visible.

## During the talk

- [ ] Say when you switch: "Let me show you …", and when you come back: "Back to the slides."
- [ ] If a demo breaks, give it 30 seconds, then switch to its fallback; don't debug live.
- [ ] Keep to the cues in the speaker notes; skip the optional board view in Demo 2 if you're behind.

## After the talk

- [ ] Stop Demo 2: Ctrl+C in the app terminal, then `docker stop parking-demo-pg parking-demo-redis`.
- [ ] **GCP: lower the minimum instances to save cost** (min 4 adds ~$110/month by the deck's estimate), unless more tests are planned:
  ```powershell
  gcloud run services update parking-reservation --region asia-southeast1 --project parking-project-demo-2026 --min 1
  ```
- [ ] Note the questions you could not answer well and add them to mentor-qa.md.
- [ ] The Demo 1 account and its reservation stay on the live system. Remove them only if you want to; it is synthetic data.

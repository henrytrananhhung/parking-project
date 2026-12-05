# Demo and rehearsal checklist

> **Superseded for the 2 Dec talk.** Use the speaker notes of `parking-presentation.pptx`: the GCP preparation (status, start, seed, reset -MinInstances 3, preflight) and the after-talk cleanup are on slides 12 and 18. The checklist below belongs to the older demo plan and slide numbers.

Tick these off before the presentation. Commands marked **GCP** change or read the live project: run them yourself (they are not part of the talk). Details for each demo: [demo-guide.md](demo-guide.md).

## 2–3 days before

- [ ] **Rehearse the whole talk with a timer**, demos and screen switches included, using [speaking-script.md](speaking-script.md). Target: about 23 minutes including the three demos and switching, excluding Q&A (planned 15:25 on the 10 content slides + 6:10 on the 3 live demo slides + ~1:00 for six switches ≈ 22:35); times are guidance. If you run behind, shorten slide 3, Demo 1 (slide 5), the cost part of slide 11, Demo 3 (slide 12) and the AI part of slide 13; each note says how. Keep slides 6, 7, 8 and 10 complete.
- [ ] **Confirm the slot with the organizer.** The plan is about 23 minutes plus Q&A. If the slot is shorter, also drop Demo 1 step 6 and the optional Demo 3 steps (Memorystore, Secret Manager).
- [ ] Open `parking-presentation.pptx` in PowerPoint: fonts are Arial and Calibri, and Presenter View works on your screen setup. The deck has 13 main slides (10 content slides and the 3 live demo slides 5, 9 and 12), then the appendix index (slide 14) and the appendix (slides 15–42). Speaker notes are on every slide as short sections. Content slides: TARGET TIME, OPENING, KEY POINTS, RATIONALE AND TRADE-OFFS, TRANSITION, then IF ASKED (not part of the main talk). Live demo slides: TARGET TIME, PREPARE BEFORE THE TALK, OPENING, SWITCH, DEMO SEQUENCE, COMMANDS, WHILE IT RUNS, EXPECTED RESULT, FALLBACK, BACK TO POWERPOINT, TRANSITION, IF ASKED. Set the notes font size with the A+ / A− buttons in Presenter View. Keep `parking-presentation.pdf` as a backup.
- [ ] **Practise the appendix navigation:** on slide 13, click "Appendix index" (or type 14 and Enter); click an entry to open it; "◂ Appendix index" (bottom right of every appendix slide) brings you back; type 13 and Enter to return to the conclusion.
- [ ] **GCP: clean up the load-test data** left by the last runs (5,000 `gcplt-…` users of batch 20261129-073917; 80 reservations for 2026-11-30). The command also sets the minimum instances back to 1, clears the Redis cache and replaces the instances; it asks for confirmation (or pass `-Force`). After it, the live service runs at min 1, so the console will not show "min 3": the slides label the configurations separately (deploy default min 1, benchmark min 3, race min 4; appendix E1, slide 34) and never quote the live value.
  ```powershell
  .\infra\load-test\gcp\run-load-test.ps1 cleanup
  ```
- [ ] **GCP: check the live service is in demo mode** (read-only). The output must contain `SPRING_PROFILES_ACTIVE` with `gcp,demo`:
  ```powershell
  gcloud run services describe parking-reservation --region asia-southeast1 --project parking-project-demo-2026 --format "value(spec.template.spec.containers[0].env)"
  ```
  If it shows only `gcp`, decide whether to redeploy with `-Profiles gcp,demo` (README → Deployment) well before the talk, or use the Demo 1 local fallback.
- [ ] **Rehearse Demo 1 on the live URL** with fresh plates; note which spaces you will use. If you rehearse the local fallback, free the spaces afterwards with `.\infra\operations\reset-local-reservations.ps1` (local only, `bootRun` stopped; demo-guide.md, Demo 1 fallback).
- [ ] **Rehearse Demo 2** end to end (setup, race, audit, reset). Expect about 65 s for the race.
- [ ] **GCP: decide what happens to the load-test VM `lt-k6`** (n2-standard-4, about $0.24 per hour while running, about $175 per month if left on). Stopped, only its disk is billed and it still appears in the Demo 3 VM list, but without an external IP (a stopped VM releases its ephemeral IP). Deleting asks you to type `DELETE`:
  ```powershell
  .\infra\load-test\vm-gcp\vm-load-test.ps1 status
  .\infra\load-test\vm-gcp\vm-load-test.ps1 stop
  .\infra\load-test\vm-gcp\vm-load-test.ps1 delete
  ```
- [ ] **Rehearse Demo 3** and **take screenshots** of each console view (Cloud Run metrics with 3 → 5 → 3 on 29 Nov 14:52–14:55, revision settings, Cloud SQL insights, the Compute Engine VM list, Memorystore, Secret Manager list). These are your fallback.
- [ ] Re-read [mentor-qa.md](mentor-qa.md); practise the hardest answers out loud (why not JVM locks or HikariCP alone, fail-closed Redis, what FCFS guarantees, why min 3 / max 10, "is 1,500 TPS real?", which alternatives you really tried, how much AI wrote).

## The day before

- [ ] Re-run the tests: `cd backend; .\gradlew.bat test integrationTest` (Docker running). Recorded runs: unit tests 2026-11-28, integration tests 2026-11-29; re-run on 2026-11-30 on `develop`: 80 + 81, 0 failures.
- [ ] Pull the images so nothing downloads during the talk: `docker pull postgres:17-alpine`, `docker pull redis:7.2-alpine`, `docker pull grafana/k6:1.3.0`.
- [ ] Check that the Demo 3 graphs still load (Cloud Monitoring keeps them for about 6 weeks after 2026-11-29).
- [ ] Plan for a wired network connection if possible; have a phone hotspot as a backup.
- [ ] Copy the PDF and the `evidence/` folder to a USB stick.

## 1 hour before

- [ ] Docker Desktop running; close heavy apps (the race uses the CPU).
- [ ] Stop any app on port 8080. **Demo 2 setup:** throwaway PostgreSQL and Redis, then `bootRun` with the three environment variables (demo-guide.md; the third sets 10 permits as on GCP). Wait for `Started ParkingReservationApplication`.
- [ ] Terminal 3 at the repo root, large font, race command typed and **not** sent; audit command ready in the history or a text file.
- [ ] **Demo 1 windows:** Window A (normal) on the live URL, logged out; Window B (private) logged in as `demo2`, board loaded; `demo2` holds no reservation for tomorrow.
- [ ] **Demo 3 tabs** open with the time range 2026-11-29 14:48–15:00 (UTC+7) already set; you're signed in to the right Google account.
- [ ] **Fallback files open in a background window:** evidence/demo2-rehearsal-k6.txt, evidence/demo2-rehearsal-audit.txt, evidence/vm-1500-180s-min3.monitoring.txt and your Demo 3 screenshots.
- [ ] Notifications off (Slack, Teams, email, Windows); browser bookmarks bar and other tabs hidden; no password manager pop-ups on screen.
- [ ] Presenter View on the laptop, slides on the projector; demo-guide.md open on the laptop screen.
- [ ] **Put the demo windows on the projector display** (Window A and B side by side, Terminal 3, the Console tabs). With an extended display they open on the laptop by default, and the full-screen slideshow can hide them. Practise the six switches (demo slide 5 → Demo 1 → back to slide 5, then → slide 6; the same on slides 9 and 12) until each takes about 10 seconds; Alt+Tab, then Esc / F5 in PowerPoint. Each live demo slide stays on the projector until you switch, and is still there when you come back.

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
- [ ] **GCP: check the minimum instances is back to 1** (`cleanup` does this; min 3 adds ~$73/month by the deck's estimate). Only if you raised it again for the demo:
  ```powershell
  gcloud run services update parking-reservation --region asia-southeast1 --project parking-project-demo-2026 --min 1
  ```
- [ ] **GCP: delete the load-test VM** if you only stopped it for Demo 3 and no more runs are planned: `.\infra\load-test\vm-gcp\vm-load-test.ps1 delete`.
- [ ] Note the questions you could not answer well and add them to mentor-qa.md.
- [ ] The Demo 1 account and its reservation stay on the live system. Remove them only if you want to; it is synthetic data.

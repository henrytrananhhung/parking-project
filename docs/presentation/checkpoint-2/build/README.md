# Checkpoint-2 deck: build

Builds `../checkpoint-2.pptx` as a **37-slide** deck (11 main, the appendix index, appendix zones A–G) and checks it.

> **The delivered `../checkpoint-2.pptx` has 38 slides and is not this generator's output.** It was edited in PowerPoint after
> the last build: a new title slide 1 (with its own notes), the next-steps card removed from the summary slide, and the
> other hand edits of 4–5 Dec. Every slide of the build is one higher in the delivered deck (checked against the slide titles
> on 5 Dec 2026). **Running `build.sh` overwrites the delivered file and discards these PowerPoint-only edits.** Do not run it
> on this folder unless the edits are ported first. `build-deck.js` reads `DECK_OUT` (an alternative output path, which must sit
> in a deck folder next to `../interactive/`); `build.sh` does not use it, and it also rewrites the tracked `evidence.json`.

```bash
bash docs/presentation/checkpoint-2/build/build.sh            # from the repo root, Git Bash
```

Local files only: no network, no GCP. Dependencies are isolated in `%USERPROFILE%\.claude-skill-deps`
(Python venv and Node packages: pptxgenjs, react-icons, sharp), as for the cost deck. LibreOffice and Poppler render the QA
images.

| File | Role |
|---|---|
| `fix_diagrams.py` | Makes the corrected Redis pictures `assets/overview.png` and `assets/fair-lock-detail.png` (D1) from the copies in `assets/originals/`: relabels (Alice/Bob/Carol, Instance A/B/C, waiting 1st/2nd, “Only the lock holder (B) continues”, hold count, wake-up wording) and crops. The original pictures are never written. Slide 3 no longer uses `overview.png` (see the next row) |
| `assets/overview-current.png` | Slide 3 picture: the presenter’s current version (with Redis badges), taken byte for byte from the deck as saved in PowerPoint on 4 Dec, and placed at that file’s exact position and size, in front of the title. Not generated, not edited |
| `build-deck.js` | Generator. The cost appendix (G2–G15) is copied verbatim from `../../cost-optimization/build/build-deck.js` (that file is not changed), except one N6 correction in G8. Slides 6–10 were redesigned on 4 Dec (approved revision): financial result first, Cloud SQL measurements, validation with a Video 04 reminder (not embedded, not linked), a simplified Cloud Run slide without test verdicts, and a decision table |
| `notes.js` | Speaker notes. The cost appendix notes are read from the cost deck's `notes.js` and extended with the new headings. Slides 6–10 have new SAY, SHOW, KEY and TIME; every old label, Q&A and evidence line is kept, plus new lines (the automated verdicts for slide 9, the JVM/GC details, the Video 04 caveat) |
| `extract_checkpoint.py` | Read-only fact check: checkpoint-1 results, test counts, code constants. Stops the build if a slide value is stale |
| `check_links.py` | Every internal link lands on the right slide; every appendix slide links to the index and back to Q&A; the demo link resolves; slides 6–10 carry their appendix links and no external link, video link or embedded media |
| `check_preserved.py` | The cost deck survives. Appendix (A1–A14 → G2–G15): every text, chart, table and note line, word for word. Redesigned slides 6–10: every number of the old cost slides 1–5 keeps its metric, unit, test and configuration context (48 facts, each found with its context words in one shape, table row, chart or note line; the three charts with the same series), no significant number is dropped unclaimed, and every old label, Q&A and evidence note line survives (only SAY lines were rewritten). Documented corrections, in this deck only: N6 (the brief sets 1,500 TPS for 3 minutes; not shown at 1.5 GiB: 519 dropped, 19 × 503, k6 failed) in one G8 bullet and four note lines, and “$69.02 confirmed” → validated change, estimated saving (one note line) |
| `evidence.json`, `checkpoint.json` | Written by the build (the cost extractor writes here, not into the cost folder) |
| `qa/` | Slide images, `slide-text.md`, `links.txt`, `timing.txt` |

Live demo: `../interactive/dist/parking-sequence-diagram-v2.html` (linked from slide 4 of the build, slide 5 of the delivered deck; the path is relative to the deck; five tabs `#keys`, `#structures`, `#stale`, `#fifo`, `#lost`). The demo
instructions are in `../presenter-guide.md`.

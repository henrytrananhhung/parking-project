# Cost-optimization deck: build resources (internal)

The deliverable is `../cost-optimization.pptx` (editable, speaker notes, appendix A1–A14; A14 = the detailed metrics of Video 04, `docs/presentation/demo/04-sql-downgrade-comparison.mp4`). Everything in this folder is an
internal build resource.

| File | Role |
|---|---|
| `extract_evidence.py` | Reads the local raw evidence (read-only: run CSVs, k6 reports, audits, GC logs, pg_settings, routing checks under `infra/load-test/*/results/`, and Video 04's `docs/presentation/demo/raw/vm-spike-sqldown-video04/`), writes `evidence.json`, and compares 66 extracted values with the figures that `docs/operations/cost-optimization.md` states (copied into the script's `EXPECT` list; the script does not read the document, so a change to a figure in the document needs the same change there). Stops on any unexplained mismatch; two documented corrections (317/s → 398/s, heap 177 → 192 MiB) are allowed. |
| `evidence.json` | Generated. Every number on the slides, with its source file. |
| `build-deck.js` | pptxgenjs generator: same theme, layouts and helpers as the checkpoint-1 deck (`../../checkpoint-1/build/build-deck.js`); native, editable charts. |
| `notes.js` | Speaker notes: spoken text, measured / estimate / hypothesis labels, likely questions, evidence paths. |
| Pricing Calculator data | `build-deck.js` reads `docs/presentation/evidence/pricing-calculator/` (calculator CSVs, share links, screenshots) for appendix A11 and stops if a link was not verified or a calculator total differs from ours by more than $0.02. |
| `build.sh` | extract → build → validate (pptx skill) → slide images and text for QA in `qa/` (the PDF is temporary). |

Rebuild (Git Bash, repo root): `bash docs/presentation/cost-optimization/build/build.sh`. No network, no GCP (the calculator evidence is read from files; `capture_calculator.py` in that folder re-captures it).

## Corrections found while building (raw evidence wins; the cost document was not edited)
- SQL transactions/s on the old machine: the document says "≤ 317/s"; the raw peak is **398/s** (`gcp-1500-180s-min4-v2`, opening minute, 27 Nov).
- Heap after GC at 1.5 GiB: the document says "≤ 177 MiB"; the GC log shows **192 MiB** (`gc-mem15-spike-1.txt`, opening phase).

## Values with no raw file kept locally (labelled on the slides and in the notes)
Old-machine Cloud SQL memory (peak 3,825 MiB / 51%, idle ≈ 3,550 MiB), ≈ 2.5 MiB per connection, 474 Hikari timeouts,
Redis memory ≤ 1.3%, 2 GiB race memory 44%: Cloud Monitoring / Logging reads recorded in `docs/operations/cost-optimization.md`.

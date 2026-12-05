# Presentation material

One folder per deck, plus material shared by several decks.

| Folder | Contents |
|---|---|
| [checkpoint-1/](checkpoint-1/) | The 1–2 Dec talk: `parking-presentation.pptx` and `.pdf`, speaking script, demo guide and checklist, mentor Q&A, architecture diagrams, `build/` (generator; see the warning below) |
| [checkpoint-2/](checkpoint-2/) | `checkpoint-2.pptx` (38 slides; slide 1 is the title slide added in PowerPoint) and its [presenter guide](checkpoint-2/presenter-guide.md); `build/` is the generator of the 37-slide build (see its [README](checkpoint-2/build/README.md): it does not produce the delivered deck) |
| [cost-optimization/](cost-optimization/) | `cost-optimization.pptx` and its [build resources](cost-optimization/build/README.md) |
| [demo/](demo/) | Demo videos `0N-*.mp4` with their scripts, recording scripts `record-0N-*.ps1`, [recording guide](demo/recording-guide.md) (Videos 02 and 03; the Video 04 procedure is in [cost-optimization.md §5.1](../operations/cost-optimization.md)), `tools/`, captured raw material `raw/` |
| [evidence/](evidence/) | Load-test, race and monitoring results cited by the decks; `load-test-backups/`; `pricing-calculator/` |
| [interactive/](interactive/) | Interactive walkthrough and sequence pages ([README](interactive/README.md), [FIDELITY.md](interactive/FIDELITY.md)) |

Requirement traceability, cited by the decks, is in [../project/requirement-verification.md](../project/requirement-verification.md).
Paths shown inside finished decks and videos may be older: see "Moved paths" in [../README.md](../README.md#moved-paths).

## Deck folder layout

- The delivered file(s) at the folder top, under the name they were delivered with.
- Talk material (speaking notes, guides, Q&A) next to the deck.
- `build/`: the generator source (`build.sh`, `build-deck.js`, `notes.js`, `evidence.json`, inputs in `assets/`).
- `build/qa/`: generated renders for visual checks. Exception: `checkpoint-1/build/qa/` keeps the renders made before the
  hand edits; they cannot be made again.

**`checkpoint-1/build/build.sh` must not be run:** the delivered deck was edited by hand and by script after the last build,
and a rebuild overwrites the `.pptx`, `.pdf` and `speaking-script.md` (see [checkpoint-1/build/README.md](checkpoint-1/build/README.md)).
The other two `build.sh` also overwrite their deck (the checkpoint-2 deck was edited in PowerPoint after its last build: 38 slides, a new title slide) and read local-only load-test results.

## Dependencies outside this folder

- Deck builds use the vendored pptx skill scripts in `.claude/skills/pptx/scripts/` and the isolated dependencies
  described in `.claude/skills/ANTHROPIC-SKILLS-DEPENDENCIES-WINDOWS.md`.
- The checkpoint-2 build reuses `cost-optimization/build/` (evidence extraction and notes).
- `demo/tools/video04.py` reads [../operations/cost-optimization.md](../operations/cost-optimization.md).
- The recording scripts for Videos 02–04 read local load-test results under `infra/load-test/vm-gcp/results/` and call
  the scripts in `infra/`.
- Video 01 uses the backend Gradle task `bootRecordingRun` (test-only simulated clock).
- The interactive browser tests use the Python environment in `demo/.work/venv` (local only).

# Rebuilding the presentation

> **Do not run `build.sh` before porting the hand edits.** `parking-presentation.pptx` is no longer the output of this generator. It was edited in PowerPoint on 30 Nov (new slide 5, Demo 3 moved), then on 1 Dec by a script (four new main slides copied from existing ones, 18 main slides plus the appendix on 19–47, new demo slide text, corrected figures, rewritten speaker notes). A rebuild would discard all of that. `notes.js`, `build-deck.js` and `evidence.json` still describe the 30 Nov version (for example, `evidence.json` still has 1,492 in `minutes[3].rps` and the old test dates).

The deck is generated, so content and numbers stay traceable:

| File | Role |
|---|---|
| `build-deck.js` | Builds `../parking-presentation.pptx` with pptxgenjs: slide order (`DECK_ORDER`), theme, slide layouts, editable shapes, native charts and slide hyperlinks. Also writes `../speaking-script.md` |
| `notes.js` | Speaker notes for every slide, as structured fields (the single source for the PowerPoint notes and the speaking script; see "Speaker notes" below) |
| `evidence.json` | Every number shown on the slides, with its source file |
| `build.sh` | Build → validate → PDF → slide images for visual QA |

**Evidence:** the copied result files are in `../../evidence/` (`docs/presentation/evidence/`); the originals are in `infra/load-test/*/results/` (git-ignored).

Design: the **Ocean Depths** theme from the `theme-factory` skill (navy `1A2332`, teal `2D8B8B`, seafoam `A8DADC`, cream `F1FAEE`), with Arial headings and Calibri body text instead of DejaVu Sans (Office-safe), plus coral `D1603D` for failed thresholds and amber `E9B44C` for warnings. The colours are theme colours, so **Design → Variants → Colors** in PowerPoint restyles the whole deck.

## Rebuild

Needs the isolated dependencies from `.claude/skills/ANTHROPIC-SKILLS-DEPENDENCIES-WINDOWS.md` (pptx section). Nothing is installed into the application's Gradle or npm projects.

```bash
# Git Bash, from the repo root. Documented for completeness: the warning at the top applies, and a rebuild
# overwrites the delivered .pptx, .pdf and speaking-script.md. Always give a scratch QA directory:
bash docs/presentation/checkpoint-1/build/build.sh /tmp/qa
```

Without the argument, `build.sh` writes the QA images to `build/qa/`, which holds the **historical renders made before the hand edits** (kept in Git because they cannot be made again). The default would overwrite them.

`build.sh` sets `PATH` (venv, LibreOffice, Poppler) and `NODE_PATH` for its own run only. It calls LibreOffice directly because the pptx skill's `soffice.py` fails on Windows (`socket.AF_UNIX` does not exist there).

Checks it runs:
- the pptx skill's `office/validate.py` (schema, relationships, charts);
- LibreOffice conversion to `../parking-presentation.pdf`;
- `pdftoppm` slide images and `slide_text.py` text extraction, for visual and content QA.

## Editing

The workflow below is the one that applied to the 30 Nov build, before the deck was edited by hand; today it would discard those edits.

- **Wording or numbers:** change `notes.js` or `evidence.json` (or the slide text in `build-deck.js`), then rebuild. Editing the `.pptx` by hand works too, but the next rebuild overwrites it.
- **Speaker notes:** edit `notes.js` only; `speaking-script.md` is regenerated from it.

## Deck structure and slide references

`DECK_ORDER` at the top of `build-deck.js` is the single source of the slide order: the 13 main slides (`MAIN`: 10 content slides and the live demo slides `d1`, `d2`, `d3` at 5, 9 and 12), the appendix index, then the appendix groups A–F (`APPENDIX`, each entry with its slide title and a short label for the index). Every slide number is computed from it, and the build stops if a slide is built out of order. Slide text and notes refer to other slides with tokens, so no slide number is typed by hand:

- `{#id}` → the slide number, e.g. `{#verify}` → `10`;
- `{@id}` → the appendix label and number, e.g. `{@race}` → `D5 (slide 33)`.

The appendix index and the "◂ Appendix index" link on every appendix slide are real slide hyperlinks (pptxgenjs `hyperlink: { slide: N }`), so they also work in the slide show. Each live demo has its own dark slide (`demoSlide()`, master `DEMO_DARK`: four step cards and a fallback caption); the demo itself is in that slide's notes.

## Speaker notes

Each slide's notes in `notes.js` are fields, rendered by `notesText()` in `build-deck.js` into native PowerPoint speaker notes (Presenter View only, never on the projected slide):

- **Content slides**, in this order: TARGET TIME (guidance; PRIORITY or CAN BE SHORTENED with how), OPENING, KEY POINTS, RATIONALE AND TRADE-OFFS (`why`), TRANSITION, then "IF ASKED — NOT PART OF THE MAIN TALK" (`qa`).
- **Live demo slides** (`d1`, `d2`, `d3`), with the operational parts in [brackets] as not spoken: TARGET TIME, PREPARE BEFORE THE TALK, OPENING (spoken on the slide), SWITCH, DEMO SEQUENCE ([DO] → [SEE] → SAY), COMMANDS, WHILE IT RUNS (spoken), EXPECTED RESULT, FALLBACK, BACK TO POWERPOINT, TRANSITION (spoken), IF ASKED.
- **Appendix slides**: USE WHEN ASKED, ANSWER, FOLLOW-UPS, and how to return to the index or the conclusion.

Spoken time in `speaking-script.md` counts only the spoken fields (opening, key points, rationale, transition; on demo slides the opening, the SAY lines, "while it runs" and the transition) at 130 words per minute. The timing table adds 10 seconds for each switch between PowerPoint and a demo (two per demo).

pptxgenjs writes each notes text as one paragraph with raw line breaks. After writing, `splitNotesParagraphs()` rewrites only the body placeholder of each `ppt/notesSlides/notesSlide*.xml` into one `<a:p>` per line (same run and end-paragraph properties; empty lines become empty paragraphs for spacing). The slide-image and slide-number placeholders are not touched. Folder entries are removed from the ZIP, as `apply_theme.js` does.

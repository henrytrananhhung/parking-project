# Rebuilding the presentation

The deck is generated, so content and numbers stay traceable:

| File | Role |
|---|---|
| `build-deck.js` | Builds `../parking-presentation.pptx` with pptxgenjs: theme, slide layouts, editable shapes and native charts. Also writes `../speaking-script.md` |
| `notes.js` | Speaker notes for every slide, as structured fields (the single source for the PowerPoint notes and the speaking script; see "Speaker notes" below) |
| `evidence.json` | Every number shown on the slides, with its source file |
| `build.sh` | Build → validate → PDF → slide images for visual QA |

Design: the **Ocean Depths** theme from the `theme-factory` skill (navy `1A2332`, teal `2D8B8B`, seafoam `A8DADC`, cream `F1FAEE`), with Arial headings and Calibri body text instead of DejaVu Sans (Office-safe), plus coral `D1603D` for failed thresholds and amber `E9B44C` for warnings. The colours are theme colours, so **Design → Variants → Colors** in PowerPoint restyles the whole deck.

## Rebuild

Needs the isolated dependencies from `.claude/skills/ANTHROPIC-SKILLS-DEPENDENCIES-WINDOWS.md` (pptx section). Nothing is installed into the application's Gradle or npm projects.

```bash
# Git Bash, from the repo root
bash docs/presentation/build/build.sh              # QA images go to docs/presentation/build/qa/
bash docs/presentation/build/build.sh /tmp/qa      # or anywhere else
```

`build.sh` sets `PATH` (venv, LibreOffice, Poppler) and `NODE_PATH` for its own run only. It calls LibreOffice directly because the pptx skill's `soffice.py` fails on Windows (`socket.AF_UNIX` does not exist there).

Checks it runs:
- the pptx skill's `office/validate.py` (schema, relationships, charts);
- LibreOffice conversion to `../parking-presentation.pdf`;
- `pdftoppm` slide images and `slide_text.py` text extraction, for visual and content QA.

## Editing

- **Wording or numbers:** change `notes.js` or `evidence.json` (or the slide text in `build-deck.js`), then rebuild. Editing the `.pptx` by hand works too, but the next rebuild overwrites it.
- **Speaker notes:** edit `notes.js` only; `speaking-script.md` is regenerated from it.

## Speaker notes

Each slide's notes in `notes.js` are fields, rendered by `notesText()` in `build-deck.js` into native PowerPoint speaker notes (Presenter View only, never on the projected slide):

- **Main slides**, in this order: TARGET TIME (guidance; PRIORITY or CAN BE SHORTENED with how), OPENING, KEY POINTS, EMPHASIZE, TRANSITION, then "IF ASKED — NOT PART OF THE MAIN TALK" (`qa`).
- **Demo slides** add, marked in [brackets] as not spoken: PREPARE BEFORE THE TALK, DEMO SEQUENCE ([DO] → [SEE] → SAY), COMMANDS, EXPECTED RESULT, FALLBACK, BACK TO POWERPOINT; plus WHILE IT RUNS (spoken).
- **Backup slides**: USE WHEN ASKED, ANSWER, FOLLOW-UPS, how to return to the summary.

Spoken time in `speaking-script.md` counts only the spoken fields (opening, key points, emphasize, transition, the demo SAY lines and "while it runs") at 130 words per minute.

pptxgenjs writes each notes text as one paragraph with raw line breaks. After writing, `splitNotesParagraphs()` rewrites only the body placeholder of each `ppt/notesSlides/notesSlide*.xml` into one `<a:p>` per line (same run and end-paragraph properties; empty lines become empty paragraphs for spacing). The slide-image and slide-number placeholders are not touched. Folder entries are removed from the ZIP, as `apply_theme.js` does.
- **Evidence:** the copied result files are in `../evidence/`; the originals are in `infra/load-test/*/results/` (git-ignored).

# Rebuilding the presentation

The deck is generated, so content and numbers stay traceable:

| File | Role |
|---|---|
| `build-deck.js` | Builds `../parking-presentation.pptx` with pptxgenjs: theme, slide layouts, editable shapes and native charts. Also writes `../speaking-script.md` |
| `notes.js` | Speaker notes for every slide (the single source for the PowerPoint notes and the speaking script) |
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
- **Evidence:** the copied result files are in `../evidence/`; the originals are in `infra/load-test/*/results/` (git-ignored).

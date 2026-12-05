#!/usr/bin/env bash
# Rebuild and check the checkpoint-2 deck (Git Bash on Windows). Internal build resource.
# Dependencies are isolated from the application (same as the cost deck):
#   %USERPROFILE%\.claude-skill-deps\venv and \node, LibreOffice + Poppler (winget).
# Usage: bash docs/presentation/checkpoint-2/build/build.sh [qa-output-dir]
# Reads only local files; no network, no GCP. Writes ../checkpoint-2.pptx, evidence.json, checkpoint.json and QA output.
# The cost deck's folder is only read (its extractor, notes and pricing evidence); nothing there is written.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../../../.." && pwd)"
COST="$ROOT/docs/presentation/cost-optimization/build"
SKILL="$ROOT/.claude/skills/pptx/scripts"
DEPS="$HOME/.claude-skill-deps"
QA="${1:-$HERE/qa}"
DECK="$HERE/../checkpoint-2.pptx"

POPPLER_BIN="$(ls -d "$(cygpath -u "$LOCALAPPDATA")"/Microsoft/WinGet/Packages/oschwartz10612.Poppler_*/poppler-*/Library/bin 2>/dev/null | tail -1 || true)"
export PATH="$DEPS/venv/Scripts:/c/Program Files/LibreOffice/program:${POPPLER_BIN:+$POPPLER_BIN:}$PATH"
export NODE_PATH="$(cygpath -m "$DEPS/node/node_modules")"

echo "== cost evidence (the cost deck's read-only extractor, output written here)"
python "$COST/extract_evidence.py" "$ROOT" "$HERE/evidence.json"

echo "== checkpoint facts (checkpoint-1 results, test counts, code facts)"
python "$HERE/extract_checkpoint.py" "$ROOT" "$HERE/checkpoint.json"

echo "== corrected Redis pictures (copies in assets/originals -> assets/overview.png, fair-lock-detail.png)"
python "$HERE/fix_diagrams.py"

echo "== build (pptxgenjs)"
mkdir -p "$QA"
node "$HERE/build-deck.js"

echo "== validate (pptx skill)"
python "$SKILL/office/validate.py" "$DECK"

echo "== links (every internal link, both footer links on every appendix slide, the demo file link, cost-slide links, no media)"
python "$HERE/check_links.py" "$DECK"

echo "== preservation (cost appendix word for word; slides 6-10: every number in its context, every note line)"
python "$HERE/check_preserved.py" "$ROOT/docs/presentation/cost-optimization/cost-optimization.pptx" "$DECK" | tail -1

echo "== slide images for visual QA -> $QA (the PDF is temporary)"
TMP="$(mktemp -d)"
soffice --headless -env:UserInstallation="file:///$(cygpath -m "$TMP")/lo" --convert-to pdf --outdir "$(cygpath -w "$TMP")" "$(cygpath -w "$DECK")" >/dev/null
rm -f "$QA"/slide-*.jpg
pdftoppm -jpeg -r 80 "$TMP/checkpoint-2.pdf" "$QA/slide"
rm -rf "$TMP"
PYTHONIOENCODING=utf-8 python "$SKILL/slide_text.py" "$DECK" > "$QA/slide-text.md"
ls -1 "$QA"/slide-*.jpg | wc -l | xargs echo "rendered slides:"

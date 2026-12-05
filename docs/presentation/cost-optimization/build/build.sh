#!/usr/bin/env bash
# Rebuild and check the cost-optimization deck (Git Bash on Windows). Internal build resource.
# Dependencies are isolated from the application (same as docs/presentation/checkpoint-1/build/build.sh):
#   %USERPROFILE%\.claude-skill-deps\venv and \node, LibreOffice + Poppler (winget).
# Usage: bash docs/presentation/cost-optimization/build/build.sh [qa-output-dir]
# Reads only local evidence; no network, no GCP. Writes ../cost-optimization.pptx, evidence.json and QA images.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../../../.." && pwd)"
SKILL="$ROOT/.claude/skills/pptx/scripts"
DEPS="$HOME/.claude-skill-deps"
QA="${1:-$HERE/qa}"
DECK="$HERE/../cost-optimization.pptx"

POPPLER_BIN="$(ls -d "$(cygpath -u "$LOCALAPPDATA")"/Microsoft/WinGet/Packages/oschwartz10612.Poppler_*/poppler-*/Library/bin 2>/dev/null | tail -1 || true)"
export PATH="$DEPS/venv/Scripts:/c/Program Files/LibreOffice/program:${POPPLER_BIN:+$POPPLER_BIN:}$PATH"
export NODE_PATH="$(cygpath -m "$DEPS/node/node_modules")"

echo "== evidence (read-only extraction + cross-check against docs/operations/cost-optimization.md)"
python "$HERE/extract_evidence.py" "$ROOT" "$HERE/evidence.json"

echo "== build (pptxgenjs)"
node "$HERE/build-deck.js"

echo "== validate (pptx skill)"
python "$SKILL/office/validate.py" "$DECK"

echo "== slide images for visual QA -> $QA (the PDF is temporary)"
TMP="$(mktemp -d)"
soffice --headless -env:UserInstallation="file:///$(cygpath -m "$TMP")/lo" --convert-to pdf --outdir "$(cygpath -w "$TMP")" "$(cygpath -w "$DECK")" >/dev/null
mkdir -p "$QA"
rm -f "$QA"/slide-*.jpg
pdftoppm -jpeg -r 80 "$TMP/cost-optimization.pdf" "$QA/slide"
rm -rf "$TMP"
PYTHONIOENCODING=utf-8 python "$SKILL/slide_text.py" "$DECK" > "$QA/slide-text.md"
ls -1 "$QA"/slide-*.jpg | wc -l | xargs echo "rendered slides:"

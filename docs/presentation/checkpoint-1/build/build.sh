#!/usr/bin/env bash
# Rebuild and check the deck (Git Bash on Windows). Dependencies are isolated from the application:
#   %USERPROFILE%\.claude-skill-deps\venv  (python-pptx, Pillow, defusedxml, lxml)
#   %USERPROFILE%\.claude-skill-deps\node  (pptxgenjs, react, react-dom, react-icons, sharp)
#   LibreOffice + Poppler (winget). See .claude/skills/ANTHROPIC-SKILLS-DEPENDENCIES-WINDOWS.md.
# Usage: bash docs/presentation/checkpoint-1/build/build.sh [qa-output-dir]
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
PRES="$(cd "$HERE/.." && pwd)"
ROOT="$(cd "$PRES/../../.." && pwd)"
SKILL="$ROOT/.claude/skills/pptx/scripts"
DEPS="$HOME/.claude-skill-deps"
QA="${1:-$PRES/build/qa}"

POPPLER_BIN="$(ls -d "$(cygpath -u "$LOCALAPPDATA")"/Microsoft/WinGet/Packages/oschwartz10612.Poppler_*/poppler-*/Library/bin 2>/dev/null | tail -1 || true)"
export PATH="$DEPS/venv/Scripts:/c/Program Files/LibreOffice/program:${POPPLER_BIN:+$POPPLER_BIN:}$PATH"
export NODE_PATH="$(cygpath -m "$DEPS/node/node_modules")"

echo "== build (pptxgenjs)"
node "$HERE/build-deck.js"

echo "== validate (pptx skill)"
python "$SKILL/office/validate.py" "$PRES/parking-presentation.pptx"

echo "== PDF (LibreOffice)"
TMP="$(mktemp -d)"
soffice --headless -env:UserInstallation="file:///$(cygpath -m "$TMP")/lo" --convert-to pdf --outdir "$(cygpath -w "$TMP")" "$(cygpath -w "$PRES/parking-presentation.pptx")" >/dev/null
cp "$TMP/parking-presentation.pdf" "$PRES/parking-presentation.pdf"
rm -rf "$TMP"

echo "== slide images for visual QA -> $QA"
mkdir -p "$QA"
rm -f "$QA"/slide-*.jpg
pdftoppm -jpeg -r 80 "$PRES/parking-presentation.pdf" "$QA/slide"
PYTHONIOENCODING=utf-8 python "$SKILL/slide_text.py" "$PRES/parking-presentation.pptx" > "$QA/slide-text.md"
ls -1 "$QA"/slide-*.jpg | wc -l | xargs echo "rendered slides:"

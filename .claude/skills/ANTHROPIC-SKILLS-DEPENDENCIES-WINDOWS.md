# Anthropic skills: Windows dependency guide

Covers the four upstream skills recorded in `ANTHROPIC-SKILLS-SOURCE.md`. Nothing here is installed yet. Install only what the skill you need requires.

## What each skill needs

| Skill | Required | Optional |
|---|---|---|
| doc-coauthoring | nothing | none |
| theme-factory | nothing | none |
| webapp-testing | Python 3, `playwright` (pip), Chromium for Playwright | none |
| pptx: build a deck | Node.js (already installed: v24), `pptxgenjs` (npm) | `react-icons`, `react`, `react-dom`, `sharp` (npm), only for icons |
| pptx: QA steps (SKILL.md marks them required) | Python 3 + `python-pptx`, `Pillow`, `defusedxml`, `lxml` (pip); LibreOffice (`soffice`); Poppler (`pdftoppm`) | none |

Status on 2026-11-28: the pptx dependencies are installed (isolated, as below); webapp-testing's Playwright and Chromium are not. LibreOffice and Poppler are not added to the user PATH; `docs/presentation/checkpoint-1/build/build.sh` sets PATH per run.

## Isolation rule

Put all skill packages in one folder outside the repo: `%USERPROFILE%\.claude-skill-deps\`.

- Python packages go in a venv at `...\venv`.
- npm packages go in `...\node`, which gets its own `package.json`.
- Do not touch `backend/` (Gradle) or `frontend/package.json`, and do not install npm packages globally.
- LibreOffice and Poppler are desktop tools installed with winget. They do not change the repo.

## 1. Python (for webapp-testing and the pptx QA steps)

```powershell
winget install -e --id Python.Python.3.13
```

Turn off the Store placeholders: Settings → Apps → Advanced app settings → App execution aliases → turn off `python.exe` and `python3.exe`. Then open a new terminal:

```powershell
$Deps = "$env:USERPROFILE\.claude-skill-deps"
py -3.13 -m venv "$Deps\venv"
& "$Deps\venv\Scripts\python.exe" -m pip install --upgrade pip
```

## 2. webapp-testing

```powershell
& "$Deps\venv\Scripts\python.exe" -m pip install playwright
& "$Deps\venv\Scripts\python.exe" -m playwright install chromium
```

The browser downloads to `%LOCALAPPDATA%\ms-playwright`, outside the repo.

## 3. pptx: build a deck (required)

```powershell
npm install --prefix "$Deps\node" pptxgenjs
```

`scripts/apply_theme.js` loads `jszip` from inside `pptxgenjs`, so nothing extra is needed.

## 4. pptx: QA steps (required by the skill's workflow)

```powershell
& "$Deps\venv\Scripts\python.exe" -m pip install python-pptx Pillow defusedxml lxml
winget install -e --id TheDocumentFoundation.LibreOffice
winget install -e --id oschwartz10612.Poppler
```

`scripts/office/soffice.py` runs a bare `soffice`, and the LibreOffice installer does not add it to PATH. Add it to the user PATH once:

```powershell
$lo = "C:\Program Files\LibreOffice\program"
$p = [Environment]::GetEnvironmentVariable('Path', 'User')
if ($p -notlike "*$lo*") { [Environment]::SetEnvironmentVariable('Path', "$p;$lo", 'User') }
```

Open a new terminal and run `pdftoppm -v`. If it is not found, add Poppler's `Library\bin` folder to the user PATH the same way. It is under `%LOCALAPPDATA%\Microsoft\WinGet\Packages\oschwartz10612.Poppler_*\`.

## 5. pptx icons (optional)

```powershell
npm install --prefix "$Deps\node" react-icons react react-dom sharp
```

## Using the isolated folder in a session

Claude Code runs the skills' commands in Git Bash. Set these per session instead of globally, so the app's own builds never see them:

```bash
export PATH="$HOME/.claude-skill-deps/venv/Scripts:$PATH"
export NODE_PATH="$(cygpath -m "$HOME/.claude-skill-deps/node/node_modules")"
```

`NODE_PATH` works with `require(...)`, which the pptx skill uses. It does not work with ES-module `import`.

PowerShell equivalent:

```powershell
& "$env:USERPROFILE\.claude-skill-deps\venv\Scripts\Activate.ps1"
$env:NODE_PATH = "$env:USERPROFILE\.claude-skill-deps\node\node_modules"
```

## Check

```bash
python -c "import pptx, PIL, defusedxml, lxml, playwright; print('python deps ok')"
node -e "require('pptxgenjs'); console.log('pptxgenjs ok')"
soffice --version
pdftoppm -v
```

## Known Windows caveats

Installed and checked on 2026-11-28: Python 3.13.17, python-pptx 1.0.2, pptxgenjs 4.0.1, LibreOffice 26.8.3.1, Poppler 26.09.0.

- **`soffice.py` fails on Windows (confirmed).** It probes `socket.AF_UNIX`, a Linux-sandbox workaround, and Windows Python raises `AttributeError: module 'socket' has no attribute 'AF_UNIX'`. Run LibreOffice directly instead, as `docs/presentation/checkpoint-1/build/build.sh` does: `soffice --headless --convert-to pdf output.pptx`.
- **No `pdftoppm` alias (confirmed).** winget did not create the `WinGet\Links` alias. Use the Poppler `Library\bin` folder (see step 4); `build.sh` finds it automatically.
- **`with_server.py` cleanup.** It starts the server with `shell=True`. On Windows, stopping it may kill only `cmd.exe` and leave the dev server holding its port. Check with `Get-NetTCPConnection -LocalPort <port>` and stop the leftover process.
- **"Preinstalled" claims.** pptx `SKILL.md` says `pptxgenjs`, `react-icons` and `sharp` are preinstalled. That is true in the claude.ai sandbox, not on this PC.
- **Bash syntax.** SKILL.md examples are bash (`rm -f`, `grep`, `$PWD`). Run them in Git Bash, not PowerShell.

## Remove later

```powershell
Remove-Item -Recurse -Force "$env:USERPROFILE\.claude-skill-deps", "$env:LOCALAPPDATA\ms-playwright"
winget uninstall -e --id oschwartz10612.Poppler
winget uninstall -e --id TheDocumentFoundation.LibreOffice
winget uninstall -e --id Python.Python.3.13
```

Also remove the LibreOffice and Poppler entries from the user PATH.

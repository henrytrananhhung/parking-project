"""Runs one EXISTING command (load-test script) unchanged and keeps its terminal output with a timestamp per line.

    python capture_run.py --out RAW_DIR --step race -- infra/load-test/vm-gcp/vm-load-test.ps1 race race-1000-video

- The command runs in a child Windows PowerShell (UTF-8 console, then `& 'SCRIPT' -Param 'value' ...`). Standard
  output and standard error are merged at the OS level, so the script, gcloud and k6
  behave exactly as in a console (no PowerShell stream redirection inside the script). Standard input is empty: use it
  only for commands that do not prompt (race, run, reset, collect, verify, status, report).
- Every line is echoed live and written to RAW_DIR/STEP.terminal.jsonl ({"t": unix seconds, "line": text}) and
  RAW_DIR/STEP.terminal.log (plain). RAW_DIR/STEP.meta.json records the command, start, end and exit code.
- Masking before anything is written or echoed: JWTs, "Bearer ..." values, "password"/"secret"/"AUTH" values and
  e-mail addresses (gcloud account). The load-test scripts never print tokens; this is a second line of defence.

The exit code of the command is returned, so a calling script can stop on failure.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[3]
MASKS = [
    (re.compile(r"eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}"), "<jwt hidden>"),
    (re.compile(r"(?i)(bearer\s+)[A-Za-z0-9._~+/=-]{12,}"), r"\1<hidden>"),
    (re.compile(r"(?i)((?:password|passwd|secret|api[_-]?key)\s*[=:]\s*)\S+"), r"\1<hidden>"),
    # Redis AUTH command (upper case, as sent to Redis); never `gcloud auth login|list|revoke`.
    (re.compile(r"(\bAUTH\s+)(?!login\b|list\b|revoke\b)\S+"), r"\1<hidden>"),
    # Account e-mail addresses (preflight prints the gcloud account; service accounts too).
    (re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+"), "<account hidden>"),
]


def powershell_command(command: list[str]) -> str:
    """`& 'SCRIPT' -Param 'value' ...` with a UTF-8 console and the script's exit code passed on.

    Parameter names (-Name, -Force) stay bare so PowerShell binds them; every other argument is single-quoted.
    A terminating error (the script threw or could not be parsed) is printed and gives exit code 1."""
    def quote(value: str) -> str:
        return "'" + value.replace("'", "''") + "'"
    parts = [quote(command[0])] + [a if re.fullmatch(r"-[A-Za-z][A-Za-z0-9]*", a) else quote(a) for a in command[1:]]
    return ("[Console]::OutputEncoding = [Text.Encoding]::UTF8; $OutputEncoding = [Text.Encoding]::UTF8; "
            "$global:LASTEXITCODE = 0; "
            f"try {{ & {' '.join(parts)} }} catch {{ Write-Host ($_ | Out-String).TrimEnd(); exit 1 }}; "
            "if ($LASTEXITCODE -is [int]) { exit $LASTEXITCODE } else { exit 0 }")


def mask(text: str) -> str:
    for pattern, replacement in MASKS:
        text = pattern.sub(replacement, text)
    return text


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--out", required=True, help="raw evidence folder of this recording")
    parser.add_argument("--step", required=True, help="file name stem, e.g. race, verify, spike")
    parser.add_argument("command", nargs=argparse.REMAINDER, help="-- SCRIPT.ps1 ARGS... (relative to the repository root)")
    args = parser.parse_args()
    command = [c for c in args.command if c != "--"] if args.command[:1] == ["--"] else args.command
    if not command:
        parser.error("no command after --")
    out = Path(args.out).resolve()
    out.mkdir(parents=True, exist_ok=True)
    shell = [os.path.join(os.environ.get("SystemRoot", r"C:\Windows"), "System32", "WindowsPowerShell", "v1.0",
                          "powershell.exe"), "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command",
             powershell_command(command)]

    jsonl = (out / f"{args.step}.terminal.jsonl").open("w", encoding="utf-8")
    log = (out / f"{args.step}.terminal.log").open("w", encoding="utf-8")
    started = time.time()
    meta = {"step": args.step, "command": " ".join(command), "cwd": str(REPO),
            "started": datetime.fromtimestamp(started, timezone.utc).isoformat()}
    print(f"[capture] {args.step}: {meta['command']}", flush=True)
    process = subprocess.Popen(shell, cwd=REPO, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                               stderr=subprocess.STDOUT, bufsize=0)
    buffer = b""
    try:
        while True:
            chunk = process.stdout.read1(65536) if hasattr(process.stdout, "read1") else process.stdout.read(1)
            if not chunk:
                break
            buffer += chunk
            while b"\n" in buffer:
                raw, buffer = buffer.split(b"\n", 1)
                emit(raw, jsonl, log)
        if buffer:
            emit(buffer, jsonl, log)
    except KeyboardInterrupt:
        print("[capture] interrupted: stopping the command", flush=True)
        process.terminate()
    code = process.wait()
    meta.update(ended=datetime.now(timezone.utc).isoformat(), exitCode=code, seconds=round(time.time() - started, 1))
    (out / f"{args.step}.meta.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
    jsonl.close()
    log.close()
    print(f"[capture] {args.step}: exit code {code}, {meta['seconds']} s, {out / (args.step + '.terminal.log')}",
          flush=True)
    return code


def emit(raw: bytes, jsonl, log) -> None:
    text = mask(raw.decode("utf-8", errors="replace").rstrip("\r"))
    now = time.time()
    jsonl.write(json.dumps({"t": round(now, 3), "line": text}, ensure_ascii=False) + "\n")
    jsonl.flush()
    log.write(text + "\n")
    log.flush()
    sys.stdout.write(text + "\n")
    sys.stdout.flush()


if __name__ == "__main__":
    sys.exit(main())

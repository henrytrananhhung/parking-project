#!/bin/sh
# The 8 PM race (gcp/race-test.js) inside grafana/k6:2.4.0 on the load-generator VM, started by vm-helper.sh start
# (vm-load-test.ps1 race NAME). Variables: NAME, BASE_URL, RACE_USERS, RACE_AT_MS (empty: 30 s after setup).
# Writes into results/, for NAME:
#   .json        k6 summary export
#   .txt         k6's console, stderr included (the race: lines, the end-of-test summary, "k6 exit code: N"), the same
#                file the laptop race writes (run-load-test.ps1 Invoke-K6); also streamed live by vm-load-test.ps1 attach
#   .window.txt  run_started, run_ended, k6_exit_code, k6_version (appended to NAME.env.txt by vm-load-test.ps1 collect)
# Always exits 0: a race that crosses its thresholds (k6 exit code 99) must still be collected and reported.
set -u
cd /workspace
mkdir -p results
out=results/$NAME
started=$(date -u +%Y-%m-%dT%H:%M:%SZ)
# POSIX sh has no pipefail: k6's own exit code goes through a file, not through the pipe into tee.
{ k6 run --quiet --summary-export="$out.json" -e BASE_URL="$BASE_URL" -e USERS_FILE=/workspace/users.json \
    -e RACE_USERS="$RACE_USERS" -e RACE_AT_MS="${RACE_AT_MS:-}" gcp/race-test.js 2>&1
  echo "$?" > "$out.code"; } | tee "$out.txt"
code=$(cat "$out.code" 2>/dev/null || echo 1)
rm -f "$out.code"
if [ "$code" = 99 ]; then line="k6 exit code: $code (thresholds crossed)"; else line="k6 exit code: $code"; fi
echo "$line" | tee -a "$out.txt"
printf 'run_started=%s\nrun_ended=%s\nk6_exit_code=%s\nk6_version=%s\n' "$started" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
  "$code" "$(k6 version | head -n 1)" > "$out.window.txt"
exit 0

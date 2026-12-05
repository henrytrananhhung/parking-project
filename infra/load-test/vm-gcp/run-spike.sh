#!/bin/sh
# The spike test (vm-gcp/spike-load.js) inside grafana/k6:2.4.0 on the load-generator VM, started only by
# vm-helper.sh start NAME run-spike.sh (vm-spike-test.ps1 run NAME): RATE requests/s for DURATION from the first
# second, no warm-up, no connection initialization. Modeled on ../gcp/cloud-build/run-k6.sh (unchanged), with the same
# result files and columns, so the existing parsers read them. Differences: the script, no connect phase, sample times
# in milliseconds (BusyBox adjtimex; whole seconds if it is unavailable, noted in window.txt), rates over the measured
# time between samples, and a 1-s k6 dashboard period.
# Variables: NAME, BASE_URL, RATE, DURATION, PRE_VUS, MAX_VUS, OPEN_SECONDS; for vm-spike-test.ps1 run-prepared also
# PREPARE_SECONDS, PREPARE_RATE, PREPARE_VUS: first a separate k6 process runs the script's read-only preparation mode
# (its connections close when it exits; it writes NAME.prepare.json and NAME.prepare.k6.log), then the measured run
# starts with new connections. Its times and exit code go to window.txt (prepare_*), its errors never stop the measured
# run. Without PREPARE_SECONDS the runner works exactly as before. Writes into results/, for NAME:
#   .json            k6 summary export
#   .k6.log          k6's log (warnings, console.log lines such as window-start=), its end-of-test summary, "k6 exit code: N"
#   .generator.csv   load-generator samples: every 0.5 s before the window, 1 s in its opening, 5 s after (same columns as run-k6.sh)
#   .k6api.ndjson    k6's own metrics from its REST API: before the window, then every 5 s
#   .dashboard.html  k6 web dashboard export, 1-s periods (latency percentiles, rates and VUs over time)
#   .window.txt      run_started, run_ended, k6_exit_code, k6_version, sample_clock (appended to NAME.env.txt by collect)
# Always exits 0: whatever k6's exit code, every result is collected and reported.
set -u
cd /workspace
mkdir -p results
HZ=100   # USER_HZ, the unit of the CPU times in /proc/PID/stat on Linux
API=127.0.0.1:6565
COLUMNS='time_ms,cpus,k6_cpu_s,k6_mem_mb,machine_cpu_pct,machine_mem_used_pct,net_rx_bytes,net_tx_bytes,link_mbps,tcp_established,tcp_conn_failures,tcp_resets,tcp_retrans_segs,tcp_out_segs'
VARS="-e BASE_URL=$BASE_URL -e USERS_FILE=/workspace/users.json -e RATE=$RATE -e DURATION=$DURATION -e PRE_VUS=$PRE_VUS -e MAX_VUS=$MAX_VUS -e OPEN_SECONDS=$OPEN_SECONDS"
DURATION_S=$(echo "$DURATION" | awk '{ m = 0; s = 0; if (match($0, /[0-9]+m/)) m = substr($0, RSTART, RLENGTH - 1); if (match($0, /[0-9]+s/)) s = substr($0, RSTART, RLENGTH - 1); print m * 60 + s }')
WINDOW_MS=$(( DURATION_S * 1000 ))

# CPUs the generator may use: the vCPUs, or a cgroup quota below them (as run-k6.sh).
CPUS=$(nproc 2>/dev/null || grep -c '^processor' /proc/cpuinfo)
if [ -r /sys/fs/cgroup/cpu.max ]; then read -r quota period < /sys/fs/cgroup/cpu.max
elif [ -r /sys/fs/cgroup/cpu/cpu.cfs_quota_us ]; then
  quota=$(cat /sys/fs/cgroup/cpu/cpu.cfs_quota_us); period=$(cat /sys/fs/cgroup/cpu/cpu.cfs_period_us)
else quota=max; period=1; fi
if [ "$quota" != max ] && [ "$quota" -gt 0 ]; then
  CPUS=$(awk -v q="$quota" -v p="$period" -v n="$CPUS" 'BEGIN { c = q / p; if (c > n) c = n; printf "%.2f", c }')
fi

now_ms() {  # unix time in ms: adjtimex (read-only) gives microseconds; BusyBox date has no %N
  adjtimex 2>/dev/null | awk '/tv_sec/ { s = $2 } /tv_usec/ { u = $2 } END { if (s > 0) printf "%d%03d", s, int(u / 1000) }'
}
if [ -n "$(now_ms)" ]; then CLOCK=milliseconds; else CLOCK=seconds; now_ms() { echo "$(date +%s)000"; }; fi

run_k6() {  # $1 = output path without extension. Sets $code.
  out=$1
  rm -f "$out.k6.log"
  K6_WEB_DASHBOARD=true K6_WEB_DASHBOARD_EXPORT="$out.dashboard.html" K6_WEB_DASHBOARD_PERIOD=1s K6_WEB_DASHBOARD_OPEN=false \
    k6 run --quiet --address "$API" --log-output="file=$out.k6.log" --summary-export="$out.json" $VARS vm-gcp/spike-load.js \
    > "$out.k6-stdout.tmp" 2>&1
  code=$?
  cat "$out.k6-stdout.tmp" >> "$out.k6.log"; rm -f "$out.k6-stdout.tmp"
  echo "k6 exit code: $code" >> "$out.k6.log"
  if [ "$code" != 0 ]; then
    echo "k6 exit code $code. Last errors from $out.k6.log:"
    grep -E 'level=(error|fatal)' "$out.k6.log" | tail -n 8 || tail -n 8 "$out.k6.log"
  fi
}

count_of() {  # $1 = metric id, $2 = k6 REST API /v1/metrics JSON: the metric's count (empty if absent)
  printf '%s' "$2" | sed -n "s/.*\"id\":\"$1\",\"attributes\":{[^}]*\"sample\":{\"count\":\([0-9]*\).*/\1/p"
}

progress() {  # $1 = output path, $2 = sample time (ms), $3 = API JSON. Every 10 s (10 s, 20 s, ... the window's end):
  # the rates since the previous line (the first line: since the first sample inside the window), over the measured time.
  if [ -z "$ws" ]; then
    ws=$(grep -o 'window-start=[0-9]*' "$1.k6.log" 2>/dev/null | head -n 1 | cut -d= -f2)
    [ -z "$ws" ] && return
    if [ -n "$PREPARED" ]; then echo "== Measured window: ${DURATION_S}s"
    else echo "== Measured window: ${DURATION_S} s from k6's scenario start (no warm-up)"; fi
  fi
  sent=$(count_of started_iterations "$3"); done_=$(count_of completed_requests "$3")
  elapsed=$(( $2 - ws ))
  if [ "$elapsed" -ge 0 ] && [ -z "$mark_t" ]; then mark_t=$2; mark_sent=${sent:-0}; mark_done=${done_:-0}; return; fi
  next=$(( (bucket + 1) * 10000 ))
  if [ -n "$mark_t" ] && [ "$elapsed" -ge "$next" ] && [ "$elapsed" -le $(( WINDOW_MS + 999 )) ] && [ "$2" -gt "$mark_t" ]; then
    dt=$(( $2 - mark_t ))
    printf '   %4d s / %d s   sent %7d requests/s   completed %7d requests/s\n' $(( elapsed / 1000 )) "$DURATION_S" \
      $(( (${sent:-0} - mark_sent) * 1000 / dt )) $(( (${done_:-0} - mark_done) * 1000 / dt ))
    bucket=$(( elapsed / 10000 )); mark_t=$2; mark_sent=${sent:-0}; mark_done=${done_:-0}
  fi
  if [ "$elapsed" -gt "$WINDOW_MS" ] && [ -z "$closed" ]; then closed=1; echo '== Measured window complete: waiting for requests still in flight'; fi
}

monitor() {  # $1 = output path without extension, $2 = stop file. Samples until the stop file exists: every 0.5 s
  # until k6 logs window-start (its first request), then at window-start + k x 1 s during the opening (OPEN_SECONDS:
  # every VU opens its connection then, the load generator's busiest moment) and at window-start + k x 5 s after it.
  # The window's intervals start with it (none mixes time before the window with time inside it, apart from the one
  # around its start).
  echo "$COLUMNS" > "$1.generator.csv"
  : > "$1.k6api.ndjson"
  prev=''; align=''; ws=''; closed=''; bucket=0; mark_t=''; mark_sent=''; mark_done=''
  while [ ! -e "$2" ]; do
    t=$(now_ms)
    k6cpu=''; k6mem=''
    # k6's REST API recomputes every metric (trend percentiles included) per call, which takes longer as the run goes
    # on: it is asked before the window and at its 5-s ticks only; the 1-s ticks of the opening read /proc only.
    want_api=1
    if [ -n "$align" ] && [ $(( (t - align + 500) / 1000 % 5 )) -ne 0 ]; then want_api=''; fi
    if pid=$(pidof -s k6); then
      k6cpu=$(awk -v hz="$HZ" '{ printf "%.2f", ($14 + $15) / hz }' "/proc/$pid/stat" 2>/dev/null)
      k6mem=$(awk '/^VmRSS:/ { printf "%.0f", $2 / 1024 }' "/proc/$pid/status" 2>/dev/null)
      if [ -n "$want_api" ]; then
        t1=$(now_ms)
        api=$(wget -qO- -T 3 "http://$API/v1/metrics" 2>/dev/null | tr -d '\r\n')
        t=$(( (t1 + $(now_ms)) / 2 ))   # the sample's time: the middle of k6's answer, not the start of the loop
        if [ -n "$api" ]; then
          printf '{"t":%s,"m":%s}\n' "$t" "$api" >> "$1.k6api.ndjson"
          progress "$1" "$t" "$api"
        fi
      fi
    fi
    cpu=$(awk '/^cpu / { print $2+$3+$4+$5+$6+$7+$8+$9 " " $5+$6 }' /proc/stat)
    mcpu=''
    if [ -n "$prev" ]; then
      mcpu=$(echo "$prev $cpu" | awk '{ if ($3 > $1) printf "%.1f", 100 * (1 - ($4 - $2) / ($3 - $1)) }')
    fi
    prev=$cpu
    mem=$(awk '/^MemTotal:/ { t = $2 } /^MemAvailable:/ { a = $2 } END { if (t > 0) printf "%.1f", 100 * (1 - a / t) }' /proc/meminfo)
    net=$(awk 'NR > 2 { sub(/^ +/, ""); split($0, f, /[: ]+/); if (f[1] != "lo") { rx += f[2]; tx += f[10] } } END { printf "%.0f,%.0f", rx, tx }' /proc/net/dev)
    tcp=$(awk '/^Tcp:/ { if (!h) { for (i = 1; i <= NF; i++) n[i] = $i; h = 1 } else for (i = 1; i <= NF; i++) v[n[i]] = $i }
      END { printf "%s,%s,%s,%s,%s", v["CurrEstab"], v["AttemptFails"], v["EstabResets"], v["RetransSegs"], v["OutSegs"] }' /proc/net/snmp)
    echo "$t,$CPUS,$k6cpu,$k6mem,$mcpu,$mem,$net,,$tcp" >> "$1.generator.csv"
    if [ -z "$align" ]; then
      align=$(grep -o 'window-start=[0-9]*' "$1.k6.log" 2>/dev/null | head -n 1 | cut -d= -f2)
    fi
    now=$(now_ms); wait_ms=500
    if [ -n "$align" ]; then   # next tick: align + P x (floor((now - align) / P) + 1), P = 1 s in the opening, else 5 s
      d=$(( now - align )); p=5000
      if [ "$d" -lt $(( OPEN_SECONDS * 1000 )) ]; then p=1000; fi
      q=$(( d / p ))
      if [ $(( q * p )) -gt "$d" ]; then q=$(( q - 1 )); fi
      wait_ms=$(( align + (q + 1) * p - now ))
    fi
    sleep "$(awk -v w="$wait_ms" 'BEGIN { if (w < 50) w = 50; printf "%.3f", w / 1000 }')"
  done
}

observed_k6() {  # $1 = output path without extension: k6 with the monitor beside it.
  stop=/tmp/lt-monitor-stop; rm -f "$stop"
  monitor "$1" "$stop" &
  monitor_pid=$!
  run_k6 "$1"
  touch "$stop"; wait "$monitor_pid"; rm -f "$stop"
}

prepare() {  # $1 = output path without extension. The read-only preparation as its own k6 process (no REST API
  # clash with the measured run, no dashboard); quiet: its details go to NAME.prepare.k6.log and the report.
  out=$1
  rm -f "$out.prepare.k6.log"
  prep_started=$(now_ms)
  k6 run --quiet --address 127.0.0.1:6566 --log-output="file=$out.prepare.k6.log" --summary-export="$out.prepare.json" \
    -e PREPARE=1 -e PREPARE_SECONDS="$PREPARE_SECONDS" -e PREPARE_RATE="${PREPARE_RATE:-200}" -e PREPARE_VUS="${PREPARE_VUS:-50}" \
    $VARS vm-gcp/spike-load.js > "$out.prepare-stdout.tmp" 2>&1
  prep_code=$?
  prep_ended=$(now_ms)
  cat "$out.prepare-stdout.tmp" >> "$out.prepare.k6.log"; rm -f "$out.prepare-stdout.tmp"
  echo "k6 exit code: $prep_code" >> "$out.prepare.k6.log"
}

prepare_gaps() {  # $1 = output path without extension: what the preparation did not do as configured (empty: nothing),
  # from its exit code and summary: the same counters as the report's section P (answers other than 2xx, dropped).
  out=$1; gaps=''
  [ "$prep_code" != 0 ] && gaps="k6 exit code $prep_code"
  if [ -s "$out.prepare.json" ]; then
    set -- $(awk '
      /^        "[^"]+": \{/ { key = $0; sub(/^ *"/, "", key); sub(/": \{.*/, "", key) }
      key ~ /^prepare_responses\{.*class:(3xx|4xx|5xx|none)\}$/ && /"count":/ { v = $2; gsub(/,/, "", v); other += v }
      key == "dropped_iterations" && /"count":/ { v = $2; gsub(/,/, "", v); dropped += v }
      END { printf "%d %d", other, dropped }' "$out.prepare.json")
    [ "${1:-0}" -gt 0 ] && gaps="${gaps:+$gaps, }$1 answers other than 2xx"
    [ "${2:-0}" -gt 0 ] && gaps="${gaps:+$gaps, }$2 requests not sent"
  else
    gaps="${gaps:+$gaps, }no summary"
  fi
  printf '%s' "$gaps"
}

thousands() {  # 1500 -> 1,500
  awk -v n="$1" 'BEGIN { s = n ""; r = ""; while (length(s) > 3) { r = "," substr(s, length(s) - 2) r; s = substr(s, 1, length(s) - 3) } print s r }'
}

PREPARED=''
if [ "${PREPARE_SECONDS:-0}" -gt 0 ] 2>/dev/null; then PREPARED=1; fi
started=$(date -u +%Y-%m-%dT%H:%M:%SZ)
if [ -n "$PREPARED" ]; then
  echo "== Preparing test environment (${PREPARE_SECONDS}s)..."
  prepare "results/$NAME"
  gaps=$(prepare_gaps "results/$NAME")
  if [ -z "$gaps" ]; then echo "== Test environment ready"
  else echo "== Test environment preparation incomplete ($gaps): continuing, details in the report"; fi
  echo "== Starting load test: $(thousands "$RATE") requests/s for ${DURATION_S}s"
else
  echo "== k6 on the VM: $RATE requests/s for $DURATION from the first second (no warm-up, no connection initialization), $PRE_VUS VUs"
fi
measured_started=$(now_ms)
observed_k6 "results/$NAME"
ended=$(date -u +%Y-%m-%dT%H:%M:%SZ)
{
  printf 'run_started=%s\nrun_ended=%s\nk6_exit_code=%s\nk6_version=%s\nsample_clock=%s\n' "$started" "$ended" "$code" \
    "$(k6 version 2>/dev/null | head -n 1)" "$CLOCK"
  if [ -n "$PREPARED" ]; then
    printf 'prepare_started_ms=%s\nprepare_ended_ms=%s\nprepare_exit_code=%s\nmeasured_k6_started_ms=%s\n' \
      "$prep_started" "$prep_ended" "$prep_code" "$measured_started"
  fi
} > "results/$NAME.window.txt"
exit 0

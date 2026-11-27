#!/bin/sh
# The GCP load test's k6 on a Cloud Build worker (cloudbuild.yaml), started only by: run-load-test.ps1 run NAME -InGcp.
# Runs what run-load-test.ps1 runs on the laptop, with the same k6 options: one k6 run (connect phase, then the measured
# window). Writes into results/ (uploaded by Cloud Build, then fetched and deleted by run-load-test.ps1), for NAME:
#   .json            k6 summary export
#   .txt             k6 output, then "k6 exit code: N"
#   .generator.csv   load-generator samples every 5 s (same columns as on the laptop: see observe.ps1)
#   .k6api.ndjson    k6's own metrics every 5 s, from its REST API (the report builds the time series from them)
#   .dashboard.html  k6 web dashboard export (latency percentiles, rates and VUs over time)
#   NAME.window.txt  run_started, run_ended, k6_exit_code, k6_version (appended to NAME.env.txt by run-load-test.ps1)
# Always exits 0: Cloud Build uploads results/ only after a successful build, and a run that crosses its thresholds
# (k6 exit code 99) must still be reported. The benchmark verdict is the k6 exit code, not the build status.
#
# Load-generator figures. k6 is one process: its own CPU time (/proc/PID/stat utime + stime, all threads) and resident
# memory are what it really used. /proc/stat and /proc/meminfo are not namespaced: inside a container they are the whole
# host's counters. On Cloud Build the host is the build's own VM and the step has no CPU quota, so they describe the
# generator's machine; under a quota (cgroup cpu.max or cpu.cfs_quota_us) the "cpus" column is the quota. /proc/net/dev
# and /proc/net/snmp belong to the step's network namespace: k6's traffic and TCP counters.
set -u
cd /workspace
HZ=100   # USER_HZ, the unit of the CPU times in /proc/PID/stat on Linux
API=127.0.0.1:6565
COLUMNS='time_ms,cpus,k6_cpu_s,k6_mem_mb,machine_cpu_pct,machine_mem_used_pct,net_rx_bytes,net_tx_bytes,link_mbps,tcp_established,tcp_conn_failures,tcp_resets,tcp_retrans_segs,tcp_out_segs'
VARS="-e BASE_URL=$BASE_URL -e USERS_FILE=/workspace/users.json -e PRE_VUS=$PRE_VUS -e MAX_VUS=$MAX_VUS -e OPEN_SECONDS=$OPEN_SECONDS -e CONNECT_SECONDS=$CONNECT_SECONDS"

# CPUs the generator may use: the vCPUs, or a cgroup quota below them.
CPUS=$(nproc 2>/dev/null || grep -c '^processor' /proc/cpuinfo)
if [ -r /sys/fs/cgroup/cpu.max ]; then read -r quota period < /sys/fs/cgroup/cpu.max
elif [ -r /sys/fs/cgroup/cpu/cpu.cfs_quota_us ]; then
  quota=$(cat /sys/fs/cgroup/cpu/cpu.cfs_quota_us); period=$(cat /sys/fs/cgroup/cpu/cpu.cfs_period_us)
else quota=max; period=1; fi
if [ "$quota" != max ] && [ "$quota" -gt 0 ]; then
  CPUS=$(awk -v q="$quota" -v p="$period" -v n="$CPUS" 'BEGIN { c = q / p; if (c > n) c = n; printf "%.2f", c }')
fi

run_k6() {  # $1 = output path without extension, then the run's own -e options. Sets $code.
  out=$1; shift
  { K6_WEB_DASHBOARD=true K6_WEB_DASHBOARD_EXPORT="$out.dashboard.html" K6_WEB_DASHBOARD_PERIOD=5s K6_WEB_DASHBOARD_OPEN=false \
      k6 run --quiet --address "$API" --summary-export="$out.json" $VARS "$@" gcp/sustained-load.js; echo $? > "$out.code"; } 2>&1 | tee "$out.txt"
  code=$(cat "$out.code" 2>/dev/null || echo 255); rm -f "$out.code"
  if [ "$code" = 99 ]; then echo "k6 exit code: $code (thresholds crossed)"; else echo "k6 exit code: $code"; fi | tee -a "$out.txt"
}

monitor() {  # $1 = output path without extension, $2 = stop file. Samples every 5 s until the stop file exists;
  # once k6 has logged window-start, at window-start + k x 5 s (whole seconds), so stage boundaries fall on samples.
  echo "$COLUMNS" > "$1.generator.csv"
  : > "$1.k6api.ndjson"
  prev=''; align=''
  while [ ! -e "$2" ]; do
    t="$(date +%s)000"
    k6cpu=''; k6mem=''
    if pid=$(pidof -s k6); then
      k6cpu=$(awk -v hz="$HZ" '{ printf "%.2f", ($14 + $15) / hz }' "/proc/$pid/stat" 2>/dev/null)
      k6mem=$(awk '/^VmRSS:/ { printf "%.0f", $2 / 1024 }' "/proc/$pid/status" 2>/dev/null)
      api=$(wget -qO- -T 3 "http://$API/v1/metrics" 2>/dev/null | tr -d '\r\n')
      if [ -n "$api" ]; then printf '{"t":%s,"m":%s}\n' "$t" "$api" >> "$1.k6api.ndjson"; fi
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
      align=$(grep -o 'window-start=[0-9]*' "$1.txt" 2>/dev/null | head -n 1 | cut -d= -f2)
      if [ -n "$align" ]; then align=$(( align / 1000 )); fi
    fi
    now=$(date +%s); wait_s=5
    if [ -n "$align" ]; then   # next tick: align + 5 x (floor((now - align) / 5) + 1)
      d=$(( now - align )); q=$(( d / 5 ))
      if [ $(( q * 5 )) -gt "$d" ]; then q=$(( q - 1 )); fi
      wait_s=$(( align + (q + 1) * 5 - now ))
    fi
    sleep "$wait_s"
  done
}

observed_k6() {  # $1 = output path without extension, then the run's own -e options: k6 with the monitor beside it.
  stop=/tmp/lt-monitor-stop; rm -f "$stop"
  monitor "$1" "$stop" &
  monitor_pid=$!
  run_k6 "$@"
  touch "$stop"; wait "$monitor_pid"; rm -f "$stop"
}

echo "== k6: ${CONNECT_SECONDS}s connect phase (not measured), then the measured window: $RATE/s for $DURATION"
started=$(date -u +%Y-%m-%dT%H:%M:%SZ)
observed_k6 "results/$NAME" -e RATE="$RATE" -e DURATION="$DURATION"
ended=$(date -u +%Y-%m-%dT%H:%M:%SZ)
printf 'run_started=%s\nrun_ended=%s\nk6_exit_code=%s\nk6_version=%s\n' "$started" "$ended" "$code" "$(k6 version 2>/dev/null | head -n 1)" \
  > "results/$NAME.window.txt"
exit 0

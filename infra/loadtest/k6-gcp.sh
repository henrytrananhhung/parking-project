#!/bin/sh
# The GCP load test's k6 on a Cloud Build worker (cloudbuild-k6.yaml), started only by: lt-gcp.ps1 run NAME -InGcp.
# Runs what lt-gcp.ps1 runs on the laptop, with the same k6 options: the warm-up (reads only), a 5 s pause, the measured
# run. Writes into results/ (uploaded by Cloud Build, then fetched and deleted by lt-gcp.ps1):
#   NAME[-warmup].json   k6 summary export
#   NAME[-warmup].txt    k6 output, then "k6 exit code: N" and, for the measured run, the "load generator:" lines
#   NAME.generator.csv   load-generator samples every 5 s over the arrival window
#   NAME.window.txt      run_started, run_ended, k6_exit_code, k6_version (appended to NAME.env.txt by lt-gcp.ps1)
# Always exits 0: Cloud Build uploads results/ only after a successful build, and a run that crosses its thresholds
# (k6 exit code 99) must still be reported. The benchmark verdict is the k6 exit code, not the build status.
#
# Load-generator figures. k6 is one process: its own CPU time (/proc/PID/stat utime + stime, all threads) and peak
# resident memory (VmHWM) are what it really used, whatever the container sees of the machine. /proc/stat and
# /proc/meminfo are not namespaced: inside a container they are the whole host's counters. On Cloud Build the host is
# the build's own VM and the step has no CPU quota, so they describe the generator's machine; under a quota (cgroup
# cpu.max or cpu.cfs_quota_us) they do not, so the quota is reported and is the capacity the k6 figures are judged by.
set -u
cd /workspace
HZ=100   # USER_HZ, the unit of the CPU times in /proc/PID/stat on Linux
VARS="-e BASE_URL=$BASE_URL -e USERS_FILE=/workspace/users.json -e PRE_VUS=$PRE_VUS -e MAX_VUS=$MAX_VUS -e OPEN_SECONDS=$OPEN_SECONDS"

run_k6() {  # $1 = output path without extension, then the run's own -e options. Sets $code.
  out=$1; shift
  { k6 run --quiet --summary-export="$out.json" $VARS "$@" load-stress-test-gcp.js; echo $? > "$out.code"; } 2>&1 | tee "$out.txt"
  code=$(cat "$out.code" 2>/dev/null || echo 255); rm -f "$out.code"
  if [ "$code" = 99 ]; then echo "k6 exit code: $code (thresholds crossed)"; else echo "k6 exit code: $code"; fi | tee -a "$out.txt"
}

monitor() {  # $1 = the k6 output file, $2 = stop file. CSV samples from the arrival window's start until the stop file.
  echo 'uptime_s,k6_cpu_ticks,k6_rss_kb,k6_peak_rss_kb,machine_cpu_total,machine_cpu_idle,machine_mem_available_kb'
  until [ -e "$2" ] || grep -q 'window-start=' "$1" 2>/dev/null; do sleep 1; done
  while [ ! -e "$2" ]; do
    if pid=$(pidof -s k6); then
      k6cpu=$(awk '{ print $14 + $15 }' "/proc/$pid/stat" 2>/dev/null)
      k6mem=$(awk '/^VmRSS:/ { r = $2 } /^VmHWM:/ { h = $2 } END { print r "," h }' "/proc/$pid/status" 2>/dev/null)
      machine=$(awk '/^cpu / { print $2+$3+$4+$5+$6+$7+$8+$9 "," $5+$6 }' /proc/stat)
      avail=$(awk '/^MemAvailable:/ { print $2 }' /proc/meminfo)
      echo "$(cut -d' ' -f1 /proc/uptime),$k6cpu,$k6mem,$machine,$avail"
    fi
    sleep 5
  done
}

summarize() {  # $1 = samples CSV. Prints the "load generator:" lines.
  vcpus=$(nproc 2>/dev/null || grep -c '^processor' /proc/cpuinfo)
  if [ -r /sys/fs/cgroup/cpu.max ]; then read -r quota period < /sys/fs/cgroup/cpu.max
  elif [ -r /sys/fs/cgroup/cpu/cpu.cfs_quota_us ]; then
    quota=$(cat /sys/fs/cgroup/cpu/cpu.cfs_quota_us); period=$(cat /sys/fs/cgroup/cpu/cpu.cfs_period_us)
  else quota=max; period=1; fi
  cap=$vcpus; limit=none
  if [ "$quota" != max ] && [ "$quota" -gt 0 ]; then
    limit=$(awk -v q="$quota" -v p="$period" 'BEGIN { printf "%.2f cores (cgroup quota)", q / p }')
    cap=$(awk -v q="$quota" -v p="$period" -v n="$vcpus" 'BEGIN { c = q / p; if (c > n) c = n; printf "%.2f", c }')
  fi
  memtotal=$(awk '/^MemTotal:/ { print $2 }' /proc/meminfo)
  awk -F, -v hz="$HZ" -v vcpus="$vcpus" -v cap="$cap" -v limit="$limit" -v memtotal="$memtotal" '
    NR == 1 || NF != 7 { next }                           # header, or a sample cut short by k6 exiting
    { for (i = 1; i <= 7; i++) if ($i == "") next }
    n > 0 && $1 > t {                                     # 5-second interval since the previous sample
      c = ($2 - k) / hz / ($1 - t); if (c > cpeak) cpeak = c
      if ($5 > tot) { m = 1 - ($6 - idle) / ($5 - tot); if (m > mpeak) mpeak = m }
    }
    n == 0 { t0 = $1; k0 = $2; tot0 = $5; idle0 = $6; minavail = $7 }
    { n++; t = $1; k = $2; tot = $5; idle = $6; if ($4 > hwm) hwm = $4; if ($7 < minavail) minavail = $7 }
    END {
      if (n < 2 || t <= t0 || tot <= tot0) { print "load generator: not measured (fewer than 2 samples over the arrival window)"; exit }
      cavg = (k - k0) / hz / (t - t0); mavg = 1 - (idle - idle0) / (tot - tot0); used = memtotal - minavail; gib = 1024 * 1024
      printf "load generator: k6 CPU %.2f cores average, %.2f peak (5 s) = %.0f%% / %.0f%% of %s cores (%d vCPUs, CPU limit: %s); machine CPU %.0f%% average, %.0f%% peak\n",
        cavg, cpeak, 100 * cavg / cap, 100 * cpeak / cap, cap, vcpus, limit, 100 * mavg, 100 * mpeak
      printf "load generator: k6 memory %.2f GiB peak; machine memory %.2f of %.2f GiB used at peak (%.0f%%)\n",
        hwm / gib, used / gib, memtotal / gib, 100 * used / memtotal
      if (cpeak >= 0.9 * cap || used >= 0.9 * memtotal)
        print "load generator: AT ITS LIMIT (CPU or memory peak >= 90%): it may have held the run back: lower the rate, use a bigger -BuildMachine if the project may, or run k6 from a wired machine (without -InGcp)"
      else
        print "load generator: OK (CPU and memory peaks below 90%): it did not limit the run"
    }' "$1"
}

if [ "$WARMUP_DURATION" != 0s ]; then
  echo "== Warm-up: reads only, $WARMUP_RATE/s for $WARMUP_DURATION"
  run_k6 "results/$NAME-warmup" -e MODE=warmup -e RATE="$WARMUP_RATE" -e DURATION="$WARMUP_DURATION"
  sleep 5
fi
echo "== Measured run: $RATE/s for $DURATION"
stop=/tmp/lt-monitor-stop; rm -f "$stop"
monitor "results/$NAME.txt" "$stop" > "results/$NAME.generator.csv" &
monitor_pid=$!
started=$(date -u +%Y-%m-%dT%H:%M:%SZ)
run_k6 "results/$NAME" -e MODE=load -e RATE="$RATE" -e DURATION="$DURATION"
ended=$(date -u +%Y-%m-%dT%H:%M:%SZ)
touch "$stop"; wait "$monitor_pid"
summarize "results/$NAME.generator.csv" | tee -a "results/$NAME.txt"
printf 'run_started=%s\nrun_ended=%s\nk6_exit_code=%s\nk6_version=%s\n' "$started" "$ended" "$code" "$(k6 version 2>/dev/null | head -n 1)" \
  > "results/$NAME.window.txt"
exit 0

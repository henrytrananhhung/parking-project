#!/bin/sh
# Helper on the load-generator VM (Container-Optimized OS). vm-load-test.ps1 sends this file with every IAP SSH call
# (base64 on the command line, comment lines stripped) and runs it as: sh -s -- ACTION [ARGS]. Nothing is installed.
#
# One k6 run at a time: the container name lt-k6 is the lock (Docker refuses a second container with that name). The
# container is removed only by finish (after the results were downloaded), abort or clean.
# A run lives in ~/lt/NAME (mode 700): the staged k6 scripts, users.json (the load-test tokens, deleted as soon as k6
# exits) and results/, written by gcp/cloud-build/run-k6.sh (reused unchanged) inside grafana/k6:2.4.0. The container
# runs detached from the SSH session: a lost connection or a closed laptop does not stop k6.
#
#   status                                         key=value lines: container state, run, exit code, times, run folders
#   warm                                           sudo check, network tuning, k6 image (pulled once)
#   prepare NAME                                   refuses if a k6 container or ~/lt/NAME exists; creates ~/lt (700)
#   start NAME RUNNER KEY=VALUE...                 starts k6 detached: sh RUNNER (run-k6.sh: the sustained test,
#                                                  run-race.sh: the race) with each KEY=VALUE in its environment
#   logs [TAIL]                                    follows k6's console output until the container stops
#   finish NAME                                    after the download: removes the container and ~/lt/NAME
#   abort NAME                                     stops k6; removes the container, ~/lt/NAME and every users.json
#   clean                                          no k6 running: removes the container and ~/lt
#
# Offline tests only, never set on the VM: LT_NETWORK (a Docker network instead of the VM's host network) and
# LT_DOCKER_OPTS (extra docker run options).
set -u
C=lt-k6
IMG=grafana/k6:2.4.0
LT=$HOME/lt
NET=${LT_NETWORK:-host}
A=${1:-status}
N=${2:-}
# The helper's own exit code as the last output line: vm-load-test.ps1 trusts it over the exit code of the local SSH
# client, which on Windows can crash after the remote command has finished (-1073741819). That crash can also lose
# this line: vm-load-test.ps1 then accepts each action's own last success line (status: mem_mb=, start: started ...).
trap 'echo "lt-exit=$?"' EXIT

state() {
  sudo docker inspect -f '{{.State.Status}} {{index .Config.Labels "lt.run"}} {{.State.ExitCode}} {{.State.StartedAt}} {{.State.FinishedAt}}' "$C" 2>/dev/null
}
busy() {
  case "$(state)" in running*|created*|restarting*|paused*) return 0 ;; esac
  return 1
}
tune() {
  # k6 "running large tests": more ephemeral ports and TIME_WAIT reuse. Runtime only (reset at reboot).
  sudo sysctl -q -w net.ipv4.ip_local_port_range="1024 65535" net.ipv4.tcp_tw_reuse=1 >/dev/null 2>&1 || echo "warning: network sysctls not applied"
}
image() {
  sudo docker image inspect "$IMG" >/dev/null 2>&1 && return 0
  echo "pulling $IMG"
  sudo docker pull -q "$IMG" >/dev/null || { echo "ERROR: cannot pull $IMG: the VM needs outbound internet (its external IP, or Cloud NAT)"; exit 5; }
}
need_name() {
  case "$N" in ''|*[!A-Za-z0-9._-]*) echo "ERROR: bad run name '$N'"; exit 2 ;; esac
}
memory_mb() {
  awk '/^MemTotal:/ { printf "%d", $2 / 1024 }' /proc/meminfo
}

case "$A" in
status)
  s=$(state)
  if [ -n "$s" ]; then
    set -- $s
    echo "container=$1"; echo "run=$2"; echo "exit_code=$3"; echo "started_at=$4"; echo "finished_at=$5"
  else
    echo "container=none"
  fi
  echo "runs=$(ls -1 "$LT" 2>/dev/null | tr '\n' ' ')"
  if sudo -n true 2>/dev/null; then echo "sudo=yes"; else echo "sudo=no"; fi
  if sudo docker image inspect "$IMG" >/dev/null 2>&1; then echo "image=present"; else echo "image=missing"; fi
  echo "cpus=$(nproc)"
  echo "mem_mb=$(memory_mb)"
  ;;
warm)
  sudo -n true 2>/dev/null || { echo "ERROR: no sudo on the VM: your account needs roles/compute.osAdminLogin"; exit 7; }
  tune
  image
  echo "ready: $(sudo docker run --rm --entrypoint k6 "$IMG" version | head -n 1); $(nproc) vCPUs, $(memory_mb) MB memory"
  ;;
prepare)
  need_name
  s=$(state)
  if [ -n "$s" ]; then echo "BUSY: k6 container $C exists ($s)"; exit 3; fi
  if [ -e "$LT/$N" ]; then echo "EXISTS: $LT/$N"; exit 4; fi
  mkdir -p "$LT" && chmod 700 "$LT" && echo "prepared $N"
  ;;
start)
  need_name
  R=${3:-}
  case "$R" in run-k6.sh|run-race.sh|run-spike.sh) ;; *) echo "ERROR: bad runner '$R'"; exit 2 ;; esac
  shift 3
  envs=
  for kv in "$@"; do
    # Upper-case key; a value without spaces or shell characters (numbers, durations, the https URL).
    case "$kv" in [A-Z]*=*) ;; *) echo "ERROR: bad variable '$kv'"; exit 2 ;; esac
    case "$kv" in *[!A-Za-z0-9_=:/.,-]*) echo "ERROR: bad variable '$kv'"; exit 2 ;; esac
    envs="$envs -e $kv"
  done
  d=$LT/$N
  if [ ! -f "$d/users.json" ] || [ ! -f "$d/$R" ]; then rm -rf "$d"; echo "ERROR: $d was incomplete (upload failed?) and was deleted"; exit 4; fi
  chmod -R go-rwx "$d" && mkdir -p "$d/results" && chmod 700 "$d/results" && chmod 600 "$d/users.json"
  tune
  image
  # k6 runs as this SSH user (it owns ~/lt/NAME), with the VM's network. users.json is deleted when k6 exits.
  # $envs and LT_DOCKER_OPTS are unquoted on purpose: zero or more options (values checked above; LT_DOCKER_OPTS:
  # offline tests only).
  if ! sudo docker run -d --name "$C" --label "lt.run=$N" --network "$NET" --ulimit nofile=65536:65536 \
      --user "$(id -u):$(id -g)" -e HOME=/tmp -v "$d:/workspace" -w /workspace \
      -e NAME="$N" $envs ${LT_DOCKER_OPTS:-} \
      --entrypoint sh "$IMG" -c "sh $R; rm -f /workspace/users.json" >/dev/null; then
    rm -rf "$d"; echo "ERROR: docker run failed (the run folder and its tokens were deleted)"; exit 6
  fi
  echo "started $N"
  ;;
logs)
  if [ -z "$(state)" ]; then echo "no k6 container on the VM"; exit 0; fi
  sudo docker logs -f --tail "${N:-all}" "$C" 2>&1
  ;;
finish)
  need_name
  s=$(state)
  if busy; then echo "RUNNING: $s"; exit 3; fi
  if [ -n "$s" ]; then
    set -- $s
    if [ "$2" = "$N" ]; then sudo docker rm "$C" >/dev/null || { echo "ERROR: cannot remove container $C"; exit 5; }; fi
  fi
  rm -rf "${LT:?}/$N"
  if [ -e "$LT/$N" ]; then echo "ERROR: $LT/$N not deleted"; exit 4; fi
  echo "finished $N"
  ;;
abort)
  need_name
  sudo docker rm -f "$C" >/dev/null 2>&1
  rm -rf "${LT:?}/$N"
  for f in "$LT"/*/users.json; do [ -e "$f" ] && rm -f "$f"; done
  if [ -n "$(state)" ] || [ -e "$LT/$N" ]; then echo "ERROR: not everything was removed"; exit 4; fi
  echo "aborted $N"
  ;;
clean)
  if busy; then echo "RUNNING: $(state)"; exit 3; fi
  sudo docker rm "$C" >/dev/null 2>&1
  rm -rf "${LT:?}"
  if [ -e "$LT" ]; then echo "ERROR: $LT not deleted"; exit 4; fi
  echo "cleaned"
  ;;
*)
  echo "ERROR: unknown action $A"; exit 2
  ;;
esac

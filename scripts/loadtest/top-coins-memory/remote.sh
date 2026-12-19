#!/bin/bash
# Runs on the host, detached, from ~/vps-runs/top-coins-memory. Waits its turn, runs ship/run.sh with a time limit, and cleans up after a killed run.
set -uo pipefail
cd "$(dirname "$0")" || exit 1
LIMIT_MIN=${LIMIT_MIN:-90} WAIT_MIN=${WAIT_MIN:-60} QUIET_LOAD=${QUIET_LOAD:-1.5}
lock=$HOME/${LOCK:?the lock file every heavy job on this host takes, relative to the home directory}
give_up=$(($(date +%s) + WAIT_MIN * 60))
say() { echo "[$(date +%T) load $(cut -d' ' -f1 /proc/loadavg)] $*"; }
late() { [ "$(date +%s)" -ge $give_up ] && { say "GAVE UP after $WAIT_MIN minutes: $*. Nothing was started"; exit 5; }; return 0; }
# WAIT_FOR: the run directory of a job that goes first. Its processes are found by name or by working directory.
other() {
  [ -n "${WAIT_FOR:-}" ] || { echo 0; return; }
  local p busy; busy=$(pgrep -fc "[${WAIT_FOR:0:1}]${WAIT_FOR:1}")
  for p in /proc/[0-9]*; do case "$(readlink "$p/cwd" 2>/dev/null)" in */vps-runs/"$WAIT_FOR"*) busy=$((busy + 1));; esac; done
  echo "$busy"
}
other_idle() { local clear=0; while [ $clear -lt 2 ]; do if [ "$(other)" -eq 0 ]; then clear=$((clear + 1)); else clear=0; late "$WAIT_FOR still runs"; fi; [ $clear -lt 2 ] && sleep 15; done; return 0; }
rm -f out/created # a marker left by an earlier run must never let the clean-up below remove another run's containers
say "up since $(uptime -s), disk $(df -h / | awk 'NR == 2 {print $4}') free"
docker ps --all --format '{{.Names}} {{.State}}' | sort > before-containers.txt; docker volume ls --quiet | sort > before-volumes.txt
other_idle; say "asking for the lock"
exec 9>> "$lock"
flock -w $((give_up - $(date +%s) > 0 ? give_up - $(date +%s) : 1)) 9 || { late "the lock is held"; say "GAVE UP on the lock. Nothing was started"; exit 5; }
say "holds the lock"; other_idle
until awk -v q="$QUIET_LOAD" '{exit !($1 < q)}' /proc/loadavg; do late "the load stays at $(cut -d' ' -f1 /proc/loadavg)"; sleep 15; done
say "quiet, starting with a limit of $LIMIT_MIN minutes"
timeout --kill-after=90 $((LIMIT_MIN * 60)) nice -n 10 bash ship/run.sh "${@:-today}" 9>&-; code=$?
# Only what run.sh made: it writes out/created once it has checked that nobody else uses these names.
if [ -f out/created ]; then
  for _ in 1 2 3; do docker rm --force --volumes top-coins-memory-client top-coins-memory-pg >/dev/null 2>&1; docker volume rm top-coins-memory-data top-coins-memory-sock >/dev/null 2>&1; sleep 1; done
fi
docker ps --all --format '{{.Names}} {{.State}}' | sort | diff before-containers.txt - && docker volume ls --quiet | sort | diff before-volumes.txt - && say "containers and volumes are as before"
say "ended with code $code, disk $(df -h / | awk 'NR == 2 {print $4}') free"

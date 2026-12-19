#!/bin/bash
# Run on the Mac, only after the go. `session.sh` sends, runs, fetches, removes the run directory and prints the tables.
# `session.sh follow` picks it up again when the connection dropped. Settings: LIMIT_MIN (90), WAIT_MIN (60), PG_FLAGS, SIZES.
set -euo pipefail
here=/tmp/top-coins-memory; . $here/settings.env # HOST, LOCK and WAIT_FOR, from the private data kit
host=${HOST:?}; : "${LOCK:?}"; ssh="ssh -o BatchMode=yes -o ServerAliveInterval=30"
if [ "${1:-start}" = start ]; then
  $ssh $host 'test ! -e "$HOME/vps-runs/top-coins-memory" && mkdir -p "$HOME/vps-runs/top-coins-memory"' || { echo "the run directory already exists on the host: nothing sent"; exit 1; }
  COPYFILE_DISABLE=1 tar -C $here -czf - ship remote.sh | $ssh $host 'tar -C "$HOME/vps-runs/top-coins-memory" -xzf -'
  $ssh $host "cd \"\$HOME/vps-runs/top-coins-memory\" && LIMIT_MIN=${LIMIT_MIN:-90} WAIT_MIN=${WAIT_MIN:-60} LOCK=$(printf %q "$LOCK") WAIT_FOR=$(printf %q "${WAIT_FOR:-}") PG_FLAGS=$(printf %q "${PG_FLAGS:-}") setsid nohup bash remote.sh ${SIZES:-today tenfold} > run.log 2>&1 < /dev/null & sleep 1; pgrep -f '^bash remote.sh' > \"\$HOME/vps-runs/top-coins-memory/pid\""
fi
$ssh $host 'cd "$HOME/vps-runs/top-coins-memory" && tail --pid="$(head -1 pid)" -n +1 -f run.log'
results=$here/results-$(date +%H%M%S); mkdir "$results"
$ssh $host 'cd "$HOME/vps-runs/top-coins-memory" && mkdir -p out && tar -czf - out run.log' | tar -C "$results" -xzf -
test -s "$results/run.log"
$ssh $host 'test -z "$(docker ps --all --quiet --filter name=^top-coins-memory-)" && rm -r ~/vps-runs/top-coins-memory && echo "run directory removed"'
python3 -I $here/report.py "$results/out" | tee "$results/report.txt"
echo "results in $results"

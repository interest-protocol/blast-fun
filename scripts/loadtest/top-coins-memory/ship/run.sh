#!/bin/bash
# Runs on the host from its own run directory. Creates two containers and two volumes under its own names, and removes exactly those.
# Arguments: the sizes to run. Environment: READS (Home build reads, 3: production since 2026-12-19), WIDE (the wide phases: 12, as four API processes at 3 each), PG_FLAGS (extra server flags), CPUS, LOAD_CPUS, MEMORY, NEED_MEM_MB, NEED_DISK_GB, KEEP_DISK_GB.
set -uo pipefail
here=$(cd "$(dirname "$0")/.." && pwd); ship=$here/ship; out=$here/out; mkdir -p "$out"
image=postgres:18-alpine
pg=top-coins-memory-pg client=top-coins-memory-client data=top-coins-memory-data sock=top-coins-memory-sock
READS=${READS:-3} WIDE=${WIDE:-12} CPUS=${CPUS:-2} LOAD_CPUS=${LOAD_CPUS:-4} MEMORY=${MEMORY:-8g} NEED_MEM_MB=${NEED_MEM_MB:-10240} NEED_DISK_GB=${NEED_DISK_GB:-40} KEEP_DISK_GB=${KEEP_DISK_GB:-30}
at() { echo "[$(date +%T) load $(cut -d' ' -f1 /proc/loadavg 2>/dev/null || echo -)] $*"; }
stop() { at "STOPPED: $*"; exit 3; }
free_gb() { df -Pk "${DISK_PATH:-/}" | awk 'NR == 2 {print int($4 / 1048576)}'; }
free_mem() { awk '/MemAvailable/ {print int($2 / 1024)}' /proc/meminfo 2>/dev/null || echo 999999; }

docker image inspect $image >/dev/null 2>&1 || stop "$image is not on this host; nothing was pulled"
[ "$(docker info --format '{{.CgroupVersion}}')" = 2 ] || stop "this host does not use cgroup v2"
for n in $pg $client; do docker container inspect $n >/dev/null 2>&1 && stop "a container named $n already exists"; done
for n in $data $sock; do docker volume inspect $n >/dev/null 2>&1 && stop "a volume named $n already exists"; done
[ "$(free_gb)" -ge "$NEED_DISK_GB" ] || stop "$(free_gb) GB of disk free, needs $NEED_DISK_GB"
[ "$(free_mem)" -ge "$NEED_MEM_MB" ] || stop "$(free_mem) MB of memory available, needs $NEED_MEM_MB"
at "image $(docker image inspect --format '{{.Id}}' $image | cut -c1-19), disk free $(free_gb) GB, memory available $(free_mem) MB, kernel $(uname -r), limits $MEMORY and $CPUS CPUs, loading at $LOAD_CPUS"

clean() {
  trap - EXIT INT TERM
  kill $(jobs -p) 2>/dev/null
  # The watcher may be removing the same containers at this moment, so try again and then look.
  for _ in $(seq 1 30); do
    docker rm --force --volumes $client $pg >/dev/null 2>&1; docker volume rm $data $sock >/dev/null 2>&1
    left=$(docker ps --all --quiet --filter name=^$pg\$ --filter name=^$client\$; docker volume ls --quiet --filter name=^$data\$ --filter name=^$sock\$)
    [ -z "$left" ] && break; sleep 1
  done
  if [ -z "$left" ]; then at "removed $client, $pg, $data and $sock; disk free $(free_gb) GB, memory available $(free_mem) MB"; else at "NOT REMOVED: $left"; fi
}
trap clean EXIT; trap 'at "told to stop"; exit 4' INT TERM

flags="-c wal_level=minimal -c max_wal_senders=0 -c max_wal_size=2GB -c log_min_duration_statement=0 -c log_temp_files=0 -c log_parameter_max_length=0 -c log_line_prefix=%p|%a| ${PG_FLAGS:-}"
cat "$ship/source.txt"; cp "$ship/source.txt" "$out/"; touch "$out/created" # from here on these names are ours, also for remote.sh's clean-up
docker volume create $data >/dev/null && docker volume create $sock >/dev/null || exit 1
# cpu-shares and oom-score-adj stand in for `nice`: under contention the host's other work wins, and this container is the first to go.
docker run --detach --name $pg --memory "$MEMORY" --memory-swap "$MEMORY" --cpus "$LOAD_CPUS" --cpu-shares 512 --oom-score-adj 500 --shm-size 1g --network none \
  --volume $data:/var/lib/postgresql --volume $sock:/var/run/postgresql --volume "$ship":/ship:ro --env POSTGRES_HOST_AUTH_METHOD=trust $image $flags >/dev/null || exit 1
docker run --detach --name $client --memory 512m --memory-swap 512m --cpus 1 --cpu-shares 512 --network none --user postgres --entrypoint sleep \
  --volume $sock:/var/run/postgresql --volume "$ship":/ship:ro $image infinity >/dev/null || exit 1

# Stops this run, never anything else, when the host gets short of disk or memory. Removing the containers makes waiting clients return.
( while sleep 5 && kill -0 $$ 2>/dev/null; do
    if [ "$(free_gb)" -lt "$KEEP_DISK_GB" ] || [ "$(free_mem)" -lt $((NEED_MEM_MB / 5)) ]; then
      at "host short: disk $(free_gb) GB, memory $(free_mem) MB"; kill -TERM $$; docker rm --force --volumes $client $pg >/dev/null 2>&1; exit
    fi
  done ) &

# First boot ends by starting a second server; only that one is process 1.
ready() { for _ in $(seq 1 240); do docker exec $pg sh -c 'grep -q "^postgres" /proc/1/cmdline && pg_isready -q -U postgres' 2>/dev/null && return 0; sleep 0.5; done; at "Postgres did not become ready"; return 1; }
in_client() { timeout --foreground "${limit:-420}" docker exec $client timeout "${limit:-420}" sh /ship/client.sh "$@"; }
# phase <name> <function>: restart, then sample from an idle server until the function ends. Keeps only the short log lines.
phase() {
  local name=$size-$1; shift
  docker restart --time 60 $pg >/dev/null; docker restart --time 1 $client >/dev/null; ready || return 1
  local since; since=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  timeout 900 docker exec --user postgres $pg sh /ship/sample.sh > "$out/$name.samples" 2>/dev/null & local sampler=$!
  sleep 2
  at "$name"; "$@" > "$out/$name.out" 2>&1 || at "$name: a client ended with an error, see $name.out"
  sleep 0.5; kill $sampler 2>/dev/null; wait $sampler 2>/dev/null
  docker exec $pg cat /sys/fs/cgroup/memory.peak /sys/fs/cgroup/memory.events > "$out/$name.cgroup" 2>&1
  docker logs --since "$since" $pg 2>&1 | grep -aE 'duration: |temporary file|ERROR:|FATAL:|PANIC:|signal 9|terminated by|recovery' | cut -c1-260 | gzip > "$out/$name.log.gz"
  docker inspect --format 'running={{.State.Running}} oom_killed={{.State.OOMKilled}} limits={{.HostConfig.Memory}}/{{.HostConfig.NanoCpus}}' $pg >> "$out/$name.cgroup"
}
now() { date +%s; }
home_alone() { in_client home "$size" home "$1" "$2" $(($(now) + 2)); }
one() { in_client reads "$size" "$@"; }
waited() { local bad=0 p; for p in "$@"; do wait "$p" || bad=1; done; return $bad; }
# together <jit> <start> "<count files>" ["<price files>"]: four sessions of each, as four API processes send them; "@S" lines the sessions up.
together() {
  local p=() i
  for i in 1 2 3 4; do
    one count "$1" "$2" $3 & p+=($!)
    if [ -n "${4:-}" ]; then one price "$1" "$2" $4 & p+=($!); fi
  done
  waited "${p[@]}"
}
nojit() { one count off 0 $(six count-plain) && one count off 0 $(six count-services) && one price off 0 $(six price); }
six() { echo "$1 $1 $1 $1 $1 $1"; }
explains() {
  in_client explain "$size" explain on explain-count-plain explain-count-plain explain-count-services explain-count-services explain-price explain-price &&
    in_client explain "$size" explain off explain-count-plain explain-count-services explain-price && in_client explain "$size" home on "$home-$READS/explain"
}
# The app's caches cold: every process misses its counts and its prices at once. First on cold Postgres buffers, then on warm ones, then with service wallets.
cold_alone() { together on $(($(now) + 3)) "@0 count-plain @20 count-plain @40 count-services" "@0 price @20 price @40 price"; }
# beside_home <jit> <directory> <with prices>: ten rounds of Home with the four counts at 15, 45 and 75 s, and the four prices with them and every 10 s.
beside_home() {
  local start=$(($(now) + 3)) home_pid bad prices=""; [ "$3" = prices ] && prices="@15 price @25 price @35 price @45 price @55 price @65 price @75 price @85 price"
  in_client home "$size" home "$2" 10 $start & home_pid=$!
  together "$1" $start "@15 count-plain @45 count-services @75 count-plain" "$prices"; bad=$?
  wait $home_pid && return $bad
}

for size in "$@"; do
  home=home-$size; [ -d "$ship/$home-$READS" ] || home=home-today
  for r in $READS $WIDE; do [ -d "$ship/$home-$r" ] || stop "no Home capture $home-$r: run prepare.sh with those reads"; done
  [ "$(free_gb)" -ge "$NEED_DISK_GB" ] || { at "SKIPPED $size: $(free_gb) GB of disk free"; continue; }
  docker update --cpus "$LOAD_CPUS" $pg >/dev/null; ready || exit 1
  at "loading $size"; docker exec --env PGOPTIONS='-c log_min_duration_statement=-1 -c log_temp_files=-1' $pg sh /ship/load.sh "$size" || stop "loading $size failed"
  docker update --cpus "$CPUS" $pg >/dev/null
  docker exec $pg psql -qXAt -U postgres -d "$size" -c "SELECT version()" -c "SELECT 'jit available ' || pg_jit_available()" \
    -c "SELECT name || '=' || current_setting(name) || ' (' || source || ')' FROM pg_settings WHERE name IN ('shared_buffers','work_mem','hash_mem_multiplier','maintenance_work_mem','effective_cache_size','jit','jit_above_cost','max_parallel_workers_per_gather','max_connections','random_page_cost','plan_cache_mode') ORDER BY 1" > "$out/$size-settings.txt"
  phase count-plain one count on 0 $(six count-plain)
  phase count-services one count on 0 $(six count-services)
  phase price one price on 0 $(six price)
  phase nojit nojit
  phase explain explains
  phase count-x4 together on 0 "count-plain count-plain count-services count-services"
  phase cold-alone cold_alone
  phase home home_alone "$home-$READS" 8
  phase home-wide home_alone "$home-$WIDE" 6
  phase count-home beside_home on "$home-$READS" counts
  phase cold-home beside_home on "$home-$READS" prices
  phase cold-home-nojit beside_home off "$home-$READS" prices
  phase cold-home-wide beside_home on "$home-$WIDE" prices
  docker restart --time 60 $pg >/dev/null; ready || exit 1
  docker exec $pg psql -qX -U postgres -c "DROP DATABASE \"$size\""
  at "done with $size"
done
at "finished"

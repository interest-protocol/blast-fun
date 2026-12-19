#!/bin/sh
# Runs as postgres inside the Postgres container, about 5 times a second: the container's memory counters and every backend's own memory.
cg=/sys/fs/cgroup
while :; do
  read -r up _ < /proc/uptime
  echo "T $up $(cat $cg/memory.current) $(cat $cg/memory.peak)"
  grep -E '^(anon|shmem|file) ' $cg/memory.stat
  grep -E '^(oom|oom_kill) ' $cg/memory.events
  # Pss_Anon: a backend's own heap, with the pages it shares with the postmaster divided. Shared buffers are not in it.
  grep -H Pss_Anon /proc/[0-9]*/smaps_rollup 2>/dev/null
  grep -H 'postgres: ' /proc/[0-9]*/cmdline 2>/dev/null | tr -d '\000'
  sleep 0.12
done

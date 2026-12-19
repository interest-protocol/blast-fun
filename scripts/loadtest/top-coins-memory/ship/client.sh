#!/bin/sh
# Runs in the client container. psql's \bind sends Parse, Bind, Describe, Execute and Sync with an unnamed statement, as node-postgres does.
set -eu
psql="psql -qX -U postgres"
opts() { echo "-c role=$1 -c jit=$2 -c statement_timeout=60s"; }
case $1 in
  reads) # reads <db> <label> <jit> <start or 0> <file...>: one session, one after another; "@S" waits until S seconds after the start
    db=$2; label=$3; jit=$4; start=$5; shift 5
    { echo '\o /dev/null'; for v in "$@"; do case $v in @*) echo "\\! sh /ship/until.sh $((start + ${v#@}))";; *) echo "\\i /ship/$v.sql";; esac; done; } |
      PGAPPNAME=$label PGOPTIONS=$(opts blast_replica $jit) $psql -d "$db" ;;
  home) # home <db> <label> <directory> <rounds> <start>: one session per captured connection, a round every 10 seconds
    for f in /ship/$4/replica*.sql /ship/$4/primary*.sql; do
      role=blast_replica; case $f in */primary*) role=blast_web;; esac
      { echo '\o /dev/null'; r=0; while [ $r -lt "$5" ]; do echo "\\! sh /ship/until.sh $(($6 + r * 10))"; echo "\\i $f"; r=$((r + 1)); done; } |
        PGAPPNAME=$3 PGOPTIONS=$(opts $role on) $psql -d "$2" &
    done; wait ;;
  explain) # explain <db> <label> <jit> <file...>
    db=$2; label=$3; jit=$4; shift 4
    for f in "$@"; do echo "=== $f jit=$jit"; PGAPPNAME=$label PGOPTIONS=$(opts blast_replica $jit) $psql -At -d "$db" -f "/ship/$f.sql"; done ;;
esac

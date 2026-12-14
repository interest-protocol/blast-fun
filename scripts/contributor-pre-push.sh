#!/usr/bin/env bash
set -euo pipefail
head=$(git rev-parse HEAD)
while read -r local_ref sha remote_ref remote_sha; do
  [[ $remote_ref == refs/heads/* && $sha == "$head" ]] || continue
  if ! git diff --quiet HEAD --; then
    echo "Tracked changes differ from the commit being pushed. Commit or stash them before checking." >&2
    exit 1
  fi
  exec bash scripts/contributor-checks.sh quick </dev/null
done

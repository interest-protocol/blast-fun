#!/usr/bin/env bash
set -euo pipefail
# In a linked worktree Git hands a hook its own GIT_DIR. A command started from a subfolder then takes that folder for
# the whole repository, and the React complexity check compared no file at all.
unset $(git rev-parse --local-env-vars)
# On a busy server one part of the React scan can take longer than its own minute; it then counts as not done.
export REACT_DOCTOR_OXLINT_SPAWN_TIMEOUT_MS=${REACT_DOCTOR_OXLINT_SPAWN_TIMEOUT_MS:-600000}
head=$(git rev-parse HEAD)
while read -r local_ref sha remote_ref remote_sha; do
  [[ $remote_ref == refs/heads/* && $sha == "$head" ]] || continue
  if ! git diff --quiet HEAD --; then
    echo "Tracked changes differ from the commit being pushed. Commit or stash them before checking." >&2
    exit 1
  fi
  exec bash scripts/contributor-checks.sh quick </dev/null
done

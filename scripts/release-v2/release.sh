#!/bin/bash
# The whole merge in one step: join both sides, then rewrite the files that are generated from the joined code.
# usage: scripts/release-v2/release.sh <dev sha> [main sha]
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
node scripts/release-v2/merge.mjs --dev "$1" --main "${2:-origin/main}" --commit
npm run --silent contracts:generate -w @blast/core
npm run --silent generate:relay-routes -w @blast/web
npm run --silent generate:site-theme-colors -w @blast/web
git add -u
git diff --cached --quiet && exit 0
git diff --cached --stat
git commit -qm "Rewrite the generated files from the joined code

Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>"

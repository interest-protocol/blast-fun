#!/bin/bash
# The whole merge in one step: join both sides, then rewrite the files that are generated from the joined code.
# usage: scripts/release-v2/release.sh <dev sha> [main sha]
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
node scripts/release-v2/merge.mjs --dev "$1" --main "${2:-origin/main}" --commit
npm run --silent contracts:generate -w @blast/core
npm run --silent generate:relay-routes -w @blast/web
npm run --silent generate:site-theme-colors -w @blast/web
# The React check compares this release with the `dev` it was made from.
sed -i "s/RELEASE_DEV_COMMIT/$(git rev-parse "$1")/" .github/workflows/contributor.yml
# The list of unlinked documents, without those the joined tree removed or links. A stored copy would itself name each one.
node -e '
const fs = require("node:fs"), list = "scripts/eslint/docs-unreachable-ledger.json", linked = ["apps/backend-api/real-reader-verification.md", "packages/core/src/modules/social/referrals/README.md"];
const left = JSON.parse(fs.readFileSync(list, "utf8")).filter((file) => !linked.includes(file) && fs.existsSync(file));
fs.writeFileSync(list, JSON.stringify(left, null, 2) + "\n");'
git add -u
git diff --cached --quiet && exit 0
git diff --cached --stat
git commit -qm "Rewrite the generated files from the joined code

Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>"

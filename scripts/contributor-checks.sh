#!/usr/bin/env bash
set -euo pipefail

mode=${1:-full}
case "$mode" in
  full|quick|main|quality|build|tests|baseline|web|backend|packages) ;;
  *) echo "Unknown contributor check mode: $mode" >&2; exit 2 ;;
esac

if [[ $mode != @(baseline|build|tests|web|backend|packages) ]]; then
  target=${CONTRIBUTOR_BASE:-origin/dev}
  if [[ $mode == main ]]; then target=${CONTRIBUTOR_BASE:-origin/main}; fi
  base=$(git merge-base HEAD "$target") || {
    echo "Fetch $target or set CONTRIBUTOR_BASE to the target commit." >&2
    exit 1
  }
  export SSR_STYLE_BASE="$base" BLAST_UI_BASE="$base"
fi

log=$(mktemp)
trap 'rm -f "$log"' EXIT
failed=0
check() {
  local title=$1
  shift
  echo "== $title =="
  if [[ -n ${GITHUB_STEP_SUMMARY:-} ]]; then echo "::group::$title"; fi
  if ! "$@" 2>&1 | tee "$log"; then
    failed=1
    if [[ -n ${GITHUB_STEP_SUMMARY:-} ]]; then
      echo "::error::$title failed. See the job summary."
      node scripts/contributor-summary.mjs "$title" "$log" >> "$GITHUB_STEP_SUMMARY"
    fi
  fi
  if [[ -n ${GITHUB_STEP_SUMMARY:-} ]]; then echo "::endgroup::"; fi
}

react() {
  check "React diagnostics" web npx --yes react-doctor@0.9.17 . --yes --verbose --scope lines --base "$base" \
    --no-parallel --blocking warning --no-supply-chain --no-telemetry
  check "React complexity" node scripts/react-doctor-gate.mjs --base "$base"
}
web() (cd apps/web && "$@")
build_web() (
  export BLAST_DEPLOYMENT_TARGET=local NEXT_PUBLIC_SITE_URL=http://127.0.0.1:3000
  export NEXT_TELEMETRY_DISABLED=1 TURBO_TASKS_AVAILABLE_PARALLELISM=1
  check "Web build" npm run build -w @blast/web
  check "Production boundaries" env CHECK_PRODUCTION_BUILD=1 node --no-warnings --import ./scripts/test-tsx-hooks.mjs \
    --test --test-concurrency=1 --experimental-strip-types apps/web/test/production-boundaries.test.ts
  exit "$failed"
)

if [[ $mode == quick ]]; then
  git diff --name-only -z --no-renames "$base" HEAD > "$log"
  files=()
  ui=false
  backend=false
  while IFS= read -r -d '' path; do
    case "$path" in
      apps/web/*|scripts/react-doctor-gate.mjs|scripts/react-doctor-complexity-legacy.json|scripts/lint-ui-kit.mjs|scripts/ui-kit-*.mjs|scripts/unreachable-ui.mjs) ui=true ;;
    esac
    case "$path" in
      apps/backend-api/src/*|apps/backend-api/test/*) backend=true ;;
    esac
    case "$path" in
      *.ts|*.tsx|*.js|*.jsx|*.mjs|*.cjs) if [[ -f $path ]]; then files+=("./$path"); fi ;;
    esac
  done < "$log"
  if [[ -n ${files[*]:-} ]]; then
    check "Changed files" node_modules/.bin/eslint --no-warn-ignored --max-warnings=0 "${files[@]}"
  fi
  if $backend; then check "Backend code style" npm run format:check -w @blast/backend-api; fi
  if $ui; then
    check "UI kit" npm run lint:ui
    check "Design rules" web node --no-warnings --import ../../scripts/test-tsx-hooks.mjs \
      --test --experimental-strip-types src/components/blast-ui/{spacing-scale,composition,css-module-classes}.test.ts
    react
  fi
  exit "$failed"
fi

export CI=true
# CI runs the web build and the unit suites in these lanes. "web K/N" runs one shard of the web tests.
if [[ $mode == build ]]; then
  build_web
  exit
fi
if [[ $mode == web ]]; then
  export BLAST_TEST_SHARD=${2:-}
  check "Web unit tests" npm test -w @blast/web
  exit "$failed"
fi
if [[ $mode == packages ]]; then
  check "Package unit tests" npm run test:packages
  exit "$failed"
fi
if [[ $mode == backend ]]; then
  check "Script and backend unit tests" npm run test:backend
  check "Synthetic partner tests" npm run test:partner-live
  exit "$failed"
fi
if [[ $mode != tests ]]; then
  check "Lint and package boundaries" npm run lint
  if [[ $mode != baseline ]]; then react; fi
  if [[ $mode == full ]]; then build_web || failed=1; fi
  check "Workspace types" npm run typecheck
fi
if [[ $mode == full || $mode == tests ]]; then
  check "Unit tests" npm test
  check "Synthetic partner tests" npm run test:partner-live
fi
exit "$failed"

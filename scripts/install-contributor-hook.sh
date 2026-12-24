#!/usr/bin/env bash
set -euo pipefail
if git config --get core.hooksPath >/dev/null; then
  echo "Custom hooks configured. Add bash scripts/contributor-pre-push.sh to your pre-push hook." >&2
  exit 1
fi
hook=$(git rev-parse --git-path hooks/pre-push)
mkdir -p "$(dirname "$hook")"
set -C
cat > "$hook" <<'HOOK'
#!/bin/sh
if test -f scripts/contributor-pre-push.sh; then
  exec bash scripts/contributor-pre-push.sh
fi
HOOK
chmod +x "$hook"

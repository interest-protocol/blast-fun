#!/bin/sh
# Nightly logical backup of the production `public` schema to Cloudflare R2.
#
# Why this exists: Neon instant restore is the only copy of `public` (social
# accounts, follows, notifications, whys, presale allowlists, mission_control_*).
# That data is written by the app, is not on chain, and is not in the checkpoint
# bucket, so it does not replay from anywhere. `blast_infra` is excluded on
# purpose: every journal payload is already in the checkpoint bucket.
#
# The run counts as a success only after the archive has been read back with
# `pg_restore --list` and every table in `public` is present in it. A dump nobody
# checks is not a backup.
#
# POSIX sh on purpose: no pipes in the critical path, so no step can fail
# unnoticed behind a pipeline.

set -eu

log() { printf '%s %s\n' "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" "$*"; }

# ---------------------------------------------------------------- alerting
# Fires on any failure and on a missed night. Never carries a credential: the
# message names variables and counts only.
alert() {
  log "ALERT: $1"
  if [ -n "${BACKUP_ALERT_WEBHOOK_URL:-}" ]; then
    body=$(printf '{"text":"blast public-schema backup: %s"}' "$1")
    curl --silent --show-error --max-time 20 --fail-with-body \
      --header 'Content-Type: application/json' \
      --data "$body" "$BACKUP_ALERT_WEBHOOK_URL" >/dev/null 2>&1 \
      || log 'alert webhook failed'
  fi
}

# Set once `workdir` exists; until then there is nothing to remove.
workdir=''
cleanup() { [ -n "$workdir" ] && rm -rf "$workdir"; return 0; }

fail() {
  trap - EXIT INT TERM
  alert "FAILED: $1"
  cleanup
  exit 1
}

# Any exit that is not the deliberate one at the end of the script is a
# failure, including a command that `set -e` cut short without an `|| fail`.
trap 'fail "run aborted before it reported success"' EXIT INT TERM

# ------------------------------------------------------------ configuration
for name in BACKUP_DATABASE_URL BACKUP_R2_BUCKET AWS_ENDPOINT_URL_S3 \
            AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY; do
  eval "value=\${$name:-}"
  [ -n "$value" ] || fail "missing required variable $name"
done

# A dump smaller than this means something truncated the data. A measured run
# is about 321 MiB, of which 261 MiB is mission_control_cards, so 200 MiB is a
# floor rather than a target. If the avatar bytes ever move out of
# `card_record` into blob storage the dump drops to roughly 60 MiB: lower this
# in the same change, deliberately, rather than letting the job fail at night.
min_bytes="${BACKUP_MIN_BYTES:-209715200}"
weekly_dow="${BACKUP_WEEKLY_DOW:-7}"   # ISO day-of-week kept on the weekly tail
aws_args="--endpoint-url $AWS_ENDPOINT_URL_S3"

export AWS_DEFAULT_REGION="${AWS_DEFAULT_REGION:-auto}"
export AWS_EC2_METADATA_DISABLED=true
# R2 rejects the newer default streaming checksums.
export AWS_REQUEST_CHECKSUM_CALCULATION=when_required
export AWS_RESPONSE_CHECKSUM_VALIDATION=when_required

stamp=$(date -u '+%Y%m%dT%H%M%SZ')
day=$(date -u '+%Y-%m-%d')
dow=$(date -u '+%u')
key_prefix="daily/$(date -u '+%Y/%m')"
object="blast-public-${stamp}.dump"
workdir=$(mktemp -d)
archive="$workdir/$object"

log "starting backup $stamp (day $day)"

# -------------------------------------------------- 1. expected table count
# Read first, from the same database the dump will read, so the comparison in
# step 3 is against this moment's schema rather than a number baked into code.
expected_tables=$(psql "$BACKUP_DATABASE_URL" --no-psqlrc --tuples-only \
  --no-align --quiet --command \
  "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r';")
case "$expected_tables" in
  ''|*[!0-9]*) fail "could not read the public table count" ;;
esac
[ "$expected_tables" -gt 0 ] || fail 'public schema reports zero tables'
log "public schema has $expected_tables tables"

extensions=$(psql "$BACKUP_DATABASE_URL" --no-psqlrc --tuples-only --no-align \
  --quiet --command \
  "SELECT coalesce(string_agg(e.extname || '@' || n.nspname, ','), 'none')
     FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace;")
log "extensions: $extensions"

# ------------------------------------------------------------- 2. the dump
# --no-owner so a restore into a database with different role names does not
# fail on ALTER OWNER. Privileges are kept in the archive: a disaster restore
# wants the grants, and `pg_restore --no-privileges` can still drop them.
# --schema=public excludes the 39 GB blast_infra schema.
log 'running pg_dump'
pg_dump "$BACKUP_DATABASE_URL" \
  --format=custom \
  --compress=1 \
  --schema=public \
  --no-owner \
  --lock-wait-timeout=20s \
  --file="$archive" \
  || fail 'pg_dump exited non-zero'

[ -f "$archive" ] || fail 'pg_dump produced no file'
size=$(wc -c < "$archive" | tr -d ' ')
log "archive is $size bytes"
[ "$size" -ge "$min_bytes" ] \
  || fail "archive is $size bytes, below the $min_bytes floor"

# ---------------------------------------------------- 3. read the dump back
# Each check runs as its own command and its own result is tested. Nothing is
# chained with && and nothing is counted from a printed assertion.
listing="$workdir/listing.txt"
pg_restore --list "$archive" > "$listing" \
  || fail 'pg_restore --list could not read the archive'

actual_tables=$(grep -c ' TABLE DATA ' "$listing" || true)
case "$actual_tables" in
  ''|*[!0-9]*) actual_tables=0 ;;
esac
log "archive carries data for $actual_tables tables"

if [ "$actual_tables" -ne "$expected_tables" ]; then
  fail "archive has $actual_tables tables of $expected_tables in public: the backup role cannot read every table, so this dump is incomplete"
fi

# A named table the product cannot be rebuilt without. Guards against an
# archive that counts right but holds the wrong schema.
for required in mission_control_profiles social_notifications presale_allowlist_entries; do
  grep -q " TABLE DATA public $required " "$listing" \
    || fail "archive is missing $required"
done

sha=$(sha256sum "$archive" | cut -d' ' -f1)
log "sha256 $sha"

# ------------------------------------------------------------- 4. upload
target="s3://$BACKUP_R2_BUCKET/$key_prefix/$object"
log "uploading to $key_prefix/$object"
# shellcheck disable=SC2086
aws $aws_args s3 cp "$archive" "$target" --only-show-errors \
  || fail 'upload to R2 failed'

# shellcheck disable=SC2086
remote_size=$(aws $aws_args s3api head-object \
  --bucket "$BACKUP_R2_BUCKET" --key "$key_prefix/$object" \
  --query ContentLength --output text) \
  || fail 'uploaded object could not be read back'
[ "$remote_size" = "$size" ] \
  || fail "R2 holds $remote_size bytes but the archive is $size"
log 'upload verified'

# A second copy on the weekly tail, so the 30-day daily rule cannot take the
# last copy of a problem that went unnoticed for a month.
if [ "$dow" = "$weekly_dow" ]; then
  # shellcheck disable=SC2086
  aws $aws_args s3 cp "$target" "s3://$BACKUP_R2_BUCKET/weekly/$object" \
    --only-show-errors || fail 'weekly copy failed'
  log 'weekly copy written'
fi

# --------------------------------------------------------- 5. the manifest
# What a restore needs to know, next to the archive.
manifest="$workdir/latest.json"
printf '{"day":"%s","stamp":"%s","key":"%s","bytes":%s,"sha256":"%s","tables":%s,"extensions":"%s","schema":"public"}\n' \
  "$day" "$stamp" "$key_prefix/$object" "$size" "$sha" "$actual_tables" "$extensions" \
  > "$manifest"
# shellcheck disable=SC2086
aws $aws_args s3 cp "$manifest" "s3://$BACKUP_R2_BUCKET/latest.json" \
  --content-type application/json --only-show-errors \
  || fail 'manifest upload failed'

# ------------------------------------------------- 6. did a night go missing
# Catches a run that never happened: yesterday's prefix should hold an object.
# Epoch arithmetic, so this works on busybox date as well as GNU date.
yesterday_epoch=$(( $(date -u '+%s') - 86400 ))
yesterday=$(date -u -d "@$yesterday_epoch" '+%Y/%m' 2>/dev/null \
  || date -u -r "$yesterday_epoch" '+%Y/%m')
yesterday_day=$(date -u -d "@$yesterday_epoch" '+%Y%m%d' 2>/dev/null \
  || date -u -r "$yesterday_epoch" '+%Y%m%d')
# shellcheck disable=SC2086
found=$(aws $aws_args s3 ls "s3://$BACKUP_R2_BUCKET/daily/$yesterday/blast-public-$yesterday_day" 2>/dev/null | wc -l | tr -d ' ')
if [ "${found:-0}" -eq 0 ]; then
  alert "no backup object for $yesterday_day: a night was missed (today's run succeeded)"
fi

trap - EXIT INT TERM
cleanup
log "backup complete: $key_prefix/$object ($size bytes, $actual_tables tables)"

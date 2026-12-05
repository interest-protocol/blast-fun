#!/bin/sh
# Nightly logical backup of the production `public` schema to Cloudflare R2.
#
# Why this exists: Neon instant restore is the only copy of `public` (social
# accounts, follows, notifications, whys, presale allowlists, mission_control_*).
# That data is written by the app, is not on chain, and is not in the checkpoint
# bucket, so it does not replay from anywhere. `blast_infra` is excluded on
# purpose: every journal payload is already in the checkpoint bucket.
#
# The run counts as a success only after the archive has been read back in full
# with `pg_restore --file=/dev/null`, every table in `public` is present in it,
# the object in R2 matches, and a completion marker is written. A dump nobody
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
for name in BACKUP_DATABASE_URL BACKUP_DATABASE_PASSWORD BACKUP_R2_BUCKET \
            AWS_ENDPOINT_URL_S3 AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY; do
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

# The workspace rule is to keep secrets out of command arguments. The password
# therefore travels in the environment, and BACKUP_DATABASE_URL carries no
# password, so nothing secret ever reaches argv. It also stops libpq echoing
# part of a malformed password back as a host name.
PGPASSWORD="$BACKUP_DATABASE_PASSWORD"
export PGPASSWORD
# A connection URI only, so a libpq keyword string cannot carry `password=`
# past the checks below.
case "$BACKUP_DATABASE_URL" in
  postgres://*|postgresql://*) ;;
  *) fail 'BACKUP_DATABASE_URL must be a postgresql:// URI' ;;
esac
# libpq ends the authority at `@` or `/`, not at `?` or `#`, so cut at `/`
# only. Cutting at `?` would let a password containing `?` through.
authority=${BACKUP_DATABASE_URL#*://}
authority=${authority%%/*}
case "$authority" in
  *@*)
    case "${authority%%@*}" in
      *:*) fail 'BACKUP_DATABASE_URL must carry no password; use BACKUP_DATABASE_PASSWORD' ;;
    esac
    ;;
esac
# `password=` as a query parameter, which libpq prefers over PGPASSWORD.
# Anchored on the separator so `sslpassword=` is not mistaken for it.
case "$BACKUP_DATABASE_URL" in
  *\?password=*|*\&password=*)
    fail 'BACKUP_DATABASE_URL must carry no password parameter; use BACKUP_DATABASE_PASSWORD' ;;
esac

if [ -z "${BACKUP_ALERT_WEBHOOK_URL:-}" ]; then
  log 'warning: BACKUP_ALERT_WEBHOOK_URL is unset; the only failure signal is the exit code'
fi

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

# Views in `public` that read another schema cannot be recreated in a scratch
# database, because `--schema=public` does not carry what they depend on. The
# restore has to skip them, so the manifest records them, computed from the
# live catalog each night rather than written down somewhere that can rot.
cross_schema_views=$(psql "$BACKUP_DATABASE_URL" --no-psqlrc --tuples-only \
  --no-align --quiet --command \
  "WITH RECURSIVE outside AS (
     SELECT DISTINCT v.oid
       FROM pg_depend d
       JOIN pg_rewrite r ON r.oid = d.objid AND d.classid = 'pg_rewrite'::regclass
       JOIN pg_class v ON v.oid = r.ev_class
       JOIN pg_namespace vn ON vn.oid = v.relnamespace
      WHERE vn.nspname = 'public' AND v.relkind IN ('v', 'm')
        AND (
          (d.refclassid = 'pg_class'::regclass AND EXISTS (
             SELECT 1 FROM pg_class s JOIN pg_namespace sn ON sn.oid = s.relnamespace
              WHERE s.oid = d.refobjid AND sn.nspname <> 'public'
                AND sn.nspname NOT LIKE 'pg\\_%' AND sn.nspname <> 'information_schema'))
       OR (d.refclassid = 'pg_proc'::regclass AND EXISTS (
             SELECT 1 FROM pg_proc p JOIN pg_namespace sn ON sn.oid = p.pronamespace
              WHERE p.oid = d.refobjid AND sn.nspname <> 'public'
                AND sn.nspname NOT LIKE 'pg\\_%' AND sn.nspname <> 'information_schema'))
       OR (d.refclassid = 'pg_type'::regclass AND EXISTS (
             SELECT 1 FROM pg_type t JOIN pg_namespace sn ON sn.oid = t.typnamespace
              WHERE t.oid = d.refobjid AND sn.nspname <> 'public'
                AND sn.nspname NOT LIKE 'pg\\_%' AND sn.nspname <> 'information_schema'))
        )
   ), flagged AS (
     SELECT oid FROM outside
      UNION
     SELECT v.oid
       FROM pg_depend d
       JOIN pg_rewrite r ON r.oid = d.objid AND d.classid = 'pg_rewrite'::regclass
       JOIN pg_class v ON v.oid = r.ev_class
       JOIN pg_namespace vn ON vn.oid = v.relnamespace
       JOIN flagged f ON f.oid = d.refobjid AND d.refclassid = 'pg_class'::regclass
      WHERE vn.nspname = 'public' AND v.relkind IN ('v', 'm') AND v.oid <> f.oid
   )
   SELECT coalesce(string_agg(DISTINCT c.relname, ',' ORDER BY c.relname), '')
     FROM flagged JOIN pg_class c ON c.oid = flagged.oid;") \
  || fail 'could not list the views depending on another schema'
log "views depending on another schema: ${cross_schema_views:-none}"

# Every role any public object depends on. pg_shdepend is the only place that
# records all of them at once: owners, table grants, and the column, function
# and schema grants that reading pg_class.relacl alone misses. Production has
# 96 column grants and 22 function ACLs, so that difference is real: the narrow
# query returned 6 roles where this one returns 9. A restore that keeps owners
# and grants dies on the first role that does not exist and rolls everything
# back, so the manifest carries the list and the runbook never guesses.
grant_roles=$(psql "$BACKUP_DATABASE_URL" --no-psqlrc --tuples-only --no-align \
  --quiet --command \
  "SELECT coalesce(string_agg(DISTINCT d.refobjid::regrole::text, ','
                              ORDER BY d.refobjid::regrole::text), '')
     FROM pg_shdepend d
    WHERE d.refclassid = 'pg_authid'::regclass
      AND d.dbid IN (0, (SELECT oid FROM pg_database WHERE datname = current_database()))
      AND (
        (d.classid = 'pg_class'::regclass AND d.objid IN (
           SELECT c.oid FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public'))
     OR (d.classid = 'pg_proc'::regclass AND d.objid IN (
           SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'))
     OR (d.classid = 'pg_type'::regclass AND d.objid IN (
           SELECT t.oid FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
            WHERE n.nspname = 'public'))
     OR (d.classid = 'pg_namespace'::regclass AND d.objid = (
           SELECT oid FROM pg_namespace WHERE nspname = 'public'))
      );") \
  || fail 'could not list the roles the archive refers to'
log "roles the archive refers to: ${grant_roles:-none}"

# ------------------------------------------------------------- 2. the dump
# Owners and grants stay in the archive on purpose: a disaster restore wants
# them, and pg_restore decides at restore time with --no-owner and
# --no-privileges. (pg_dump's own --no-owner does nothing for archive output,
# so it is not passed here.) --schema=public excludes the 39 GB blast_infra
# schema, which replays from the checkpoint bucket.
log 'running pg_dump'
pg_dump "$BACKUP_DATABASE_URL" \
  --format=custom \
  --compress=1 \
  --schema=public \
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

# Anchored on the table-of-contents line shape, so a table that happens to be
# named "TABLE DATA" cannot inflate the count.
actual_tables=$(grep -cE '^[0-9]+; [0-9]+ [0-9]+ TABLE DATA public ' "$listing" || true)
case "$actual_tables" in
  ''|*[!0-9]*) actual_tables=0 ;;
esac
log "archive carries data for $actual_tables tables"

if [ "$actual_tables" -ne "$expected_tables" ]; then
  # The count was read before pg_dump took its own snapshot, so a migration
  # running in between also makes these differ. Read it again to say which it
  # was, rather than blaming the role for a schema change.
  recount=$(psql "$BACKUP_DATABASE_URL" --no-psqlrc --tuples-only --no-align \
    --quiet --command \
    "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r';") || recount='unknown'
  if [ "$recount" != "$expected_tables" ]; then
    fail "public went from $expected_tables tables to $recount while the dump ran, so the archive's $actual_tables do not match: a migration ran during the backup, and tonight's archive is not trustworthy"
  fi
  fail "archive has $actual_tables tables of $expected_tables in public, and the schema did not change during the run, so the backup role cannot read every table and this dump is incomplete"
fi

# A named table the product cannot be rebuilt without. Guards against an
# archive that counts right but holds the wrong schema.
for required in mission_control_profiles social_notifications presale_allowlist_entries; do
  grep -q " TABLE DATA public $required " "$listing" \
    || fail "archive is missing $required"
done

# --list only reads the table of contents. This decompresses every data block
# and discards it, which is the difference between "the index parses" and "the
# bytes are readable".
pg_restore --file=/dev/null "$archive" \
  || fail 'the archive could not be read back in full'
log 'every data block decompressed'

# Bytes alone are a weak signal: mission_control_cards is most of the archive,
# so every social table could be empty and the size floor would still pass.
# Record the row counts of the tables the product cannot be rebuilt without,
# and say so loudly if one of them is empty.
row_counts=''
for required in mission_control_profiles social_notifications presale_allowlist_entries; do
  # Recorded for the operator, not a gate: the archive has already verified, so
  # a transient psql failure here must not throw it away.
  count=$(psql "$BACKUP_DATABASE_URL" --no-psqlrc --tuples-only --no-align \
    --quiet --command "SELECT count(*) FROM public.$required;" 2>/dev/null) \
    || count='unknown'
  case "$count" in
    ''|*[!0-9]*) count='unknown' ;;
    0) alert "$required is empty in tonight's backup" ;;
  esac
  row_counts="${row_counts:+$row_counts,}$required=$count"
done
log "row counts: $row_counts"

sha=$(sha256sum "$archive" | cut -d' ' -f1)
log "sha256 $sha"

# ------------------------------------------------------------- 4. upload
target="s3://$BACKUP_R2_BUCKET/$key_prefix/$object"
log "uploading to $key_prefix/$object"
# shellcheck disable=SC2086
aws $aws_args s3 cp "$archive" "$target" --only-show-errors \
  --metadata "sha256=$sha,tables=$actual_tables" \
  || fail 'upload to R2 failed'

# shellcheck disable=SC2086
remote_size=$(aws $aws_args s3api head-object \
  --bucket "$BACKUP_R2_BUCKET" --key "$key_prefix/$object" \
  --query ContentLength --output text) \
  || fail 'uploaded object could not be read back'
if [ "$remote_size" != "$size" ]; then
  # Do not leave a short object behind to be mistaken for a good backup.
  # shellcheck disable=SC2086
  aws $aws_args s3 rm "$target" --only-show-errors || log 'could not remove the bad object'
  fail "R2 held $remote_size bytes but the archive is $size; the object was removed"
fi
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
printf '{"day":"%s","stamp":"%s","key":"%s","bytes":%s,"sha256":"%s","tables":%s,"extensions":"%s","crossSchemaViews":"%s","rowCounts":"%s","roles":"%s","schema":"public"}\n' \
  "$day" "$stamp" "$key_prefix/$object" "$size" "$sha" "$actual_tables" \
  "$extensions" "$cross_schema_views" "$row_counts" "$grant_roles" \
  > "$manifest"
# shellcheck disable=SC2086
aws $aws_args s3 cp "$manifest" "s3://$BACKUP_R2_BUCKET/latest.json" \
  --content-type application/json --only-show-errors \
  || fail 'manifest upload failed'

# Written last, and only once every other step has passed. A daily object on
# its own proves an upload happened, not that the night finished: a run killed
# after the upload leaves one behind. The marker is what "we have a recovery
# point for that day" means, and it is what the check below looks for.
# shellcheck disable=SC2086
aws $aws_args s3 cp "$manifest" "s3://$BACKUP_R2_BUCKET/completed/$day.json" \
  --content-type application/json --only-show-errors \
  || fail 'completion marker upload failed'

# ------------------------------------------------- 6. did a night go missing
# Catches a run that never happened, or one that died after uploading.
# Epoch arithmetic, so this works on busybox date as well as GNU date.
yesterday_epoch=$(( $(date -u '+%s') - 86400 ))
yesterday_day=$(date -u -d "@$yesterday_epoch" '+%Y-%m-%d' 2>/dev/null \
  || date -u -r "$yesterday_epoch" '+%Y-%m-%d')
# `aws s3 ls` exits 1 when a prefix matches nothing, which is precisely the
# case being detected, so it cannot tell "absent" from "call failed".
# list-objects-v2 exits 0 either way. Look for the key itself rather than
# KeyCount, which not every S3 implementation returns.
marker_key="completed/$yesterday_day.json"
# shellcheck disable=SC2086
if marker=$(aws $aws_args s3api list-objects-v2 \
     --bucket "$BACKUP_R2_BUCKET" --prefix "$marker_key" \
     --output text 2>/dev/null); then
  case "$marker" in
    *"$marker_key"*) log "yesterday's backup completed" ;;
    *) alert "no completed backup for $yesterday_day: a night was missed or a run died part-way (today's run succeeded)" ;;
  esac
else
  # A failed call is not evidence either way, so do not claim a missed night.
  log "could not query yesterday's marker; not treating that as a missed night"
fi

trap - EXIT INT TERM
cleanup
log "backup complete: $key_prefix/$object ($size bytes, $actual_tables tables)"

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
# Validated, not just defaulted. A bare word reads as 0 in POSIX arithmetic,
# which makes the cutoff today and deletes every older backup; a leading zero is
# read as octal; `30d` is an arithmetic syntax error, which under `set -e` aborts
# the run after the marker is already written. So: digits only, no leading zero,
# and never below a week, because no retention this job enforces should be able
# to leave less than a week of history.
daily_days="${BACKUP_DAILY_DAYS:-30}"
weekly_days="${BACKUP_WEEKLY_DAYS:-180}"
for pair in "BACKUP_DAILY_DAYS=$daily_days" "BACKUP_WEEKLY_DAYS=$weekly_days"; do
  pair_name=${pair%%=*}
  pair_value=${pair#*=}
  case "$pair_value" in
    ''|*[!0-9]*) fail "$pair_name must be a whole number of days, not '$pair_value'" ;;
    0*) fail "$pair_name must not have a leading zero: '$pair_value' would read as octal" ;;
  esac
  [ "$pair_value" -ge 7 ] || fail "$pair_name must be at least 7 days, not $pair_value"
  # And an upper bound, because the floor alone does not stop the arithmetic
  # from wrapping. `days * 86400` is signed 64-bit here, so a value in the
  # hundreds of trillions overflows to a small number and the cutoff lands a
  # few hours ago instead of a month -- a retention setting that reads as
  # "keep for ever" would then delete almost everything, up to the cap.
  # 36500 days is a century: anything above it is a typo, and it keeps the
  # product twelve orders of magnitude clear of the overflow.
  [ "$pair_value" -le 36500 ] \
    || fail "$pair_name must be at most 36500 days (a century), not $pair_value"
done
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
  "SELECT to_json(coalesce(string_agg(e.extname || '@' || n.nspname, ','), 'none'))
     FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace;") \
  || fail 'could not list the extensions'
log "extensions: $extensions"

# Views in `public` that read another schema cannot be recreated in a scratch
# database, because `--schema=public` does not carry what they depend on. The
# restore has to skip them, so the manifest records them, computed from the
# live catalog each night rather than written down somewhere that can rot.
read_cross_schema_views() {
  psql "$BACKUP_DATABASE_URL" --no-psqlrc --tuples-only \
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
   SELECT DISTINCT c.relname
     FROM flagged JOIN pg_class c ON c.oid = flagged.oid
    ORDER BY c.relname;"
}
views_before=$(read_cross_schema_views) \
  || fail 'could not list the views depending on another schema'

# Every role the archive refers to. A restore that keeps owners and grants dies
# on the first role that does not exist and rolls everything back, so the
# manifest carries the list and the runbook never guesses.
#
# This list has been wrong three times, each time because one catalog was
# treated as the whole answer. Measured on production:
#   * pg_class.relowner and relacl alone .............. 6 roles
#   * + pg_shdepend, which also records the 96 column
#     grants and 22 function ACLs those two miss ...... 9 roles
#   * + the GRANTEES of ALTER DEFAULT PRIVILEGES, who
#     need own and be granted nothing else ........... 10 roles (neon_superuser)
#   * + the OWNER of each such entry, which pg_shdepend
#     does not record at all, because on Neon it is the
#     pinned bootstrap role ........................... 11 roles (cloud_admin)
# The last one is why the UNION below reads pg_default_acl.defaclrole directly:
# pg_dump writes `ALTER DEFAULT PRIVILEGES FOR ROLE cloud_admin`, naming a role
# no dependency row mentions. Scoped to `public` only, because a
# `--schema=public` archive does not carry the globals.
read_grant_roles() {
  psql "$BACKUP_DATABASE_URL" --no-psqlrc --tuples-only --no-align \
  --quiet --command \
  "WITH referenced AS (
     SELECT DISTINCT d.refobjid::regrole::text AS role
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
       OR (d.classid = 'pg_default_acl'::regclass AND d.objid IN (
             SELECT a.oid FROM pg_default_acl a
               JOIN pg_namespace n ON n.oid = a.defaclnamespace
              WHERE n.nspname = 'public'))
        )
      UNION
     SELECT DISTINCT a.defaclrole::regrole::text
       FROM pg_default_acl a JOIN pg_namespace n ON n.oid = a.defaclnamespace
      WHERE n.nspname = 'public'
   )
   SELECT role FROM referenced ORDER BY role;"
}
roles_before=$(read_grant_roles) \
  || fail 'could not list the roles the archive refers to'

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

# ------------------------------------- 2b. the same two lists, read again
# The catalog readings above happened before pg_dump took its snapshot, and
# pg_dump's snapshot is its own. A migration landing in that gap can add a
# grant to a role, or create a view onto another schema, that the archive then
# contains and a single reading never saw. The table count does not change, so
# nothing else would notice, and the restore dies on a role that does not exist
# -- rolling the whole thing back, which is the one failure this manifest is
# supposed to prevent.
#
# So both lists are read a second time, after the dump, and the manifest
# carries the union of the two readings. A grant added during the dump is in
# the second reading; one removed during the dump is still in the first. Listing
# a role or view that no longer exists costs nothing: the runbook creates roles
# it may not need, and a view name that is not in the archive matches nothing.
#
# What this still does not cover: a role granted and then dropped entirely
# inside the dump window. Neither reading can see it, and no list can name a
# role that no longer exists anywhere. That needs the dump and the catalog
# queries to share one snapshot, which means holding an exported snapshot open
# across pg_dump; not worth the machinery for a migration that both grants and
# drops a role inside one dump.
roles_after=$(read_grant_roles) \
  || fail 'could not re-read the roles after the dump'
views_after=$(read_cross_schema_views) \
  || fail 'could not re-read the cross-schema views after the dump'

# Dedup, sort and JSON-encode in one place, in SQL. The encoding has to happen
# after the union, and doing it here rather than in the shell is why a role
# named "Odd Role" cannot break the manifest: psql quotes the identifier,
# to_json quotes it again for JSON, and neither step is hand-rolled.
merge_json() {
  # The query goes through a file, not --command. psql only interpolates
  # :'raw' when it lexes the SQL itself, which it does for a file and does not
  # for --command -- that lands as a syntax error on the colon. A file also
  # keeps the exit status honest, where a pipe into psql would report the
  # printf's.
  printf '%s\n' \
    "SELECT to_json(coalesce(string_agg(DISTINCT item, ',' ORDER BY item), ''))
       FROM unnest(string_to_array(:'raw', chr(10))) AS t(item)
      WHERE item <> '';" > "$workdir/merge.sql"
  psql "$BACKUP_DATABASE_URL" --no-psqlrc --tuples-only --no-align --quiet \
    --set=raw="$1" --file="$workdir/merge.sql"
}
grant_roles=$(merge_json "$roles_before
$roles_after") || fail 'could not merge the two role readings'
cross_schema_views=$(merge_json "$views_before
$views_after") || fail 'could not merge the two view readings'
log "roles the archive refers to: $grant_roles"
log "views depending on another schema: $cross_schema_views"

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
#
# These are read after pg_dump has finished, so they are live counts taken
# shortly afterwards, not counts of what is in the archive. On an unchanged
# database they match; under writes they will not. The manifest name says which
# of the two it is, and the runbook compares orders of magnitude, not equality.
live_row_counts=''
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
  live_row_counts="${live_row_counts:+$live_row_counts,}$required=$count"
done
log "live row counts just after the dump: $live_row_counts"

sha=$(sha256sum "$archive" | cut -d' ' -f1)
# A pipeline reports the exit status of its last command, so a failed sha256sum
# would hand `cut` nothing and leave an empty digest behind with no error. The
# runbook now treats this digest as the thing to check an archive against before
# restoring over production, so an empty or short one must stop the run.
case "$sha" in
  *[!0-9a-f]*) fail 'the archive digest is not hexadecimal' ;;
esac
[ "${#sha}" -eq 64 ] || fail "the archive digest is ${#sha} characters, not 64"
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
#
# --copy-props none because R2 does not implement GetObjectTagging, and a plain
# server-side `s3 cp` asks for the source object's tags before copying it. The
# first Sunday run proved it: the daily copy landed, the weekly copy failed with
# `NotImplemented`, and the run aborted before writing its marker. The flag is
# the AWS CLI's own way to say "copy the bytes, not the properties", which is
# all this needs -- the upload sets no tags and no metadata of its own.
if [ "$dow" = "$weekly_dow" ]; then
  # shellcheck disable=SC2086
  aws $aws_args s3 cp "$target" "s3://$BACKUP_R2_BUCKET/weekly/$object" \
    --copy-props none --only-show-errors || fail 'weekly copy failed'
  log 'weekly copy written'
fi

# --------------------------------------------------------- 5. the manifest
# What a restore needs to know, next to the archive.
#
# `extensions`, `crossSchemaViews` and `roles` come back from psql already
# encoded as JSON strings, quotes included, so they go in with %s: regrole
# renders a name that needs quoting as "odd name", and that would otherwise
# break the file. Every other field is built here from dates, digits and a hex
# digest, so those are quoted with "%s".
manifest="$workdir/manifest.json"
printf '{"day":"%s","stamp":"%s","key":"%s","bytes":%s,"sha256":"%s","tables":%s,"extensions":%s,"crossSchemaViews":%s,"liveRowCountsAfterDump":"%s","roles":%s,"schema":"public"}\n' \
  "$day" "$stamp" "$key_prefix/$object" "$size" "$sha" "$actual_tables" \
  "$extensions" "$cross_schema_views" "$live_row_counts" "$grant_roles" \
  > "$manifest"

# The completion marker, written once every other step has passed, and before
# the pointer below. A daily object on its own proves an upload happened, not
# that the night finished: a run killed after the upload leaves one behind. The
# marker is what "we have a recovery point for that day" means. It names the
# archive it acknowledges in its own `key` and `sha256`, so a same-day rerun
# cannot leave a marker that vouches for a different archive, and it is what a
# restore and the check below read.
# shellcheck disable=SC2086
aws $aws_args s3 cp "$manifest" "s3://$BACKUP_R2_BUCKET/completed/$day.json" \
  --content-type application/json --only-show-errors \
  || fail 'completion marker upload failed'

# A convenience pointer for an operator who does not know which day to ask for.
# Written after the marker on purpose: if this upload dies the worst case is a
# pointer one day stale, never a pointer at an archive that never verified.
# The marker is the authority; this is the shortcut.
# shellcheck disable=SC2086
aws $aws_args s3 cp "$manifest" "s3://$BACKUP_R2_BUCKET/latest.json" \
  --content-type application/json --only-show-errors \
  || fail 'manifest upload failed'

# ------------------------------------------------------------ 6. retention
# R2 lifecycle rules would be the natural home for this. Creating them needs an
# account-level Cloudflare token, which this job does not hold and should not;
# the bucket-scoped token it does hold is refused for
# PutBucketLifecycleConfiguration, which is right for a token scoped to object
# read and write. So the job applies its own retention.
#
# This is the one step that destroys data, so it is fenced:
#  - it runs only here, after tonight's archive verified and its marker landed,
#    so a known-good copy always exists and is never itself a candidate;
#  - the age comes from the timestamp in the object's own name, and a name that
#    does not parse is left alone rather than guessed at;
#  - only `daily/` and `weekly/` are ever listed, so `completed/` and
#    `latest.json` cannot be reached;
#  - nothing here fails the run. The backup is already safe; a skipped prune
#    costs storage, and failing the run over it would turn a good night into a
#    false alarm.
# A normal night deletes one object. Anything near this many means the date
# arithmetic is wrong or dozens of nights were missed, and either way a human
# should look before the bucket empties. Bounds the damage any future bug here
# can do in one run.
prune_cap="${BACKUP_PRUNE_CAP:-40}"
case "$prune_cap" in
  ''|*[!0-9]*) fail "BACKUP_PRUNE_CAP must be a whole number, not '$prune_cap'" ;;
esac
case "$prune_cap" in
  0?*) fail "BACKUP_PRUNE_CAP must not have a leading zero: '$prune_cap' would read as octal" ;;
esac
[ "$prune_cap" -ge 1 ] || fail "BACKUP_PRUNE_CAP must be at least 1, not $prune_cap"

# One budget for the whole run, shared by both prefixes. Per-prefix counters
# would let a two-prefix run delete twice the stated cap, which makes the cap a
# number that does not mean what it says.
pruned_total=0

prune() {
  prefix="$1"
  keep_days="$2"
  # `keep_days` is validated at the top of the script: digits, no leading zero,
  # at least 7. Without that this arithmetic is where a bare word becomes 0 and
  # the cutoff becomes today.
  cutoff_epoch=$(( $(date -u '+%s') - keep_days * 86400 ))
  if ! cutoff=$(date -u -d "@$cutoff_epoch" '+%Y%m%d' 2>/dev/null \
       || date -u -r "$cutoff_epoch" '+%Y%m%d'); then
    log "could not work out the $prefix cutoff date; pruning nothing there"
    return 0
  fi
  case "$cutoff" in
    ''|*[!0-9]*) log "the $prefix cutoff date came back as '$cutoff'; pruning nothing there"; return 0 ;;
  esac

  prune_listing="$workdir/prune-list.txt"
  # shellcheck disable=SC2086
  if ! aws $aws_args s3api list-objects-v2 --bucket "$BACKUP_R2_BUCKET" \
       --prefix "$prefix" --query 'Contents[].Key' --output text \
       > "$prune_listing" 2>/dev/null; then
    log "could not list $prefix; pruning nothing there"
    return 0
  fi

  prune_kept=0
  # Keys are generated by this script, so they hold no whitespace and splitting
  # the tab-separated list on IFS is safe. Globbing is off for the loop, so a
  # key holding `*` or `?` cannot expand against the filesystem.
  set -f
  # shellcheck disable=SC2013
  for key in $(tr '\t' '\n' < "$prune_listing"); do
    # Only this job's own archives, matched against the two key shapes this
    # script actually writes and nothing else:
    #   daily/YYYY/MM/blast-public-YYYYMMDDTHHMMSSZ.dump
    #   weekly/blast-public-YYYYMMDDTHHMMSSZ.dump
    # A substring test is not enough. `daily/2020/01/manual-blast-public-
    # 20200101T000000Z.dump` contains `blast-public-` and ends in `.dump`, and
    # a hand-uploaded copy under `daily/manual/` does too; both would have been
    # deleted by a pattern that only looks for the name somewhere in the key.
    # The comment two lines up says hand-uploaded copies are not ours to
    # delete, so the pattern has to be the thing that enforces it. Spelling the
    # timestamp out in digits also means the date below can no longer be
    # anything but eight digits.
    case "$key" in
      daily/[0-9][0-9][0-9][0-9]/[0-9][0-9]/blast-public-[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]T[0-9][0-9][0-9][0-9][0-9][0-9]Z.dump) ;;
      weekly/blast-public-[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]T[0-9][0-9][0-9][0-9][0-9][0-9]Z.dump) ;;
      *) prune_kept=$(( prune_kept + 1 )); continue ;;
    esac
    key_stamp=${key##*blast-public-}
    key_stamp=${key_stamp%%T*}
    case "$key_stamp" in
      ''|*[!0-9]*) log "leaving $key alone: no date in its name"; prune_kept=$(( prune_kept + 1 )); continue ;;
    esac
    if [ "${#key_stamp}" -ne 8 ]; then
      log "leaving $key alone: '$key_stamp' is not a YYYYMMDD date"
      prune_kept=$(( prune_kept + 1 ))
      continue
    fi
    # Unreachable while keep_days is at least 7, because tonight's stamp is
    # today's. Kept as the last line of defence if that ever changes.
    [ "$key" != "$key_prefix/$object" ] || continue
    if [ "$key_stamp" -lt "$cutoff" ]; then
      if [ "$pruned_total" -ge "$prune_cap" ]; then
        alert "stopped pruning $prefix after $prune_cap deletions in this run; something is wrong or many nights were missed"
        break
      fi
      # shellcheck disable=SC2086
      if aws $aws_args s3 rm "s3://$BACKUP_R2_BUCKET/$key" --only-show-errors; then
        pruned_total=$(( pruned_total + 1 ))
      else
        log "could not remove $key"
      fi
    else
      prune_kept=$(( prune_kept + 1 ))
    fi
  done
  set +f
  log "$prefix: kept $prune_kept, $pruned_total removed so far this run (cutoff $cutoff, $keep_days days)"
}

prune 'daily/' "$daily_days"
prune 'weekly/' "$weekly_days"

# ------------------------------------------------- 7. did a night go missing
# Catches a run that never happened, or one that died after uploading.
# Epoch arithmetic, so this works on busybox date as well as GNU date.
yesterday_epoch=$(( $(date -u '+%s') - 86400 ))
yesterday_day=$(date -u -d "@$yesterday_epoch" '+%Y-%m-%d' 2>/dev/null \
  || date -u -r "$yesterday_epoch" '+%Y-%m-%d')
# This check has now been wrong twice, both times by asking a question whose
# answer could not be no.
#
# First: `aws s3 ls` exits 1 when a prefix matches nothing, which is precisely
# the case being detected, so it could not tell "absent" from "call failed".
#
# Then: `list-objects-v2 --output text` with no --query prints the request's own
# Prefix back as part of the row, so searching that output for the key always
# found it. The first real run against an empty bucket reported "yesterday's
# backup completed" on a bucket that held nothing at all. `--query
# 'Contents[].Key'` prints keys and nothing else -- the literal `None` when
# there are none -- so the comparison is against data rather than against the
# question. Exact equality, because the prefix here is a whole key.
marker_key="completed/$yesterday_day.json"
# shellcheck disable=SC2086
if marker=$(aws $aws_args s3api list-objects-v2 \
     --bucket "$BACKUP_R2_BUCKET" --prefix "$marker_key" \
     --query 'Contents[].Key' --output text 2>/dev/null); then
  if [ "$marker" = "$marker_key" ]; then
    log "yesterday's backup completed"
  else
    alert "no completed backup for $yesterday_day: a night was missed or a run died part-way (today's run succeeded)"
  fi
else
  # A failed call is not evidence either way, so do not claim a missed night.
  log "could not query yesterday's marker; not treating that as a missed night"
fi

trap - EXIT INT TERM
cleanup
# The digest goes in the closing line as well as the manifest. The manifest
# and the archive are both writable by this job's R2 credential, so on its own
# a matching digest only proves they agree. The run log is the one record that
# credential cannot reach, which is why a production restore compares against
# it. Its reach is the log's retention, so this is a witness for a recent
# archive, not for an old one; see the README on what closing that gap costs.
log "backup complete: $key_prefix/$object ($size bytes, $actual_tables tables, sha256 $sha)"

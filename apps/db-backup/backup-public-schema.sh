#!/bin/sh
# Nightly logical backup of the production `public` schema to Cloudflare R2.
#
# Why this exists: without it, Render's own recovery is the only copy of `public`
# (social accounts, follows, notifications, whys, presale allowlists,
# mission_control_*). That data is written by the app and is not on chain, so it
# does not replay from anywhere. `blast_infra` is excluded on purpose: it replays
# from the chain. A full replay reads checkpoints from Mysten's archive through
# blast-infra's `RPC_API_URL`; the checkpoint bucket in R2 holds only payloads of
# rows already in its journal.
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
alert() (
  log "ALERT: $1"
  [ -n "${BACKUP_ALERT_WEBHOOK_URL:-}" ] || return 0
  payload='{"text":"{{message:json}}"}'
  title='' impact='' action='' color=0
  case "$BACKUP_ALERT_WEBHOOK_URL" in
    https://discord.com/api/*|https://discordapp.com/api/*|https://canary.discord.com/api/*|https://ptb.discord.com/api/*|https://canary.discordapp.com/api/*|https://ptb.discordapp.com/api/*)
      # Fragments stay on the client and are never part of a webhook request.
      BACKUP_ALERT_WEBHOOK_URL=${BACKUP_ALERT_WEBHOOK_URL%%\#*}
      base=${BACKUP_ALERT_WEBHOOK_URL%%\?*}
      query=${BACKUP_ALERT_WEBHOOK_URL#"$base"}
      base=${base%/}
      # A successful unconfirmed POST can still be discarded by Discord.
      rest=${query#\?}
      query='?wait=true'
      while [ -n "$rest" ]; do
        part=${rest%%&*}
        case "$part" in ''|wait|wait=*) ;; *) query="$query&$part" ;; esac
        case "$rest" in *'&'*) rest=${rest#*&} ;; *) break ;; esac
      done
      BACKUP_ALERT_WEBHOOK_URL=${base%/slack}$query
      export BACKUP_ALERT_WEBHOOK_URL
      color=15844367
      case "$1" in
        FAILED:*) title='Nightly backup failed'
          impact='This run could not confirm a new recovery copy.'
          action='Check the last verified backup and the failed job in Render. Rerun after fixing the reported cause.'
          color=15158332 ;;
        'no completed backup for '*) title='A nightly backup was missed'
          impact='The current backup succeeded. A previous night has no completion record.'
          action='Check the missing date in the backup job history and verify the available recovery copies.' ;;
        *) title='A backup table needs attention'
          impact='A table expected to hold records was empty in this backup.'
          action='Compare the table with the source and verify the most recent good copy.' ;;
      esac
      payload='{"allowed_mentions":{"parse":[]},"embeds":[{"title":"{{title:json}}","description":"{{impact:json}}","color":{{color}},"fields":[{"name":"Next step","value":"{{action:json}}"},{"name":"Technical reference","value":"{{message:json}}"}],"footer":{"text":"Blast · Nightly backup"}}]}'
      ;;
  esac
  # The webhook credential is imported from the environment, never from argv.
  curl --silent --show-error --max-time 20 --fail-with-body \
    --variable '%BACKUP_ALERT_WEBHOOK_URL' --expand-url '{{BACKUP_ALERT_WEBHOOK_URL}}' \
    --variable "message=blast public-schema backup: $1" --variable "title=$title" \
    --variable "impact=$impact" --variable "action=$action" --variable "color=$color" \
    --header 'Content-Type: application/json' --expand-data "$payload" >/dev/null 2>&1 \
    || log 'alert webhook failed'
)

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

# Production has one scheduler, including manual runs from its Runs page.
if [ "$BACKUP_R2_BUCKET" = blast-public-backups-use ]; then
  [ "${RENDER_SERVICE_TYPE:-}/${RENDER_SERVICE_NAME:-}" = cron/blast-public-backup ] \
    || fail 'use Trigger Run on the blast-public-backup cron for the production bucket'
fi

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
run_id=$(cat /proc/sys/kernel/random/uuid)
workdir=$(mktemp -d)
archive="$workdir/archive.dump"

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
# treated as the whole answer. The production counts when each was found:
#   * pg_class.relowner and relacl alone .............. 6 roles
#   * + pg_shdepend, which also records the 96 column
#     grants and 22 function ACLs those two miss ...... 9 roles
#   * + the GRANTEES of ALTER DEFAULT PRIVILEGES, who
#     need own and be granted nothing else ........... 10 roles
#   * + the OWNER of each such entry, which pg_shdepend
#     does not record at all when it is the pinned
#     bootstrap role .................................. 11 roles
# The last one is why the UNION below reads pg_default_acl.defaclrole directly:
# pg_dump writes `ALTER DEFAULT PRIVILEGES FOR ROLE <owner>`, naming a role no
# dependency row mentions. Scoped to `public` only, because a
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
# schema, which replays from Mysten's checkpoint archive.
# The newest chain checkpoint visible here is a lower bound on how current
# the source was immediately before pg_dump opened its own snapshot.
source_checkpoint=$(psql "$BACKUP_DATABASE_URL" --no-psqlrc --tuples-only --no-align --quiet --command "
  SELECT json_build_object('sequence', checkpoint, 'timestampMs', timestamp_ms)
  FROM (SELECT checkpoint, timestamp_ms FROM chain_read_v1.checkpoint_headers
        ORDER BY checkpoint DESC LIMIT 1) latest
  WHERE to_timestamp(timestamp_ms / 1000.0) BETWEEN clock_timestamp() - interval '5 minutes'
                                               AND clock_timestamp()") \
  || fail 'could not check source checkpoint freshness'
[ -n "$source_checkpoint" ] || fail 'source has no checkpoint from the last five minutes'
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
  # ON_ERROR_STOP because --file does not imply it: psql would report a failed
  # or cancelled query as success with no output, the assignment would take the
  # empty string, and the manifest would carry `"roles":` with nothing after it
  # while the run went on to publish its completion marker. --command returned
  # non-zero on its own, so this guard arrived with the switch to a file.
  psql "$BACKUP_DATABASE_URL" --no-psqlrc --tuples-only --no-align --quiet \
    --set=ON_ERROR_STOP=1 --set=raw="$1" --file="$workdir/merge.sql"
}
grant_roles=$(merge_json "$roles_before
$roles_after") || fail 'could not merge the two role readings'
cross_schema_views=$(merge_json "$views_before
$views_after") || fail 'could not merge the two view readings'
# Both are interpolated into the manifest already JSON-quoted, so an empty value
# would write `"roles":` with nothing after it: invalid JSON in a marker that
# still reports success. The aggregate above always returns exactly one row, so
# this cannot fire today; it is here so that it fires rather than ships silently
# if that query is ever changed.
for merged in "roles=$grant_roles" "crossSchemaViews=$cross_schema_views"; do
  case "${merged#*=}" in
    '"'*'"') ;;
    *) fail "the merged ${merged%%=*} list is not a JSON string" ;;
  esac
done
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
object="blast-public-$stamp-$run_id-$sha.dump"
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
printf '{"day":"%s","stamp":"%s","key":"%s","bytes":%s,"sha256":"%s","tables":%s,"extensions":%s,"crossSchemaViews":%s,"liveRowCountsAfterDump":"%s","roles":%s,"sourceCheckpointBeforeDump":%s,"schema":"public"}\n' \
  "$day" "$stamp" "$key_prefix/$object" "$size" "$sha" "$actual_tables" \
  "$extensions" "$cross_schema_views" "$live_row_counts" "$grant_roles" "$source_checkpoint" \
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

# ----------------------------------------------- 6. retention is not ours
# This job never deletes anything. Retention belongs to the bucket's own
# lifecycle rules, which Jose created by hand on 2026-12-04: 30 days for
# `daily/`, 180 for `weekly/`.
#
# There was a prune here. It was written on the belief that no lifecycle rules
# existed, and that belief came from an AccessDenied on
# GetBucketLifecycleConfiguration -- which a token scoped to object read and
# write returns whether or not rules exist. A refusal is not an absence. Three
# review rounds then found three ways for that code to delete the wrong thing,
# the last one introduced by the fix for the one before it, so it is gone.
#
# If the lifecycle rules were ever removed, nothing breaks and nothing is lost:
# the bucket grows by about 358 MB a night, so an unpruned year is roughly
# 130 GB, about $2 a month on R2. That is the whole downside, and it is visible
# in the bill long before it matters. Deleting backups is the only thing this
# job could do that destroys data, so it does not do it.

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

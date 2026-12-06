# Nightly `public` schema backup

The `public` schema is the only data in production that nothing can replay.
Social accounts, follows, notifications, whys, presale allowlists and every
`mission_control_*` table are written by the app, are not on chain, and are not
in the checkpoint bucket. Before this job existed, Neon instant restore held the
only copy, which is why history retention could not be shortened.

`blast_infra` is deliberately **not** backed up here. The indexer uploads every
checkpoint journal payload to the R2 checkpoint bucket inside the transaction
that inserts the row, so those 39 GB replay from R2.

| | |
| --- | --- |
| What | `pg_dump --format=custom --schema=public` of the production database |
| Where | `s3://blast-public-backups-use/daily/YYYY/MM/blast-public-<stamp>.dump` |
| When | Render cron `blast-public-backup`, nightly at 06:40 UTC |
| Cost | about $1/month: Render bills cron jobs by the second, and a run of a few minutes falls under the $1 minimum per cron service |
| Size | about 342 MiB compressed (358,525,519 bytes on 2026-12-06), measured, from 827 MB of live tables |
| Kept | by the bucket's lifecycle rules: `daily/` 30 days, `weekly/` 180. This job never deletes a backup |
| Marker | `s3://blast-public-backups-use/completed/YYYY-MM-DD.json`, written once every check has passed and before the pointer below. A daily object alone only proves an upload happened; this is what "there is a recovery point for that day" means. Markers are never expired by any rule, so one older than the lifecycle window names an archive that is gone — see [Restore](#restore) |
| Manifest | `s3://blast-public-backups-use/latest.json` — key, bytes, sha256, table count, extensions, cross-schema views and live row counts. A shortcut, written **after** the marker; the marker for a given day is the authority, and it carries the same fields |

## What a run checks before it reports success

A dump nobody checks is not a backup. Checks 1 to 5 run before anything is
uploaded, and a failure there uploads nothing. Check 6 runs after the upload,
and removes the bad object before failing.

1. Every required variable is set.
2. The archive exists and is at least `BACKUP_MIN_BYTES` (200 MiB by default).
3. `pg_restore --list` can read the archive, and `pg_restore --file=/dev/null`
   decompresses every data block in it. The first proves the index parses; the
   second proves the bytes are readable.
4. The archive holds data for **every** table in `public`, compared against a
   count read from the database in the same run. If the backup role loses read
   access to a table a migration adds later, `pg_dump` fails outright and this
   count is the second line of defence.
5. `mission_control_profiles`, `social_notifications` and
   `presale_allowlist_entries` are each present by name, and their row counts
   go into the manifest as `liveRowCountsAfterDump` — read just after the dump
   finishes, so they are live counts from a moment later, not a count of what
   is in the archive. Bytes alone are a weak signal, because
   `mission_control_cards` is most of the archive: every social table could be
   empty and the size floor would still pass. An empty one raises an alert.
6. The object read back from R2 has the same byte count as the local archive.

It then alerts, without failing, if yesterday's **completion marker** is
missing, which catches both a night that never ran and a run that died after
uploading. A failed listing is not treated as a missing night, because it is not
evidence either way.

A mismatch between the archive's table count and the schema's is re-checked
against the database before it is blamed on the backup role: a migration running
during the dump produces the same mismatch, and the two get different messages.

### The gap this does not close

A cron that never fires at all raises nothing until the next run that does. The
follow-up is one check in blast-infra's watchdog Worker: read
`latest.json` and alert when `day` is more than 48 hours old.

## Provisioning

**Everything below except the cron service already exists, as of 2026-12-06.**
Checked, not assumed — each line says how it was checked, so a future reader can
repeat it rather than trust this paragraph.

| What | State |
| --- | --- |
| The bucket `blast-public-backups-use` | Exists, and holds real archives: four `daily/` dumps of about 342 MiB each from the manual runs of 2026-12-05 and 2026-12-06, two `weekly/` copies, two completion markers and `latest.json`. Only the two archives a marker names are recovery points — `completed/2026-12-05.json` names the 23:02:19 dump (10 roles, before the `defaclrole` fix) and `completed/2026-12-06.json` names the 01:13:17 one (11 roles), with `latest.json` agreeing. The other two dailies are debris from this work: the 00:06:19 one is the run that failed on the weekly copy, and nothing claims either is a recovery point. They expire under the bucket's 30-day rule; leaving them is deliberate, since the unmarked one is the clearest evidence that a failed run leaves nothing that looks like a backup. Token scope is what `s3api list-objects-v2` proves: it answers for this bucket and is refused for one the token does not cover |
| An R2 token scoped to that one bucket | Exists, in `~/.config/blast-mission-control/blast-backup.env` as `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`. It can list and write that bucket and nothing else |
| The `blast_backup` role | Exists on the Neon `production` branch, holds `pg_read_all_data`, reads **161 of 161** tables in `public`, and has `statement_timeout = 1h`. Its password is in the same file as `BACKUP_DATABASE_PASSWORD`. Verified on both the primary and the replica's direct endpoint |
| Retention | The bucket's own lifecycle rules, which Jose created by hand on 2026-12-04: `daily/` 30 days, `weekly/` 180. This job never deletes a backup — see below |
| The Render cron service | **Not created.** This is the one piece left |

Two notes on what is deliberately not here.

**This job never deletes a backup.** Retention is the bucket's: Jose created
two lifecycle rules by hand in the Cloudflare dashboard on 2026-12-04, `daily/`
at 30 days and `weekly/` at 180.

There was a prune in this job, and the story of it is worth keeping, because the
mistake was not in the code. It was written on the belief that no lifecycle
rules existed, and that belief came from an `AccessDenied` on
`GetBucketLifecycleConfiguration` — which the bucket-scoped token returns
whether or not rules exist. **A refusal is not an absence.** Three review rounds
then found three separate ways for that code to delete the wrong object, and the
third was introduced by the fix for the second. Code whose only job is deleting
backups, producing a new data-loss path on each pass, is not code to keep
hardening when something else already owns the problem.

What it costs to have no prune at all, if those rules were ever removed: about
358 MB a night, so an unpruned year is roughly 130 GB, about $2 a month on R2.
That is the entire downside, and it shows up in the bill long before it matters.
A backup that cannot delete anything beats one that might.

This job still cannot read or set those rules, and does not need to. Doing so
needs an account-level token, and the one in
`~/.config/blast-mission-control/cloudflare.env` is expired: Cloudflare's own
`/user/tokens/verify` answers 401. It wants rotating for its own sake, not for
this. To confirm the rules are in force, read them in the dashboard, or check
that objects older than the windows are absent from the bucket.

**The role is `pg_read_all_data`, and no role that already existed could do this
job**: `blast_reader` reads 20 of the 161 tables and `blast_app` 111, because the
worker, vault and presale tables belong to other roles. See
[the backup role](#the-backup-role) for why this is not per-table grants. For the
record, it was created as:

```sql
CREATE ROLE blast_backup WITH LOGIN PASSWORD '<generated>'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
GRANT pg_read_all_data TO blast_backup;
ALTER ROLE blast_backup SET statement_timeout = '3600s';
```

### The one thing left: the Render cron service

`blast-public-backup` is declared in
[`render.yaml`](../../render.yaml): docker, Virginia, `1c-2g`, `40 6 * * *`,
Dockerfile `./apps/db-backup/Dockerfile`, auto-deploy off. It costs about
$1/month — Render bills cron jobs by the second, and a run of a few minutes
falls under their $1 per-cron minimum.

Create the cron in the Render dashboard under **New → Cron Job**, or use
`render services create --type cron_job`. Use the repository, branch, Dockerfile
and schedule declared in the blueprint. For automated provisioning, send the
eight environment variables in the Render API request body. Keep secret values
out of CLI arguments and shell history.

Set all eight environment variables on the service:

| Variable | Value |
| --- | --- |
| `BACKUP_DATABASE_URL` | the read replica's **direct** endpoint: the `DATABASE_REPLICA_URL` host from `production.env` with `-pooler` removed, user `blast_backup`, database `neondb`, **and no password in the string** |
| `BACKUP_DATABASE_PASSWORD` | `BACKUP_DATABASE_PASSWORD` in `~/.config/blast-mission-control/blast-backup.env` |
| `BACKUP_R2_BUCKET` | `blast-public-backups-use` |
| `AWS_ENDPOINT_URL_S3` | the R2 S3 endpoint, the same value the indexer uses |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | the two of the same name in `~/.config/blast-mission-control/blast-backup.env` |
| `BACKUP_ALERT_WEBHOOK_URL` | the existing Blast operations webhook. The job sends a Slack-style `text` payload. For Discord, use its [Slack-compatible endpoint](https://docs.discord.com/developers/resources/webhook#execute-slackcompatible-webhook) (append `/slack` to the webhook path) |
| `BACKUP_MIN_BYTES` | `209715200` (200 MiB), the script’s default floor for a 342 MiB archive |

### Proving it worked

Trigger the job by hand in Render once, and check all five. The first run has
already been done by hand from a workstation, against production, so these are
here for the first run **on Render**:

1. Its log ends with `backup complete:` and a byte count of roughly 342 MiB. Any
   other ending is a failure; the run alerts and exits non-zero.
2. The manifest exists and its numbers look right:

```bash
aws --endpoint-url "$AWS_ENDPOINT_URL_S3" s3 cp s3://blast-public-backups-use/latest.json -
```

`tables` should be 161, `liveRowCountsAfterDump` should show non-zero counts,
`crossSchemaViews` should say `social_feed_entries`, and `roles` should list
eleven roles, `cloud_admin` among them. Measured against production on
2026-12-06: eleven. The archive taken on the evening of 2026-12-05 carried ten,
because it predates the `defaclrole` half of the query; it still restores, but
only if you already know the eleventh name, which is the opposite of what this
manifest is for. Count them rather than trusting this number — the count has
moved three times.

**Sundays are a different code path.** The weekly copy only runs one day in
seven, and the first time it ran it failed: a server-side `s3 cp` asks for the
source object's tags, and R2 does not implement object tagging, so the run died
after the daily copy had landed and wrote no completion marker. Fixed with
`--copy-props none` and pinned by a test, but it is the reason the first Render
run to watch closely is a Sunday one, not a weekday one.

3. The log says either `yesterday's backup completed` or raises the
   missed-night alert. If it says it could not query the marker, the R2 token
   cannot list the bucket, so fix that before trusting the schedule.
4. The completion marker for today exists:

```bash
aws --endpoint-url "$AWS_ENDPOINT_URL_S3" s3 ls s3://blast-public-backups-use/completed/
```

5. Then do the restore drill in [Restore](#restore) once, against a scratch
   database. Until that has been done, this is an untested backup.

## If `public` were lost tomorrow

Plain version, for someone who has not read any of the above.

The data lives in one file in R2, about 342 MiB, written nightly. Getting it
back is a handful of commands and no cleverness: read the day's marker under
`completed/` to learn which file to fetch, download it, build a restore list
that skips the one view that cannot be rebuilt here, and run `pg_restore`. [Restore](#restore) has them in
order, with the two variants — a scratch database to read the data, or back over
production to recover it, which is the one that keeps owners and grants.

Expect **15 to 45 minutes** end to end: a couple of minutes to download, and the
rest spent rebuilding indexes, which is most of the work on 827 MB of tables.
Add the writers being stopped for the production variant.

**The full-size restore has now been done, and it found two things the small
fixture could not.** On 2026-12-05 the real 342 MiB archive was restored into a
disposable Postgres 18 in Docker. The timing above is still an estimate from
that run. What it found is in
[Restoring somewhere that is not Neon](#restoring-somewhere-that-is-not-neon),
and it is the reason there are two procedures below rather than one. Read that
section before an incident, not during one.

## Why Neon's history window is still 7 days

Shortening Neon instant-restore retention from 7 days to 1 was the original
reason this job was written, and it is **held, not merely postponed**:

- Until a verified dump exists in R2, Neon's 7-day window is the only copy of
  `public`, all 9,999 unrendered Season Zero cards included.
- It is also the only rollback for a planned copy-and-swap of
  `blast_infra.native_events` (29.3 GB), so it is gated on that work too.

Both have to clear first, and the cut is a separate change from this one.

And a green cron run is not sufficient evidence on its own. The job checks the
stored object's length, not its digest, and never restores it, so before the
window is reduced, do the restore drill once: download the object named in
the day's completion marker, check its `sha256`, restore it into a scratch
database, and compare against `liveRowCountsAfterDump`. Only a drill proves the
copy is usable.

## Why `mission_control_cards` stays in the nightly

That one table is 464 MB of the 827 MB, and was 261 MiB of a 321 MiB dump when that split was measured — 81% of
every night. It is still backed up in full, on purpose.

`card_record -> 'avatar'` holds the image itself: an object of `bytesBase64`,
`mediaType`, `sha256` and `kind`, averaging 44 KB across 9,999 rows, which is
419 MB of that 464 MB. Everything else in the table totals about 1 MB.

Those bytes are not reproducible:

- The source is the member's avatar as it was when the card was created. It
  lives on someone else's service, may since have changed, and the account may
  be gone. Only a `sha256` is kept, which can verify a copy but cannot rebuild
  one.
- The row is immutable by database trigger, and the record is a versioned,
  schema-checked `blast.season-zero-card`. It is a record of record.
- Every one of the 9,999 cards is still `render_status = 'pending'`. These
  bytes are the only input to a render that has not happened, so losing them
  means Season Zero cards can never be produced.

Keeping them costs roughly $0.30 a month of R2 storage across the daily and
weekly tails. Dropping them to save that, while they have no other copy, is the
wrong trade.

### The real fix, which is not this job

Rendered card images already do the right thing:
`mission_control_card_images` stores only `pathname`, `url`, `byte_size` and a
digest, and the bytes go to blob storage. The *input* avatars do the opposite
and sit inline in Postgres. Moving `avatar.bytesBase64` into blob storage behind
its existing `sha256`, the same way the rendered images work, would take
`public` from 827 MB to about 410 MB — which shrinks stored data, the instant
restore history window and this dump, all at once.

It is not a quick change: `card_record` is immutable by trigger and
`record_version` is pinned to 1 by a CHECK constraint, so the shape cannot move
without a card record version. It belongs in its own piece of work.

## Restore

A `--schema=public` archive is not a whole-database dump, and four things about
it will stop a restore if you meet them for the first time during an incident:

- It contains `CREATE SCHEMA public`, which collides with the schema every new
  database already has.
- `pg_trgm` lives **in** `public`, and a `--schema` dump does not recreate it,
  but the trigram indexes in the archive need it to already exist.
- `public.social_feed_entries` is a view over `chain_read_v1`, which is **not**
  in this archive. Restoring it fails, and under `--single-transaction` that one
  failure rolls back everything, leaving an empty database. Every such view is
  listed in `latest.json` as `crossSchemaViews`, computed from the live catalog
  on the night of the dump, so the list cannot go stale. Its **grant** is a
  separate entry (`ACL public TABLE social_feed_entries`) and fails the same
  way, so everything naming the view has to move aside together.
- Owners and grants are kept in the archive. `pg_restore` decides, so the
  choice is yours at restore time, and it differs for the two cases below.

Use the manifest; do not retype the names.

Read the **completion marker** for the day you are recovering to, not
`latest.json`. The marker is written only after every check has passed and it
names the archive it vouches for, so it cannot point at an archive that never
verified. `latest.json` is the same content for whichever day ran last, and is
there for when you do not know which day to ask for.

```bash
aws --endpoint-url "$AWS_ENDPOINT_URL_S3" s3 ls s3://blast-public-backups-use/completed/
```

Save it to a file. The commands further down read it with `jq`, so it has to be
on disk and not just printed:

```bash
aws --endpoint-url "$AWS_ENDPOINT_URL_S3" s3 cp s3://blast-public-backups-use/completed/<YYYY-MM-DD>.json ./manifest.json && cat ./manifest.json
```

```bash
aws --endpoint-url "$AWS_ENDPOINT_URL_S3" s3 cp "s3://blast-public-backups-use/$(jq -r .key ./manifest.json)" ./restore.dump
```

```bash
sha256sum ./restore.dump
```

Compare that against `sha256` in the marker before going further.

**For a production restore, compare it against the run log too.** The archive
and the marker are both writable by this job's R2 credential, so on their own a
matching digest proves only that the two agree: anyone holding that credential
could replace both and the check would still pass, and a restore applies
whatever SQL, data and grants the archive contains. The independent record is
the run's own log line in Render — `backup complete: ... sha256 ...` — which
that credential cannot reach. That witness lasts as long as Render keeps the
log, so it covers a recent archive and not a 60-day-old one. Closing that
properly means a copy the backup writer cannot overwrite: R2 has no object
lock, so it would take a second bucket in a different account with its own
credential, written by a separate job. That is a real gap, it is ours, and it
is not built — for a restore from an old archive, treat the digest as a
corruption check and not as proof of authenticity.

Create each extension the manifest lists against `public`:

```bash
psql "$TARGET_DATABASE_URL" -c 'CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public'
```

Split the table of contents into the objects to restore now and the dependent
views and grants to restore after the indexer schema is available.

```bash
pg_restore --list ./restore.dump | grep -v ' SCHEMA - public ' > ./all.txt
```

The current archive uses single-token view names. Match the complete TOC field
so a table such as `social_feed_entries-history` stays in the first pass.
For a dependent materialized view, use `pg_restore --verbose --list` and
move its dependent entries (including indexes) into the second pass by TOC ID.
Inspect view-specific rules or triggers if the schema adds them. Run the split
in a shell with `set -e` and continue only after it succeeds.

```bash
: > ./toc.txt
: > ./views.txt
awk -v views="$(jq -er '.crossSchemaViews' ./manifest.json)" '
  BEGIN {
    n = split(views, names, ",")
    for (i = 1; i <= n; i++) {
      if (names[i] ~ /[[:space:]]/) { print "Inspect quoted view names in the TOC" > "/dev/stderr"; exit 1 }
      deferred[names[i]] = 1
    }
  }
  $4 == "MATERIALIZED" && $5 == "VIEW" && $6 == "public" && $7 in deferred {
    print "Split materialized view dependencies by TOC ID before restoring" > "/dev/stderr"; exit 1
  }
  {
    view = ($4 == "VIEW" && $5 == "public" && $6 in deferred)
    detail = (($4 == "ACL" || $4 == "COMMENT") && $5 == "public" &&
              ($6 == "TABLE" || $6 == "VIEW") && $7 in deferred)
    print > ((view || detail) ? "./views.txt" : "./toc.txt")
  }
' ./all.txt
```

### Into a scratch database, to read the data

This one-shot restore works on Neon, and only on Neon. A production archive
carries `pg_attver` column options that stock PostgreSQL rejects outright, and
under `--single-transaction` that single error rolls the whole thing back, so
you get nothing rather than a partial database. If your scratch target is
ordinary PostgreSQL -- Docker, Homebrew, a laptop -- skip this and follow
[Restoring somewhere that is not Neon](#restoring-somewhere-that-is-not-neon),
which strips those lines first. `--no-owner --no-privileges` there too if you
only want to read the data.

```bash
pg_restore --dbname "$TARGET_DATABASE_URL" --no-owner --no-privileges --single-transaction --use-list ./toc.txt ./restore.dump
```

```bash
psql "$TARGET_DATABASE_URL" -c 'SELECT count(*) FROM mission_control_profiles'
```

### Back over production, to recover

Different, and the difference matters. Do **not** use `--no-owner
--no-privileges` here: the archive's owners and grants are what the app roles
need, and the migrations will not re-apply them, because the archive also
restores `mission_control_schema_migrations` and the migrator sees every
migration as already applied.

1. Stop the writers: the backend API, the workers and anything holding the
   writer lock.
2. The target must be an **empty** `public` schema. There is no `--clean` in
   these commands, so anything already there collides.
3. Create every role in the manifest's `roles` field first. A restore that
   keeps owners and grants fails on the first role that does not exist, and
   rolls everything back. The field is read from the catalog on the night of the
   dump, so use it rather than a list from memory. Skip any name starting
   `pg_`: those are predefined roles that already exist. At the time of writing
   the list is `blast_analytics_identity`, `blast_analytics_identity_owner`,
   `blast_indexer`, `blast_partner_verifier`, `blast_replica`, `blast_social`,
   `blast_watcher`, `blast_web`, `cloud_admin`, `neon_superuser` and
   `neondb_owner` — **eleven**, where owners and table grants alone would
   suggest six.

   That number has been wrong three times, so it is worth knowing where the
   other five hide. Measured on production: owners and table ACLs give 6;
   `pg_shdepend` adds the 96 column grants and 22 function ACLs those miss,
   giving 9; the **grantee** of an `ALTER DEFAULT PRIVILEGES` entry needs own
   and be granted nothing else, giving 10 (`neon_superuser`); and the **owner**
   of such an entry is recorded in no dependency row at all, giving 11
   (`cloud_admin`). The job now reads `pg_default_acl.defaclrole` directly for
   that last one.

   Two of those names behave differently depending on where you restore:

   - `neon_superuser` exists on every Neon database, so a restore onto Neon
     never notices it; a scratch Postgres in Docker fails without it.
   - `cloud_admin` is Neon's internal bootstrap role, and the archive contains
     `ALTER DEFAULT PRIVILEGES FOR ROLE cloud_admin ...`. On a scratch cluster,
     `CREATE ROLE cloud_admin` is enough. **On Neon it is not**: the role
     exists, but you restore as `neondb_owner`, and changing another role's
     default privileges needs to be that role or a superuser, neither of which
     Neon gives you. That statement will be refused, and under
     `--single-transaction` it takes the whole restore with it. Drop those two
     entries from the list before restoring onto Neon:

```bash
awk '!($4 == "DEFAULT" && $5 == "ACL" && $NF == "cloud_admin")' ./toc.txt > ./toc-no-default-acl.txt
```

   This keeps the default privileges of application roles. Before creating new
   objects, compare the target’s default privileges with the skipped cloud_admin
   entries and have the owning role apply any missing policy.
4. Restore everything except the skipped views, with owners and grants intact.
   Use the filtered list on Neon: the full `toc.txt` still holds the two
   `DEFAULT ACL` entries step 3 took out, and under `--single-transaction` one
   refusal takes the whole restore with it. On a target that can restore those
   entries -- anywhere you hold superuser, including your own PostgreSQL --
   use `./toc.txt` instead and keep them.

```bash
pg_restore --dbname "$TARGET_DATABASE_URL" --single-transaction --use-list ./toc-no-default-acl.txt ./restore.dump
```

5. Once `chain_read_v1` exists, restore the skipped views and their grants
   from the second list. `--single-transaction` here too: without it a failure
   part-way can leave a view created and its grant missing, and rerunning the
   pass is then not a clean retry, because the view already exists. With it,
   the pass either lands whole or leaves nothing, so you can simply run it
   again.

```bash
pg_restore --dbname "$TARGET_DATABASE_URL" --single-transaction --use-list ./views.txt ./restore.dump
```

6. Verify the deferred objects before trusting the restore. Every name in the
   marker's `crossSchemaViews` must exist and carry its grants; a row count
   cannot tell a complete restore from one that stopped inside this pass:

```bash
psql "$TARGET_DATABASE_URL" -c "SELECT c.relname, pg_catalog.array_to_string(c.relacl, E'\n') AS grants FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relname = ANY (string_to_array('$(jq -r .crossSchemaViews ./manifest.json)', ','))"
```

   If a view is missing, or is there with no grants, the pass did not finish:
   rerun step 5 and check again. Keep the writers stopped until this comes back
   complete.

7. Check the row counts, then start the writers. The marker's
   `liveRowCountsAfterDump` was read moments after the dump, so it is the right
   order of magnitude rather than an exact target; a restored count a few rows
   below it is normal, and one at zero or an order of magnitude out is not.

### Restoring somewhere that is not Neon

A real 342 MiB archive was restored on 2026-12-05, into a disposable
PostgreSQL 18 in Docker. It failed, twice, on things the small fixture cannot
contain. Both are about Neon, not about the archive, and both have a fix.

Re-run on 2026-12-06 against a fresh archive, following the commands on this
page exactly as written and taking every name from the completion marker --
roles, extensions and the deferred view list -- with nothing supplied from
memory. All eleven roles came from the marker's `roles` field. Result: 161
tables, all three row counts matching the marker exactly,
`mission_control_profiles` owned by `neondb_owner`, and 1722 table grants
restored. That is the
bar: if following this page needs a name it does not give you, the page is
wrong, not the operator.

**1. `pg_attver`.** Neon registers a private per-column storage option, and
`pg_dump` dumps it faithfully, so the archive contains 16 statements of the form
`ALTER TABLE ONLY public.x ALTER COLUMN y SET (pg_attver=...)`. Stock PostgreSQL
has never heard of it:

```
pg_restore: error: could not execute query: ERROR:  unrecognized parameter "pg_attver"
```

Those statements are inside table entries, so no table-of-contents filtering
removes them. Restore by section instead, which lets the schema be rewritten
while the data is never touched:

```bash
pg_restore --section=pre-data --use-list ./toc.txt -f - ./restore.dump > ./pre-data.sql
```

```bash
sed -i -E '/^ALTER TABLE ONLY .* ALTER COLUMN .* SET \(pg_attver=[0-9]+\);$/d' ./pre-data.sql
```

```bash
psql "$TARGET_DATABASE_URL" -v ON_ERROR_STOP=1 --single-transaction -f ./pre-data.sql
```

```bash
pg_restore --dbname "$TARGET_DATABASE_URL" --single-transaction --section=data --use-list ./toc.txt ./restore.dump
```

```bash
pg_restore --dbname "$TARGET_DATABASE_URL" --single-transaction --section=post-data --use-list ./toc.txt ./restore.dump
```

`--single-transaction` on both, for the same reason it is on the view pass: a
section that fails part-way without it leaves its earlier entries committed, so
running it again is not a clean retry -- the second attempt meets the rows and
objects the first one already wrote. With it, each section either lands whole or
leaves nothing behind, and the retry is just the same command again.

Why sections rather than one `sed` over the whole dump: the only text rewritten
is the schema, which holds no row data, so no `sed` can ever touch a row that
happens to contain that string. It is also the right order — foreign keys live
in `post-data`, so the data loads before any constraint exists and the load
order cannot violate one.

**2. `cloud_admin`.** `post-data` then failed with
`role "cloud_admin" does not exist`. Create every role the marker lists first,
as step 3 above says; that is where the eleventh role came from.

With both handled, the restore completed: 161 tables, all three row counts
matching the marker exactly, owners preserved (`mission_control_profiles` came
back owned by `neondb_owner`), grants preserved, and the deferred
`social_feed_entries` view and its grant restored once `chain_read_v1` existed.

**What this means.** Restoring onto Neon needs none of the above. Restoring
anywhere else needs the section path. That matters precisely in the case this
backup exists for — Neon itself being unavailable — so the section path is the
one to rehearse, not the short one.

### A recovery point older than the retention window

Markers under `completed/` are never deleted, but the archive a marker names is
a `daily/` object, and the bucket's lifecycle rule expires those after 30 days.
So a marker from 60 days
ago names a key that returns 404, and the top table's "there is a recovery point
for that day" stops being true once the window passes.

If the day you want is more than 30 days back, there is a copy only if it was a
Sunday, under `weekly/` for 180 days. The marker gives you the file name; the
prefix is the only difference:

```bash
aws --endpoint-url "$AWS_ENDPOINT_URL_S3" s3 cp "s3://blast-public-backups-use/weekly/$(basename "$(jq -r .key ./manifest.json)")" ./restore.dump
```

Everything after that is identical — same digest to check, same procedure. If
the day was not a Sunday, there is no copy, and the nearest Sunday within 180
days is the answer.

```bash
aws --endpoint-url "$AWS_ENDPOINT_URL_S3" s3 ls s3://blast-public-backups-use/weekly/
```

### Getting the right tools

`pg_dump` and `pg_restore` must be PostgreSQL 18, matching Neon. An older
`pg_dump` refuses a newer server outright. The stock Postgres image carries
both. Do not reach for this directory's image: its entrypoint is the backup
script, so arguments to it are read as the backup's, not `pg_restore`'s.

```bash
docker run --rm -v "$PWD:/work" -w /work postgres:18-alpine pg_restore --version
```

## Configuration

| Variable | Meaning |
| --- | --- |
| `BACKUP_DATABASE_URL` | `blast_backup` on the read replica's **direct** endpoint, **with no password in it**. Never the `-pooler` host: Neon's own guidance is that `pg_dump` must not run over a pooled connection. |
| `BACKUP_DATABASE_PASSWORD` | the role's password. Separate so no secret ever reaches a command argument. |
| `BACKUP_R2_BUCKET` | `blast-public-backups-use` |
| `AWS_ENDPOINT_URL_S3` | the R2 S3 endpoint |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | an R2 token scoped to that bucket only |
| `BACKUP_ALERT_WEBHOOK_URL` | where failures and missed nights go. Optional, but without it the only signal is the cron's exit code, so set it. |
| `BACKUP_MIN_BYTES` | size floor, default 209715200 (200 MiB) |
| `BACKUP_WEEKLY_DOW` | ISO day kept on the weekly tail, default 7 (Sunday) |

There is no retention variable, because the job does not delete. See
[Why a separate bucket](#why-a-separate-bucket).

### The backup role

No role that existed before this job can read all of `public`: `blast_reader`
reaches 20 of 161 tables and `blast_app` 111 of 161, because the worker, vault
and presale tables belong to other roles. The job therefore needs its own role:

```sql
CREATE ROLE blast_backup WITH LOGIN PASSWORD '<generated>'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
GRANT pg_read_all_data TO blast_backup;
ALTER ROLE blast_backup SET statement_timeout = '3600s';
```

This credential can read every schema, `blast_infra` included, so it lives in
the `blast-public-backup` Render environment and nowhere else. Never in this
repository, a local `.env`, a log line, a screenshot or another service's
environment. The password travels in `BACKUP_DATABASE_PASSWORD` and reaches
`psql` and `pg_dump` through `PGPASSWORD`, so no secret ever appears in a
command argument, and nothing echoes it.

`pg_read_all_data` rather than `GRANT SELECT ON ALL TABLES IN SCHEMA public`
on purpose. Per-table grants do not cover a table created later by another
role, so the backup would start silently missing new tables; `ALTER DEFAULT
PRIVILEGES` only helps for objects created by the role that ran it, and the
tables here are created by several. `pg_read_all_data` is read-only and always
complete. The dump is still limited to `public` by `--schema=public`.

### Why a separate bucket

`blast-public-backups-use` is not the checkout bucket. A lifecycle rule on
`blast-mainnet-checkpoints-use` must never be able to expire the only copy of
people's accounts, the two have different retention, and a token scoped to one
bucket cannot read or delete the other.

Retention belongs to the bucket's lifecycle rules, set in the Cloudflare
dashboard on 2026-12-04:

| Prefix | Rule |
| --- | --- |
| `daily/` | expire 30 days after the object is created |
| `weekly/` | expire 180 days after the object is created |

Those windows are the dashboard's, not this job's, so neither this page nor the
job can verify them. Treat the numbers as what was set and the bucket as the
authority.

`completed/` and `latest.json` have no rule and are never expired: they are
tiny, and they are how a missed night is noticed. A marker therefore outlives
the archive it names, which is deliberate — see
[A recovery point older than the retention window](#a-recovery-point-older-than-the-retention-window).

The only `aws s3 rm` left in this job removes an object it has just uploaded and
found too small, so a truncated upload cannot sit in the bucket looking like a
backup. It never touches an object from another night.

## Checking it yourself

```bash
node --test --test-concurrency=1 'apps/db-backup/*.test.mjs'
```

Eleven checks. The suite starts its own disposable Postgres 18 on a port Docker
assigns, in a container named after the running process, so two sessions on this
host cannot delete each other's database. It then:

- runs the script against that database and checks what it uploaded;
- **restores the archive it just produced**, driving the whole procedure off the
  manifest, including skipping the cross-schema view, and compares row counts;
- checks that a role which cannot read every table fails the run and uploads
  nothing;
- checks that a short object in R2 is deleted rather than left looking like a
  backup, and that a failed upload fails the run.

The fixture carries an empty table, a view, a sequence, a `pg_trgm` extension
and a view over another schema, because the verification depends on how
`pg_dump` treats each. It skips when Docker is unavailable, never reaches
Cloudflare and never needs a credential.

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
| Size | about 321 MiB compressed, measured, from 827 MB of live tables |
| Kept | dailies 30 days, Sunday copies under `weekly/` 180 days |
| Marker | `s3://blast-public-backups-use/completed/YYYY-MM-DD.json`, written last. A daily object alone only proves an upload happened; this is what "there is a recovery point for that day" means |
| Manifest | `s3://blast-public-backups-use/latest.json` — key, bytes, sha256, table count, extensions, cross-schema views and row counts |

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
   go into the manifest as `rowCounts`. Bytes alone are a weak signal, because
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

### Before anyone shortens Neon instant-restore retention

A green cron run is not sufficient evidence. `public` has no other copy, so
before the history window is reduced, do a restore drill once: download the
object named in `latest.json`, check its `sha256` against the manifest, restore
it into a scratch database by the procedure below, and compare row counts
against `rowCounts`. The nightly job checks the stored object's length, not its
digest, and never restores it — only a drill proves the copy is usable.

### The gap this does not close

A cron that never fires at all raises nothing until the next run that does. The
follow-up is one check in blast-infra's watchdog Worker: read
`latest.json` and alert when `day` is more than 48 hours old.

## Why `mission_control_cards` stays in the nightly

That one table is 464 MB of the 827 MB, and 261 MiB of the 321 MiB dump — 81% of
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

```bash
aws --endpoint-url "$AWS_ENDPOINT_URL_S3" s3 cp s3://blast-public-backups-use/latest.json -
```

```bash
aws --endpoint-url "$AWS_ENDPOINT_URL_S3" s3 cp "s3://blast-public-backups-use/<key from latest.json>" ./restore.dump
```

```bash
sha256sum ./restore.dump
```

Compare that against `sha256` in the manifest before going further.

Create each extension the manifest lists against `public`:

```bash
psql "$TARGET_DATABASE_URL" -c 'CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public'
```

Split the table of contents in two: everything that can be restored now, and
everything about the skipped views, for a second pass. `grep -w` matches whole
words, so an index or constraint whose name merely contains a view's name is not
caught.

```bash
pg_restore --list ./restore.dump | grep -v ' SCHEMA - public ' > ./all.txt
```

```bash
grep -wE 'social_feed_entries' ./all.txt > ./views.txt
```

```bash
grep -vwE 'social_feed_entries' ./all.txt > ./toc.txt
```

Use the `|`-joined `crossSchemaViews` field in place of `social_feed_entries`
when there is more than one.

### Into a scratch database, to read the data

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
   dump, so use it rather than a list from memory; at the time of writing it is
   `blast_indexer`, `blast_replica`, `blast_social`, `blast_watcher`,
   `blast_web` and `neondb_owner`.
4. Restore everything except the skipped views, with owners and grants intact:

```bash
pg_restore --dbname "$TARGET_DATABASE_URL" --single-transaction --use-list ./toc.txt ./restore.dump
```

5. Once `chain_read_v1` exists, restore the skipped views and their grants from
   the second list:

```bash
pg_restore --dbname "$TARGET_DATABASE_URL" --use-list ./views.txt ./restore.dump
```

6. Check row counts against the manifest's `rowCounts`, then start the writers.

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

Lifecycle rules to set on the bucket:

| Prefix | Action |
| --- | --- |
| `daily/` | delete 30 days after creation |
| `weekly/` | delete 180 days after creation |

## Checking it yourself

```bash
node --test --test-concurrency=1 'apps/db-backup/*.test.mjs'
```

Seven checks. The suite starts its own disposable Postgres 18 on a port Docker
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

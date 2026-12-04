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
| Size | about 150-250 MB compressed, from 827 MB of live tables |
| Kept | dailies 30 days, Sunday copies under `weekly/` 180 days |
| Manifest | `s3://blast-public-backups-use/latest.json` |

## What a run checks before it reports success

A dump nobody checks is not a backup, so the run fails, alerts and uploads
nothing unless all of this holds:

1. Every required variable is set.
2. The archive exists and is at least `BACKUP_MIN_BYTES` (50 MB by default).
3. `pg_restore --list` can read the archive.
4. The archive holds data for **every** table in `public`, compared against a
   count read from the database in the same run. If the backup role loses read
   access to a table a migration adds later, `pg_dump` fails outright and this
   count is the second line of defence.
5. `mission_control_profiles`, `social_notifications` and
   `presale_allowlist_entries` are each present by name.
6. The object read back from R2 has the same byte count as the local archive.

It then alerts, without failing, if yesterday's object is missing, which catches
a night that never ran.

### The gap this does not close

A cron that never fires at all raises nothing until the next run that does. The
follow-up is one check in blast-infra's watchdog Worker: read
`latest.json` and alert when `day` is more than 48 hours old.

## Restore

Three things make a `--schema=public` archive different from a whole-database
one, and all three will stop a restore if you meet them for the first time
during an incident:

- The archive contains `CREATE SCHEMA public`, which collides with the schema
  every new database already has.
- `pg_trgm` lives **in** `public` on production, and a `--schema` dump does not
  recreate it, but the trigram indexes in the archive need it to already exist.
- The archive keeps its `GRANT`s. They name production roles, so a restore
  somewhere else needs `--no-privileges`.

So, to restore into a scratch database:

```bash
aws --endpoint-url "$AWS_ENDPOINT_URL_S3" s3 cp \
  s3://blast-public-backups-use/latest.json -
```

```bash
aws --endpoint-url "$AWS_ENDPOINT_URL_S3" s3 cp \
  "s3://blast-public-backups-use/<key from latest.json>" ./restore.dump
```

```bash
sha256sum ./restore.dump
```

```bash
psql "$TARGET_DATABASE_URL" -c 'CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public'
```

```bash
pg_restore --list ./restore.dump | grep -v ' SCHEMA - public ' > ./toc.txt
```

```bash
pg_restore --dbname "$TARGET_DATABASE_URL" --no-owner --no-privileges \
  --single-transaction --use-list ./toc.txt ./restore.dump
```

Then check the row counts you care about before pointing anything at it:

```bash
psql "$TARGET_DATABASE_URL" -c 'SELECT count(*) FROM mission_control_profiles'
```

`pg_restore` and `pg_dump` must be PostgreSQL 18, the same major version as
Neon. An older `pg_dump` refuses a newer server outright. The image in this
directory carries the right pair, so the simplest way to get them is
`docker run --rm -v "$PWD:/work" -w /work <image> pg_restore ...`.

Restoring **over production** is a different operation: stop the writers first,
and expect the grants to come from the migrations, not from the archive.

## Configuration

| Variable | Meaning |
| --- | --- |
| `BACKUP_DATABASE_URL` | `blast_backup` on the read replica's **direct** endpoint. Never the `-pooler` host: Neon's own guidance is that `pg_dump` must not run over a pooled connection. |
| `BACKUP_R2_BUCKET` | `blast-public-backups-use` |
| `AWS_ENDPOINT_URL_S3` | the R2 S3 endpoint |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | an R2 token scoped to that bucket only |
| `BACKUP_ALERT_WEBHOOK_URL` | where failures and missed nights go |
| `BACKUP_MIN_BYTES` | size floor, default 52428800 |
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

The suite starts its own disposable Postgres 18 on loopback, runs the script
against it, restores the archive it produced and compares row counts, and
checks that a role which cannot read every table fails the run and uploads
nothing. It skips when Docker is unavailable. It never reaches Cloudflare and
never needs a credential.

# Nightly backup of the `public` schema

`public` holds the only production data nothing can rebuild: accounts, follows,
notifications, presale allowlists and the Season Zero cards. `blast_infra` is left out
because the indexer can replay it from the chain.

The Render cron `blast-public-backup` runs [the job](backup-public-schema.sh) every night
at 06:40 UTC and writes to the R2 bucket `blast-public-backups-use`:

| Prefix | Content | Kept by the bucket's lifecycle rules |
| --- | --- | --- |
| `daily/` | the archive of each night | 30 days |
| `weekly/` | Sunday's archive | 180 days |
| `completed/<YYYY-MM-DD>.json` | the marker, written only after every check passed | always, so it can outlive its archive |

The job alerts when a run fails or the previous night has no marker. A cron that never
starts alerts nobody, so look at its last run in Render when in doubt.

Before changing what `public` holds:

- The job fails under a size floor (`BACKUP_MIN_BYTES`, 200 MiB) and checks
  `mission_control_profiles`, `social_notifications` and `presale_allowlist_entries` by
  name. `mission_control_cards` is most of the archive, so moving it elsewhere means
  lowering the floor in the same change.
- Those card rows hold the members' original avatar images. No other copy exists and the
  cards are not rendered yet, so they stay in the backup.
- The `blast_backup` login holds `pg_read_all_data`, which covers tables that later
  migrations add. It can read every schema: keep it in the cron's Render environment and
  the operator's private configuration only.

## Restore

**First choice for recent damage:** Render point-in-time recovery. It creates a second
database at the chosen moment and leaves the damaged one alone. The window is 3 or 7 days
by workspace plan ([Render's guide](https://render.com/docs/postgresql-backups)).

**From an archive,** when that window has passed or the Render database is gone. These
steps were run on 2026-12-24 against a small stand-in with production's kind of owners,
grants and cross-schema view, as an ordinary login on PostgreSQL 18. A full production
archive has not been restored onto Render, so restore into a new database and switch to it
only after the last step.

You need `aws` with the bucket's credentials, `jq`, `python3`, and version 18 of `psql` and
`pg_restore` (the `postgres:18-alpine` image has both). `$TARGET` is the new, empty
database's URL.

1. Take the marker of the day you want. After 30 days only Sundays remain: use the same
   file name under `weekly/`.

   ```bash
   aws --endpoint-url "$AWS_ENDPOINT_URL_S3" s3 cp s3://blast-public-backups-use/completed/<YYYY-MM-DD>.json manifest.json
   aws --endpoint-url "$AWS_ENDPOINT_URL_S3" s3 cp "s3://blast-public-backups-use/$(jq -r .key manifest.json)" restore.dump
   sha256sum restore.dump
   ```

   Compare the digest with the marker **and** with the `backup complete` line in the cron's
   Render log. The job's bucket credential can rewrite the archive and the marker together;
   it cannot touch the log.

2. Stop the writers: the backend API and the workers.

3. Create the marker's extensions and roles in the target. The archive keeps owners and
   grants, and the migrations will not add them again, so every role must exist and your
   login must be able to act as it. The archive has no passwords and no memberships: before
   the writers start, give them back as the [database guide](../../docs/database.md#logins-and-roles) lists.

   ```bash
   psql "$TARGET" -c 'CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public'
   for role in $(jq -r .roles manifest.json | tr , ' '); do
     case "$role" in pg_*) continue ;; esac
     echo "SELECT 'CREATE ROLE $role' WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '$role') \\gexec"
     echo "GRANT $role TO CURRENT_USER WITH INHERIT TRUE, SET TRUE; GRANT USAGE, CREATE ON SCHEMA public TO $role;"
   done > roles.sql
   psql "$TARGET" -v ON_ERROR_STOP=1 -f roles.sql
   ```

4. Split the archive's contents. Views over `chain_read_v1` go last, because that schema is
   not in the archive.

   ```bash
   pg_restore --list restore.dump > all.txt
   pg_restore --verbose --list restore.dump > dependencies.txt
   python3 <blast-fun checkout>/apps/db-backup/split-restore-list.py manifest.json all.txt dependencies.txt
   ```

5. Restore in three parts. Each part lands whole or not at all, so a failed one can be
   fixed and run again. The `sed` drops a column setting left by our former host, which
   PostgreSQL refuses.

   ```bash
   pg_restore --section=pre-data --use-list toc.txt -f pre-data.sql restore.dump
   sed -i -E '/^ALTER TABLE ONLY .* ALTER COLUMN .* SET \(pg_attver=[0-9]+\);$/d' pre-data.sql
   psql "$TARGET" -v ON_ERROR_STOP=1 --single-transaction -f pre-data.sql
   pg_restore --dbname "$TARGET" --single-transaction --section=data --use-list toc.txt restore.dump
   pg_restore --dbname "$TARGET" --single-transaction --section=post-data --use-list toc.txt restore.dump
   ```

6. Let blast-infra create `chain_read_v1`, then restore the views that read it.

   ```bash
   pg_restore --dbname "$TARGET" --single-transaction --use-list views.txt restore.dump
   ```

7. Take back the broad schema right from step 3, so application logins cannot create
   tables. `blast_indexer` keeps it: it creates each month's partitions.

   ```bash
   for role in $(jq -r .roles manifest.json | tr , ' '); do
     case "$role" in pg_*|blast_indexer) continue ;; esac
     echo "REVOKE CREATE ON SCHEMA public FROM $role;"
   done | psql "$TARGET" -v ON_ERROR_STOP=1
   ```

8. Check before starting the writers: every view in the marker's `crossSchemaViews` exists
   with its grants (`\dp`), and the three tables named above are within a few rows of
   `liveRowCountsAfterDump`. Then start the writers.

`node --test 'apps/db-backup/*.test.mjs'` runs the job and a restore against disposable
databases.

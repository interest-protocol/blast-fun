# Database

One Render Postgres 18 server in Virginia holds everything: blast-infra's chain tables and
the app's own tables in one database, and the reporting tables in a second database on the
same server. There is no connection pooler and no separate read replica, so every process's
pool counts directly against the server's connection limit. `DATABASE_REPLICA_URL` is the
same server through a read-only login.

[topology.ts](../packages/core/src/modules/database/topology.ts) checks every address and
refuses a wrong one. It expects Render only when these settings are present, so set them
together on each service: `BLAST_RENDER_POSTGRES_HOST`, `BLAST_RENDER_APP_DATABASE`,
`BLAST_RENDER_READER_LOGIN`, and for reporting `BLAST_RENDER_REPORTING_DATABASE`,
`BLAST_RENDER_REPORTING_READER_LOGIN`, `BLAST_RENDER_REPORTING_WRITER_LOGIN` and
`BLAST_RENDER_REPORTING_SOURCE_LOGIN`.

## Logins and roles

Tables belong to roles that cannot log in. Each login holds one:

| Login | Setting | Holds | May |
| --- | --- | --- | --- |
| `blast_app` | `DATABASE_URL` | `blast_web` | read and write the app's tables |
| `blast_reader` | `DATABASE_REPLICA_URL` | `blast_replica` | read chain views and public social rows |
| `blast_watch` | `WATCHER_DATABASE_URL` | `blast_watcher` | the workers' own tables |
| `blast_engine` | blast-infra | `blast_indexer` | own the chain tables |
| the migration login | `DATABASE_MIGRATION_URL` | the owning roles, with `SET` | migrate |

- Both migration logins, ours and blast-infra's, need `SET` on `blast_indexer`. A database move dropped it and stopped the
  indexer on 2026-12-08. Memberships are not part of a backup, so grant them again after a
  restore.
- A migration that adds a web table grants it to `blast_web`; a workers' table goes to
  `blast_watcher` only. `runtime-roles.integration.test.ts` fails otherwise.

## Reading chain data

The app reads chain data only through blast-infra's `chain_read_v1` views, and prices and
reserves only from its `/v1` API. A stale or missing answer is shown as stale or
unavailable, never as zero and never recomputed in SQL.

blast-infra owns those views. Deploy its change first, then the app release that reads it;
roll back in the opposite order. A breaking change ships as a new schema beside the old one.

## Migrate production

The [rehearsal](../README.md#rehearse-database-migrations) comes first. Its superuser hides
missing grants, so for a change of owner or grants also run
`packages/core/src/modules/database/runtime-roles.integration.test.ts`.

1. Apply migrations before deploying code that needs them. The live app keeps running
   meanwhile, so each migration must work with the code already serving.
2. From the release commit, run `npm run db:migrate` with `DATABASE_MIGRATION_URL` set to
   the migration login and `DATABASE_URL` to the app's login. It refuses two equal logins.
3. Run it again. It must print `Mission Control database is already current.`

**Until `dev` starts again from `main`:** production recorded the Mayan bridge-out change as
`0174_mayan_bridge_out`, and `dev` carries the same change as `0175`. Running 0175 there
fails once a coin name or a boost has been sold. With Jose's sign-off, first record 0175 in
production's `mission_control_schema_migrations` with the checksum from `dev`.

Fix a bad migration with a new one. Going back means
[restoring a backup](../apps/db-backup/README.md#restore) and losing every write since.

`npm run db:reset -w @blast/web` erases data. Use it, and `MISSION_CONTROL_TEST_DATABASE_URL`, only with a
disposable local database.

# Database memory measurement (not reviewed)

Measures how much memory Postgres needs to plan and run Blast's heaviest reads, on a throwaway local database only.

## Set up the database

1. Start Postgres 18 in Docker with a database named `blast`, published on `127.0.0.1`.
2. In it, create the schema `blast_infra` and the roles that blast-infra's migrations name. Apply blast-infra's migrations in order, with `search_path=blast_infra`, one transaction each unless a migration's `metadata.toml` says otherwise. blast-infra is a private repository: do not copy its SQL here.
3. Run `plan-memory.mjs` once. It applies this repository's migrations and saves the captured reads to `OUT`.
4. Fill it with about 60 migrated sales and their prices. The seed file is private, because it names blast-infra's tables. Ask for `database-memory-seed.sql` from the handoff.

## Run

From `packages/server`, with `PLAN_URL=postgresql://postgres:<throwaway password>@127.0.0.1:<port>/blast` and `R` set to the repository root:

```bash
OUT=/tmp/q.json node --no-warnings --import ../../scripts/register-runtime-types.mjs --experimental-strip-types "$R/scripts/database-memory/plan-memory.mjs" "$R"
```

```bash
node --no-warnings --import ../../scripts/register-runtime-types.mjs --experimental-strip-types "$R/scripts/database-memory/home-scopes.mjs" "$R"
```

`load.mjs` runs 1, 4, 10, 16 and 40 connections at once in five modes. It reads the container's memory from its cgroup, so it needs a Linux host. Run nothing else on the machine at the same time.

```bash
CG=/sys/fs/cgroup/system.slice/docker-<container id>.scope OUT=/tmp/q.json node --no-warnings "$R/scripts/database-memory/load.mjs" "$R"
```

`load.mjs` has never been run to completion.

## Still to add

- Private memory of one connection when fresh, after one Home read, and after many different reads. Then the total at 16 and 40 connections. `EXPLAIN (MEMORY)` does not show what a connection keeps.
- The trades table with 1, 6 and 12 monthly parts.
- The memory that kept (prepared) plans hold at 16 and 40 connections.
- The effect of recycling connections, if kept memory turns out to be large.
- Happening's Top coins counts.

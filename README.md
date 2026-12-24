# BLAST.FUN

Blast is a launchpad on Sui. This repository contains the Next.js web app, the
Bun and Effect backend, TypeScript workers, and shared protocol and server code.

The [private Telegram pilot](agents/telegram/README.md) covers pairing, paper trading,
[signed market events](agents/telegram/FEED.md) and [Aftermath route coverage](agents/telegram/AFTERMATH.md).
The pilot is disabled by default.

To list a coin, add one entry to `deploy/coins.mainnet.toml` in blast-infra. No coin is written in this repository:
every server and page reads that list ([coin-catalog.ts](packages/core/src/modules/social/coins/coin-catalog.ts)).
Import its trades from before the listing first, or its chart starts empty. Nothing does that today: the scripts that
did were removed after `8e13c805b` (`scripts/external-coins`), and the indexer must take it over before the next listing.

## Start locally

Use Node 24.18 or newer within Node 24 and npm 12.0.2 or newer within npm 12.
Backend development and tests also use Bun 1.4.2. Run these commands from the
repository root:

```sh
npm ci --ignore-scripts
BLAST_DEPLOYMENT_TARGET=local NEXT_PUBLIC_SITE_URL=http://127.0.0.1:3000 npm run dev -w @blast/web -- --hostname 127.0.0.1
```

Open [the local app](http://127.0.0.1:3000). Features that depend on configured
services may be unavailable. For local configuration, see the examples for
the [web](apps/web/.env.example), [API](apps/backend-api/.env.example) and
[workers](apps/workers/.env.example). Keep credentials in ignored local files
or your own environment. Every `NEXT_PUBLIC_*` value is public configuration.

## Check a change

After installing locked dependencies, fetch the target branch and run
`npm run check:contributor` to reproduce the dev PR checks locally, in sequence.
CI runs the same checks in parallel lanes on the GitHub merge commit: quality,
the web build, catalog shards, web test shards, the script and backend tests, and
the other packages' tests. Locally
use a clean checkout and update your branch first for equivalent results.
Use `npm run check:contributor -- main` for the shorter main PR suite.
Set `CONTRIBUTOR_BASE` to override the default origin/dev or origin/main ref.

Run `npm run hooks:install` once per clone to check pushes of the checked-out
commit. This installs a shared Git hook for worktrees with the script and
leaves existing hooks alone. It requires a clean tracked tree. For main-bound
branches set `CONTRIBUTOR_BASE=origin/main` on push. The hook runs
`npm run check:contributor -- quick` (changed-file lint, backend code style, and
UI kit, design and React checks for web changes). CI still verifies the full merge result.

```sh
npm run lint
npm run typecheck
npm test -w @blast/web
```

Replace `@blast/web` with the affected workspace. `npm test` runs unit tests
across the repository. Use Docker for the integration harness's disposable
loopback PostgreSQL and Valkey services. Run one integration file from the
repository root by passing its path to the integration harness.

```sh
node scripts/test-integration.mjs apps/backend-api/test/physical.integration.test.ts
```

Run `npm run gate` for the full local gate.
See [backend local verification](apps/backend-api/README.md#local-verification)
for its service requirements.

To verify that the production build excludes developer routes and test fixtures:

```sh
BLAST_DEPLOYMENT_TARGET=local NEXT_PUBLIC_SITE_URL=http://127.0.0.1:3000 npm run build -w @blast/web
CHECK_PRODUCTION_BUILD=1 node --no-warnings --import ./scripts/test-tsx-hooks.mjs \
  --test --test-concurrency=1 --experimental-strip-types apps/web/test/production-boundaries.test.ts
```

### Branches and checks

Feature PRs target `dev`, which deploys to dev.blast.fun. `dev` reaches `main`
through one long-lived release PR; `main` requires the merge queue.

**Deploy dev only from a normal clone checked out on `dev`.** Never deploy from
a git worktree or a detached HEAD. From those,
`vercel deploy --target=dev` records no GitHub branch, so the deployment's
`VERCEL_GIT_COMMIT_REF` is missing or `HEAD`. The relay's quota namespace is
derived from that branch, so the backend refuses every private read with 403:
coin pages show "Coin couldn't load" and the header shows "Account
unavailable". This happened on 2026-12-18. To deploy dev:

```bash
git clone --depth 1 -b dev https://github.com/interest-protocol/blast-fun.git /tmp/blast-dev-deploy
```

```bash
cd /tmp/blast-dev-deploy && vercel link --yes --project blast-v2 --scope interest-protocol && rm -f .env.local && vercel deploy --yes --target=dev --scope interest-protocol
```

Confirm the deployment's meta shows `githubCommitRef: dev`, then open a coin page
on dev.blast.fun before you leave it.

| Where | What CI runs |
| --- | --- |
| Push to `dev` ("Dev contributor baseline") | lint, unit and synthetic partner tests, production build and boundaries, workspace types |
| PR to `dev` ("Dev Contributor gate", "Backend architecture gate") | the baseline plus changed-line React diagnostics and the React complexity ledger; backend dependency regressions, formatting, Bun and transport contracts, the `@blast/server` and `@blast/backend-api` integration suites, the database-role and four signing-worker integration suites, the production image and its native imports |
| PR to `main` ("Contributor gate", "Backend architecture gate") | lint, workspace types, changed-line React diagnostics and the React complexity ledger, backend formatting, dependency regressions and fast transport contracts |
| `main` merge queue | lint, workspace types, unit and synthetic partner tests, backend formatting, dependency regressions, Bun and transport contracts, the backend integration suites listed for a PR to `dev`, production builds and import checks, on the combined revision |

No CI job runs the rest of the database integration suites (most of
`apps/web`, `packages/core` and `apps/workers`): only `npm run gate` and
`npm run test:integration` do, locally. Run the affected workspace's
`npm run test:integration` before requesting review when a change touches them.
Three suites sit outside those commands too:

- the real Rust reader suite has its own gate, see
  [backend real-reader verification](apps/backend-api/real-reader-verification.md);
- the populated-reader suite (`apps/backend-api/test/populated-reader.integration.test.ts`)
  runs through `bun --no-env-file scripts/verify-backend-populated-reader.mjs` with the
  pinned Bun 1.4.2, and needs a published populated reader fixture: its ready file in
  `BLAST_POPULATED_FIXTURE_READY` and the `BLAST_POPULATED_FIXTURE_*` bindings that
  `apps/backend-api/test/populated-reader-fixture.ts` reads, plus a synthetic
  `BLAST_BACKEND_READER_TEST_API_KEY` (32 to 512 printable non-space ASCII characters),
  `MISSION_CONTROL_TEST_DATABASE_URL`, `BLAST_POPULATED_FIXTURE_DATABASE_URL` and
  `BLAST_TEST_REDIS_URL`, all disposable `127.0.0.1` services. The two PostgreSQL URLs
  must name separate servers on different ports (the suite asserts it, and
  `populatedDependency` does not), with the fixture URL on the published fixture's
  server. `populatedDependency` in
  that script defines the exact URL rules; check the URLs against it first, because a
  failed run can mark the fixture used;
- the analytics dashboard is a standalone package, so its warehouse suite runs inside
  `apps/web/analytics` after `npm ci --workspaces=false`, with `npm run test:integration`
  against a disposable loopback PostgreSQL named by `MISSION_CONTROL_TEST_DATABASE_URL`
  (see [private dashboard](docs/analytics/private-dashboard.md)).

A failure in the queue removes the release PR for correction. Both
required job names and queue triggers must remain intact; the PR-to-`main` split
depends on `main` requiring the queue. A manual run of the backend workflow
(`workflow_dispatch`) also runs the backend types and unit tests.

## Production web releases

See the [OVH production release runbook](scripts/production-web-release/README.md)
for the automatic Render-backed partner API checks and GitHub results.

## Rehearse database migrations

With dependencies installed and Docker running, run this from the repository
root before opening a code PR:

```sh
BLAST_DEPLOYMENT_TARGET=local bash scripts/with-disposable-postgres.sh \
  bash -c 'npm run db:migrate && npm run db:migrate'
```

The harness creates and seeds a disposable PostgreSQL database on loopback,
sets both database URLs and removes the database on exit. The first run lists
applied migrations. The second prints `Mission Control database is already current.`
For changes to grants or ownership, also run the
[`runtime-roles` integration test](packages/core/src/modules/database/runtime-roles.integration.test.ts).

## Find the code

| Workspace | Responsibility |
| --- | --- |
| [`@blast/web`](apps/web/package.json) | Next.js UI and browser-facing HTTP adapters |
| [`@blast/backend-api`](apps/backend-api/README.md) | Effect HTTP contracts, private and public API routing, and transport |
| [`@blast/workers`](apps/workers/README.md) | Background jobs and process entry points |
| [`@blast/core`](packages/core/package.json) | Shared protocol, persistence and route contracts |
| [`@blast/server`](packages/server/README.md) | Server workflows, provider integrations and persistence operations |

Each workspace's `package.json` lists its commands. Runbooks, contracts and
product rules are indexed in [docs](docs/README.md). See the
[contribution guidance](AGENTS.md) for platform and architecture boundaries and
the [security policy](SECURITY.md) for reporting vulnerabilities.

## License

Blast's first-party web app, API, workers, and the shared code that supports them
are licensed under [Apache 2.0](LICENSE).

Third-party code and assets carry their own terms. See the
[web software notices](apps/web/public/software-notices.txt), the
[analytics fonts](apps/web/analytics/public/fonts/README.md), the
[server fonts](packages/server/assets/mission-control/fonts/LICENSE.txt), and the
[Zod backport](vendor/zod-v3/README.md). The pinned Blast SDK packages are covered
by the [SDK 0.3.0 license grant](https://github.com/interest-protocol/blast-v2-sdk#license-for-sdk-030).
Forks that use the wallet integrations through Privy are subject to the
[Reown AppKit](apps/web/public/licenses/reown-appkit.md) and
[WalletConnect](apps/web/public/licenses/walletconnect.md) terms for those components.
The code license grants no rights to Blast trademarks.

The [Blast Move contracts](https://github.com/interest-protocol/blast-v2-contracts)
are maintained separately under their
[Business Source License](https://github.com/interest-protocol/blast-v2-contracts/blob/main/LICENSE).

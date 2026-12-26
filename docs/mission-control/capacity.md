# Database runtime and capacity

Database connections, the shared chain-data runtime, projections and card
image limits. Production Postgres runs on Render ([single Render Postgres
instance](#single-render-postgres-instance)); the Neon sections describe the
roles and connection paths the code still supports. Use the
[release runbook](../deploy/RENDER.md) and the
[local load tests](../../apps/web/loadtest/active-users/README.md) for operations.

## Database connections

- `DATABASE_URL` for the app **must be Neon's pooled endpoint** (host contains
  `-pooler`). Each function instance keeps up to `DATABASE_POOL_MAX` client
  connections, and Fluid compute can run dozens of instances. The pooler
  (PgBouncer in transaction mode) accepts up to 10,000 client connections and
  multiplexes them onto a backend pool of about 0.9 × the compute's
  `max_connections`. A direct host fails with `53300 too_many_connections` as
  soon as instances × pool max exceeds the compute's limit (about 112 at
  0.25 CU, 225 at 0.5 CU, 450 at 1 CU; check your plan).
- Run **migrations against the direct endpoint** (the same host without
  `-pooler`). `db:migrate` uses a session-level advisory lock, which a
  transaction-mode pooler does not tie to one session.
- Every route shares `primaryPool()` (`database/pool.ts`), one pool per
  instance, registered with `attachDatabasePool`. That keeps a suspending
  instance alive until idle clients have closed. The cost is up to
  `DATABASE_POOL_IDLE_TIMEOUT_MS` of extra wall time per invocation, which is
  not billed as active CPU. The pool lives on `globalThis`
  (`lib/process-singleton.ts`): Next.js loads `pool.ts` once for route
  handlers and again for page rendering, and before this each copy kept its
  own pool, so an instance could hold twice `DATABASE_POOL_MAX` (66
  connections across 4 instances of 10 in the first browse run).
- `withTransaction` sets `statement_timeout`, `lock_timeout` and
  `idle_in_transaction_session_timeout` with `SET LOCAL` in the same round trip
  as `BEGIN`, which works through PgBouncer's transaction pooling. `pg`'s
  client-side `query_timeout` (statement timeout + 2 s) bounds a query that the
  pooler queues before PostgreSQL starts timing it.
- A transaction costs at least three round trips (BEGIN with the timeouts, the
  statement, COMMIT), so the hot single-statement reads skip it:
  `autocommitRead` sends one SELECT with no BEGIN or COMMIT. At READ COMMITTED
  a lone statement sees what it would have seen inside a transaction; it gives
  up only the SET LOCAL lock and idle timeouts, and the statement budget is
  enforced on the client instead. It refuses row and advisory locks. The same
  holds for `autocommitWrite`, used for the rate-limit upsert, the abuse
  decision audit, admission failures, the wallet challenge, the
  member-session refresh, and the card-image catalog row. Reads
  that take locks or must agree with another statement stay in transactions.
- The admission GET serves the sticky configuration from a per-instance
  cache for 60 s (`StickyConfigurationCache`), one read per instance a minute
  instead of one per visitor. Sticky codes cannot change once seeded (trigger
  and `seed-sticky` conflict), the response carries no enabled or consumed
  state, and a failed read (codes not seeded yet) is never cached, so the
  codes appear as soon as they are seeded.
- A backend that dies mid-transaction rejects that transaction and never
  crashes the instance. BEGIN on a stale pooled connection retries once on a
  fresh one, and so does an autocommit read. Neither is resent after it ran
  into its timeout: that is a saturated pooler, and a second send would
  double the load.
- When the database cannot serve a claim step (no free pool connection
  within `DATABASE_CONNECT_TIMEOUT_MS`, a lost connection, a statement or lock
  timeout, contention past its retries), the route answers 503 with
  `Retry-After: 5`, never 500 (`database/availability.ts`).

| Variable | Default | Bounds | Meaning |
| --- | --- | --- | --- |
| `DATABASE_POOL_MAX` | 10 | 1–50 | Connections per function instance |
| `DATABASE_CONNECT_TIMEOUT_MS` | 5000 | 250–30000 | Wait for a free pool connection |
| `DATABASE_POOL_IDLE_TIMEOUT_MS` | 10000 | 1000–120000 | Close idle connections after |
| `DATABASE_STATEMENT_TIMEOUT_MS` | 8000 | 500–120000 | Per statement, server side |
| `DATABASE_LOCK_TIMEOUT_MS` | 3000 | 100–60000 | Per lock wait, server side |
| `DATABASE_IDLE_IN_TRANSACTION_TIMEOUT_MS` | 15000 | 1000–120000 | Abort a transaction left idle |

Sizing the pool:

Fresh partner grants use a dedicated primary login and one process-wide pool
(`blast-partner-verifier`) with at most two connections per backend API process.
Budget those connections alongside the primary pool and any reporting, worker
or other dedicated connections. Acquisition is bounded at 1,000 ms, statements
at 500 ms, client queries at 750 ms and verifier lock waits at 100 ms.
Monitor acquisition failures alongside waiting counts. Partner admission and
verified-key endpoint quotas use Redis. PostgreSQL counters remain available
for other durable budgets and for eligible first-party reads when Redis is unset.
First-party unversioned paths reject partner keys and retain their own IP
controls. Other primary work uses the normal pool's longer budgets. Product
reads and upstream requests still have separate budgets;
a fast auth failure does not establish an end-to-end two-second failure bound.

- **Client connections.** Instances × `DATABASE_POOL_MAX` must stay under the
  pooler's 10,000. At the default of 10 that is 1,000 instances; 4 instances
  use 40 and 50 instances use 500. Even the upper bound, 50, leaves room for
  200 instances. Client connections are cheap: an idle one holds no backend.
- **Backends.** A client connection holds a PostgreSQL backend only while a
  statement or transaction runs, so what counts is how many run at once
  across all instances. Keep that below about 0.8 × the pooler's backend
  pool (0.9 × `max_connections`): about 80 at 0.25 CU, 160 at 0.5 CU, 320 at
  1 CU. When more run at once the pooler queues them (no error), and
  `query_timeout` bounds the wait. Instances × pool max is the worst case: 4
  instances × 10 is 40 backends, within even 0.25 CU; 50 × 10 is 500, which
  needs 2 CU if every connection were busy at once.
- **Hold time.** A request holds its connection for every round trip it makes
  on it. At today's ~75 ms, a three-round-trip transaction holds a connection
  about 225 ms, so 10 connections serve at most about 44 such transactions a
  second per instance, or about 133 single-statement reads. The 2026-09-25
  local flash-crowd run (4 instances × 5 connections, about 5 transactions per
  arrival) queued 130–150 requests per instance for 1.3–1.5 s while
  PostgreSQL had 0–1 active backends: the connections sat idle in transaction,
  waiting on the app between statements. Each round trip removed is one such
  wait fewer, and in production each is also a 75 ms network round trip.
  Co-locating the functions with the database (see above) cuts a round trip
  to a millisecond or two and remains the biggest lever; fewer round trips and
  a larger pool only soften the distance.

Watch `db.pool` (`waiting`, `maxWaitMs`) and `db.acquire` in the logs, and
`db.read_retry` for reads resent after a dead connection.

## Single Render Postgres instance

Set `BLAST_RENDER_POSTGRES_HOST` to the exact public Virginia Postgres hostname
shown by Render and `BLAST_RENDER_APP_DATABASE` to the application database name.
Set `BLAST_RENDER_READER_LOGIN` on services that read committed chain data.
Give that login read access to the required tables and views. Keep separate writer,
watcher, partner-verifier and migration logins. Use port 5432 and
`?sslmode=verify-full` on each URL. Restrict external database access to authorized
clients. Configure `BLAST_RENDER_REPORTING_DATABASE` on the reporting publisher
and API for their separate logical database on the same instance. On both services
set `BLAST_RENDER_REPORTING_READER_LOGIN`, `BLAST_RENDER_REPORTING_WRITER_LOGIN`
and `BLAST_RENDER_REPORTING_SOURCE_LOGIN` to three distinct role names. Give the
API only reporting reads, the publisher only reporting writes and the collector
only its required application reads. Verify the API role's effective privileges
in both databases, including functions that run as their owner.

Configure and test these settings together for each service. Keep the existing
Neon configuration available during migration. After Render accepts a production
write, any release rollback must continue using the database with those writes.
Before that first write, deploy and exercise a recovery release for each service
using Render. Start with its currently deployed application version, add the
reviewed database connection support and preserve its existing workload settings.
Record the tested commits and confirm they can read data committed on Render.
Keep writers fenced if no verified recovery release is available.

## Shared Neon runtime

The launchpad adds blast-infra, the Rust checkpoint indexer, to the same
database. There is still one Neon project, one production branch and one
logical database: blast-infra writes the chain tables, the web app writes its
own tables, and both read through it. What is new is a same-region **read
replica** that takes the terminal's chain joins off the primary.
`packages/core/src/modules/database/topology.ts` validates endpoint identity
and region (`NEON_REGION`, beside `VERCEL_REGION`). The compute table below is
the planning baseline; nothing in code provisions or enforces compute size.
A dated observation (2026-10-23) saw the primary at up to 8 CU, with the
cost-ceiling approval unconfirmed; it is historical and was not rechecked
during local-only work.

### Computes and region

| Compute | Endpoint use | Autoscaling | Scale to zero |
| --- | --- | --- | --- |
| Primary (read-write) | blast-infra ingestion and migrations (direct); web writes, consistency-sensitive, social and moderation reads (pooled); the watcher (its own small pool); web migrations (direct) | 1–4 CU planning baseline; historical 1–8 CU observation requires cost approval | off |
| Read replica | web chain joins: search and thesis over blast-infra's `chain_read_v1` views (pooled) | 0.5–4 CU | allowed outside launch windows |

- Both computes are in Neon **aws-us-east-1**, beside Vercel **iad1**
  (`apps/web/vercel.json`) and blast-infra's host. In a production deployment identity
  the web app refuses an endpoint that is not a Neon host in that region.
- **Launch-window condition.** For a launch window, and from 30 minutes
  before it, set the replica's minimum to **1 CU** and turn its scale to zero
  off, so the first chain joins do not wait for a cold or undersized replica.
  Return it to 0.5 CU afterwards.
- Primary and replica scale independently; so do their pools
  (`DATABASE_POOL_MAX`, `DATABASE_REPLICA_POOL_MAX`, each 1–50, default 10)
  and blast-infra's (`DATABASE_POOL_MAX` plus 16 history reads on the
  primary's direct endpoint). Keep blast-infra's direct connections plus the
  pooler's backend pool under the primary's `max_connections`.

### Endpoints

| Variable | Endpoint | Used by |
| --- | --- | --- |
| `DATABASE_URL` | primary, pooled (`-pooler`), `sslmode=verify-full` | `primaryPool()`: `databaseFor("write" \| "consistent-read" \| "social" \| "moderation")`, and a thesis join's primary fallback |
| `DATABASE_REPLICA_URL` | read replica, pooled, `sslmode=verify-full` | `replicaPool()`: `databaseFor("search" \| "thesis-join")`, through `readChainJoin` |
| `DATABASE_MIGRATION_URL` | primary, direct, a different login, `sslmode=verify-full` | `npm run db:migrate` and `db:reset` |
| `BLAST_INFRA_ORIGIN` | blast-infra's origin, server-only: one bare http(s) origin, https in production, naming a DNS host or IP address; a wildcard or other host character is refused (`NEXT_PUBLIC_BLAST_INFRA_ORIGIN` is no longer read) | every server read of `/v1` (`defaultMarketDataDependencies`, the market routes, the presale readers) |
| `BLAST_INFRA_API_KEY` | secret: 32 to 512 printable characters, sent as `x-blast-infra-key` to `BLAST_INFRA_ORIGIN` only (`blastInfraFetch`) | every server and worker request to blast-infra |
| `WATCHER_DATABASE_URL` (the watcher's own process) | primary, pooled, `sslmode=verify-full`, the watcher login | the watcher only; see [The watcher](#the-watcher) |

`WORKLOAD_ROUTES` (`modules/read-routing/resources.ts`) is the one table of
which workload goes to which compute or to blast-infra; `databaseFor` takes
pools from it and nowhere else.

Application Node pools and the partner release gate's cleanup pool send exactly
one `sslmode=verify-full` for Neon, including direct operator/migration connections. Legacy sealed URLs with exactly
one `sslmode=require` are normalized in memory before validation and driver
construction; their stored secrets, endpoint, region, database and login are
preserved. This pins certificate and hostname verification instead of relying on
the driver's changing interpretation of `require`. Hostname-blind `verify-ca`,
`prefer`, `disable`, `no-verify`, duplicate TLS modes, `uselibpqcompat` and query
parameters overriding the URL's host, port or login are refused. New operator
URLs should explicitly use `verify-full`. Local PostgreSQL fixtures need no TLS.

Each accessor fails closed: a missing endpoint throws, and so does one that is
the wrong kind (a direct host in `DATABASE_URL`, a pooler in
`DATABASE_MIGRATION_URL`), that names the primary as the replica, another
database, another region or endpoint, or plaintext. Nothing falls back to
another endpoint, and messages name the variable, never the URL. None of the
database variables has the `NEXT_PUBLIC_` prefix, so none reaches a client
bundle; metrics carry error labels only. Without live Neon credentials every
database accessor stays unconfigured and throws.

### Logins and roles

blast-infra's `2026-09-30-000000_database_roles` and the web app's
`0030_runtime_roles` create the same NOLOGIN roles; logins hold them:

| Role | May | Login that holds it |
| --- | --- | --- |
| `blast_indexer` | own the chain tables, write them, create each month's partitions (CREATE on `public`) | blast-infra's engine login (`blast_engine`) |
| `blast_migration` | holds `blast_indexer`: chain schema changes | the migration login (`blast_migrator`), which also owns the web tables it created |
| `blast_web` | read and write every `mission_control_*` table but the worker's and draw crew numbers; read blast-infra's `chain_read_v1` views. The launchpad's social tables (`0036_launchpad_social`) are insert-only: a post's visibility is its only updatable column, and only search rows can be deleted | the web runtime login in `DATABASE_URL` |
| `blast_replica` | read the `chain_read_v1` views for the thesis and search joins' launch identity. `0036_launchpad_social` also grants it SELECT on the launchpad's posts and search rows, which no read uses any more: posts, visibility and search rows are read on the primary (see [social](../launchpad/social.md#public-reads)); revoking that grant needs a migration (follow-up). Never the social author identities | the login in `DATABASE_REPLICA_URL` |
| `blast_watcher` | read the `chain_read_v1` views; read and write the operational worker's tables (`0035_operational_worker`: leases, job state, Coin Registry registrations), which no other role may use | the watcher login (`blast_watch`) in `WATCHER_DATABASE_URL` |
| `blast_social` | read the `chain_read_v1` views. Unused: social writes go through the launchpad mutation guard on the web runtime's pool, so the social tables are `blast_web`'s (see [social](../launchpad/social.md)) | no login holds it yet |

Nothing else is granted: the web, replica, watcher and social roles cannot
read or write a chain table (blast-infra's migration
`2026-09-30-100000_chain_read_views` grants them only its views), create a
table, TRUNCATE or ALTER, or read the migration ledger, and blast-infra
cannot read a web table. `runtime-roles.integration.test.ts` checks each role
against PostgreSQL. A migration that adds a web table grants it to
`blast_web` (`SELECT, INSERT, UPDATE, DELETE`); the same test fails until it
does. The web migration never revokes `blast_indexer`'s CREATE on `public`.

Once, as the migration login (Neon: the database owner):

```sql
CREATE ROLE blast_app LOGIN PASSWORD '<generated>';     -- DATABASE_URL
CREATE ROLE blast_reader LOGIN PASSWORD '<generated>';  -- DATABASE_REPLICA_URL
CREATE ROLE blast_watch LOGIN PASSWORD '<generated>';   -- WATCHER_DATABASE_URL
-- after both apps have migrated once:
GRANT blast_web TO blast_app;
GRANT blast_replica TO blast_reader;
GRANT blast_watcher TO blast_watch;
```

Roles and logins are cluster-wide, so the replica has them too.

### The watcher

The watcher is its own process, not a Next.js route, so it never shares the
web runtime's login or pool. It connects to the **primary**, never the
replica: what it watches must see the latest commit.

- Endpoint: the primary's **pooled** endpoint in `WATCHER_DATABASE_URL`, as
  `blast_watch` (holds only `blast_watcher`), `sslmode=verify-full`.
- Pool: at most 2 connections (`WATCHER_DATABASE_POOL_MAX`, 1–2, default 2),
  the same statement, lock and idle-in-transaction timeouts as the web runtime
  (`DATABASE_*_TIMEOUT_MS`), and no session state (transaction-mode pooler):
  its leases are rows, not advisory locks.
- The watcher today is the operational worker (`npm run worker -w @blast/workers -- blast-keeper`,
  [docs/deploy/workers.md](../deploy/workers.md)).
  One process per signer key is active; a second is an idle standby (a lease
  row keyed by the signer), so it adds no connections in use.
  `watcherPooledUrl` and `watcherPoolSettingsFromEnvironment` read its
  endpoint and pool; the web app never does.
- If a watcher ever needs session state (LISTEN, a session advisory lock), it
  moves to the primary's **direct** endpoint with one connection, and that
  connection counts against the primary's `max_connections` beside
  blast-infra's.
- Its responses and endpoints are never public-cacheable (`watcher` class
  below).

### chain_read_v1 views

blast-infra publishes and owns the versioned chain read views (blast-infra migration
`2026-09-30-100000_chain_read_views`, blast-infra `docs/deploy.md`), and they are the
only chain relations the web app reads:

- `chain_read_v1.coins`: coin type, Coin Registry name, symbol, description
  and icon, decimals, launcher, creator, current pool, creation checkpoint
  and time;
- `chain_read_v1.pools`: pool key, venue, pool id, coin, quote, lifecycle,
  creation checkpoint and time;
- `chain_read_v1.watermark`: the indexed network and SDK deployment
  fingerprint, the chain id, the committed checkpoint and its timestamp, the
  database's observation time and the lag. Every chain read takes its
  provenance from it, on the replica or the primary.

Market numbers (reserves, supply, prices) are not in the views: they come
from blast-infra's `/v1`, and the web app never recomputes them in SQL.
`assertChainReadThroughViews` (`database/modules.ts`) refuses a chain join
that names a blast-infra table, and PostgreSQL refuses it too.

The web app's own `chain_v1` views, which earlier releases created after
migrating, are retired: migration `0034_chain_read_views` drops them, and
`npm run db:migrate` no longer creates views.

**Rollout order across the two repositories.**

1. blast-infra first: set `BLAST_NETWORK` and `BLAST_DEPLOYMENT_FINGERPRINT`
   on its host, then redeploy it (blast-infra `docs/deploy.md`); its migration
   `2026-09-30-100000_chain_read_views` publishes `chain_read_v1`. The old web
   release keeps reading `chain_v1`, whose views run as the migration login
   that created them.
2. Then the web release that reads `chain_read_v1`, with `npm run
   db:migrate` (`0034_chain_read_views` drops `chain_v1`).

A web release with `0034` deployed before blast-infra's migration finds no
`chain_read_v1`, and every search and thesis join fails with 42P01 until
blast-infra migrates. **Rollback reverses the order:** first roll the web app
back to a release without `0034` and run its `npm run db:migrate`, which
recreates `chain_v1` through the migration login (`0034`'s down restores
nothing); then roll blast-infra's `chain_read_views` back. Rolling blast-infra
back first leaves a web release with `0034` without any chain contract. A breaking view change ships
from blast-infra as `chain_read_v2` beside `chain_read_v1`; the web app moves
to it, then blast-infra drops `chain_read_v1`.

### Read routing

`modules/read-routing` decides where each read goes (`WORKLOAD_ROUTES`).
Freshness is chain time: how long ago the source's committed checkpoint was
produced. That age includes blast-infra's own delay. When the replica is
outside a resource's policy, the rule is exactly:

- **Replica lag** (`replica-lag`): the primary's checkpoint is strictly ahead
  of the replica's **and** the primary itself is within that resource's
  policy. Only then may a chain join move to the primary.
- **Indexer lag** (`indexer-lag`): every other case with both reachable: the
  primary's checkpoint is equal, or ahead but the primary is also outside the
  policy (blast-infra lagging, catching up or halted). The join stays on the
  replica, stale; the primary gets no chain-join query.
- `primary-unavailable` when the primary cannot be probed or fails the join
  (the replica answers, stale), `replica-unavailable` when the replica
  cannot answer, and `no-checkpoint` before blast-infra's first checkpoint.

| Resource | Host | When the host lags or fails |
| --- | --- | --- |
| discovery market facts, market reads, live updates | blast-infra `/v1` | lag above 30 s (the answer's own `provenance`): **Stale** with the lag and checkpoint; starting (`not_ready`), unreachable, 5xx, no checkpoint yet, an answer without a valid `provenance`, or one about another deployment (`BLAST_NETWORK`, `BLAST_DEPLOYMENT_FINGERPRINT`): **Unavailable** |
| search | replica for chain identity; primary for the theses group's posts and search rows | chain identity: checkpoint older than 10 s: **Stale** on the replica with its age and reason (`replica-lag`, `indexer-lag` or `primary-unavailable`), up to 120 s; beyond that or before the first checkpoint: **Unavailable** with the reason; replica down: **Unavailable** (`replica-unavailable`); the chain join never runs on the primary. Theses group: its posts and search rows are read on the primary (a hidden post stops matching at once), so a primary outage makes that group alone **Unavailable** (`social-unavailable`) while the launch groups answer |
| thesis join | replica for chain identity; primary for posts | chain identity: checkpoint older than 5 s with `replica-lag` (primary strictly ahead and itself within 5 s): a **fresh primary** read; with `indexer-lag` or `primary-unavailable`: the replica's answer, **Stale**; replica down: a primary read marked `replica-unavailable` (**Stale** if the primary is older than 5 s); before the first checkpoint: **Unavailable**. A launch's posts and their visibility are always read on the primary, so a hidden post leaves at once; a primary outage makes the list **Unavailable** (`social-unavailable`, 503 with `Retry-After`) |
| social, moderation, consistency-sensitive reads | primary | database unavailability: 503 with `Retry-After` |

Every result carries its provenance (`Provenance`, the launchpad contract's
shared shape): source, `network`, `deployment` (the canonical SDK's
deployment fingerprint), `checkpoint` and its `timestampMs`, when the source
observed it (`observedAt`), its age (`lagMs`), and the reason for any
degradation. blast-infra puts it in every `/v1` answer and WebSocket frame;
a database gives it through `chain_read_v1.watermark`. With `BLAST_NETWORK`
and `BLAST_DEPLOYMENT_FINGERPRINT` set, an answer about another deployment is
Unavailable. An Unavailable result has no
data: never a zero, an empty list, or a value recomputed in SQL. There is no
Next.js fallback for market data.

A database's position is one pooled statement: `pg_is_in_recovery()` and
`chain_read_v1.watermark` (network, deployment fingerprint, checkpoint, age on that database's clock),
cached per instance for a second. A replica whose WAL receiver or replay has
stopped keeps its old checkpoint, so its age grows past the policy even when
PostgreSQL reports everything received as replayed
(`replica-streaming.integration.test.ts`, `npm run test:integration -w @blast/server -- src/modules/read-routing/replica-streaming.integration.test.ts`).
A replica endpoint that is not in recovery is a configuration error.
A `/v1` refusal (4xx) has no body provenance and takes the engine's from
`/v1/status`, read once per origin per second.

**For T-034 to measure (indexer lag against the policies).** Because
freshness includes blast-infra's delay, its normal provider and commit delay
counts against the 5 s thesis and 10 s search policies: measure that delay
(`blast_checkpoint_lag_seconds`, `chain_read_v1.watermark` age on the primary) and
how often each policy trips on indexer lag alone. During a long blast-infra
halt search is Stale until its checkpoint is 120 s old and then Unavailable,
and thesis joins stay Stale on the replica; confirm those outcomes and
thresholds are acceptable to the product, or change the policies.

### CDN caching

`withCachePolicy(request, class, response)` sets `Cache-Control` on the web
app's responses. Only an anonymous (no cookie, no `Authorization`) GET or
HEAD of `chain-derived` data answered 200 without `Set-Cookie` gets `public,
max-age=0, s-maxage=10, stale-while-revalidate=30`. Social, authenticated,
moderation, mutation, watcher and preflight responses, errors and outages get
`private, no-store`. blast-infra's `/v1` keeps its own headers (`no-store`,
or `public, s-maxage=3600` for settled candles); the web app does not proxy
or rewrite it.

The CDN keys a cacheable response by deployment and URL. A route that returns
public chain-derived data therefore puts in its path or query everything its
body depends on: a representation version (for example `/api/launchpad/v1/...`)
so a changed body shape never serves an old one, and no per-viewer input. The
body carries its provenance (checkpoint, age, status), so a Stale answer is
marked as such for as long as the CDN keeps it (10 s plus 30 s of
revalidation). Nothing cached can authorize a transaction: mutations, their
preflights and anything carrying identity are `private, no-store`.

### Initial replay and backfill

- blast-infra's initial replay from the launch checkpoint runs, and
  `/v1/health` answers `ok`, **before** the web app admits users to the
  launchpad. Until then market reads are Unavailable (`not_ready`).
- A later catch-up or backfill runs through the same engine into the same
  database, on the primary's direct endpoint: set blast-infra's
  `INGEST_CONCURRENCY` (for example 4) for its duration, start it outside
  launch windows, and unset it afterwards. blast-infra refuses a migration
  URL on another server or database. Never point a second engine or a
  scratch copy at the web app's readers: there is one canonical store.

### When to split the database

One Neon project stays. A split into separate projects (for example chain
data apart from social data) is considered only when all of these hold:

1. **Preconditions are in place.** Chain joins already run on the replica
   (and more replicas were tried), and the slow queries behind the signal
   were tuned (plans, indexes, round trips) and measured again.
2. **A measured signal persists** on production-shaped load (T-034's capacity
   runs, or production metrics over a launch window) against the approved
   social and indexer SLOs, with the evidence recorded beside the decision:
   - primary saturation: CPU or memory at the 4 CU maximum while social
     write latency (`db.transaction` p95) misses its SLO;
   - WAL volume: blast-infra's commit rate drives replica lag past the
     search and thesis policies at the replica's maximum, where replica lag is
     the real replication delay: Neon's replica lag metric for the read
     replica. Not the `chain_read_v1.watermark` age, which also counts indexer
     delay, and not a chain-time gap between the two checkpoints, which
     grows with blast-infra's catch-up speed;
   - backfill: a throttled blast-infra catch-up (`INGEST_CONCURRENCY`) still
     pushes social writes past their SLO, or cannot finish in its off-peak
     window;
   - vacuum: autovacuum on the chain tables cannot keep up (dead tuples,
     wraparound margin) without hurting social writes;
   - write contention: social writes wait on locks, I/O or connections that
     indexer commits hold (`blast_commit_seconds` beside `db.transaction`).
3. **Or a policy requires it, independently of load:** chain and social data
   need different restore points or recovery objectives, different
   retention, or a security or compliance boundary that one database with
   role grants cannot meet.

Numbers such as "70% CPU for 15 minutes" or "p95 doubling during ingestion"
are examples of how to state a signal, not the thresholds; the SLOs decide.
A split would also split the roles, grants and `chain_read_v1` contract above.

## Card images

`GET /card/<id>/image` serves the share image of a published card, public, for
link previews, through one `CardImageService` per function instance
(`card-images/service.ts`).

Each render is keyed by card, format and a digest of the canonical record plus
`CARD_RENDERER_VERSION`. A request is served from this instance's memory, then
from the object store (found through the `mission_control_card_images`
catalog), and only then rendered, written to the store and catalogued.
Concurrent requests for one key on an instance share one load. Store and
catalog failures are logged as `card.image.store_error` and degrade to serving
the fresh render without persisting it.

### Store selection

| Variable | Default | Meaning |
| --- | --- | --- |
| `BLOB_READ_WRITE_TOKEN` | unset | Use Vercel Blob. Wins over `CARD_IMAGE_DIRECTORY` |
| `CARD_IMAGE_BLOB_ACCESS` | `private` | Access for written blobs: `private` or `public` |
| `CARD_IMAGE_DIRECTORY` | unset | Use a local directory (development and load tests) |

With neither store set, renders live only in each instance's memory and every
new instance renders again.

Keep `CARD_IMAGE_BLOB_ACCESS=private` in production. Each blob's URL is stored
in `mission_control_card_images.url`, and the owner route persists previews of
cards that are not published yet. With `public`, anyone who learns a blob URL
can fetch that image without a session. Private blobs are read server-side with
the token and their URLs never reach clients. Blob reads time out after 5 s,
writes after 10 s.

### Per-instance limits

| Variable | Default | Bounds | Meaning |
| --- | --- | --- | --- |
| `CARD_IMAGE_MEMORY_CACHE_BYTES` | 67108864 (64 MiB) | 0–1073741824 | PNG bytes kept in memory, least recently used out first; 0 disables |
| `CARD_RENDER_CONCURRENCY` | 2 | 1–8 | Renders running at once |
| `CARD_RENDER_QUEUE` | 16 | 0–64 | Renders allowed to wait for a slot |

A render costs about 2 s of CPU on one vCPU and produces 0.6–2.4 MB of PNG from
an SVG that can embed an avatar of up to 5 MB. Only renders take a slot; memory
and store hits never wait for one. A render is shed when every slot is busy and
the queue is full, or when it has waited 10 s without starting. Both routes then
answer `503` with `Retry-After: 5` and `Cache-Control: no-store`, and
`card.render.shed` logs `reason` (`queue_full` or `wait_timeout`), `active` and
`waiting`. `card.render` logs `waitMs` next to the render's `durationMs`.

Raise `CARD_RENDER_CONCURRENCY` only with the function's vCPU count: more
renders than cores share the CPU and each one takes longer. Raise
`CARD_RENDER_QUEUE` when sheds come in short bursts that the instance would
clear within a few seconds.

The public route also remembers, per instance, the record digest of each card
it has served as published (up to 20,000 ids, least recently used out first,
about 5 MB). Publication is never undone and card records are immutable, so a
remembered card whose image is still in memory is served without a database
query. Unknown and unpublished ids are never remembered: they are looked up on
every request.

### CDN headers

- A published card's image: `Cache-Control: public, max-age=86400,
  s-maxage=31536000, immutable`. The CDN keeps it a year, browsers a day.
- Not found (unknown or unpublished) and 503: `no-store`, so publishing a card
  or recovering from a shed takes effect on the next request. Every 503, shed
  or not, also sends `Retry-After: 5`.

The app emits the public URL as `/card/<id>/image?v=<CARD_RENDERER_VERSION>`
(`publicCardImagePath`) in the card page's Open Graph and Twitter metadata and
its `<Image>`. The route ignores the query, and the proxy and route policy match
on the pathname only. The CDN caches by the full URL, so a new renderer version
is a new cache entry.

### Taking down a published card image

The public image is cached hard: the CDN keeps
`/card/<id>/image?v=<version>` for a year (`immutable`), browsers for a day,
and each instance serves a card it remembers as published from memory. To
take one down:

1. Unpublish the card: `UPDATE mission_control_cards SET published_at = NULL
   WHERE card_id = '<id>';` (the card record is immutable; `published_at` is
   not). The card page then answers 404 and stops linking the image, and the
   image route answers 404 on every instance that does not remember the card.
   The member's next Share on X publishes it again.
2. Redeploy, so no instance still serves it from memory.
3. Purge the image path, `/card/<id>/image` with each `?v=` it was served
   under, in the Vercel dashboard (Caching). Until then the CDN keeps serving
   it without reaching the app. Bumping `CARD_RENDERER_VERSION` is no
   substitute: it changes the URL the app links for every card, but the CDN
   still answers the old URL.

Copies X and other sites fetched for link previews, and browsers' day-long
copies, are outside Blast's control.

### Changing the card artwork

1. Change the artwork, edition backgrounds, SVG layout, fonts or rasterizer
   settings.
2. Bump `CARD_RENDERER_VERSION` in `card-renderer/version.ts`, for example to
   `season-zero-card-renderer/3`. `npm test` fails until you do: the "renderer
   inputs are pinned to the renderer version" test fingerprints those inputs.
   Record the new fingerprint and version in that test.
3. Deploy. Every digest changes, so each card renders again on its first
   request, within the render slots. Expect `card.render` and some
   `card.render.shed` for a while after the deploy. Old store objects and
   catalog rows stay behind and are no longer served.
4. Card pages served after the deploy point at `?v=<new version>`, so the CDN
   and crawlers fetch the new image. Posts already on X link to the card page;
   X picks up the new image when it next reads that page's metadata.

# Bun backend API

Bun 1.4.2 serves public partner reads, private account operations and admin
operations in one deployable application. Shared business logic lives in
`packages/server`; it imports `packages/core` and has no Next.js, React or web
application dependency. Rust retains ingestion and the existing hot memory reads.
Workers and the gas pool stay in TypeScript. A develop-only Render service is
provisioned; final merged-release verification and production rollout remain open.

```mermaid
flowchart LR
  Users[Web frontend] --> Web[Next.js UI and signed HTTP adapters]
  Partners[Partners with API keys] --> API[Bun backend]
  Web --> API
  Admin[Admin frontend] --> Gateway[Same-origin admin session proxy]
  Gateway --> API
  API --> Primary[Neon primary: authorization and admin writes]
  API --> Reader[Neon reader: public SQL reads]
  API --> Redis[Redis: atomic admission and read cache]
  API --> Rust[Rust hot read API and single indexer]
```

Next.js retains browser-facing route URLs as thin signed HTTP adapters. The Bun
backend owns the migrated account/session business handlers, including
`/api/social/me` and account creation; it uses the existing session credentials
and primary account records. Coin-page SSR uses one signed, bounded backend read
with a closed lossless bigint/byte-array format. Gateway signatures authenticate
the forwarding context; each owner still verifies user credentials and policy.
No account or session is recreated or rotated. Browser admin calls use the admin
website's authenticated same-origin gateway; its operator bearer stays server-only.

Account, financial workflow, card/share, API gate and maintenance business owners
now live in the backend. Thin Next routes retain their public URLs, signed
forwarding and cookie/page orchestration. Final import cleanup, combined runtime
verification and cold production packaging remain release gates; individual
passing suites do not establish completion of the whole architecture. The shared
admin password without named operators/MFA remains an accepted security gap.

The backend serves no SSE: browsers read live market data from the hints
process's WebSocket. On drain the hints process closes its live sockets spread
over 5 s, so browsers reconnect gradually; actual API work still completes
before shutdown.
Readiness has a separate
bounded, coalesced dependency probe lane and retains dependency/draining failures.

Private contracts name their owner resource independently of wall-clock budgets.
Uploads and image renders retain two permits per class. Trading has its own
lanes inside the aggregate cap (at most eight by default): quotes keep four
permits, two running on the executor's warm workers (reserved) and two waiting
up to a second for one, and trade submissions keep their four permits, two
reserved. Other expensive work is admitted only while
trading's unused reserved permits stay free (four of eight). Small replicas
reserve less, one permit per lane in turn, keeping two for other work. The
remaining provider-heavy and conservatively bounded bulk workflows share four
permits; allowlist imports retain their one-permit bulk sublimit. Wallet fanout
stays in the provider lane. The audited profile-edit GET/HEAD performs a DB projection
read and uses ordinary admission despite its 60-second budget. Other long
workflows remain bounded until their owner costs are assessed; receipt rendering
retains its existing four-workflow limit rather than changing its contention.

`BLAST_BACKEND_MAX_HINT_STREAMS` is optional: default 200, integer range 1–1,024
per hints replica. It caps the live sockets on the market relay. The maximum derives from a 64 MiB
queue payload budget per relay: 1,024 clients × 64 queued chunks × at most 1 KiB per encoded chunk. Slow readers close
before exceeding 64 chunks; every outgoing frame has the byte bound. This budget
excludes JavaScript/runtime overhead, Bun/kernel socket and proxy buffers, and
bandwidth. One upstream is shared per process. A local check on 2026-11-25
measured about 35 KB a socket idle and 60 KB under traffic, with CPU running out
before memory; confirm on the deployed plan before raising the configured value.

## Source organization

`src/main.ts` starts the API. `src/hints-main.ts` starts the separately authorized
hints process. Each entry point delegates to its process startup module.

| Module | Owns |
| --- | --- |
| `app/api/` | API startup, caller admission and Effect HttpApi composition |
| `app/hints/` | Hints startup, live socket and readiness |
| `app/config/` | Shared transport and fleet configuration |
| `app/server.ts`, `app/health-http.ts` | Shared HTTP composition and the Effect health probes |
| `data/api/`, `features/` | Effect HTTP contracts and feature handlers |
| `transport/server.ts`, `transport/http.ts` | Bun sockets, request admission and transport response headers |
| `transport/request.ts` | Target validation, ingress identity and gateway authentication |
| `transport/admission.ts` | Process capacity and drain |
| `transport/private-admission.ts` | Expensive private work and reserved trading capacity |
| `transport/lifetime.ts` | Deadlines, cancellation and permits through body settlement |
| `transport/health.ts` | Coalesced readiness probes in a separate admission lane |
| `transport/private.ts`, `transport/cron.ts` | Authenticated capability adapters to shared server owners |

ESLint keeps API and hints wiring separate. Shared app modules can be used by
either process. The app supplies handlers to transport, and transport stays
independent of process wiring and feature handlers. Bun access lives in transport.

Business workflows, provider integrations and named persistence operations remain
in `@blast/server`; shared route and security contracts remain in `@blast/core`.
Add behavior to its existing owner and keep these adapters focused on transport.
A permit is released only after response and registered work settle, including
work that ignores cancellation. Partner scheduling metadata never grants access:
each admitted key still receives fresh primary authorization.

Run `npm run format -w @blast/backend-api` to fix lint and formatting, or
`npm run format:check -w @blast/backend-api` to check both without writes.
The backend architecture CI gate runs the same style check.

### Framework boundary

Bun owns sockets, peer addresses and native body/idle limits. It passes raw Fetch
requests and peer context to the transport. The transport verifies gateway
signatures, enforces body limits and fills missing `nosniff` and request-ID
headers. Effect HttpApi dispatches admitted routes to their owners. Define new
contracts with Effect Schema. Preserve exact signed bytes and the authenticated
context when an owner must validate them before parsing. Reuse the shared owners for Privy JWT
verification, canonical ingress addresses and structured logging.

Backend startup and after-response failures use the shared Pino JSON format.
`backend.listening` goes to stdout with the process role. `backend.after_response_failed`
goes to stderr. Use stable event names and safe scalar fields such as role labels
or counts. Keep raw errors, request data, and credentials out of logs. Effect
HTTP access logging stays disabled so each request retains its existing transport
observations.

API admission owns shared quotas and the signed gateway proofs spent by those
decisions. Transport owns request authentication, reserved trading capacity,
and permit release after actual work settles. Response completion alone cannot
release work that ignores cancellation.

## Configuration and authority

Use `.env.example` for public URLs and secret placeholders. Keep private env files
ignored. Preserve existing database URLs, regions, deployment identity, network,
Privy app/verification key, wallet-session credentials, rate-limit subject pepper,
Redis namespace and counter identities.

### Hosted configuration

The web app selects its API with server-only `BLAST_BACKEND_API_ORIGIN`.
Browser live sockets use the separate hints process. See the
[hosting guide](../../docs/deploy/RENDER.md) for the two process entry points,
gateway settings and Render's shutdown allowance.

The primary verifies partner keys on every admitted use; public reads never
verify or touch user sessions. Ordinary public SQL reads use the
existing reader. There is no authorization cache or fallback to a different
primary. Production startup requires `BLAST_DEPLOYMENT_TARGET`, a
`BLAST_DEPLOYMENT_BRANCH` outside production, and a matching
`BLAST_BACKEND_EXPECTED_QUOTA_NAMESPACE`. The latter is the existing derived
`quotaNamespace`, rather than a newly chosen value.

`BLAST_BACKEND_EXTRA_SITES` (optional, API and hints) lets another web
deployment, such as `https://dev.blast.fun`, use this backend. It is a JSON
array of `{"origin","target","branch"}` entries, for example
`[{"origin":"https://dev.blast.fun","target":"dev","branch":"dev"}]`. `target`
and `branch` are that site's Vercel `VERCEL_TARGET_ENV` and
`VERCEL_GIT_COMMIT_REF`. Its namespace is `quotaNamespace` of this backend's
`BLAST_REDIS_NAMESPACE` with them, which matches what that site's relays sign
only when the site has the same `BLAST_REDIS_NAMESPACE` and gateway secrets and
its own `NEXT_PUBLIC_SITE_URL` (the origin above). Holding those secrets, that
site's code could sign as the primary, so trust it as you trust production.

The backend then accepts that site's first-party read proofs, private
envelopes and live-socket tickets. Each must match one site's origin and
namespace together, and its nonces, read quotas and per-IP socket counts use
that site's namespace. Partner proofs stay primary-only. A private browser
envelope from an extra site is refused if its Origin names any other site.
After the envelope check, private handlers see the request as the primary
site's, so their same-origin checks still compare against
`NEXT_PUBLIC_SITE_URL`, server-issued wallet challenges name the primary
origin, and their own route limits, including the global presale sponsor
budgets, still count under the primary namespace. Process capacity (in-flight
work, hint streams) is shared too. Unset or blank keeps one site. An invalid
value stops startup and names only the variable.

`BLAST_MAYAN_BRIDGE_OUT_DEV=1` allows Sui-to-Ethereum Bridge requests from
verified browser relays for `https://dev.blast.fun`. The same origin check
applies to settlement and sponsored execution. Apply migration `0174_mayan_bridge_out` and verify
the API build before enabling `NEXT_PUBLIC_MAYAN_BRIDGE_OUT_DEV=1` in the dev
web environment. The reverse bridge has its own 0.15 SUI gas cap. Verify the
gas pool accepts that limit before enabling the web flag.

The web server requires `BLAST_BACKEND_API_ORIGIN` for partner admission and
explicit first-party public-read adapters. Local workflows run the same Bun
backend at a loopback origin. Missing or invalid configuration returns a bounded
503; there is no local admission or public-handler fallback. The gateway performs no second key lookup or quota charge. Its separate
`BLAST_BACKEND_GATEWAY_SECRET` signs the exact method, target, original
credential digest, client address, quota namespace and timestamp. Public frontend
reads reject partner headers and strip cookies/Authorization before signing. Redis
atomically claims the nonce with the first admission; a refusal burns that nonce
without spending quota. Proofs grant no admin or user identity. Canonical private
owners independently verify the existing account/session credentials forwarded by
Next; a valid gateway signature does not replace that authentication.

Partner calls use fresh primary key/policy checks and existing atomic Redis
budgets, including on cache hits. First-party public reads are anonymous, skip
commercial partner budgets and retain IP/endpoint abuse limits. Their public data
is accessible anonymously and can be scraped within those limits; browser traffic
cannot be reliably attributed to a partner. Internal-tier partner
keys grant no operator authority.

Admin operations exist only in the backend, one row each in `OPERATOR_ROUTES`
(`packages/core/src/modules/backend-api/operator-routes.ts`). The admin website
authenticates its existing cookie, checks same-origin writes and injects the
existing `PRESALE_ADMIN_TOKEN`. The transport checks that bearer once, before
admission, for every row whose `auth` is `operator`; unknown `/api/admin` paths
are 404 before auth. Set the admin server's `BLAST_BACKEND_API_ORIGIN` before using this
backend architecture. There are no legacy Next admin aliases. Shared password
access, absent MFA and non-individual audit attribution remain open security gaps.

### Profile photo uploads

The backend owns `/api/social/me/profile/picture`. Set the server-only
`LAUNCH_ASSET_BLOB_READ_WRITE_TOKEN` on the backend to a token for the existing
**public** Blob store used by launch images and profile photos. Restart the
backend after changing it: the profile handler resolves its store once per
process. Setting it only on the Next frontend does not configure this owner.

Leave it empty when storage is unavailable. The profile read then returns
`upload_available: false`, and the upload endpoint refuses with
`picture_upload_unavailable`; name editing still works. A failed storage write
also refuses without replacing the current photo. `BLOB_READ_WRITE_TOKEN` is
separate private card storage and must not be reused as a fallback. Never put
these tokens in browser configuration, committed env files or logs.

An operator must verify the existing public store and configure its token in
the backend environment before hosted uploads can work. Local adapter tests
prove normalization, authorization, persistence and refusal behavior; they do
not provision storage or establish hosted upload success.

## Resource and deployment limits

The transport passes raw requests to their owners. The application bounds parsed
headers and targets to 16 KiB, admin bodies to 8 KiB, total in-flight work to 64 by default,
and admin work to 4 within that total. Public and operator operations have a
four-second deadline. Ordinary private operations use 30 seconds; reviewed route
contracts explicitly select longer budgets where needed, up to 300 seconds.
Maintenance cron operations use 60 seconds. These deadlines cover body reading,
owned work and response streaming. Timed-out work that ignores cancellation
retains its permit until it settles. Separate bounded image/SDK workers release
their slots only after actual termination, and background work has no unbounded
queue.

Bun's ordinary socket idle timeout is five seconds. Recognized browser private
routes get an initial 40-second allowance; an authenticated selected private route
then uses its finite work budget plus ten seconds. For budgets beyond Bun's
255-second idle-timeout limit, only that authenticated request disables socket
idleness while the finite HTTP deadline still applies. Shutdown joins admitted
and background work. Its outer deadline is the maximum private/maintenance work
budget plus ten seconds, normally 310 seconds. Off Render, production keeps those defaults.

Any identity may set `BLAST_BACKEND_MAX_PRIVATE_WORK_MS=280000`. This caps actual private HTTP work
and its authenticated socket allowance, then derives a 290-second application
shutdown deadline, leaving ten seconds within a 300-second host allowance.
The optional cap accepts integer milliseconds from 180000 through 280000. On Render
(`RENDER` set), the API refuses to start without it: Render kills an instance
at most 300 seconds after SIGTERM, and the uncapped 310-second drain cannot fit
(#491). Existing contracts of 180 seconds or less, including the 90-second
financial operation deadline, remain unchanged. Omitting the setting elsewhere
preserves the original route budgets. This configuration alone does not verify
the host's shutdown behavior; the host must supply the matching allowance
(`blast-backend-api` sets Render's maximum, 300 seconds). Work ignoring cancellation retains admission until it settles
or the application's outer shutdown deadline terminates the process.

Bun exposes no documented equivalent of an absolute pre-header assembly deadline
or Node's socket cap. These application tests do not close that ingress gap.
Before deployment, require a verified reverse proxy with header/connection/rate
limits and slow-client protection. Choose `BLAST_BACKEND_INGRESS_MODE=direct`
for socket-address identity with forwarding headers ignored. In `trusted-proxy`
mode, configure `BLAST_BACKEND_TRUSTED_PROXY_CIDRS` (at most 32 explicit IPv4 /24+
ranges, /13+ inside 10.0.0.0/8, IPv6 /64+ ranges, or exact IPs). Only those peers
are trusted, and the key is the **last** `X-Forwarded-For` entry: the one the proxy
appended. Earlier entries come from the client and are ignored. Unknown peers and
an absent or invalid last entry fail closed. IPv4-mapped IPv6 normalizes
consistently. Private ranges are never auto-trusted. Measured on Render on
2026-11-25: proxy peers sit in 10.24.0.0/13, and Render appends to a client-sent
`X-Forwarded-For` rather than replacing it.

`/v1/live` reports process liveness. `/v1/health` bounds and coalesces Redis and
primary checks. Health is not proof of product readiness. Choose replica counts
within the aggregate primary/reader connection budget and provision a dedicated
least-privilege database role before rollout. The API accepts only
`CREATOR_CLAIM_SIGNER_KEY` for offchain creator-account attestations. Register its
32-byte Ed25519 public key in the launchpad RuntimeConfig before enabling account
claims. Transaction signer keys remain worker-only; the hints service rejects all
signer keys.

## Local verification

Use the integration harness to start disposable PostgreSQL and Valkey on
loopback. No chain transactions are needed.

```sh
npm run typecheck --workspace @blast/server
npm test --workspace @blast/server
npm run typecheck --workspace @blast/backend-api
npm test --workspace @blast/backend-api
npm run test:integration --workspace @blast/backend-api
```

Run the optional Effect diagnostics from the repository root after installing
dependencies. The first run downloads the pinned CLI. The check accepts the
backend's use of unstable APIs in `effect/http` and `effect/http-api`.

```sh
npm run lint:effect --workspace @blast/backend-api
```

The physical suite launches two actual Bun backend processes and a frontend
relay. It verifies fresh policies and revocations, exact shared quotas,
no double charging, anonymous public relays, operator commands and isolation,
and SQL-backed admin reads. Separate private identity integration verifies
genuine Privy and wallet sessions and existing non-null account preservation.
The Rust/gas-pool HTTP sources are loopback fixtures, so these tests establish no
hosted capacity or Rust correctness.

The mixed-load suite seeds 10,005 keys and covers cold/warm reads and anonymous
public traffic, including requests presenting credentials that the relay strips. It includes a 12 ms database/Redis RTT
profile, mid-run revocation, Redis recovery and process restart. Set
`BLAST_BACKEND_LOAD_DURATION_MS` for a longer sustained run; synthetic capacity
limits are distinct from production quota defaults. Optional
`BLAST_BACKEND_TEST_CGROUP=512` runs each Bun backend under a real 512 MiB cgroup
with sources/dependencies mounted read-only. RSS includes native allocation;
Node/V8 heap flags do not constrain Bun.

Build the production image with BuildKit and run `scripts/backend-image-contract.mjs`
without network or secrets. Its strict context excludes frontend runtime source, private environment files,
dependency trees and test artifacts. It admits only the explicitly hashed public
card-rendering asset allowlist; those files remain sourced in `apps/web/public`.
The packaged backend verifies their hashes and rejects extra assets. CI retains type,
contract, physical admission and production image gates. See `verification.md`
for earlier source-bound evidence; Node results there describe the earlier runtime
and are not Bun measurements.

Partner recognition requires migration `0131_partner_recognition_marker` and an
explicit `BLAST_PARTNER_CAPACITY_CONFIG` JSON document. There is no production
capacity default. Its tenant reservations must cover every active key's full
minute entitlement; their sum plus anonymous, unknown, preflight, admin and internal
reserves must fit the declared measured envelope. An absent configuration,
capacity deficit, missing role grant or incomplete registry fails closed.
Configure and enforce `maxReplicas` in the deployment before release; local
concurrency is conservatively divided by that maximum, without borrowing.

The primary recognition generation/revision marker is a database singleton.
All live backend replicas sharing that database must use the same capacity
fingerprint and recognition-store configuration. Different capacity documents
cannot operate independently merely by choosing different Redis namespaces:
competing reconciliation can invalidate recognition and refuse issuance. The
2026-10-26 cross-task collision was resolved by suspending the duplicate service;
this task retains the service above. Keep one coordinated configuration/store
across live replicas, or a separate database for an independent deployment.

For a reviewed preview with its own branch identity, set
`BLAST_PARTNER_RECOGNITION_NAMESPACE` to the existing registry's 64-character
lowercase hex recognition namespace. It defaults to `quotaNamespace` so existing
deployments retain their store. Every coordinator must still use the same quota
Redis, subject pepper and exact capacity document, and the total replica count
must stay within that document's `maxReplicas`. This setting changes only the
recognition store; gateway proofs, request quota counters and replay protection
retain the candidate's actual environment/branch namespace. Configure a dedicated
backend's expected quota namespace and site origin for that candidate; do not
replace its Vercel branch identity or reuse production counters. Limit frontend
credentials to the reviewed branch, protect private previews at the hosting
layer, and remove temporary preview credentials and services after the PR closes.

The configured operational `partner_read_global` ceiling replaces the old
600/minute ceiling **only in its cap**. Bucket name, version, global subject,
60-second window and Redis key are unchanged: existing usage is retained.
Per-key paid minute/day limits, key UUIDs, endpoint charging and internal
commercial exemption remain unchanged. The local fixture capacity document is
synthetic and is not a production sizing recommendation.

Redis recognition stores only an HMAC of the existing key hash and immutable
scheduling identities plus a configuration-bound operational key ceiling. No tier, validity or grant is cached. Every admitted known key is authorized freshly against
the primary. Complete-map unknown keys receive401 after their bounded abuse
admission, without SQL; an unready/corrupt map or uncertain connection gets503.
Preflight origins are scheduling metadata only and may remain permissive until
reconciliation; actual key/origin authorization is always fresh. All supported
issuers/importers and recognition-affecting admin writes must use the common
primary advisory-lock/precommit-publication owner. Out-of-band key imports are
unsupported until controlled reconciliation.

Before SQL, recognized traffic uses a per-key operational rate bound and a
bounded scheduler: round-robin tenant, then nonempty key queues, sharing two
fresh authorization workers. Aggregate queue and concurrency limits do not grow
with key count. A paid or revoked key cannot exhaust another key's pre-SQL
tenant/IP budget. After fresh authorization, requests can wait up to
`queueWaitMs` for a response slot under the configured tenant and per-key queue
bounds. The shared internal backlog can hold at most as many requests as it can
serve concurrently. Commercial minute/day, endpoint and tenant operational
counters are then admitted in one Redis transaction, after method/path/Origin
checks; a refusal spends none of these allowances. There is no tenant-IP
operational counter; internal calls use a separate bounded
physical rate counter and response lane. Mixed internal/paid tenants remain
supported. Commercial counters are unchanged. Internal authorization still
shares the two fair SQL workers; this supplies no independent SQL capacity or
guaranteed latency under a fleet-wide attack. `internalMaxInflight` and the
internal reserve are explicit deployment capacity, not commercial entitlement.

Administrative publication uses a bounded union of committed-before and
candidate-after identities/origins before COMMIT. Rollback can leave bounded
false positives, which never grant access. Primary generation/revision and the
Redis connection epoch detect stale restored metadata during controlled
startup/reconnect reconciliation. A process-owned singleflight recovery loop runs
every 1–5 seconds, independently of health polling, and is joined at shutdown.
Local Redis queue saturation refuses only that request; socket/epoch/protocol
uncertainty invalidates negative-membership authentication until handshake. A
valid conservative map remains readable during bounded snapshot preparation;
replacement validates its captured marker atomically. Precommit unions carry
a durable needs-trim bit, and a separately locked CURRENT primary snapshot
prunes them after commit. Recognized-origin preflights use a separate configured
reserve within the same total envelope and never grant data access or spend
unknown-key/commercial quotas. A selective Redis rewrite that preserves all
connections is outside that attested storage contract. Hosted noeviction,
durability, recovery and maximum-replica enforcement still need verification.
The current verifier and administrator use the existing shared primary role;
the new marker grants no PUBLIC access, but deployed verifier credential/role
separation remains an explicit security gap.

The canonical backend owns `/api/gate` refresh. Next keeps proxy/page cookie
orchestration and a thin signed transport. Set the same server-only
`BLAST_GATE_SECRET` of at least 32 characters on Next and Bun, including local
multi-process development. Refresh cookies use that shared key across processes.
Missing shared refresh configuration fails closed before database access. Preserve
the existing current and previous API gate keys.

`ADMIN_LOGIN_ADMISSION_TOKEN` authenticates only the exact login-attempt admission
endpoint. It must be at least 32 characters and distinct from the valid operator
`PRESALE_ADMIN_TOKEN`; absent, short or equal configuration fails 503 before body
parsing or quota work. Operator routes reject this narrow credential. Admin
middleware uses only the dedicated token and never falls back to the operator
token. Existing account/session/key/counter identities are unchanged; provision the
separate secret before release, without rotating existing operator or session
keys.

### Dedicated partner verification login

`PARTNER_VERIFIER_DATABASE_URL` is required. It names the same primary pooled
endpoint and database as `DATABASE_URL`, using a distinct login inheriting only
`blast_partner_verifier` (migration0132). That privilege role has schema USAGE
and SELECT only on the exact columns used for fresh key/origin checks. No key,
policy, recognition generation/revision or commercial counter changes occur.
Canonical readiness probes this real verifier pool, and shutdown closes it.

Verification retains two connections and existing deadlines. Recognition/admin
writes retain their existing primary control pool. Partner quotas live only in
Redis; a configured Redis failure never falls back or resets allowances.

Deploying requires separately provisioning a login, setting this server-only URL
and verifying its real membership/grants. Example files contain placeholders.
A distinct URL alone does not prove least privilege. The same Bun process
intentionally retains control credentials; this is connection authority separation,
not process isolation.

## Smart Money

Use `GET /api/social/home/smart-money` through the same-origin relay. The
[shared TypeScript contract](../../packages/core/src/modules/social/contracts/smart-money.ts)
defines the response. Choose one query per request.

| Surface | Query | Result |
| --- | --- | --- |
| Leaderboard | `?leaderboard=1` | Up to 50 wallets ranked by positive net realized USD, highest first. Ties use ascending canonical address. Use the array order for rank. |
| Trade tags | `?positions=900:1:0:0,900:2:0:0` | Up to 50 distinct activity IDs. Match by `position`, never by digest alone. Show a tag only for `smart: true`. |
| Chart | `?coin=<encoded coin type>&from_ms=<exclusive>&to_ms=<inclusive>` | Buys and sells by currently qualifying wallets. Use the same range as chart trades, up to 30 days. |
| Trader levels | `?coin=<encoded coin type>&levels=1` | Anonymous buy and sell aggregates and the latest 80 fills per group. |
| Wallet | `?wallet=<canonical 0x address>` | One visible address's score and verified profitable sells, including wins by an overall losing wallet. |
| Profile | `?callsign=maya` | Separate scores for qualifying public portfolio addresses and their profitable sells. The address fields are null. |

For `levels`, Smart Money uses the leaderboard's positive realized USD rule across Blast.
Top Traders includes the best 10% of visible, fully accounted profitable wallets
on this coin by realized USD, rounding up and breaking ties by address. Membership
is current at the read checkpoint and applies to prior trades, including full exits.
The two groups may overlap. Use total quote atoms divided by total token atoms
for the selected venues and quote, scaled like the chart. The recent markers are
a bounded sample independent of the full averages. This mode checks visibility and
scores together on primary. Over 50,000 fills or wallet positions returns 503 to avoid partial ranks.

Wallet and profile queries default to `outcome=win`. Set `outcome=loss` for
losses or `outcome=all` for all verified sales, including break-even sales.
Each wallet has buy, sell, win and loss counts. Unknown and break-even
results count as neither wins nor losses. Open a leaderboard row by its
`wallet` to avoid mixing a user's separate addresses.

For a shared card, keep the exact `position` in the share link and fetch
`?positions=<position>` when it opens. The fill has the current public
identity, coin, venue, time, transaction digest, quantities, proceeds,
average cost allocated to the sale, profit and percentage return. A losing
trade can be shared as well. If the row disappears or its cost becomes
unknown, withhold the result. A saved screenshot cannot be revoked.

Read `asOfMs` and `checkpoint` as the score's effective time. Results are
newest first. Pass the returned `next` as `before` with the same query until
it is null. A card page holds up to 30 sales. Chart pages examine up to 300
fills, so a page without markers can still have a continuation. A wallet
with newer activity waits for the worker. A missing row conveys no tag.
A 503 means coverage is unavailable or still catching up. Retry later.
The replica supplies history. On every uncached read the primary checks
sharing, profile membership and identity for the returned wallets.
Visibility changes can take up to ten seconds to leave the read cache.

The worker scores each address separately over the indexed PnL period.
A positive sum of realized USD gains and losses earns the tag. Chart
markers reflect that score at read time. Live and migrating Blast curves,
their graduated coins and migrated Blast presales qualify across indexed
venues. Test quotes and unrelated launches are excluded. Claims inherit
the unrefunded share of priced commitments. Buys add to weighted cost.
Each sale removes the average cost of its quantity. Open positions have
no unrealized contribution. The ledger supplies execution values. Network
gas and transfers have no assumed USD value.

`amount` and `quoteAmount` are integer atom strings. A missing fill
quantity has null `amount`, cost and profit. `usd`, `costUsd`,
`profitUsd`, `realizedUsd` and `returnPct` are decimal strings or null.
A return of `12.5000` means 12.5%. Keep unknown values separate from zero.
Unknown sale results withhold the aggregate tag. An independently priced
later sale can still produce a card. Unexplained inventory changes and
unavailable balances suppress gains for that coin. Native history nets
movements per checkpoint and cannot distinguish offsetting transfers
within a single checkpoint. Linked wallets require public sharing since
the first included activity and a public portfolio. Conflicting claims
suppress the address.

### Activation and recovery

1. Deploy the additive blast-infra `blast_pnl_inventory` view first. Verify
   `blast_watcher` can read it and the market and presale projections cover
   the same cut. Apply `0189_social_smart_money` before restarting the social
   worker and serving the API. Confirm replica SELECT on the three new
   relations and the backup role's ordinary public-schema coverage.
2. The existing fenced social worker backfills automatically, at most
   1,000 PnL rows per pass. The cursor and positions commit with the fills.
   Restarting resumes from the last commit. Check
   `SELECT value FROM social_smart_progress` for `ready`, `after` and `asOfMs`.
   Confirm advancing checkpoints, chart markers and a priced sale for
   each launch path before enabling consumers.
3. On a changed PnL start or deployment fingerprint the worker refuses to
   combine histories. For an approved rebuild, stop the worker and clear
   only `social_smart_positions`, `social_smart_trades` and the
   `smart-money` row of `social_worker_state` in one transaction. Restart
   and verify coverage again. To roll back, remove API consumers and stop
   the new worker before reverting the app migration and then the view.

### blast-infra's ranking switches

Two switches, both off by default, move the Home PnL board and Smart Money onto blast-infra's all-time
ranking (`chain_read_v1.account_pnl_rank` and `chain_read_v1.account_pnl_rank_wallets`). Set them in the
Render dashboard for the backend API and redeploy; `0` (or unset) turns each back off, and a value other
than `1`, `true`, `0` or `false` stops boot.

| Variable | On (`1`) |
| --- | --- |
| `BLAST_HOME_TRADERS_INFRA_RANK` | `GET /api/social/home/traders` ranks infra's listed accounts that are listable here by the PnL shown, as a rank among themselves (ties share a rank, starting at 1). PnL and `pnl_as_of_ms` are infra's, incomplete books included. Without a usable infra figure (null, or 0 on an incomplete book) they are the stored row's; with neither, the account is not listed. Holdings stay the stored rows'. Home's pro traders and Blast mode's Top traders filter (the board's first ten) follow it. |
| `BLAST_SMART_MONEY_INFRA_RANK` | `smart` (wallet scores, fills, the chart filter and the `levels` Smart Money group) is blast-infra's own label, `account_pnl_rank_wallets.smart_money`, and each page's `smartRule` is the rule infra stamped on it (`smart_money_basis`, `smart_money_cutoff`). `?leaderboard=1` lists exactly those wallets (visible ones with a worker record), by rank, with no 50 cut. While the label cannot be read, our copy of infra's rule applies (`realized_rank <= 10` with positive realized USD: `SMART_MONEY_RANK_CUTOFF`, `SMART_MONEY_MIN_REALIZED_USD`). Trades, figures and visibility stay the worker's. |

Each page says which Smart Money rule it applied: `smartRule` is `{ "basis": "net", "cutoff": 50 }` on the
worker's leaderboard read (the best 50 by positive net), `{ "basis": "net", "cutoff": null }` on its other
reads (any positive net), or infra's stamp (today `{ "basis": "realized", "cutoff": 10 }`) on every read on
infra's ranking. Read the rule from there rather than hard-coding it.

While a view is missing, unreadable or empty (for the board: no listed account with a figure), each surface
serves today's answer. Each surface checks this every 30 s per process, and a failed check counts as
unavailable until the next one. Any failed read, whatever the error, also falls back for that request and,
for that surface only, until the next check.

Nobody is dropped from the board: each check counts the accounts the stored ranking has and infra has no
listed row for. More than 5 (or 1%, if that is more) take the board back to the stored ranking at once. Fewer
are tolerated for 2 minutes, the lag of infra's refresh for a new account. Once the board has left, it returns
only when a check finds none missing.

The board never searches by wallet address. An account's wallet carries infra's tag only while its link to the
account is public; a wallet ranked on its own carries its own. Watch `social.account_pnl_rank`:

- `surface` (`board`, `smart_money`) and `outcome`: `infra` (with `age_ms`, how far infra's latest market cut
  is behind), `fallback` (with `reason`: `view_missing`, `no_privilege`, `empty`, `partial`, `read_failed`),
  or `stale`. The board adds `missing`, how many accounts infra has no row for. A failed read adds `cause`, its
  SQLSTATE or error name.
- Smart Money on our copy of infra's rule reports `outcome=infra` with `reason`: `rule_columns_missing`,
  `rule_stamp_unusable` (infra's stamp is not one realized rule on every row) or `label_read_failed`.
- `outcome=stale` means infra's ranking is more than 5 minutes behind. Its last figures are still served, and
  the same line is written at warn level. It repeats about every 30 s per process and surface while the
  ranking stays behind, so deduplicate it in the alert. Alert on any `stale`, and on `fallback` while a switch is on.

## Post-quantum launch payments

Deploy the additive API first. Clients that send `prepay: true` on the
`post_quantum` step get a server-built transfer for the quoted worker fee.
The creator signs it and repeats the step. The server verifies the saved
digest before it spends worker gas. Draft reads with `prepay=1` expose
`payment_state`. A paid draft owes no worker fee at final launch.

Keep `LAUNCH_POST_QUANTUM_REQUIRE_PREPAYMENT=false` until the production web
client supports this flow. Then set it to `true` on every API instance to
block new pay-at-launch plans. While it is false, old clients can still
start a worker publication without paying first. Existing legacy plans
retain their original terms. Ordinary wallet launches are unchanged.

Keep the worker signer and a gas reserve available while payments, delivery
or refunds are pending. A recovery pass leases up to five drafts each minute.
It retries the same digest after ambiguous results. A confirmed failed or
provably expired publication, or a full quota at payment confirmation, returns
the publishing fee to the original creator. The creator covers network gas.
Successful publication commits the fee even if the creator leaves before
final launch. Monitor `social.launch` recovery retries and sweep failures.
Drain pending handoffs before retiring a worker or changing package families.

# Public analytics dashboard

The dashboard is a standalone Node 24 project in `apps/web/analytics/`. It
serves aggregate mainnet metrics without a sign-in. The product web app does
not share its runtime or configuration. Vercel Git deployments are disabled.
Deploy the standalone project explicitly after the backend report is ready.

Run commands from `apps/web/analytics/` with its own installed dependency tree:

```sh
npm ci --workspaces=false
npm run typecheck
npm test
npm run test:contract
MISSION_CONTROL_TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5433/postgres npm run test:integration
npm run test:artifact
npm start
```

The integration command requires a disposable loopback PostgreSQL owned by the
task. It creates and drops a separate database and two restricted logins. Never
point it at the application database or Neon. Use the workspace resource
preflights and one test worker. The root gate does not discover these commands.
The usual product migration rehearsal is still required before publication.

## Configuration

Set `ANALYTICS_DASHBOARD_ORIGIN` to the canonical HTTPS origin that visitors
will use. Explicit local development permits an HTTP loopback origin. The
standalone server uses `PORT` or defaults to 8080.

Set `ANALYTICS_OVERVIEW_TOKEN` to the server-side bearer used by Blast's
internal backend overview. Keep it in the production secret store. The
dashboard does not require a warehouse login or a browser credential.

After deployment, verify anonymous `GET /` and `GET /api/overview` at the
canonical origin. Check that the overview contains only aggregate account
counts and supported quote assets, and that the backend overview still
rejects anonymous calls. `GET /live` checks process liveness.

## Prepared standalone artifact

`npm run prepare` copies the one authored strict Zod4 contract from
`apps/workers/src/modules/analytics/contract.ts` unchanged into gitignored
`generated/aggregate-contract.ts`. Only the HTTP envelope lives in dashboard
source. A new source import beyond Zod stops preparation for review. The schema
is never a public asset. Runtime modules import only their local generated copy.
The contract test byte-compares the authored and generated modules, then uses the
actual current API handler over loopback HTTP.

Preparation also copies the canonical Blast UI tokens and shared control,
PageHeader, EmptyState and Skeleton CSS unchanged. Native static markup is the
narrow standalone presentation adapter: it preserves the primitives' classes,
attributes, sizes, focus, states and semantics without loading Next, React,
product auth or product pools. The native select and modal keep browser keyboard
and focus behavior. Modern Web Guidance: `forms`, `dialog`.
The chart uses the same pinned TradingView Lightweight Charts library as the
product; its bundled module is served locally with the library attribution.
The three self-hosted fonts and their licenses live in the dashboard asset tree.

`npm run test:artifact` copies the project, prepared inputs and dependencies
to a scratch directory outside the checkout. It verifies the input hashes
and starts the server on loopback. It checks that the public page renders with
no session cookie and that the legacy private routes are closed.

## Data meaning and caching

Active users are linked accounts with confirmed mainnet bonding-curve trades.
Unique accounts counts all registered Blast accounts. Missing trading counts
display as unavailable, and a missing unique count hides its card.

Revenue is retained by Blast and reported for completed UTC days in SUI, USDC
and USDSUI. The dashboard shows an average of reported days in the trailing week
or the latest dated daily figure. Revenue with unresolved amounts appears as
an estimate. Volume covers published mainnet bonding-curve trades, and the total
can be inspected and copied at full precision.

Each page load reads the public overview once. The server coalesces upstream
reads and caches complete reports until the next UTC day. Incomplete publication
is retried on demand after ten minutes, and missing account data is retried
within an hour. Vercel caches successful overview responses for five minutes.

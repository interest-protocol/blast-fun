# Backend API

Two Bun processes from one image: `src/main.ts` serves the API, `src/hints-main.ts` serves
the browsers' live sockets. Both run on Render and read one Render Postgres
([database](../../docs/database.md)), Redis and blast-infra. The code and
[.env.example](.env.example) describe the rest; this page keeps what they cannot tell you.

## Source organization

- `src/data/api/` holds the Effect HttpApi contracts and `src/features/` their handlers.
- `src/transport/` owns sockets, signed admission, request bounds and permits. A permit is
  released when the work settles, not when the response ends.
- `src/app/` wires the Layers of each process. ESLint keeps API and hints wiring apart.
- Business logic and queries live in `@blast/server`, shared contracts in `@blast/core`.

Keep raw errors, request data and credentials out of logs.

## Trust

- An entry in `BLAST_BACKEND_EXTRA_SITES` can sign requests as the primary site, because it
  holds the same gateway secrets. Trust its code as you trust production. It works only
  with the same `BLAST_REDIS_NAMESPACE` and secrets, and its own `NEXT_PUBLIC_SITE_URL`.
- The gateway signature proves which site forwarded a request, never who the user or the
  operator is. Each handler still checks the session, partner key or operator token.
- Behind Render, proxies connect from 10.24.0.0/13 and append to a client's own
  `X-Forwarded-For`, so only the last entry is the client (measured 2026-11-25).
- `LAUNCH_ASSET_BLOB_READ_WRITE_TOKEN` is the **public** image store. `BLOB_READ_WRITE_TOKEN`
  is private card storage: never let one stand in for the other.
- `CREATOR_CLAIM_SIGNER_KEY` is the only signing key this process may hold. Register its
  public key in the launchpad's RuntimeConfig first.
- Accepted gap: admin access is one shared password, without named operators or MFA.

## Resource and deployment limits

- Render kills an instance 300 seconds after SIGTERM, and the default drain is 310, so the
  API refuses to start on Render without `BLAST_BACKEND_MAX_PRIVATE_WORK_MS=280000`.
- Replicas that share the database need the same `BLAST_PARTNER_CAPACITY_CONFIG` and
  recognition store.
- The quota Redis needs persistence and no eviction. The cache Redis may evict.
- Bun has no limit on slow or endless request headers. The proxy in front must have one.
- `/v1/live` means the process runs and `/v1/health` that it reaches Redis and the primary.
  Neither proves that product reads work: try a real one after a release.

## Switches and recovery

- **Home PnL board:** `BLAST_HOME_TRADERS_INFRA_RANK=1` ranks it by blast-infra's all-time
  PnL; `0` returns to the stored ranking. The board also falls back by itself when infra's
  ranking is missing accounts or unreadable. Alert on `social.account_pnl_rank` with
  `outcome=stale`, and on `fallback` while the switch is on.
- **Smart money:** the social worker refuses to continue when the PnL start or the
  deployment changes. To rebuild, stop the worker, clear `social_smart_positions`,
  `social_smart_trades` and the `smart-money` row of `social_worker_state` in one
  transaction, and start it again.
- **Post-quantum launches:** while any payment, delivery or refund is pending, keep the
  worker's signer and its gas reserve in place. With `BLAST_LAUNCH_FEE_TREASURY` set, a
  launch price below about 1.2 SUI drains the worker's balance; top it up from the admin
  site's gas wallets. `LAUNCH_POST_QUANTUM_REQUIRE_PREPAYMENT=true` refuses launches that
  pay at the end, so set it only once the live web client pays first.
- **Bridge from Sui, on blast.fun and dev:** `BLAST_MAYAN_BRIDGE_OUT_DEV=1` here comes before
  `NEXT_PUBLIC_MAYAN_BRIDGE_OUT_DEV=1` on each site. Here it is one switch for both sites.
- **Perps markets in the iPhone app:** `BLAST_APP_PERPS_READS=1` turns on the calls that show them. No call trades.

## Local verification

The integration harness starts its own disposable PostgreSQL and Valkey:

```sh
npm test -w @blast/backend-api
npm run test:integration -w @blast/backend-api
npm run lint:effect -w @blast/backend-api
```

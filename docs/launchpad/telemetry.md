# Launchpad outcome telemetry: operations

The rules live in the code: the contract and privacy rules in
`packages/core/src/modules/launchpad-telemetry/contracts.ts`, outcome
verification and visitor links in
`packages/server/src/modules/launchpad-telemetry/outcomes.ts`, the pool share
in `packages/server/src/modules/launchpad-telemetry/gate.ts`, and the browser
reporter in `apps/web/src/modules/launchpad-telemetry/client.ts`. This page is
what an operator watches and sets.

## Metric

Every telemetry result is the `launchpad.telemetry` metric with bounded labels
only: `event` (`admission`, `coin_view`, `outcome_admission`, `outcome`,
`outcome_report`, `commitment_admission`, `commitment`, `outcome_commitment`,
`outcome_privy`), `result`, `reason` and, on reports,
`kind`. No wallet, digest, visitor, token or Privy subject ever appears.

## Alerts

- **Busy pool share.** Alert when `result = "dropped"` with
  `reason = "LAUNCHPAD_TELEMETRY_BUSY"`, on `event = "admission"` or
  `"coin_view"`, exceeds 5 % of `event = "admission"` results (every view
  request that reached the gate) over 15 minutes. Telemetry may use a quarter of the pool, so raise
  `DATABASE_POOL_MAX` before relying on the counts.
- **Late commitments.** A rising `event = "outcome_commitment"`,
  `result = "late"` count means the server clock or the browsers'
  commitments are late. Check the server's NTP sync first.
- **Lost reports.** Watch `event = "outcome_report"` with `result` `dropped`
  or `rejected`, by `reason` (a rejected report is not retried), and
  `event = "outcome_privy"`.

## Reading the counts

First views, launch and Buy outcomes and `convertedViewers` are lower bounds.
A busy share drops views, a report is retried only once after a 503, and an
outcome without the user's own evidence stays wallet-only.

## Settings

`LAUNCHPAD_OUTCOME_COMMITMENT_WINDOW_MINUTES` (optional, default 60) is how
long the maintenance cleanup keeps a commitment no report decided. The cleanup
reads it from its own environment, so set it on the process that runs the
cleanup (the backend API), not only on web; see `apps/web/.env.example`. The rate buckets `launchpad_telemetry`,
`launchpad_outcome` and `launchpad_outcome_commitment` are in
`packages/core/src/lib/web-security/rate-limits.ts`; the two outcome buckets
are provisional copies of the first.

## Database tests

These need a disposable local PostgreSQL:

```bash
npm run test:integration -w @blast/server -- src/modules/launchpad-telemetry/launchpad-telemetry.integration.test.ts
npm run test:integration -w @blast/core -- src/modules/database/runtime-roles.integration.test.ts
```

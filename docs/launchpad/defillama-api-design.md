# DefiLlama reporting

DefiLlama reads our daily and hourly numbers from `https://www.blast.fun/api/v1/defillama/`.
Its own adapters live in its repositories:
[TVL](https://github.com/DefiLlama/DefiLlama-Adapters/pull/22078) reads Sui directly, and
[fees and volume](https://github.com/DefiLlama/dimension-adapters) read our API. Changing what
a field means changes our public numbers there.

## What we count

- Volume is bonding-curve trading only. Trades of a graduated coin belong to its exchange.
- Pool fees collected by our vaults are a separate yield figure, because they overlap the
  exchange's own fees. Never add them to launchpad fees.
- A partner's share is only known when fees are claimed. Until then revenue is `null`: never
  zero, never an estimate.
- There is no holders revenue, because no Blast token pays holders.

## Setup rules

- The reporting database is separate, with its own
  [schema](../../packages/core/src/modules/defillama/schema.sql). Never apply that schema
  through `db:migrate`. The publisher, the reader and the source each have their own login.
- When an SDK update changes the deployment fingerprint, update `BLAST_NETWORK` and
  `BLAST_DEPLOYMENT_FINGERPRINT` but **keep the published `DEFILLAMA_PROFILE`**. A changed
  profile starts an empty feed.
- `first_checkpoint` is `342354025`, and the first full day is 2026-11-07. Moving it forward is
  not a backfill.
- `DEFILLAMA_FRONTEND_FEE_HISTORY` lists which addresses received our trading fee, and when.
  Take every range from release records and the chain. Never copy today's settings into the
  past. A missing range makes that day's fees unavailable, which is correct.

## Repair a gap

The `blast-defillama-publisher` cron runs at minute 15 of every hour. It fills the last 24
hours, then repairs one day, oldest first, so **one broken day blocks every later day**. Fix
the missing source data, then run from `apps/web`:

```sh
npm run defillama:publish -- YYYY-MM-DD          # one day
npm run defillama:publish -- --hours YYYY-MM-DD  # the 24 hours of a day the cron no longer covers
```

Running it again is safe. A correction adds a revision, and old pages stay readable.

Before DefiLlama switches to new numbers, compare a day with public receipts you list yourself
from the chain, using `apps/web/scripts/defillama-reconcile.ts`. Never take the expected values
from our own publisher.

# Bonding-curve launch creation

`/launch` is the Blast UI flow: Coin → Curve → Cover & details → Review.
`/bonding` lists launches by stage; `/coin/{launchId}` keeps each coin's chart,
trade, migration, holders and activity slots inside the Blast shell.

## Draft and publication

The core model in `packages/core/src/modules/social/launch/model.ts` owns parsing,
validation, SDK arguments and economics. The creator chooses the curve share;
the pool share and token-only recipient remainder must open the pool within
0.1% of the curve's terminal price, checked against SDK projections. Quote
recipients always receive zero basis points. Quotes, venues, fee tiers and
protocol shares come from the live chain configuration.

`social_launch_drafts` (migration 0148) holds autosaved account-owned drafts,
images and publication checkpoints. The backend builds all three transactions:

```text
saved draft
  publish_coin       → package, ticket, sealed treasury cap and coin type from confirmed effects
  register_currency  → shared currency
  create_launch      → confirmed Launch ID, optional pre-share first buy
```

Before returning a transaction for signing, the backend persists its complete
bytes and digest with compare-and-set locking. The first checkpoint freezes
editing and image changes. Retries and other devices receive the same plan;
client-provided coin types cannot replace the publication's confirmed effects.
A missing digest alone never authorizes minting another coin. Recovery needs a
confirmed failure, an expired unsubmitted sponsor reservation, or proof that
another finalized transaction consumed the exact wallet gas-object reference.
The history search is bounded; absence of proof keeps the checkpoint pending.

Blast wallets use the existing creation sponsor with intent `create`. The
creator recipient is the account commitment. Wallet signatures and actual
mainnet publication still require an explicit launch from the user.

The coin-page backend exposes only a published draft's tagline, cover and
validated links, selected by `published_launch_id`. Draft bodies, account IDs
and publication plans are never returned by that public projection. A missing
optional details read does not prevent the chain-backed coin page from loading.

## Retired creation engine

The remainder describes the retired Quick/Advanced creation surfaces. Their
unreachable UI and controller files were removed when `/launch` replaced them,
and the engine's draft, lifecycle, preset, admission and Advanced form files
followed (#772). Of `apps/web/src/components/launchpad/launch/` only
`findCurrencyRegistration` (`chain-facts.ts`), the Cetus fee-tier reader
(`cetus-tiers.ts`) and the launchpad abort parser
(`advanced/contract-errors.ts`) remain, imported by trading, migration and
social launch code.

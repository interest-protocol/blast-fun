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

Reset abandons a draft with `PUT /api/social/me/launches/{id}`
`{ abandon: true, creation_stamp?, version? }`. Every draft write is
version-guarded, and so is this one when the client names `version`, the draft
version it last saw: if another tab has saved since, the same statement that
would abandon the row keeps it, and the answer is `409 draft_conflict` with
the saved draft (and its version) in `error.draft`. A body without `version`,
as older clients send, abandons whatever version is current. A draft whose
coin is on chain is refused with `409 draft_published` either way.

Cetus is offered only while the deployed venue adapter is linked to a Cetus
package at least as new as the `package_version` in Cetus's `GlobalConfig`
(`social/create/cetus-chain.ts`). Below it every Cetus call aborts, so the
server answers no Cetus tier for launches and presales until an upgraded
adapter is deployed; then the tiers return by themselves. While Cetus is
closed, a draft whose coin is already published reads as Bluefin, at the same
pool fee where Bluefin has it, and its next `create_launch` replaces any Cetus
bytes the wallet has not landed (recorded as superseded, reason `expired`). A
draft its creator can still edit keeps Cetus, with an issue to fix. A failed
read moves nothing, and neither does one quote Cetus stops taking while it is
open: that may be undone, and the old bytes could then still land.

Blast wallets use the existing creation sponsor with intent `create`. The
creator recipient is the account commitment. Wallet signatures and actual
mainnet publication still require an explicit launch from the user.

### Recovering an earlier approval

A draft keeps one plan per step. Every digest it lets go of is recorded in
`social_launch_superseded_plans` (0218), because wallet-paid bytes never expire
and the creator may still sign them. When one lands:

- A replaced `create_launch` is recorded as the draft's launch, and the draft's
  other replaced creations are void: the launch spent the ticket they need. If
  a later first-buy change had replaced it, the draft's `first_buy` goes back to
  the amount that executed, and the change is kept beside it.
- A first step reset before it landed brings its draft back with the coin, at
  the same version.
- Anything else (a late payment, a worker's bytes after their refund, a coin
  built for another deployment) is kept as `landed`, counted as `social.launch`
  `{operation: "superseded", outcome: "landed"}` and logged as the error
  `social.launch_superseded_landed`. An operator settles it. Nothing refunds it
  automatically.

A digest is always read from the chain before it is adopted, also one an earlier
sweep stored as `landed`. It must match the draft its row names: a digest two
drafts share belongs to the draft that recorded it first.

The backend's sweep checks these digests every minute at first, then less often
for 30 days. A publish or first-buy save checks for itself: while the coin's
launch ticket still exists nothing has landed, and once it is gone, or cannot be
read, the draft's open creations are read (8 seconds at most, ticket included),
so a creator does not sign a launch that already exists. Those never checked
come first, then the least recently checked: a check cut short continues on the
next request. `POST .../published` settles them with the launch it records.

Launches lost before 0218 left no digest to check. A one-off command finds them
by coin in the chain projection and attaches each to its draft. Only Jose runs
it, from `packages/server`, with the `social:operator` credentials:

```text
npm run social:recover-lost-launches               # dry run: READ ONLY, one line per draft whose coin launched
npm run social:recover-lost-launches -- --execute  # writes after a typed confirmation
```

It attaches a launch only when it is the one launch of the draft's coin, made by
the draft's wallet on the current deployment, and held by no other draft. It
skips everything else with the reason. It never signs or sends, and
`--execute` refuses without a terminal. The draft keeps the first buy it shows,
which each line calls unverified: the amount that executed is not recorded
anywhere for these. A failure names its Postgres code: `42501` is a missing grant
on `chain_read_v1`.

A refunded post-quantum publishing fee unwinds the draft in the transaction that
records the refund: it is editable again at the next version, and the daily slot
the payment took is returned (0222). A retry at the old version is
`draft_conflict` with the draft.

With `launch_recovery=1`:

- a draft answers `recovery`: `recovered` (the latest coin or launch attached),
  `refund` (the latest refunded fee) and `unresolved` (replaced creations that
  may still land, 16 at most);
- the list answers `recovered`, at most five, newest first and one per draft:
  attached launches for 7 days, attached coins until they launch, and coins or
  launches left to support (`adopted: false`) for 30 days;
- a publish refused with `draft_published` carries `published_launch_id` when
  the draft is already a launch.

Without it every answer is unchanged.

### What a launch costs

The contract's own creation fee (`LaunchConfig.creation_fee`) is 0 on mainnet.
Beside it Blast charges one of two prices, both set on the
[admin website](../admin/prices.md) in whole SUI:

- **A coin** costs nothing until a price is set. `create_launch` pays it to
  `BLAST_LAUNCH_FEE_TREASURY` in its own transaction, so a launch that is not
  created costs nothing. The contract does not ask for it: only our page does.
  - A request with `launch_fee=1` gets `launch_fee`, in MIST, and
    `rules.creation_fee` then includes it, so every sum a page makes from the
    rules is what the creator pays. The page names it as `launch_fee` in the
    publish body.
  - The price is agreed at `publish_coin` and saved with the publication
    (`launchFeeMist`). The later steps keep it whatever a launch costs by then.
    Resetting the draft agrees the current price again.
    A server that lost the setting starts new launches free, but builds nothing
    for one that agreed a price, because its saved transaction still pays it.
  - A page that names another price gets `409 price_changed` with the current
    `launch_fee`, and nothing is built. A page that names none, from before the
    fee, starts a launch without it, and gets the same refusal for one begun
    with a fee, which it may never have shown.
- **A post-quantum coin** costs its own price instead, never both. The creator
  pays the worker before it publishes the coin, so that a publication that fails
  can be refunded. When the worker hands the coin over, the same transaction
  sends the treasury what is left: the fee, less the gas the publication used
  (about 1.1 SUI) and less 0.1 SUI for the handover. A price below that leaves
  nothing to send, and the worker pays the rest of the gas from its own SUI. A
  page from before prepayment has the creator pay in `create_launch` instead,
  which splits the price the same way. If a handover fails on chain, the next
  one only delivers the coin and the worker keeps the fee. An agreed price that
  is no longer current answers `409 price_changed` with `post_quantum`, the
  current terms.

The 2 SUI the page asks a wallet to hold is not a price. It is kept back for
the network fees, and what they do not use stays in the wallet.

### Paying with any coin

A Blast wallet may pay the creation fee (SUI, Blast's launch price included) and the first buy (the quote
coin) from another coin it holds. The publish body (`POST
/api/social/me/drafts/{id}/publish`, at most 12 KiB) takes two optional sealed
trade quote ids from `POST /api/social/trades/quote`:

- `fee_quote_id`: swaps into SUI, with a minimum covering the creation fee.
- `first_buy_quote_id`: swaps into the quote coin, with a minimum covering the
  first buy. When the quote coin is SUI, this one quote pays both, and its
  minimum must cover the fee plus the first buy. `fee_quote_id` is used alone
  only when there is no first buy.

`create_launch` swaps inside its own transaction. It splits exactly the fee
and the first buy from the swap outputs, returns the rest to the creator, and
dry-runs the whole step before it is stored or sponsored.

`publish_coin` takes the same ids only to weigh the wallet in the coins they
spend. It swaps nothing and stores no quote. `register_currency` and
`post_quantum` refuse them.

A routed plan stores its quotes' expiry. Once that has passed, an unsubmitted
plan is replaced: a sponsored one is revoked first, and its reservation never
outlives the quotes by more than 5 seconds. A request with quotes is never
handed a plan built without them. `create_launch` builds on the live
references of the ticket and sealed treasury cap. A step that executed and
aborted has moved both to new versions, so building from the published
references would fail.

Refusals:

- `invalid_request` with `field` and `reason`. The reasons are:
  - `blast_wallet_only`: the wallet is not the account's Blast wallet.
  - `quote_invalid`: the quote id cannot be read.
  - `quote_not_yours`: the quote is not this account's or this wallet's.
  - `quote_expired`
  - `quote_fee_changed`: the Blast fee has changed since the quote.
  - `quote_coin`: the quote swaps the wrong coins.
  - `quote_short`: the quote's minimum is too low. Carries `need_atoms` and
    `min_out_atoms`.
  - `nothing_to_pay`: there is no fee or no first buy for that quote to pay.
  - `one_quote_for_sui`: a SUI quote coin was sent more than one quote.
  - `post_quantum`
  - `wallet_fee_needs_digest`: a wallet-paid launch whose creator fees go to
    an X account.
  - `plan_already_built`: a plan built without quotes can no longer be
    replaced; ask again without quotes to get it.
  - `not_owned`, with `field: "coin"`: the creator no longer holds the ticket
    or the sealed treasury cap.
- `insufficient_gas` / `insufficient_first_buy` for a routed leg add:
  - `payment_coin`: the coin the quote spends.
  - `required_atoms` and `available_atoms`, in that coin.
- A quote that swaps SUI never takes the wallet below 0.02 SUI
  (`SUI_FEE_RESERVE_ATOMS`), even when Blast pays the gas. When the wallet
  pays, it must also keep the step's gas budget if that is more. Either
  refusal is `insufficient_gas` with `funding` figures.
- `dry_run_failed` carries `reason`. For a Move abort it also carries
  `abort_code`, `abort_module`, `abort_function` and, when known,
  `abort_constant`.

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

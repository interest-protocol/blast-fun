# Coin names

Anyone can pay SUI to give a coin a short link, `blast.fun/coin/<name>`,
for one year. Any coin can buy one at any stage: a presale still raising, a
curve coin, a graduated coin, a coin on Blast's coin list (Jose, 2026-12-26). The coin's normal address keeps working.

**Blast can revoke any name at any time, for any reason or none, without
notice, and a revoked name is not refunded** (Jose, 2026-12-18). The docs site says so in a warning at the top of
the page, and the sheet's Rules say it too. Abuse (sniping, impersonation,
promotion we don't want) is handled by revoking, not by limiting who can buy. The public rules are
on the [docs site](https://docs.blast.fun/launchpad/coin-names/).

## Rules

- First paid wins. A name opens one coin. A coin can hold many names (Jose,
  2026-12-22): `x69`, `x69army` and `x69grind` can all open X69, each bought on
  its own for its own year. Anyone can buy one for any coin, not only its
  creator. The coin page shows the shortest name, then the oldest.
  The name is held for the buyer while they sign (two minutes, extended to the
  payment's own window).
- Lowercase letters and digits, 1 to 20 characters, never starting with `0x`.
  The name starts with the coin's ticker (its letters and digits), and anything
  after that is up to the buyer: `x69`, `x69army`.
- Major coins, brands and Blast's own words are reserved
  (`isReservedCoinName`), and so is any coin whose ticker is one of them. A
  listed coin is the real one of its ticker, so `wal` can open WAL and `sui`
  can open SUI, while a launch called WAL still gets no name.
  Official-sounding words (`official`, `support`, `admin`, `blast`…) are
  refused anywhere in a name, and a short ticker cannot spell a reserved name
  (`isReservedCoinNameLead`).
- A name is for a coin with a page of its own: a presale (keyed by presale id), a
  curve coin and a listed coin (both keyed by coin type). A launch that is on the coin list too is still
  a launch. A coin that was not
  launched on Blast and is not on its coin list cannot have one. SUI, coins priced
  in USDC and listed coins without a pool have no boost, so their Promote card has only the name.
  Slurs, profanity, founder names and sexual terms are blocked
  (`isCleanCoinName`). Both checks run in the sheet as the buyer types and
  again on the server (`coinNameIssue`).
- An operator can revoke any live name (`POST /api/admin/coin-names`,
  `action: "revoke"`) with a short note. The owner can see the note on their
  order; no reason is owed. The name stops working within about a minute
  and is free to buy again. A revoked name is not refunded (Jose, 2026-12-18);
  no route refunds money.
- An operator can ban a name (Jose, 2026-12-22), on top of the reserved list in
  the code: `action: "ban"` with the name and a reason, or `"ban": true` on a
  revoke, which removes a live name and bans it in one step. A live name cannot
  be banned on its own, because it would keep working. Nobody can buy a banned
  name (the buyer reads that it is reserved) and no operator can grant one. A
  payment already on its way for it never becomes the name and shows as owed a
  refund. `action: "unban"` allows it again: a buyer who paid in the last seven
  days and was not refunded gets the name, as with any paid name that is free
  again. An older payment stays owed a refund. The reason on a revoke that bans is the owner's to read too.
- An operator can grant a name without payment (`action: "assign"`: name, coin,
  owner wallet, days and a note). The grant skips the price and the ticker rule
  but not one-coin-per-name. The row is `paid` with a zero
  price, no digest and `assigned_by` set to the note. The admin website's
  **Coin names** page (admin-acl) has all of these actions.

## How the money works

This is the promoted-coins flow ([promoted coins](promoted-coins.md#how-the-money-works)):

1. `POST /api/social/me/coin-names` with the coin key, the name and
   `currency: "SUI"`. The server
   checks the name and the coin, writes a `held` order under an advisory lock,
   and builds the payment itself: exactly the price in SUI from the buyer's
   Blast wallet to `BLAST_COIN_NAME_TREASURY`. The order's id is the gas pool's
   reservation id (intent `coin_name`, withdrawal policy).
2. The browser signs exactly those bytes and executes them through the
   sponsor's execute route. Blast pays the network fee.
3. `POST /api/social/me/coin-names/:order_id/settle`. Only a payment the chain
   confirms turns the hold into a paid year. A payment that lands after its hold
   lapsed still gets the name, unless someone else bought it in the meantime:
   settle then answers `paid_name_taken` ("You paid, but someone took the name
   first. We'll refund you.") and the order shows as owed on the operator list.
   After refunding by hand, the operator marks it refunded (`action:
   "refunded"`, with a note): the order is closed, so neither the sweep nor the
   buyer can turn it into a name later, and it leaves the owed list.
4. The buyer does not have to stay on the page. Every claim, settle and grant
   first settles any order whose payment the gas pool recorded as executed and
   successful, so a closed tab never lets someone else take a name that was
   paid for while its name is still free. A payment whose answer was lost is
   asked about every minute by the job that boosts use (`promoted-coins.md`, "How the
   money works").

Before a new purchase the server looks at the buyer's lapsed orders, however
old: a paid one whose name is still free becomes that name instead of a
second charge, and one still confirming answers `payment_pending`. The claim
checks for a payment on its way once more under its lock. The button
signs only when the order's price equals the price the buyer was shown.

The price is the one the admin website set last (`POST /api/admin/prices`:
`product: "coin_name"`, whole SUI, a reason). There is no other: without one,
names are closed. Buying reads it from the primary, so the next order uses
it at once; the offer on a coin page follows within about a minute. An order
keeps the price it was made at, and its `price_version` says which price list
that was (`admin-<n>`). Setting a price never opens sales that the settings below keep
closed. If the price cannot be read, nothing is offered or sold.

Names cost USDC until 2026-12-23. `mission_control_coin_name.currency`
(migration 0233) says which coin each order is in, and `amount_units` is in that
coin's base units. A USDC order still becomes its name, and a refund for one is
owed in USDC. A page opened before the change still reads its price as USDC, so
it is never sold anything: the public read answers it `offer: null` (the price is
in `sale` now) and a purchase without `currency` is refused as `closed`.

Holds cost nothing, so they are bounded: two open per buyer, three walked-away
per buyer in ten minutes, and three walked-away per buyer on one coin in an
hour (`coin_busy`, that buyer only), so one account cannot keep re-holding a
rival coin's name. Many accounts each holding SUI could still take turns;
that is left to revoking and blocking the wallets. A hold the
server gave up because the payment could not be built (too little SUI) does
not count.

## Reads and latency

`GET /api/launchpad/coin-names/:key` takes a name or a coin key. It returns the
live name and what a name costs today (`sale`). The price is one cache entry for every key,
kept 10 seconds. The backend caches a coin key for 10 seconds and a
name for 2 (so a link opens right after it is bought) through the shared public
read cache, and the edge shares it like any public social read.

- A coin page opened by its normal key makes no server-side name read. The
  browser makes one edge-cached read per
  page view to show the name or the Get a name button.
- A `/coin/<name>` link costs one cached read while the page renders (shared by
  the metadata and the page). A name nobody
  owns is a plain 404.
- The availability check runs 400 ms after the buyer stops typing.
- After paying, the buyer sees their name at once. Everyone else, and a
  removed name, catch up within about a minute (10 s backend cache plus the
  edge's share window). A page that
  stays open reads its coin's name again after an hour at most, so after a revoke it can
  still copy the old link until then.

Added origin load per visible tab: at most one name read every 30 seconds
while the page is open (React Query `staleTime`), absorbed by the edge cache.
Unmeasured.

## Configuration and rollout

| Variable | Meaning |
| --- | --- |
| `BLAST_COIN_NAMES_READ=1` | Migrations 0220, 0229 and 0233 are on this service's database. Off by default. |
| `BLAST_COIN_NAME_TREASURY` | The Sui address that receives the SUI: Blast's treasury multisig, `0x818d6d7026632f82367a9ca2413a5bb28aeec2a1b8dedca919ef812577b4d0a2` ([addresses](https://docs.blast.fun/developers/addresses/)). Full 0x + 64 hex, checked at start. Names are closed while it is unset. |
| `BLAST_COIN_NAME_DAYS` | Default 365. |
| `BLAST_COIN_NAMES_PAUSED=1` | Stops selling. Names already paid for keep running. |

Turn things on in this order: run the migration, then set
`BLAST_COIN_NAMES_READ=1`, then set the treasury and a price on the admin
website. Nothing is sold while the
read switch is off. The website has no switch of its own: it opens bought names
always, and offers one only while the backend answers a price.

### Releasing the change from USDC to SUI

An API server from before the change reads every order as USDC, so it must never
meet an order in SUI. Names therefore stay closed until someone enters a price in
SUI on the admin website, and that is the last step:

1. Migration 0233, while the old servers still run. What they write is USDC, and
   the column says so.
2. The API, on every server. Names are closed now: the old price was in USDC.
   Name links keep opening.
3. The admin website and the web page that asks for SUI, in any order. Reload an
   admin page that was open: it still says USDC, and its price is refused.
4. Once no old API server is left, enter the price in SUI. Names are on sale.

From then on do not roll the API back past this change, not even with names
paused: the old one shows a refund of 1 SUI as 1,000 USDC. Pause names and fix
forward instead.

### Before the next dev-to-main release

Production recorded the Mayan bridge-out change as main's
`0174_mayan_bridge_out`; dev carries the same change as
`0175_mayan_bridge_out`, which production has never recorded. Once names
(or promoted spots) are sold, running dev's 0175 on production fails: its
reservation constraints end at `bridge_out` and Postgres checks them against
the `coin_name` and `promote` rows. The release must reconcile the two before
it migrates production, for example by recording 0175 in production's
`mission_control_schema_migrations` with dev's checksum, with the owner's
sign-off. `0221_sponsor_intents_restate` (dev) restores the full intent list
after 0175 wherever 0175 does run.

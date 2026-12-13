<!--
  Written 2026-12-13, while building the coin page body from the design board
  (PRs #634 and #646). It is a reading of the source at the commits named in its
  first lines, not a live probe: `origin/main` was `98aa7bcdf` and `dev` was
  `d7ae1aba6` on that date, and both have moved since. Every row cites
  `path:line` so a reader can check whether the answer still holds. Kept as
  written; nothing in it has been refreshed.
-->

# Can the backend serve the coin page body?

Read against **`origin/main` = `98aa7bcdf`**, the branch the deployed backend runs — not the
worktree, which is `dev` = `d7ae1aba6`. Where the two differ I say so, because a field that
exists only on `dev` is a field the browser on dev.blast.fun cannot get today.

I could not probe the live API: `https://dev.blast.fun/api/social/home/coins` answers **HTTP 401**
without signed admission. So every row below is read from source, and every row cites `path:line`.

The browser-reachable surface is `apps/web/src/app/api/[...path]/route.ts` (generated from the
route tables). There are **two data planes**, which matters for several rows:

- `/api/social/**` — Blast's own server (`packages/server`): market, holders, chart trades.
- `/api/launchpad/market/**` → blast-infra `/v1` (`packages/core/src/modules/launchpad-contract/`):
  the classified activity tape and the candles.

## Headline

| Figure | Answered by | Verdict |
|---|---|---|
| Market cap | `/api/social/home/market` → `market_cap_usd` | OK |
| FDV | same read → `fdv_usd` | OK |
| Price | same read → `price_usd`, `price_as_of_ms` | OK |
| 24h move | same read → `windows["24h"].change_bps` / `.change_usd` | OK |
| 5m / 1h / 4h chips | same read → `windows["5m"\|"1h"\|"4h"]` | OK |

`HOME_MARKET_WINDOWS = ["5m","1h","4h","24h"]` —
`packages/core/src/modules/social/contracts/coin-market.ts:66` on `main`. **Note n15 confirmed.**
A window with no price at its start answers `null`, never `0` (`coin-market.ts:52`), so the chips
can be left out honestly rather than printing a fake `0.0%`.

## Chart

| Figure | Answered by | Verdict |
|---|---|---|
| Candles | blast-infra `/v1` via `apps/web/src/components/launchpad/chart/chart-client.ts` | OK (already shipped) |
| Big-trade marks | `/api/social/home/trades` (`min_usd` ≥ `HOME_BIG_TRADE_USD` = 1000, ≤ 200 rows, ≤ 30-day span) | OK |
| Viewer's own fills ("My swaps") | `/api/social/me/home/trades` | OK |
| **Creator's trades — the gold "Dev buy / Dev sell" marks (n2)** | — | **GAP, and it fails unsafely** |
| **"What the ones who sold got" overlay line (n2)** | — | **GAP** |
| "What the top traders paid" overlay line | computable in the browser from the holders read's `average_entry_usd`, dollar-weighted | OK, computed |

### The GAP that fails unsafely

`dev` has a `creator=1` mode on the chart-trades read: *"the trades of the wallet that made the
coin, at any size"* — `packages/server/src/modules/social/home/chart-trades.ts:31` on `dev`, and
`socialHomeChartTradesPath(coin, from, to, whose)` with `whose: "big" | "creator" | "mine"`.

`main` has none of it. `main`'s `parseChartTradesQuery` reads only `coin`, `from_ms`, `to_ms`,
`min_usd` (`chart-trades.ts:50`), and **does not refuse unknown parameters**.

So a browser asking the deployed backend for `?...&creator=1` gets **HTTP 200 with the big trades
(≥ $1,000)** and `min_usd: 1000` in the body. Not an error — a plausible wrong list. Draw n2's gold
Dev marks from it and the page labels whichever whale traded ≥ $1,000 as the creator: a wrong
label, in gold, on a money screen. This is tonight's fixture trap exactly — build the fixture from
`dev`'s server and every pin passes while the live page lies.

Same shape for the sell-side line: `dev`'s holders read takes `exits=1` → `sold_atoms`,
`proceeds_usd`, *"every sale the holder made"* (`coin-market.ts:126` on `dev`). `main`'s holders
read has no `exits` and no such fields, so **"what sellers got" has no source on the deployed
backend**.

Signature trap, which `main`'s own comment warns about: `socialHomeHoldersPath(coin, limit, X)` —
`X` is `exits` on `dev` and an `{ why }` options object on `main`. A positional `true` means two
different things on the two branches with no type error.

## Stat row (n15)

| Figure | Answered by | Verdict |
|---|---|---|
| Liquidity | `/api/social/home/market` → `liquidity_usd` (+ `pool.quote_atoms` for the SUI subline) | OK |
| 24h volume | same read → `windows["24h"].bought_usd + .sold_usd` | OK, summed in the browser |
| **Buyers — wallets, not buys** | same read → `windows["24h"].buyers` | OK, genuinely wallets |
| Holders | `/api/social/home/coins` row → `stats.holders` | OK |
| Top | same row → `trader_stats.top10_bps` | OK |

`buyers` and `sellers` are separate fields from `buys` and `sells` on every window
(`homeMarketWindowSchema`), so the board's "Buyers counts wallets, not buys" is satisfied by the
field itself, not by a convention someone has to remember.

## Buy/sell pressure

Fully answered, and from the same single read: per window `bought_usd`, `sold_usd`, `buys`,
`sells`, `buyers`, `sellers`, `unpriced_buys`, `unpriced_sells`. Net is `bought_usd − sold_usd`.

**One mismatch:** the board draws pressure "over the chart's range", and the chart's ranges are
1H / 1D / 1W / 1M / All. The market read answers four windows only — 5m, 1h, 4h, 24h. So 1W, 1M
and All have no pressure figure. Either the bar follows its own window (and says which), or it is
hidden outside 1H/1D. **Needs your routing.**

## Checks

| Check | Answered by | Verdict |
|---|---|---|
| Top 10 hold | `trader_stats.top10_bps` | OK |
| Creator holds | `trader_stats.dev` | OK |
| Liquidity | `liquidity_usd`, plus lifecycle for the "locks on graduation" wording | OK |
| Supply | `market.supply { total, escrowed, circulating }` | OK |
| **Snipers hold** | — | **GAP** |
| **Fresh wallets** | — | **GAP** |

The shipped code already knows this and says so at
`apps/web/src/components/social/bonding/BondingCoinScreen.tsx:~900`: *"Snipers and Insiders, which
no read answers, draw no row rather than an empty one."* The board draws six; the deployed backend
answers four. Four rows in a two-column grid still look deliberate, so degrading gracefully is
cheap here — but it is two of the six things the panel exists to answer.

Note: blast-infra's activity rows *do* carry `labels?: ("whale" | "sniper")[]`
(`packages/core/src/modules/launchpad-contract/activity.ts:381`), so a sniper **share of supply**
is not there, but sniper *trades* are identifiable. A browser-side count would be bounded by one
activity page, so it would be a count of recent snipers, not of sniper holdings — not the same
claim the board makes. I would not fake it.

## Bonding block (n5)

| Figure | Answered by | Verdict |
|---|---|---|
| Big percentage along the curve | the curve read already on the page (`view.curve`) | OK, shipped |
| SUI left | same | OK, shipped |
| Ghost segment for your own buy | the Buy box's own amount, client state | OK |

## Your position, and the profit card (n16)

| Figure | Answered by | Verdict |
|---|---|---|
| `basis_usd` ("Put in") | `/api/social/home/holders` → `basis_usd`, `basis_complete` | OK |
| `pnl_usd` ("Profit") | same → `pnl_usd`, `pnl_multiple` | OK |
| `average_entry_usd` ("Average buy") | same → `average_entry_usd` | OK |
| Value | same → `value_usd` | OK |
| Your own fills | `/api/social/me/home/trades` | OK |

n16 holds: the card is a view, not a new endpoint. `basis_complete` is worth honouring — an
incomplete basis means "Average buy" must not be stated as fact.

## The tape

### Holders — first and default (n13)

| Column | Answered by | Verdict |
|---|---|---|
| Rank, share of supply | `share_bps` | OK |
| Value | `value_usd` | OK |
| Average buy | `average_entry_usd` | OK |
| Profit | `pnl_usd`, `pnl_multiple` | OK |
| Thesis, two clamped lines | `why` | OK |
| **Rocket count** | `why_rockets` | **OK — n13's one gap is CLOSED on main** |
| **Thesis age** | `why_at_ms` | **OK — closed** |
| (opening the thesis) | `why_entry_id` | OK |

**n13 is out of date.** It says: *"The rocket count and the thesis age are not on it yet …
That join is the one thing this design needs that the API does not answer today."* `main` answers
all three, behind the opt-in `?why=1` (`HOME_HOLDER_WHY_PARAM`), with `why_entry_id` so the row can
open and react to the post. Verified at `homePositionHolderSchema` in
`packages/core/src/modules/social/contracts/home-schemas.ts:366` on `origin/main`.

They are `.optional()` rather than nullable, deliberately: the object is strict, so an older tab
that did not ask would refuse the whole page over an unknown key. Ask for them explicitly.

### Trades (n15 columns)

The tape is **not** `/api/social/home/trades` — that one is the chart's big-trade overlay, floored
at $1,000, so it cannot serve a tab whose own filter is "≥ $10". The tape is blast-infra's
classified activity, `readActivityPage` → `readClassifiedActivity(launchId, { walletLabels, tradeFees })`
(`apps/web/src/components/launchpad/activity/activity-client.ts:37`).

| Column | Answered by (`ActivityRow`, `activity.ts:395`) | Verdict |
|---|---|---|
| Trader | `actor`, plus `/api/social/home/trader-profiles` for name and face | OK |
| Type | `kind` | OK |
| USD | `volumeUsd` (optional) | OK |
| coin amount, SUI amount | `amounts: Record<string, bigint>` | OK |
| Age | `timestampMs` | OK |
| link | `digest` | OK |
| Whale / Sniper tags | `labels?: ("whale" \| "sniper")[]` | OK |
| **Market cap at the fill** | — | **GAP** |
| **Dev tag on a trade** | — | GAP on the row; derivable by comparing `actor` to the launch's creator | 

Market cap at the fill: computable as `(volumeUsd / coinAmount) × circulating supply`, but
**circulating supply at that moment is not on the row**, and on a bonding coin circulating grows
with every buy — so today's supply would misstate older fills. n15 chose this column precisely to
avoid "a price with four leading zeros", so the column matters. **Needs your routing:** a backend
field, or the column drops and USD carries it (which the board's own narrow layout already does —
`.c7` folds away under 1100px).

### Top traders

**GAP — no endpoint.** `/api/social/home/traders` is a *global* leaderboard: *"Global public PnL
since launch"* (`packages/server/src/modules/social/home/traders.ts:24` on `main`), keyed on
accounts and their portfolios, not on one coin. `git grep top_traders` finds nothing per-coin on
`main`.

Partly derivable from the holders read: Holding, Profit and an approximation of Bought. But
**Sold needs `exits=1`, which is `dev`-only**, and more seriously a trader who sold out is not a
holder at all, so they would be missing from the table entirely — which is exactly who a
"Top traders" table should rank. Deriving it would produce a believable, wrong board (TRUE-4).

### Theses

`/api/social/home/discussion` is on the relay allow-list; I have not yet read its schema — one of
the two audit passes is still running. The composer n14.4 asks for exists
(`/api/social/items/:entry_id/why`, `POST`) and reactions exist
(`/api/social/items/:entry_id/reactions/:reaction`, `PUT`/`DELETE`).

## Supply / Curve / Fees / About

Supply, Curve and About are answered by the curve and launch reads the page already makes.

**Fees — n6 asked me to check the three buckets and the fixed total against the contract. Here is
what I found, and it changes the design.**

There are no Move sources in this repository, so I cannot read the contract itself from here.
What I can read is the app's own contract layer, which models the split as the launch object
carries it. The fee split is **not fixed** — it is a list of routes, each with its own bps:

- `curve.split.routes: { destination, bps }[]`, rendered today by `FeesCard`
  (`apps/web/src/components/social/bonding/BondingCoinScreen.tsx:347`)
- destination kinds, from `feeRouteLabel` (`apps/web/src/components/launchpad/coin/coin-view.ts:95`):
  `Owner` → "Creator", `AutoLp` → "Added to liquidity", `HolderRewards` → "Holder rewards",
  `Burn` → "Buyback & burn", and **`Address` → an arbitrary address**
- Blast's own cut is `feePolicy.curve.protocol_bps` on the curve and `feePolicy.lp.quote_bps` /
  `meme_bps` on the pool

So:

1. **n6's three buckets are right in kind.** Holders = `HolderRewards`, Liquidity = `AutoLp`,
   Buyback = `Burn`, Dev = `Owner`. (The board draws "Liquidity"; n6's wording said "community".
   The board matches the contract vocabulary, so the board's wording wins.)
2. **The percentages are not fixed.** The board hard-codes `Blast 10 · Dev 36 · Holders 18 ·
   Liquidity 18 · Buyback 18` from the comment *"Blast takes 10% of pool fees first and the rest
   splits 40/20/20/20"*. Those are **one launch's configuration**, and the contract layer carries
   per-launch bps. Shipping the constants would print the wrong split on any launch configured
   differently — and that is Jose's own "never hard-code to special-case one coin" rule, applied to
   percentages. The Fees tab must render the routes, as the shipped `FeesCard` already does.
3. **The board's Edit sheet is missing a case.** It offers exactly three fields that must total
   54%. The contract supports a fourth destination kind, `Address` — a creator routing their share
   to an arbitrary address. A three-field sheet cannot express a launch that uses it, and cannot
   round-trip one. **Needs Jose's ruling:** either the sheet gains an address row, or it refuses to
   edit a launch whose routes it cannot represent (and says so) rather than silently rewriting them.

## From this creator (n4)

`packages/server/src/modules/social/home/creator-facts.ts` exists on both branches; I have not read
its shape yet — the running audit covers it. The block needs, per earlier coin: ticker, state,
market cap, move, and whether it reached a pool.

## Ranked GAPs

1. **Creator's trades (`creator=1`) — `dev`-only, and `main` answers 200 with the wrong list.**
   Blocks n2's gold Dev buy/Dev sell marks. Fails unsafely, so it must not be built against
   today's backend. Either it waits for `dev` to reach `main`, or the marks are derived from the
   activity tape by matching `actor` to the creator (bounded by one page, so honest only for
   recent trades, and the chart would have to say so).
2. **Holder `exits` (`sold_atoms`, `proceeds_usd`) — `dev`-only.** Blocks n2's sell-side overlay
   line and the Top traders "Sold" column.
3. **Top traders — no per-coin endpoint at all.** Blocks a whole tab. Deriving it from holders
   would silently drop everyone who sold out.
4. **Market cap at the fill — not on the activity row.** Blocks one trades column that n15 chose
   on purpose.
5. **Snipers hold / Fresh wallets — no read.** Two of the six Checks.
6. **Pressure outside 5m/1h/4h/24h.** The bar cannot follow 1W, 1M or All.

1, 2 and 3 are backend work. 4 is backend work or a column cut. 5 degrades gracefully today.
6 is a design call.

## What I will build without waiting on any of it

Headline with the four windows; the stat row as n15 orders it; the pressure bar with counts and
net; the bonding block with the ghost segment; Your position and the profit card; Checks with the
four rows that are answered; Holders first and default with the thesis, its rockets and its age
(n13's gap is closed); Trades with the columns that exist; Coin details with Supply, Curve, Fees
rendered from the routes, and About; From this creator. That is most of the board.

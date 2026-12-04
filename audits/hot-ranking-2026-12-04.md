# How Blast decides a coin is "hot" and "trending" — audit and recommendation

Date: 2026-12-04. Branch: `fix/v2-home-audit`. Read-only audit; no application code changed.

**Headline.** There are two completely separate mechanisms, and they are of very
different quality.

- **Trending** is ordered by a genuinely good server-side score
  (`relevanceScore`): breadth of participation weighs most, money is log-capped
  so one whale cannot lead, and the inputs are honest. Its one real defect is
  that its recency term is linear and worth only 15 points out of 100, so over
  the 24 h window a coin that died six hours ago keeps about **96 %** of its
  score.
- **HOT** (the flame badge) does not use that score at all. It is six lines of
  client-side code that take the **top 3 rows of each lane by raw 24-hour USD
  volume**. No breadth, no trade count, no decay, no floor. It is the thing to
  replace.

A coin with 300 buyers in the last ten minutes loses the flame to a coin that
took one $40,000 buy twenty-three hours ago. That is not an edge case; it is the
rule as written.

---

## 1. How "hot" is decided today

`hot` is a **pure client-side top-3-by-volume rank**, computed per lane, in the
browser, from the server read's static `volume_usd` field.

`apps/web/src/components/social/app-home/app-home-model.ts:233-240`:

```ts
/** The column's three busiest coins in the window, by priced volume; none without volume. */
export function hotKeys(rows: readonly AppHomeCoin[]): ReadonlySet<string> {
  return new Set(rows
    .filter((row) => usd(row.volume_usd) > 0)
    .toSorted((a, b) => usd(b.volume_usd) - usd(a.volume_usd))
    .slice(0, 3)
    .map(homeCoinKey));
}
```

with `const usd = (value: string | null): number => value === null ? 0 : Number(value);`
at `app-home-model.ts:208`.

**The window is always 24 hours.** The board read is pinned:

- `apps/web/src/components/social/app-home/app-home-model.ts:75` —
  `export const LAUNCHES_WINDOW: HomeWindow = "24h";`
- `apps/web/src/components/social/app-home/use-home-board.ts:79` —
  `...appHomeQuery(LAUNCHES_WINDOW),`

So every board row's `volume_usd` is its **24 h** priced volume, and HOT is the
top 3 of each lane by that number. The timeframe toggle on the Trending tab does
not reach the board.

**Both call sites, identical:**

- `apps/web/src/components/social/app-home/desktop/DesktopHomeLists.tsx:143` —
  `const hot = board ? hotKeys(board[column]) : new Set<string>();`
  then `hot: hot.has(key)` at `:148`
- `apps/web/src/components/social/app-home/PhoneHome.tsx:331` —
  `const hot = board ? hotKeys(board[column]) : new Set<string>();`
  then `hot: hot.has(key)` at `:339`

**Where it dies.** `apps/web/src/components/social/app-home/home-coin-view.ts:67`
destructures `hot` from the context and passes it straight through at `:95` —
confirmed as the brief says, the decision is entirely upstream.

**Rendering.** `apps/web/src/components/blast-ui/blocks/coin/HotPill.tsx` — the
flame, whose own doc comment states the rule plainly: *"the coin is among its
lane's three biggest by volume."*

**Where it is deliberately off.** The Trending table and the Following list pass
`hot: false` — `DesktopHomeLists.tsx:259`, `DesktopHomeLists.tsx:443`,
`PhoneHome.tsx:443`, `desktop-home-model.ts:370`, `posts/use-home-posts.ts:160`.
So the flame exists only on the three board lanes (New / Graduating / Graduated).

There is **no server-side `hot` field**. `AppHomeCoin`
(`packages/core/src/modules/social/contracts/app-home.ts:85-94`) has no such
property. Nothing in `packages/` computes a hotness boolean.

---

## 2. How Trending is ordered today

Trending is a **separate HTTP read** from the board — the V1 Discover endpoint,
not `/api/app/home`.

`apps/web/src/components/social/app-home/desktop/DesktopHomeLists.tsx:237-242`:

```ts
const sort = trendingSort(ctx.home.sort);
const limit = Math.min(HOME_PAGE_MAX, shownRows("trending", presses));
// `presales` is what switches the read to the live curves traded in the window and the presales
// not trading yet, so Trending can rank more than the coins that already graduated on Blast.
const query = { ...HOME_DEFAULT_QUERY, window, sort: TRENDING_ORDER[sort]!, limit, presales: true };
const read = useQuery(discoverQuery(query, true), client);
```

(phone: `PhoneHome.tsx:386-392`, same shape.)

The UI sort chip maps to a server sort at
`apps/web/src/components/social/app-home/phone-home-model.ts:130-136`:

```ts
export const TRENDING_ORDER: Readonly<Record<string, HomeSort>> = {
  trending: "relevant",
  gainers: "relevant",
  volume: "trending",
  marketCap: "market_cap",
  newest: "newest",
};
```

Note the naming inversion, which is a real trap for anyone reading this code:
the UI's **"trending" chip uses the server sort `relevant`**, and the server sort
literally named `"trending"` is the UI's **"volume"** chip. Also
`gainers` and `trending` map to the *same* server sort — Gainers is re-sorted
client-side afterwards (`phone-home-model.ts:143-146`).

### The comparator

`packages/server/src/modules/social/home/rank.ts:345-356`:

```ts
export function homeOrder(sort: HomeSort): (a: Rankable, b: Rankable) => number {
  switch (sort) {
    case "relevant":
      // Active coins by score; idle ones after them by market value (a holder-only score would put dust above real coins).
      return (a, b) => Number(isIdle(a)) - Number(isIdle(b))
        || (isIdle(a) ? byValue(a, b) : b.score - a.score)
        || newestFirst(a.latestMs, b.latestMs) || newestFirst(a.launchedMs, b.launchedMs) || text(a.coinType, b.coinType);
    case "trending":
      // The most dollars moved in the window first (the owner's "trending means volume"); breadth breaks ties, so one wallet's churn ranks below many people's.
      return (a, b) =>
        b.inputs.volume - a.inputs.volume || b.inputs.breadth - a.inputs.breadth || b.inputs.activity - a.inputs.activity || b.inputs.recency - a.inputs.recency
        || byValue(a, b) || newestFirst(a.latestMs, b.latestMs) || text(a.coinType, b.coinType);
```

### The score

`packages/server/src/modules/social/home/rank.ts:149-167`:

```ts
/** Relevant's weights, out of 100: who joined counts most, then money that stayed, then dollars, new holders and how recent, then how widely held. */
export const RELEVANCE_WEIGHTS = { breadth: 30, netInflow: 20, volume: 15, newHolders: 15, freshness: 15, holders: 5 } as const;

export const RELEVANCE_CAPS = {
  breadth:    { "5m": 3,   "1h": 10,    "6h": 25,    "24h": 50 },
  netInflow:  { "5m": 165, "1h": 1_000, "6h": 3_660, "24h": 10_000 },
  volume:     { "5m": 330, "1h": 2_000, "6h": 7_330, "24h": 20_000 },
  newHolders: { "5m": 3,   "1h": 10,    "6h": 25,    "24h": 50 },
  holders: 1_000,
} as const satisfies ...;

const saturating = (value: number, cap: number) => Math.log1p(Math.min(cap, Math.max(0, value))) / Math.log1p(cap);
```

`rank.ts:179-195`:

```ts
export function relevanceSlots(candidate, window, toMs): RelevanceSlots {
  const { inputs, latestMs, holders, netInflow, newHolders } = candidate;
  const nowMs = minuteClock(toMs);
  return {
    breadth:    saturating(inputs.breadth, RELEVANCE_CAPS.breadth[window]),
    netInflow:  saturating(netInflow ?? 0,  RELEVANCE_CAPS.netInflow[window]),
    volume:     saturating(inputs.volume,   RELEVANCE_CAPS.volume[window]),
    newHolders: saturating(newHolders ?? 0, RELEVANCE_CAPS.newHolders[window]),
    freshness:  latestMs === null ? 0 : Math.min(1, Math.max(0, 1 - (nowMs - latestMs) / HOME_WINDOW_MS[window])),
    holders:    saturating(holders ?? 0, RELEVANCE_CAPS.holders),
  };
}
```

So: **`relevant` = 30·breadth + 20·netInflow + 15·volume + 15·newHolders +
15·freshness + 5·holders**, each input log-saturated at a per-window cap,
×100 and rounded (`scoreOfSlots`, `rank.ts:197`).

### Where the inputs come from

- **breadth** = `counts.participants` = distinct `who` in the window.
  `who` is built in `packages/server/src/modules/social/home/sql.ts:276-281`:
  `CASE WHEN n.account_id IS NULL THEN 'w:' || r.actor ELSE 'a:' || n.account_id::text END`
  — an account's named wallets collapse to one identity; everything else is one
  wallet. Counted as a `Set` in
  `packages/server/src/modules/social/home/aggregate.ts:282-305`.
- **netInflow** = buys + commits − sells, floored at 0.
  `aggregate.ts:279` — `const NET_INFLOW_SIGN = { trade_buy: 1, presale_commit: 1, trade_sell: -1 };`
  Read at `coins.ts:832`.
- **volume** = `counts.volume_usd`, replaced by gross DEX volume when a DEX
  projection exists. `packages/server/src/modules/social/home/coins.ts:1190-1197`.
- **newHolders** = holders now − holders at window start, floored at 0.
  `coins.ts:727-732`.
- **freshness** = `1 − (now − lastEvent)/windowSpan`, linear, on a clock that
  ticks once a minute (`rank.ts:175` `minuteClock`).

### The Graduated lane uses the same score

`packages/server/src/modules/social/home/app-home.ts:73-75`:

```ts
const graduated = selectHomeDiscoverPage(bases.all, {
  ...HOME_DEFAULT_QUERY, window, stage: "graduated", sort: "relevant", limit: APP_HOME_COLUMN_ROWS, page: 1,
}, null).page;
```

So the Graduated lane *is* ranked by the good score. New is `"newest"`
(`app-home.ts:87`) and Graduating is `"progress"` (`app-home.ts:92`). The flame
is then painted on top of all three by raw volume — which is why the flame
frequently contradicts the lane's own order.

---

## 3. What is wrong with it

### 3.1 HOT measures size, over a whole day, with no decay (the main defect)

The flame is `top 3 by 24 h volume`. Worked example, both coins in the Graduated
lane, clock at 23:00:

| | coin `OLDPUMP` | coin `NOWCROWD` |
|---|---|---|
| activity | one $40,000 buy at 00:05, nothing since | 300 distinct buyers, $3,000, all in the last 10 minutes |
| 24 h `volume_usd` | 40000.00 | 3000.00 |
| HOT? | **yes** | **no** |

`hotKeys` sorts on `volume_usd` and nothing else, so `OLDPUMP` holds the flame
for 23 hours on one trade and `NOWCROWD` — the only coin on the page where
anything is actually happening — gets nothing. Reverse it too: a coin with one
$40k buy outranks a coin with 300 buyers, exactly as the brief predicted,
because volume is the only term.

### 3.2 The flame and the volume number beside it disagree

`hotKeys` reads `row.volume_usd` — the value from the last HTTP read. The Volume
cell on the same row reads the **live** value:

`app-home-model.ts:363`:
```ts
const volumeUsd = (window && live.stat?.windows[window]?.volumeUsd) ?? row.volume_usd;
```

`liveBoard` (`app-home-live.ts:245-266`) re-lanes rows and re-sorts Graduating by
live progress, but never rewrites `volume_usd`. The board read refetches only on
tab open, on window change, and every 30 s *while the stream is unhealthy*
(`use-home-board.ts:28,83`). So on a live, healthy page: the Volume column climbs
in real time, the flame stays frozen on whatever was biggest at the last read.
A coin can read `Vol $120K` next to no flame while a coin reading `Vol $41K`
wears one.

### 3.3 Always exactly three flames, whatever the numbers

The only gate is `usd(row.volume_usd) > 0`. There is no absolute floor. In a
quiet New lane this flames the coin that did **$12** of volume. In the Graduated
lane it flames three coins among twenty all doing six figures. The badge is a
within-lane rank dressed up as an absolute claim ("this coin is hot"), and it
means something different in each lane and at each hour of the day.

### 3.4 The flame is chosen from rows the reader cannot see

`DesktopHomeLists.tsx:143` computes `hotKeys(board[column])` — the **unfiltered**
board. The rows actually rendered come from `shown[column]` (`:144`), which is
`useLanes(board, choices, nowMs, figuresOf, filter)` (`:127`) — i.e. after the
lane's filters. Consequences, with a filter set:

- fewer than three flames show, sometimes zero;
- the flame can be absent from the busiest *visible* coin, because two hidden
  coins outranked it.

Set "min holders 50" on New and the flame can vanish entirely while the lane is
full of trading coins. Same bug on the phone (`PhoneHome.tsx:331` vs `:339`).

### 3.5 Trending's recency term is almost inert over 24 h

`freshness = 1 − age/span`, weight 15. In the 24 h window:

| last trade | freshness slot | points (of 100) |
|---|---|---|
| 1 min ago | 0.9993 | 14.99 |
| 2 h ago | 0.9167 | 13.75 |
| **6 h ago** | **0.75** | **11.25** |
| 12 h ago | 0.50 | 7.50 |

A coin that pumped six hours ago and has been dead since loses **3.75 points out
of 100**. Its breadth, volume, net-inflow and new-holder counts are all still
fully inside the window, unchanged. So yes — "a coin that pumped 6 hours ago
stays top all day" is correct, and the number is that it keeps about **96 %** of
its score. This is the one real flaw in an otherwise sound score.

### 3.6 There is no velocity and no acceleration anywhere

Every input is a **total over one window**. Nothing anywhere in
`packages/server/src/modules/social/home/` compares a window against the window
before it. A coin going from 2 trades/min to 40 trades/min and a coin that has
ground along at 20 trades/min all day produce the same numbers once the window
totals match. The thing a trader actually wants from a "hot" badge — *something
is happening right now that was not happening before* — is not computed at any
layer.

### 3.7 Trending's "trending" sort is pure volume

`rank.ts:352-356`: `b.inputs.volume - a.inputs.volume` first, everything else a
tie-break. The code comment is candid about why — *"the owner's 'trending means
volume'"*. Breadth only breaks exact dollar ties, which essentially never
happen, so for the UI's "volume" chip the breadth protection is decorative.

### 3.8 Ecosystem coins structurally cannot win Trending

For a `tracked_pool_only` coin there are no `activity` rows at all, only
`dex_swap_volume`. So `breadth = 0` and `netInflow = 0`, and the best such a coin
can score is 15 (volume) + 15 (newHolders) + 15 (freshness) + 5 (holders) =
**50 of 100** — against 100 available to a Blast coin. `rank.ts` says so openly
in its header: *"net inflow never includes DEX pools, so a coin with only DEX
trades scores on volume, freshness and holders."* This may well be intended
(Blast coins should lead Blast's own page), but it should be a decision, not a
side effect of which table has an `actor` column.

A smaller related inconsistency: at `coins.ts:1195` a graduated coin's `volume`
slot is swapped for gross `dex_swap_volume` while its `breadth` and `netInflow`
stay activity-derived. Those two sources do not agree — `dex_swap_volume` counts
every pool swap, `activity` only counts transactions where the *sender's* balance
of the coin changed (`blast-infra/src/sale_trades/mod.rs:10-14`). Aggregator-routed
flow inflates the volume slot without lifting the breadth slot.

---

## 4. What data exists today vs what is missing

### Available now, at the table/column level

**`chain_read_v1.activity`** — view over blast-infra's `activity` table
(`blast-infra/migrations/2026-10-07-000000_chain_read_activity/up.sql`). This is
the workhorse and it is rich:

| column | gives you |
|---|---|
| `actor` | **unique wallet counting — yes** |
| `tx_sender` | present, but **equal to `actor` for trades** (`sale_trades/mod.rs:55`), so it adds nothing for trades |
| `digest` | same-transaction round-trip (wash) detection |
| `kind` | `trade_buy` / `trade_sell` / `presale_commit` / `presale_claim` → **buy-vs-sell split, trade count** |
| `timestamp_ms` | **first-trade and last-trade time, per-minute bucketing** |
| `checkpoint`, `tx_slot` | same-block bundle detection |
| `usd_value` | **volume**, 18 fractional digits, nullable when unpriced |
| `quote_amount`, `coin_amount` | exact atoms both sides |
| `venue` | `cetus` / `bluefin` / `aftermath` / `other` / `blast_curve` |
| `coin_type`, `presale_id` | attribution |

Indexes: `activity_coin (coin_type, timestamp_ms DESC)`,
`activity_time (timestamp_ms DESC, activity_id)`, `activity_actor`,
`activity_presale`, `activity_digest`. Insert-only, enforced by trigger.

Crucially, `activity` holds trades of Blast coins **on every venue**, not just
the curve — `blast-infra/src/sale_trades/mod.rs:1-8` ("Trades of Blast-launched
coins on any venue (T-038) … read from one transaction's balance changes, never
from a venue's events"). So **unique buyers are available for graduated Blast
coins today**, which is what makes the recommendation below cheap.

**`chain_read_v1.coin_holder_history (coin_type, holders, timestamp_ms, checkpoint)`**
— holder count now and at the window's start, already read at
`coins.ts:261-268`, already differenced at `coins.ts:727-732`. **Holder delta:
yes.**

**`chain_read_v1.dex_swap_volume`**
(`blast-infra/migrations/2026-12-27-000000_dex_swap_volume/up.sql`) — columns
`checkpoint, tx_slot, event_slot, timestamp_ms, venue, pool_id, coin_type,
quote_type, quote_amount, usd_value`. **No actor, no sender.** Volume only. This
is the single hard constraint in the whole audit.

**blast-infra minute tables** (`migrations/2026-11-12-010000_read_inputs/up.sql`),
1,441 rolling minute slots per pool, **curve pools only**:

- `pool_activity_minutes (pool_key, minute, buys, sells, volume_quote, volume_usd, usd_trades)`
- `pool_flow_minutes (pool_key, minute, bought_quote, sold_quote)`
- `pool_flow_trader_minutes (pool_key, minute, buyers, sellers)` — **per-minute
  distinct buyers and sellers already maintained**
- `pool_flow_trader_totals (pool_key, buyers, sellers, checkpoint)`

**The live `coin_stats` stream already carries far more than the web uses.**
`packages/core/src/modules/launchpad-contract/market-stream.ts:130-138`:

```ts
const coinStatsFlowSchema = z.object({
  volume_quote: decimal, volume_usd: decimal, buys: count, sells: count, trades: count,
  net_quote_flow: decimal, buyers: count, sellers: count, buy_quote: decimal, sell_quote: decimal,
  change_bps: signedAtomicSchema.max(80).nullable(),
}).partial().nullable();
const coinStatsHealthSchema = z.object({
  holders: count, top10_bps: bpsShare.nullable(), dev_bps: bpsShare.nullable(), dev_sold: z.boolean().nullable(), sniper_bps: bpsShare.nullable(),
  reserves: ..., }).partial().nullable();
```

per window `5m` / `1h` / `6h` / `24h` (`:163`).

**And the web throws almost all of it away.**
`apps/web/src/components/social/app-home/app-home-live.ts:51-55`:

```ts
const windows: Partial<Record<HomeWindow, { volumeUsd: string | null; changeBps: number | null }>> = {};
for (const window of HOME_WINDOWS) {
  const flow = frame.windows?.[window];
  if (flow) windows[window] = { volumeUsd: flow.volume_usd ?? null, changeBps: bpsOrNull(flow.change_bps) };
}
```

`buyers`, `sellers`, `buys`, `sells`, `trades`, `net_quote_flow` arrive in the
browser, per window, and are discarded on this line. **This is the cheapest fix
in the audit.**

**`social_presale_savers` (savers, gained_1h, gained_24h)** —
`sql.ts:150-151`, read at `coins.ts:211-216`. Watchlist adds, but **only for
presales not yet trading**.

### Missing — needs new work

| what | why it is missing | cost |
|---|---|---|
| **Prior-window counts (acceleration)** | every read scans one span `(clockMs − span, clockMs]`; nothing compares to the span before | **Web PR only.** Widen the counts scan to `2·span` and band each row current/prior using the `CASE` trick `market.ts:103` already uses; add `prior_events`, `prior_participants` to `WindowCountsRow`. No indexer change. Scans 2× rows. |
| **Unique buyers for `tracked_pool_only` ecosystem coins** | `dex_swap_volume` has no `actor` column | **Indexer migration.** Add `sender TEXT` to `dex_swap_volume`, or a sibling `dex_swap_traders` projection. Required only if ecosystem coins must compete on breadth. |
| **Live `buyers`/`sellers` for graduated coins** | blast-infra's flow module is curve-only by design — `src/flow/mod.rs:7`: *"Venue swaps are not curve trades."* | **Indexer change**, medium. Not needed if you compute heat server-side from `activity` instead of from the stream. |
| **Trades-per-minute / peak-minute rate on the HTTP read** | `pool_activity_minutes` has it for curves; the HTTP read exposes only window totals | Derivable in the counts SQL from `activity.timestamp_ms`; same PR as acceleration. |
| **Watchlist adds for trading coins** | `social_presale_savers` covers only presales not trading | New table or column. Skip for v1. |
| **Reply/post count per window** | `HomeCoin.discussion.posts` is an all-time total, not windowed | New aggregate. Skip for v1. |
| **Wallet age / funding-source heuristics** | nothing exists | `activity_actor (actor, timestamp_ms DESC)` gives a cheap "first seen in activity" proxy, but computing it per candidate is a new read. Skip for v1. |
| **Bundle flag** | derivable from `(checkpoint, tx_slot)` or `digest`, computed nowhere | Cheap to add later. |

---

## 5. How pump.fun and others do it

Researched 2026-12-04. Every claim labelled **DOCUMENTED** (the operator's own
words), **OBSERVED** (third-party reverse-engineering or an API that exposes the
parameter), or **SPECULATION**.

**The headline: not one operator in this market publishes a trending formula.**
DexScreener, Birdeye, GeckoTerminal and GMGN publish *input lists*; pump.fun
publishes nothing about its boards at all. The only exact, borrowable formulas
come from outside crypto.

### pump.fun

- **DOCUMENTED (by absence).** The official developer API, <https://docs.pump.fun/>,
  has 67 routes across `profiles.read`, `graph.read`, `content.read`,
  `leaderboards.read`, `positions.read`, `moderation.read`,
  `sponsor-rewards.read`. **There is no coin, market-data, board, trending or
  ranking route.** The protocol repo
  <https://github.com/pump-fun/pump-public-docs> documents the Solana programs
  only. Nothing on sorting.
- **OBSERVED (live probe).** The site is driven by an unofficial frontend host
  with four boards plus a recommender:
  `https://frontend-api-v3.pump.fun/coins/boards/{trending,movers,new,graduating}`
  and `/coins/recommendations`. Route list corroborated by
  <https://github.com/chainstacklabs/pumpfun-cli>, which labels them
  "Recently launched" / "Closest to bonding curve completion" and warns the
  frontend API is unofficial and "changes without notice".
- **OBSERVED.** Each board response is wrapped as
  `{ board, version, as_of_ms, ranking_id, coins: [...] }`. **No per-coin
  `score` or `rank` field is exposed** — order is array order. The
  `version` + `ranking_id` pair means the ranking is computed server-side as a
  **whole versioned snapshot**, not as a client-side sort key.
- **OBSERVED.** Per-coin fields on the trending board include `usd_market_cap`,
  `volume_24h_usd`, `holder_count`, `top10_share_bps`, `dev_share_bps`,
  `sniper_share_bps`, `bundler_share_bps`, `buys_24h`, `sells_24h`, `swaps_24h`,
  `all_time_buys/sells/swaps`, **`is_hot`**, `is_currently_live`. The graduating
  board swaps in `progress_bps`. **`is_hot` is a real boolean and its definition
  is undocumented anywhere.**
- **OBSERVED.** Adding an unknown query parameter returns HTTP 400, so **there is
  no client-selectable time window** on the trending board. The only per-coin
  windows present are 24 h and all-time.
- **OBSERVED.** "Currently Live" is a **filter** (`currentlyLive=true`) applied on
  top of `sort=featured`, not a sort of its own.
- **OBSERVED (legacy).** The older `/coins` list took
  `sort ∈ created_timestamp | last_trade_timestamp | last_reply | market_cap | featured`
  — e.g. <https://github.com/SongjamSpace/social-tts/blob/main/pump.md>. That
  route now 404s.
- **King of the Hill — DOCUMENTED, and your recollection needs a correction.**
  Launch, Feb 2024, "~$30k market cap":
  <https://x.com/pumpdotfun/status/1760103287397793933>. March 2024: *"we also
  saw that it is proportionally too difficult to get to king of the hill, so we
  lowered the target market cap to ~$35,000"* —
  <https://twitter.com/Pumpfun/status/1770477884609859973>. **It went down to
  ~$35k; it was never $40k.** **OBSERVED:** KotH now appears dead —
  `/coins/king-of-the-hill` 404s
  (<https://github.com/sollama58/TrenchScanner/pull/1285>, one developer's log)
  and there is no KotH board in the live set.
- **Graduation — DOCUMENTED, and do not hardcode a dollar number.** The program
  constants are published
  (<https://github.com/pump-fun/pump-public-docs/blob/main/docs/PUMP_PROGRAM_README.md>):
  `initial_virtual_sol_reserves` 30 SOL, `initial_real_token_reserves`
  793.1 B, total supply 1 T. **pump.fun never publishes a dollar threshold.**
  The famous "$69k" is **not a constant** — it is ~410.88 SOL of market cap
  after ~85 SOL of net buys, which was ≈$69,000 at SOL ≈ $168–170
  (<https://www.soltokencreator.io/blog/pump-fun-graduation-explained>).
- **OBSERVED.** pump.fun's progress formula, via Bitquery:
  `progress = 100 − (((base_balance − 206900000) × 100) / 793100000)` —
  <https://docs.bitquery.io/docs/examples/Solana/Pump-Fun-Marketcap-Bonding-Curve-API/>.
- **OBSERVED.** A reconstruction of the off-chain stack
  (<https://github.com/fixtheonchain/pump-rev>, 2026-10-28) describes
  "**fold-ranked boards, a ranking service**, and a scam gate with a wallet
  blocklist", matching the versioned-snapshot envelope. **No weights, no inputs,
  no formula.**
- **SPECULATION.** Blog claims that the trending board is ordered by market cap
  descending (e.g. <https://www.binance.com/en/square/post/15600492237666>) —
  contradicted by the live board, whose order does not follow `usd_market_cap`.
- **Could not find:** any published or reverse-engineered pump.fun trending
  formula. PumpPortal (<https://pumpportal.fun/data-api/real-time/>) is streams
  only; Bitquery and Moralis expose raw trades and leave ranking to you.

### DexScreener — the best-documented operator

Primary source <https://docs.dexscreener.com/trending>.

- **DOCUMENTED.** *"DEX Screener gives every token a **Trending Score**, a
  snapshot of its buzz and market activity."* The algorithm itself is private.
- **DOCUMENTED — the exact input list, verbatim, in three buckets:**
  - *Market Activity:* "Volume" · "Liquidity" · "Transactions" · "**Unique
    makers**" · "Holders"
  - *Community Engagement:* "Visitors on the token's DEX Screener page, both on
    website and app" · "Reactions: how the community feels about the token"
  - *Trust & Credibility:* verified / Enhanced Token Info gets a boost ·
    "Security audit: we value tokens that are open-source and pass security
    checks"
- **Your recollection confirmed:** unique makers is an explicit, operator-stated
  input. Note the two inputs nobody else has — **their own page visitors** and
  **emoji reactions** — i.e. first-party signals bots cannot fake on-chain.
- **DOCUMENTED (absence).** The FAQ never defines how a "unique maker" is
  counted: no window, no dedup rule, no minimum trade size.
- **DOCUMENTED, second-hand wording.** "Can I pay to get my token trending?" —
  <https://help.dexscreener.com/en/articles/1166721> — says trending is organic
  and not for sale and anyone selling it is scamming you. *Caveat:
  `help.dexscreener.com` fails TLS/SNI validation for automated fetching, so the
  exact wording is second-hand.*
- **DOCUMENTED — Boosts** (<https://docs.dexscreener.com/boosting>): boosts
  *"temporarily increase a token's Trending Score by applying a multiplier"*
  (value never stated), 12–24 h, Golden Ticker at 500+ active boosts, and
  *"Boosts are merely one of many factors considered."* Eligibility excludes
  tokens **inactive over 24 h** or flagged for security risks. So: placement is
  not purchasable, a score multiplier is. Both statements coexist.
- **OBSERVED — and this is the most useful structural fact in the research.**
  DexScreener's internal WebSocket takes `rankBy[key]` values
  **`trendingScoreM5`, `trendingScoreH1`, `trendingScoreH6`, `trendingScoreH24`**
  alongside `volume`, `txns`, `buys`, `sells`, `priceChangeM5/H1/H6/H24`,
  `liquidity`, `marketCap`, `pairAge` and `activeBoosts`. Evidence:
  <https://github.com/itsdarkerinnit/dexscraper>,
  <https://github.com/liqtags/DexScreenerClient/blob/main/lino_secrets.py>,
  <https://apify.com/crypto-scraper/dexscreener-tokens-scraper/api/openapi>.
  **They maintain four parallel windowed scores rather than one score with a
  decay term**, and the public trending bar uses the H6 variant.
- **SPECULATION.** Every third-party claim of DexScreener weights or volume
  thresholds traces back to bot vendors selling a service.

### Birdeye

- **DOCUMENTED, no formula.**
  <https://data.birdeye.so/docs/data-api/creation-trending/get-defi-token-trending>:
  *"Dynamic token discovery **ranked by recent trend signals**"*;
  `sort_by ∈ rank | volumeUSD | liquidity`.
- **DOCUMENTED — two algorithm generations.** The `mode` parameter:
  `selective` *"applies the newer algorithm and focuses on tokens showing **true
  trending activity**"*; `classic` *"returns the deeper trending list as
  before."* That phrase is their only public acknowledgement of a manipulation
  filter, and they never say what it does.
- **DOCUMENTED (operator, ~3 years old).** The algorithm analyses *"trading
  volume, trades, number of views, liquidity, and more"*, and *"Your
  interactions with tokens on Birdeye help improve their positions on our
  Trending Tokens list!"* — <https://x.com/birdeye_so/status/1748342954777784658>.
  Like DexScreener, **their own page views are an input.**

### GeckoTerminal / CoinGecko

- **DOCUMENTED — the clearest published input list in the market.**
  <https://docs.coingecko.com/reference/trending-pools-list>: *"Trending
  rankings are determined by: User engagement on GeckoTerminal · Market activity
  (volume, transactions) · Pool security (liquidity, honeypot checks)"*.
  `duration ∈ 5m | 1h | 6h | 24h`, **default 24h**; cache refresh every 30 s.
- **No weights, no formula.** Same three-bucket shape as DexScreener
  (*engagement + activity + security*). That two operators converged on this
  shape independently is the strongest signal in the research about what a
  trending score should contain.
- **DOCUMENTED inconsistency, flagged not resolved.** CoinGecko's
  <https://docs.coingecko.com/docs/endpoint-showcase> describes the same route as
  "Top gainers by price change", contradicting their ranking-factors page.

### Axiom, GMGN, Photon, BullX

- **Axiom — DOCUMENTED filters, undocumented ranking.**
  <https://docs.axiom.trade/axiom/finding-tokens/pulse>. Trending, their only
  statement: *"The Trending page ranks tokens based on trading activity over a
  selected time period."* Their distinctive columns are **holder-composition**:
  "Top 10 Holders %", "Dev Holding %", "Snipers %", "Insiders %", "Bundle %",
  "Holders" ("total number of unique wallet holders"), "Pro Traders", "Txns".
  **Correction to the brief: Axiom's docs have no "unique makers" column** — that
  framing is DexScreener's, not Axiom's.
  - **DOCUMENTED — the only exact anti-manipulation threshold any operator
    publishes:** *"If at least four transactions happen in the same block, they
    are flagged as a potential bundle."* <https://docs.axiom.trade/faqs>
  - **DOCUMENTED caveat worth copying into our own thinking:** addresses are not
    people, so a high holder count can come from few parties —
    <https://axiom.trade/blog/token-scanner>.
- **GMGN — most legible of the four**, from their own repo
  <https://github.com/GMGNAI/gmgn-skills>. `market trending` = *"Trending tokens
  ranked by **swap activity**"*; separate `hot-searches` ranked by
  `visiting_count` ("search heat"); `hot_level` = *"Trending intensity level
  (higher = hotter)"* with the warning *"**Not normalized** — compare relative
  values within the same result set"*. `--interval ∈ 1m 5m 1h 6h 24h`,
  **default 1h**. Quality signals: `smart_degen_count`, `renowned_count`,
  `bluechip_owner_percentage`. Filter tags: `not_risk`, `not_honeypot`,
  `verified`, `locked`, `renounced`, `distributed`. **How `hot_level` is computed
  is never stated.**
- **Photon — OBSERVED, weak.** Only a ~3-year-old third-party gitbook
  (<https://pies-organization.gitbook.io/photon-trading/photon-on-sol/trending-page>):
  top 100 "tokens that people are buying and selling", intervals
  1m/5m/30m/1h. **No operator documentation.** Treat as SPECULATION.
- **BullX — nothing.** No documentation, no reverse-engineering write-up.
  Honest blank.

### Published formulas worth borrowing the shape of

**Hacker News** — operator source, <https://github.com/wting/hackernews/blob/master/news.arc>:

```arc
(= gravity* 1.8 timebase* 120)
score = (P-1)^0.8 / ((age_minutes + 120)/60)^1.8
(def realscore (i) (- i!score i!sockvotes))
(def contro-factor (s)
  (aif (check (visible-family nil s) [> _ 20])
       (min 1 (expt (/ (realscore s) it) 2))
       1))
```

Three ideas to steal: **sub-linear exponent (0.8) on popularity, super-linear
(1.8) on age**; a 2-hour `timebase*` offset so new items do not divide by zero;
and `contro-factor`, which **demotes anything whose churn is high relative to its
approval** — exactly the shape of a wash-trading damper. Also **DOCUMENTED
operator caveat** (<https://news.ycombinator.com/newsfaq.html>): *"You can't
derive rank from votes and time alone"* — sockpuppet votes are *deducted from the
numerator*, not filtered at ingest.

**Reddit "hot"** — operator source,
<https://github.com/reddit-archive/reddit/blob/master/r2/r2/lib/db/_sorts.pyx>:
`log10(max(|score|,1)) + seconds/45000`. Log score plus a **linear absolute time
bonus** (45,000 s = 12.5 h per order of magnitude). Its useful property: the time
term is absolute, so **old rows never need recomputing** — a sortable DB column
instead of a recomputed board.

**Reddit "best" / Wilson lower bound** — same file, z = 1.281551565545 (80 %, not
95 %). Author's primary source
<https://www.evanmiller.org/how-not-to-sort-by-average-rating.html>:
`(phat + z²/2n − z·√((phat(1−phat) + z²/4n)/n)) / (1 + z²/n)`. The right wrapper
for any **ratio** on a low-sample coin (buy/sell split, buyers-per-trade).
Reddit deliberately uses 80 % rather than 95 % — less punishing to new items.

**Mastodon trending** — the most directly transplantable design,
<https://github.com/mastodon/mastodon/blob/main/app/models/trends/statuses.rb>:

```ruby
default_options = { threshold: 5, review_threshold: 3,
                    score_halflife: 1.hour, decay_threshold: 0.3 }
expected = 1.0
observed = (status.reblogs_count + status.favourites_count).to_f
score = (expected > observed || observed < threshold) ? 0 : ((observed - expected)**2) / expected
decaying_score = score * (0.5**((now - created_at) / score_halflife))
# rows below decay_threshold are deleted, not kept in a tail
```

Four pieces: a **chi-square-style surprise term** `(observed − expected)²/expected`
("more than expected", not raw activity); a **hard minimum below which the score
is exactly 0**; **exponential half-life decay** (1 hour); and an **eviction
threshold** so the table stays bounded.

**Newton's-cooling / EWMA** —
<https://www.evanmiller.org/rank-hotness-with-newtons-law-of-cooling.html>:
`T_now = T_last × exp(−rate × hours_since)`, incremented on each event. The
O(1)-write form of the same idea: you only touch a row when it gets activity.

**Twitter/X trends** — **not verified.** Both the engineering blog post and the
trending FAQ return 403 to automated fetching. What is verifiable is the
open-sourced algorithm behind them, S-H-ESD
(<https://github.com/twitter/AnomalyDetection>): generalized ESD after STL
seasonal decomposition, using median/MAD rather than mean/SD. The borrowable
shape is **anomaly detection against a baseline**, not a score — and Mastodon's
`(observed−expected)²/expected` is the cheap version of it. **Bluesky: no primary
source found.**

### Gaming and wash trading — the peer-reviewed evidence

**"Meme Coin Factories: Uncovering Large-Scale Manipulations on pump.fun"** —
<https://arxiv.org/abs/2609.10246> (CMU, CCS'26). This is the strongest material
available and it matters directly for our design:

- Five manipulation classes, first being wash trading. Detection method **WT1
  (conservative): "transactions in which address A buys and sells the same amount
  C within a single transaction"** — atomic same-transaction round trips.
- **~4 million wash trades = 17 % of all trading transactions** (lower bound).
- **Effect:** wash-traded coins graduate at **2.0 % vs 0.90 %**; each doubling of
  wash-trading transactions raises graduation odds **~19 %**.
- **Honest limit:** the authors *hypothesise* that heavily wash-traded coins
  appear more often on pump.fun's top page but **flag it as a hypothesis, not a
  measured result.** Even the best paper does not establish which signal the
  wash trading is gaming.

**"Coordinated Sniper Cohorts on Pump.fun"** — <https://arxiv.org/abs/2607.02795>.
**Read the method, ignore the numbers** — the abstract itself withdraws all
numerical results pending correction. The method is useful: intra-launch
first-buyer-window extraction, then **union-find on co-occurrence graphs** to
surface persistent cross-launch cohorts.

**What the bots do — all SPECULATION, all vendor marketing.** Every source
describing maker-bot mechanics is selling one (solanavolumebot.com, smithii.io,
openliquid.io, pandaboost.app, hypeforge.pro). Their claimed mechanic is worth
noting precisely because of who is claiming it: many wallets each doing small
buys/sells, because **the target is the unique-wallet count, not volume**. Their
own framing is that unique makers is DexScreener's primary anti-wash filter —
never confirmed by DexScreener. Their claimed detection tell is structurally
sound even if unsourced: *"$100K volume with 3 makers is a manipulation signal."*

**What no operator publishes:** a minimum trade size, a unique-wallet dedup rule,
a wallet-age heuristic, or a funding-source heuristic for trending. Not
DexScreener, not Birdeye, not GeckoTerminal, not GMGN, not Axiom, not pump.fun.
Every claim to the contrary traces back to a bot vendor.

### The three facts that should drive our design

1. **Unique counterparties, not volume, is the documented defence** —
   DexScreener's "unique makers"; pump.fun's `holder_count` /
   `buys_24h` / `sells_24h` / `swaps_24h`; Axiom's holder-composition filters.
   The literature agrees the attack is cheap and effective.
2. **Everyone serious keeps parallel windowed scores** (DexScreener M5/H1/H6/H24,
   GeckoTerminal and GMGN via a `duration`/`interval` parameter). pump.fun is the
   exception and computes one versioned server-side board with no window knob.
3. **Both DexScreener and Birdeye count their own site's engagement.** If we
   score only on-chain data we are strictly more gameable than they are. We
   already have a watchlist table — it is the obvious first-party signal.

---

## 6. Recommended formula

Two separate recommendations, because today's two mechanisms have very different
problems. **Fix HOT first** — it is the broken one, and it is also the cheapest.

### 6.1 Replace the HOT badge: velocity and breadth, with a floor

**Design rules**, from the research and from the failure modes above:

1. **Hot means "more than usual, right now"** — compare the short window to the
   coin's own longer window (Mastodon's `observed vs expected`), never to other
   coins' size.
2. **Breadth gates it** — a wallet count, not a dollar count (DexScreener's
   unique makers; the CMU paper on why).
3. **Absolute floors, not a top-3 rank** — a lane may legitimately have zero hot
   coins, or five (Mastodon's `threshold`).
4. **Decide it once, on the server** — so phone and desktop agree and the badge
   cannot contradict the Volume cell beside it.

**The rule:**

```
rate_now     = trades_5m / 5                      # trades per minute
rate_base    = max(trades_1h / 60, 0.2)           # the coin's own baseline, floored
accel        = rate_now / rate_base

hot = buyers_5m   >= HOT_MIN_BUYERS      (5)
   && volume_5m   >= HOT_MIN_VOLUME_USD  ($250)
   && trades_5m   >= HOT_MIN_TRADES      (10)
   && accel       >= HOT_MIN_ACCEL       (2.0)
   && 3 * buyers_5m / max(trades_5m, 1) >= HOT_MIN_BREADTH_RATIO (0.5)
```

The last line is Hacker News' `contro-factor` as a gate: it refuses the flame to
a coin whose trades come from too few wallets. 200 trades from 4 wallets gives
`3·4/200 = 0.06` — refused. 40 trades from 14 wallets gives `3·14/40 = 1.05` —
allowed.

**Worked check against §3.1.** `OLDPUMP` (one $40k buy 23 h ago): `trades_5m = 0`
→ not hot, correctly, for the first time. `NOWCROWD` (300 buyers, $3,000, last
10 min): `buyers_5m ≈ 150`, `volume_5m ≈ $1,500`, `rate_now ≈ 30/min`,
`rate_base = max(300/60, 0.2) = 5` → `accel = 6` → **hot**. The badge finally
points at the coin where something is happening.

**Implementable with today's data?**

- **Server-side, from `activity`: yes, entirely.** `buyers_5m`, `trades_5m`,
  `volume_5m`, `trades_1h` are all one scan of
  `activity_coin (coin_type, timestamp_ms DESC)`, banded by the exact `CASE`
  expression `market.ts:103` already uses. `activity` holds Blast coins' trades
  on every venue, and all three board lanes are Blast coins (the `graduated`
  stage excludes ecosystem coins), so **no indexer change is needed for the
  board.** Add `hot: z.boolean()` to `appHomeCoinSchema` and delete `hotKeys`.
- **Client-side stopgap, zero backend: yes, for curve coins.** `buyers`,
  `trades`, `volume_usd` and `net_quote_flow` per 5m/1h window **already arrive
  in the browser** on the `coin_stats` frame and are discarded at
  `app-home-live.ts:51-55`. Keeping those four fields makes the rule computable
  today, live, for New and Graduating. Graduated coins would need the server
  version, because `blast-infra/src/flow/mod.rs:7` is curve-only.

I recommend the server version. It is one PR, it is the same cost as the stopgap,
and it removes the live/static contradiction (§3.2) and the
filtered/unfiltered bug (§3.4) for free.

### 6.2 Fix the Trending score: swap linear freshness for half-life decay, add acceleration

Keep the existing structure — it is good, and the log-saturated caps already do
the job of stopping one whale leading. Four changes:

```
heat(coin, w) =
      28 * sat(uniqueBuyers_w,  CAP_breadth[w])
    + 22 * accelSlot(w)                                 # NEW
    + 15 * sat(netInflowUsd_w,  CAP_netInflow[w])
    + 12 * sat(newHolders_w,    CAP_newHolders[w])
    + 13 * sat(volumeUsd_w,     CAP_volume[w])
    +  5 * sat(holders,         1000)
                                                        # = 95

    +  5 * trust                                        # NEW, see below

heat *= 0.5 ** (ageOfLastTrade / HALF_LIFE[w])          # NEW, replaces freshness
heat *= washDamper                                      # NEW
heat  = 0 unless uniqueBuyers_w >= 5 && volumeUsd_w >= 100
```

with

```
sat(v, cap)   = ln(1 + min(v, cap)) / ln(1 + cap)       # unchanged: rank.ts:167 `saturating`

accelSlot(w)  = clamp01( log2( rate_w / max(rate_base(w), 0.2) ) / 2 )
                rate_w      = trades_w / minutes(w)
                rate_base(w)= trades over the NEXT-LONGER window / its minutes
                # same pace -> 0 ; 2x -> 0.5 ; 4x -> 1.0

HALF_LIFE     = { "5m": 90s, "1h": 15min, "6h": 1h, "24h": 4h }

washDamper    = trades_w <= 20 ? 1
              : min(1, (3 * uniqueBuyers_w / trades_w) ** 2)   # Hacker News contro-factor

trust         = (dev_sold ? 0 : 1) * (1 - top10_bps / 10000)    # coin_stats.health
```

Caps stay exactly as `RELEVANCE_CAPS` (`rank.ts:158-164`) — they are
well-chosen and already documented.

**Why each change:**

- **Half-life replaces `freshness`.** This is the single most important fix. A
  coin six hours dead in the 24 h window keeps **96 %** of its score today; under
  a 4-hour half-life it keeps `0.5^1.5 = 35 %`. Multiplicative decay also cannot
  be out-voted by the other slots the way a 15-point additive term can.
- **Acceleration (22 points)** is the only term that distinguishes "something is
  starting" from "something has been grinding along". Nothing in the system
  measures it today (§3.6). Weighted just below breadth, as the brief asks.
- **`washDamper`** is the cheapest real defence available with data we already
  have, and it is a published, battle-tested shape. 300 trades from 4 wallets →
  `(3·4/300)² = 0.0016`, effectively removed. 300 trades from 120 wallets → 1,
  untouched.
- **Hard floor** (Mastodon's `threshold`) stops the New lane ranking coins that
  did $12 of volume.
- **`trust`** uses `coin_stats.health.dev_sold` and `top10_bps`, already on the
  wire, already parsed, already discarded. 5 points plus a clean hook for later.

**Implementable today vs needs backend:**

| term | status |
|---|---|
| breadth, netInflow, newHolders, volume, holders | **today.** `counts.participants`, `counts.net_inflow_usd`, `newHoldersOf`, `counts.volume_usd`, `facts.holders` — all already computed in `coins.ts:828-855`. |
| half-life decay | **today.** `counts.last_trade_ms` already exists (`aggregate.ts:312`). One line replacing the `freshness` slot. |
| wash damper | **today.** `counts.events` and `counts.participants` already exist. One line. |
| hard floor | **today.** One line. |
| `trust` | **today for curve coins** via `coin_stats.health` once the web stops dropping it; needs a server-side holder-concentration read to work for all coins on the HTTP read. |
| **acceleration** | **needs one web-side PR, no indexer change.** Widen the counts scan from `(toMs − span, toMs]` to `(toMs − 2·span, toMs]`, band each row current/prior with the `CASE` expression already at `market.ts:103`, and add `prior_events` / `prior_participants` to `WindowCountsRow` (`aggregate.ts:165-180`). Costs 2× the rows scanned on the same index. |
| unique buyers for **ecosystem** coins | **needs an indexer migration** — add `sender` to `dex_swap_volume`, or a `dex_swap_traders` sibling projection. Until then ecosystem coins keep today's 50-point ceiling (§3.8); make that an explicit decision. |
| first-party engagement (watchlist adds, coin-page views) | **needs a new table/column.** Both DexScreener and Birdeye use their own traffic and it is the one signal bots cannot fake on-chain. Worth a follow-up, not v1. |

**Suggested order of work.** (1) Server-side `hot` per §6.1 and delete
`hotKeys` — biggest visible win, smallest change. (2) Half-life decay + wash
damper + hard floor on the relevance score — four lines, no new data. (3) Stop
discarding `buyers`/`sellers`/`trades`/`net_quote_flow`/`health` at
`app-home-live.ts:51-55`. (4) The prior-window columns, for acceleration.
(5) Decide whether ecosystem coins should compete on breadth, and only then
touch the indexer.

---

## 7. Anti-gaming notes

### 7.1 The current score is cheap to max out — with exact numbers

Today's 1-hour caps (`rank.ts:158-164`) are `breadth 10`, `netInflow $1,000`,
`volume $2,000`, `newHolders 10`. Because `saturating` reaches 1.0 **at** the cap,
an attacker with **10 fresh wallets and about $1,000 of working capital** can,
inside one hour:

| slot | how | points |
|---|---|---|
| breadth (30) | 10 distinct wallets each trade once | **30** |
| netInflow (20) | $1,000 of buys, sold after the window closes | **20** |
| volume (15) | $1,000 buy + $1,000 sell = $2,000 volume | **15** |
| newHolders (15) | the same 10 wallets are 10 new holders | **15** |
| freshness (15) | trade in the current minute | **~15** |
| | | **~95 / 100** |

The capital is **recoverable** — sell after the window and the inflow stays
booked for the hour you were ranked. This is the CMU paper's finding applied to
our exact constants.

### 7.2 The dust floor is a cent

`TINY_TRADE_USD = "0.01"` —
`packages/core/src/modules/social/contracts/coin-market.ts:116`, applied via
`tinyTradeSql` (`packages/core/src/modules/social/read-model/trade-size.ts:19-21`).
Counts use `count(*) FILTER (WHERE NOT w.tiny)` (`sql.ts:330`), so **a 2-cent
trade counts as a full trade and its wallet as a full participant.** Breadth
costs effectively nothing but wallets.

**Fix:** keep `TINY_TRADE_USD` at $0.01 for volume (so volume stays honest) but
add a separate `HEAT_TRADE_USD` of **$1** for the breadth and trade counts. The
machinery exists — `tradeUnderUsdSql(alias, usd)` already takes an arbitrary
threshold and `RowsRequest.minTradeUsd` (`sql.ts:139`) already plumbs one through.

### 7.3 Unique-wallet counting: possible, and already partly done

**Yes, and better than plain wallets.** `sql.ts:276-281` collapses an account's
named wallets into one identity:

```sql
CASE WHEN n.account_id IS NULL THEN 'w:' || r.actor ELSE 'a:' || n.account_id::text END AS who
```

But be honest about what this buys: it protects against an *honest* user's
several linked wallets being double-counted. An attacker simply never links
theirs, so **naming is not an anti-gaming measure.** The real unique-wallet
defence is `activity.actor` plus a dollar floor plus the breadth-ratio damper.

**Where unique counting is impossible today:** `dex_swap_volume` has no actor
column, so for `tracked_pool_only` ecosystem coins there is **no wallet signal at
all** — only USD. Those coins must either keep a volume-only ceiling or wait for
the indexer migration.

### 7.4 Signals we have and do not use

| attack | signal available today | where |
|---|---|---|
| **One wallet, 200 self-trades** | `3·buyers/trades` ratio — HN's `contro-factor` | `counts.participants` / `counts.events`, both already computed |
| **Atomic round trip** (the CMU paper's WT1) | **same `digest`, same `actor`, one `trade_buy` + one `trade_sell`** | `activity.digest`, indexed (`activity_digest`) |
| **Bundled buys** (Axiom's "≥4 transactions in the same block") | same `(checkpoint, tx_slot)` | `activity`, primary key |
| **Creator buying their own coin** | `dev_bps`, `dev_sold` | `coin_stats.health` — on the wire, discarded at `app-home-live.ts:51-55` |
| **Concentrated supply** | `top10_bps`, `sniper_bps` | same frame, same discard |
| **Fresh throwaway wallets** | first appearance of `actor` in `activity` | `activity_actor (actor, timestamp_ms DESC)` — cheap per wallet, but a new read per candidate |

### 7.5 What I would do, in order

1. **$1 floor on counted trades.** One parameter. Raises the cost of a breadth
   farm 100×.
2. **Breadth-ratio damper.** One line, data already present, published shape.
3. **Half-life decay.** Removes the "pump once, rank all day" payoff, which is
   what makes a single-shot wash trade worth buying in the first place.
4. **Acceleration against the coin's own baseline.** A coin that has been
   artificially busy all day has a high baseline and therefore scores 0 on
   acceleration — the term is self-defending in a way that absolute counts are
   not.
5. **Same-digest round-trip exclusion.** Implements the CMU paper's WT1 exactly,
   on an index that already exists. Second PR, not first.
6. **Do not raise the caps.** They are the reason one whale cannot lead today.
   The problem is never the caps, it is that nothing decays and nothing checks
   who the trades came from.

One honest caveat on all of the above: **no operator in this market publishes a
dedup rule, a minimum trade size, or a wallet-age heuristic**, so there is no
industry benchmark to match. The thresholds in §6 are starting points chosen to
be defensible from first principles and from the two published formulas
(Mastodon's `threshold: 5` and Hacker News' `contro-factor`), not numbers copied
from a competitor. They should be tuned against real board data once the
acceleration columns exist.

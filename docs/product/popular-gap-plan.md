# Closing the feature gaps with Popular

Status: in progress, stopped at the [checkpoint of 2026-12-19](#checkpoint-2026-12-19). Plan written 2026-12-18. Code read at blast-fun `dev` `a39a0ddf2` and blast-infra `main`; rechecked
at `dev` `810e49a92` after #1019, #1037 and #1046 (Fable review, GREEN).
Statuses below are checked in code. Live checks on dev.blast.fun and popularfi.xyz are listed per
item and still need a browse-only pass; nothing here was signed or traded.

## Checkpoint 2026-12-19

Work on this plan stopped here on purpose, so that anyone can pick it up from this file. Where this
section and the rest of the plan disagree, this section is newer.

**Goal.** Close Blast's feature gaps with Popular on the coin page, dashboard, wallet profiles and
airdrop tool. Sui only, no contract changes, match features and not looks.

**Done**

| Item | Merged | State |
| --- | --- | --- |
| 1, 1b position and presale cost | API #1056 (`main`), #1057 and #1093 (`dev`) | Live on the backend and dev.blast.fun |
| 2a, 2b Holders and Top traders | API #1053, #1059 (`main`), #1054 (`dev`) | Live on the backend and dev.blast.fun |
| Wallet tags explain their trigger | API #1088 (`main`), #1095 (`dev`) | Live on the backend and dev.blast.fun |
| 3 Checks on graduated coins | #1051 (`dev`) | Live on dev.blast.fun |
| 4 chart overlays | #1049, #1066, #1069, #1077, #1083, #1084 (`dev`), API #1087 (`main`) | Live on the backend and dev.blast.fun |
| 5 wallet pages | API #1034, #1044 (`main`), #1013, #1028, #1045 (`dev`) | Live on the backend and dev.blast.fun |
| 6 linked-holders map, slice 1 | API #1047 (`main`), #1019, #1046, #1079 (`dev`) | Live on the backend and dev.blast.fun |

None of the `dev` work is in a production web release yet. It reaches `main` only through the
release PR.

**In progress: the exact position percent (end of item 1)**

- API half #1111 is merged into `main` as `2d13dd067`. It is **not deployed**: the live backend was
  at `0e2edec3b` when this was written, which is older. It has no deploy date.
- Web half #1114 is merged into `dev` as `bb88bc37a` and live on dev.blast.fun since 19 December
  (dev `5e769662d`). Checked there, read-only, at 390 px and 1280 px: the card keeps its height
  while the cost loads (87 px on a phone, 141 px on desktop) and never says "Cost unavailable"; X69
  shows cost "<$0.01" with "—" for entry and P&L; JOEY reads +11.3% on its coin page and +9.0% on
  the profile, as expected until #1111 is live. #1114's own checkpoint has the remaining steps.

**Left, in order**

1. Get #1111 into a backend deploy, check X69 and JOEY again, then remove #1114's temporary fallback.
2. Presale cost when a later buy went through an aggregator: the commit now counts, but the cost
   stays incomplete until blast-infra prices that buy in USD. No blast-infra PR for this was found.
   Check there before starting one.
3. Item 6, slice 2. The crawler (blast-infra #378), the Blast-wallet and burn exclusions (#380) and
   the parity test (#381) are merged. The reader that grades the evidence, adds Medium links and
   covers presale coins (#383) is open. Until it ships, the links read returns 404 for graduated
   presale coins. The web copy for Medium links follows it.
4. Items 7 to 10, as scoped under "Later items". This plan has not started them. Other work has
   changed the airdrop page since (#1023, #1025, #1040), so recheck the code first.
5. Small follow-ups with no owner:
   - Wallet page: the redirect read needs only the account's handle, not the whole page, and the
     redirect has no page test.
   - Loading placeholders have low contrast on dark cards.
   - Checks shows Snipers (#1130, #1133). Insiders and bundlers are left out of the panel on purpose;
     add them only with a new board.

**Not checked**

- The Overlays menu (#1049) in the light theme, and any of Release 1 at a true 390 px. The narrowest
  real browser checks were at 500 and 606 px.
- Whether the Release 1 reads add noticeable database load in production. Measure this before adding
  more reads to Home or the coin page. #1132 has just limited how many database reads a Home refresh
  sends at once.

**Decisions made**

- Everything on-chain is public, so every holder's figures show. Only the link between a wallet and
  a Blast account stays hidden, for accounts that don't share.
- A wallet belongs to a profile. An address opens its owner's profile when that account shares, and
  a wallet page in the same style when it doesn't.
- Trending is out of scope.
- API changes go to `main`, and web changes go to `dev`.
- An API change that adds a relay line, contract entry or route also needs a copy on `dev`, because
  dev.blast.fun builds its relay from `dev`. #1056 returned 404 there until #1093.
- #1114 may merge before #1111 is live, with a fallback that keeps today's percent. Small positions
  stay slightly wrong until then.
- Vesting and locker escrow needs no Top 10 exclusion, because it never appears as a holder.
  Blast's own wallets are handled in blast-infra (#382).

**Rules for whoever continues**

- Browser checks on dev.blast.fun are read-only: never sign, buy, sell, claim or launch. Test
  anything that needs a signature with mocks, a dry run or a test network.
- Deploy dev.blast.fun from GitHub source (`ref: dev`, custom environment `dev`), never with the
  Vercel CLI from a git worktree: that build's private reads fail with 403. Check first that nobody
  else is deploying.
- `AGENTS.md` sets the review, testing and merge rules.

## Summary

As written on 2026-12-18. The checkpoint above has the current state.

Every gap in items 1–4 comes from code, not missing data, so Release 1 is a set of small web and
server fixes that can run in parallel: the coin page reads your position from the profile's ledger
across all your wallets; Holders and Top traders show every holder's on-chain figures and name only
accounts that share their portfolio; graduated coins get the same Checks as curve coins, with the
risk verdict next to Buy; and the chart's overlay control, labels and phone intervals are fixed.
Release 2 is mostly shipped: every address opens a profile-style page (#1013, #1028, #1045 in `dev`;
API #1034 live, #1044 queued), and the linked-holders map's first slice is live on `dev` (engine
blast-infra #375; web #1019 and #1046: Checks row, bubble map, List/Map on Holders). The transfer-pair worker for Medium
and Weak links, the airdrop extensions, PnL charts, orders and dashboard extras follow.

## Status

As found on 2026-12-18, before Release 1 was built.

Effort is engineering days, estimated from the code read.

| # | Item | Status | Root cause or missing data | Effort | Depends on | Risk |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Your position on the coin page | Confirmed in code | Coin page reads `/me/pnl` for one wallet in the `pnl` scope; the profile reads `readSettledBasis` (`basis` scope) over all wallets. Older holdings and sibling-wallet transfers lose their cost. Own trade marks come only from loaded tape rows. | 2–3 | — | Low |
| 1b | Presale buys missing from cost (NOGAS, JOEY) | Unconfirmed | Three candidates in `pnl-ledger.ts` / `cost-basis.ts` (coverage row, commit without coin type, opening-commitment reset). Needs one query against coverage rows. | 1–3 | Query on replica | Medium |
| 2a | Holders blanks | Confirmed in code | `SHARING_SQL` (`holders.ts:153`) needs `portfolio_public`, which defaults off, so named holders who don't share get no cost read at all. | 1–2 | — | Low |
| 2b | Top traders misses unnamed wallets | Confirmed in code | `coin-insights.ts` ranks only wallets named by a `portfolio_public` account and drops rows without a callsign. | 2 | — | Low |
| 3 | Checks on graduated coins | Confirmed in code | `SaleView.tsx:1498` fills the checks slot with `SaleRewards` only; `SaleMarket.tsx:475` asks for `"market"` detail, which omits `trader_stats`, so Top 10 is blank. Phone places Checks after activity. | 2–3 | — | Low |
| 4 | Chart overlays | Mostly confirmed; partly stale | Phone trigger is icon-only; averages off and last in the list; labels don't dodge key-level names; dev pins sit at a fixed height; dense candles collapse to "Dev+"; phone interval is inside a sheet. "Last 12 closes" was removed in #1012. ATH exists for curve coins. | 2–3 | Chart Phase 1 work (#1031) | Low |
| 5 | A page for every address | Shipped to `dev` | #1013 and #1028 merged. API #1034 into `main` waits for merge and a `blast-backend-api` deploy. | Done | #1034, backend deploy | Low |
| 6 | Linked-holders map | Slice 1 shipped to `dev` | Engine blast-infra #375; web #1019 and #1046 (Checks row, bubble map, List/Map on Holders, 60 s `links` cache). Presale coins excluded by the route's holder view. Slice 2 worker approved, not started. | 8–12 infra (slice 2) | #1047 backend half | Medium (copy precision) |
| 7 | Airdrop tool | Exists, partial | `/airdrop` already batches (500 per transaction), simulates gas and resumes. Missing: coin-page entry, SuiNS, holder lists, pro-rata, minimum holding. | 3–5 | Full holder export | Medium (money path) |
| 8 | PnL detail | Partly exists | Realised profit per sale exists on profiles. No PnL time series. Trade cap is blank when the feed lacks supply. | 3–4 | — | Low |
| 9 | Orders and alerts | Partly exists | Limit, DCA (≥ 1 h) and stop loss via Aftermath. No trailing stop. Telegram posts only to fixed chats. | 2–6 | Aftermath limits | Medium |
| 10 | Dashboard | Confirmed in code | No risk chip or small 24h chart on Launches lane rows. Trending is out of scope (being removed). | 1–2 | — | Low |

## Releases

**Release 1 — small fixes from items 1–4.** Four tracks, running as parallel sessions. They share a
few files, so each owns part of them and asks the other before editing:

- `ChartView.tsx` (`key-entry`) and `level-study.ts`: D edits; A asks D for the entry line and own marks.
- `CoinTerminal.tsx`: A owns `CoinPositionSlot`; C owns `CoinTradePlacement`.
- `BondingCoinScreen.tsx`: C edits (Checks placement); B asks C. The bubble-map session owns
  `LinkedHolders*`, `LinkedWallets*` and `coin-linked-holders.ts`.

Tracks:

- A: item 1 (coin-page position) and 1b (presale cost, once the query names the cause).
- B: items 2a and 2b (Holders and Top traders).
- C: item 3 (Checks on both page types, verdict next to Buy).
- D: item 4 (overlays). Coordinate with the chart Phase 1 session first, since it owns the chart files.

**Release 2 — wallet pages and map slice 1.**

- Item 5: #1034 is live; #1044 (server read for the owned-wallet redirect) is queued for `main` and
  #1045 is in `dev`. Then link every remaining address surface (leaderboard, Top traders, chart
  marks) to the page.
- Item 6 web slice 1: shipped to `dev` (#1019, #1046); backend half #1047.

**Later.** Item 6 slice 2 (transfer pairs, first funders, Medium and Weak grades), item 7 extensions,
items 8–10.

## Release 1 detail

### Item 1: your position on the coin page

- **Change:** point `useHolderPosition` (`apps/web/src/components/social/bonding/HolderLine.tsx:44`)
  at a read built on `readSettledBasis` + `costBasisFiguresOf`
  (`packages/server/src/modules/social/portfolio/route.ts:76-108`) for the signed-in account's
  wallets, filtered to one coin. Extend `/me/portfolio` with a `coin` filter, or add
  `/me/position?coin=` beside it; no new tables. The new read replaces the coin page's `/me/pnl`
  read (one request, `no-store`), never adds a second.
- **Chart:** draw the average buy as the existing `key-entry` line; load own trade marks from the
  wallet's trades for the coin (the profile already pages sales) rather than only from tape rows.
- **Presale cost (1b):** run one replica query comparing `blast_pnl_receipt_coverage` rows for the
  NOGAS and JOEY coin types with the wallet's commit checkpoints, then fix the matching branch in
  `pnl-ledger.ts:27-63` or `cost-basis.ts:369-452`. Add a `basis`-scope test with a presale commit
  before the PnL period (none exists).
- **Edge cases:** transferred-in tokens say "Cost unknown for tokens received by transfer"; several
  wallets hold the coin; `tracked_balance` lags the wallet balance (keep the line hidden, as now);
  signed out shows nothing.
- **Tests:** `HolderLine.test.tsx`, `holder-line.test.ts`, `cost-basis.test.ts`, `pnl-ledger.test.ts`.
- **Browser check:** open QSUI on dev.blast.fun with the connected wallet; compare the line and PnL
  with `/@josemvcerqueira`. Read-only.

### Item 2: Holders and Top traders

- **Rule (settled by Jose, 2026-12-18):** everything on-chain is public. There is no figure privacy;
  only the link between a wallet and a Blast account is not shown for accounts that don't share. So:
  - Holders computes average and profit for every holder. A holder whose account doesn't share
    shows the figures under its short address, never its name.
  - Top traders ranks every wallet from the same ledger; unnamed wallets show as addresses that open
    their wallet page.
  - A non-sharing account's wallets are separate rows, one per address. `walletsOfHolders` folds an
    account's wallets into one `a:` row today; keeping that fold for an unnamed account would reveal
    which wallets belong together.
  - The viewer's own row is named in the browser, never in the response: Holders and Top traders are
    shared cached reads.
  - State whether named rows keep the attribution-date rule (`buyPriceOf`, `named_from_ms` in
    `coin-insights.ts`), which ignores trades made before the wallet was linked.
- **Files:** `packages/server/src/modules/social/home/holders.ts` (`SHARING_SQL`,
  `walletsOfHolders`), `holder-pages.ts`, `coin-insights.ts` (RANKING), web `holders-tape.ts`,
  `CoinTopTraders`.
- **Edge cases:** a private account's wallet
  never joins to its callsign in any response; the 20,000-row and 750 ms limits in `coin-insights`
  keep returning a stated "Not available" instead of an empty list.
- **Tests:** `coin-market.integration.test.ts` (add a non-sharing account), `holders-tape.test.ts`,
  `CoinTopTraders.test.tsx`, `smart-money.integration.test.ts`.
- **Merge gate:** `EXPLAIN ANALYZE` of the new ranking on a busy coin stays inside the 650/750 ms
  budget (ranking every actor drops the small `named` join); routers, pools, the coin's own objects
  and known bots are excluded; the PR states added requests per second.
- **Browser check:** QSUI Holders shows figures for named and unnamed holders; Top traders includes
  0xad5e…0606 if its sale qualifies.

### Item 3: Checks on graduated coins

- **Change:** `SaleMarket.tsx:475` asks for `"row"` detail (the server already computes migrated
  coins' stats, `home/coins.ts:1238`); mount the shared `CoinChecks` in both
  `SaleView.tsx` slots beside `SaleRewards` (desktop ~1498 and the phone-only ~1500); on phone, move
  `CoinChecks` above the activity tabs (`BondingCoinScreen.tsx`, mounts at ~878 and ~1566); show the
  worst verdict from `coinRiskModel` (`coin-risk.ts`, #1037) beside Buy in `CoinTradePlacement`
  (`CoinTerminal.tsx` ~100–106).
- **Follow-up (competitors):** GMGN's indicator row also shows snipers, insiders and bundlers. Not in
  Release 1.
- **Data:** Top 10 already excludes 0x0, pools and the coin's presale, pool and launch objects. Add
  vesting and locker escrow owners and Blast's own wallets to the exclusion list once their owners
  in `coin_balances` are confirmed. Add "Largest wallet" from `top_holders`.
- **Edge cases:** a sale with no launcher shows "No dev wallet", not a risk; a coin with no holder
  data shows the row as unavailable, never 0%.
- **Tests:** `coin-checks-panel.test.tsx`, `coin-checks.test.ts`, `SaleMarket.test.tsx`,
  server `trader-stats.test.ts`.
- **Browser check:** NOGAS shows Checks with a Top 10 figure; QSUI on a phone width shows Checks
  above activity. Don't click Buy; the verdict sits beside it.

### Item 4: chart overlays

- **Change** (`TradeLevelSettings.tsx`, `ChartView.tsx`, `PeopleBubbles.tsx`, `level-study.ts`):
  "Overlays" text on the phone trigger; "Average entry & exit" first and on by default; key-level
  names count as blocked space for labels; dev pins lift or skip when they meet a candle; a
  "+N" count with a small dev dot replaces "Dev+"; one-tap interval buttons on the phone toolbar;
  rename "Wallet bubbles" to "Traders per candle"; delete unused `compressedCloses`.
- **Later (jose, 2026-12-26):** "only have relevant overlay options". "Average entry & exit" and
  "Trade markers" are gone, "Traders per candle" is "All traders", and "Following" marks trades by
  people the viewer follows.
- **Check:** ATH on presale pool charts (enabled only with `curvePoolKey` today).
- **Tests:** `ChartView.dom.test.tsx`, `TradeLevels.test.tsx`, `people-bubbles.test.ts`,
  `chart-preferences.test.tsx`.
- **Browser check:** QSUI at 407 and 1414 px, both themes: labels don't overlap, intervals take one
  tap.

## Release 2 detail

### Item 5: wallet pages (shipped to `dev`)

- `/wallet/<address>` shows on-chain PnL, holdings (SUI and every coin from the fullnode, capped at
  250), and sales. A wallet of a public, sharing account redirects to its profile; a private
  account's wallet shows its figures unnamed. Search finds an address and opens its page.
- **To finish:** merge #1034 into `main` and deploy `blast-backend-api` (manual); deploy `dev` from a
  checkout on the `dev` branch only (a detached checkout breaks the relay namespace); check the page
  on desktop and phone in both themes.
- **Follow-ups:** cache the server's wallet read for 10 s; match the search row's avatar; include the
  wallet in the first HTML; link the leaderboard, Top traders and chart marks.

### Item 6: linked-holders map, slice 1

- **Engine (done):** `GET /v1/coins/{coin_type}/links` maps the top 200 holders. Strong links are
  coins moved between them (above a dust floor, sender-signed), buys made for another holder, and
  gas paid by another holder. It returns clusters with share, grade, average buy, amount sold and
  proof (`first_digest`, `last_digest`, count). Approved plan:
  blast-infra `docs/architecture/linked-wallets-and-wallet-pages.md`.
- **Web (shipped to `dev`, #1019 and #1046):** the `links` public cache (60 s,
  `launchpad-market/public-cache.ts`), the Checks row, the cluster list and the bubble map
  (`LinkedHolders.tsx`, `coin-linked-holders.ts`), and List/Map on Holders. Backend half: #1047.
- **Before slice 2:** confirm #375 is live on both readers and the writer, run `EXPLAIN (ANALYZE,
  BUFFERS)` on the busiest production coin, and hand-check false positives on a few coins.

## Later items

- **6, slice 2:** a journal worker records SUI and coin transfer pairs and gas sponsorship for all of
  Sui from checkpoint 344,226,754 (where R2 is complete), live first then backfilled; first funders
  via public Sui GraphQL at 4 concurrent. Adds Medium and Weak grades. Unknowns: replay rate from R2,
  label upkeep.
- **7, airdrop:** smallest slice is a coin-page "Airdrop" link to `/airdrop?coin=…` and SuiNS names
  in pasted rows (reuse `resolveSuiName`). Then holders of a coin as recipients (needs a full holder
  export; today's read caps at 100), pro-rata and minimum holding. Keep the existing 500-per-batch
  limit, which the code ties to Sui's 512 arguments per command and 1,024 accumulator events per
  transaction. Test with mocks and dry runs only.
- **8, PnL detail:** fall back to the server's per-event cap when the feed has no supply; a PnL line
  over time needs a new series (start with cumulative realised from sales, labelled as such).
- **9, orders and alerts:** add 15 m and 5 m DCA intervals if Aftermath accepts them; a trailing stop
  needs a keeper, which Aftermath doesn't offer; per-coin Telegram buy alerts as one more route in
  the existing worker.
- **10, dashboard:** a Top 10 and Dev risk chip on Launches lane rows from existing stats, and the
  small 24h chart on curve rows too (today only graduated rows draw one). Trending is out of scope:
  it is being removed.

## Performance and cost

- Release 1 adds no indexing or backfill. Item 1 adds one signed-in read per coin page view, coalesced
  per account and coin; item 2 widens existing cached Holders and Top traders reads (measure the
  cost with `EXPLAIN ANALYZE` on the replica before merge).
- Item 5 adds one cached wallet read per page view, with a 2 s fullnode deadline.
- Item 6 slice 1: at most one engine query per coin per 60 s regardless of tabs; measured 33–69 ms
  on ordinary coins and 285 ms on a bot-heavy one (synthetic data).
- Item 6 slice 2: about 13,700 new pairs a day (range 5,000–140,000), under 300 MB since deployment,
  replay 4–7 h from R2 plus about 26 h for the archive-only head, about $5 in R2 reads. Estimates
  from the infra plan.

## Decisions for you

Settled: average buy and profit are public for every holder (no figure privacy).

None open. The map's web side was built by the bubble-map session (#1019, #1046).

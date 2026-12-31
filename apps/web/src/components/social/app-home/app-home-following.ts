import { APP_HOME_BONDING_MIN_BPS, type AppHomeCoin, type AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import type { HomeCoin, HomeTrader } from "@blast/core/modules/social/contracts/home.ts";

import { servedUsd } from "@blast/core/lib/format.ts";

import { MARKET_STREAM_BUDGET } from "@blast/core/modules/launchpad-contract/market-stream.ts";
import { rowPool, statKey } from "./app-home-live";

const NO_LINKS = Object.freeze({ x: null, telegram: null, website: null });
const usd = (value: string | null | undefined) => {
  const number = value == null ? NaN : Number(value);
  return Number.isFinite(number) ? Math.max(0, number).toFixed(2) : null;
};

/** Where a Following coin stands, so its row draws like the board's: New, Bonding, or Graduated. */
export function followingColumn(coin: Pick<AppHomeCoin, "curve" | "lifecycle" | "progress_bps">): AppHomeColumn {
  const lifecycle = coin.curve?.lifecycle ?? coin.lifecycle;
  if (lifecycle === "migrated") return "graduated";
  if (lifecycle === "migration_ready" || (coin.progress_bps ?? 0) >= APP_HOME_BONDING_MIN_BPS) return "graduating";
  return "new";
}

/**
 * The window's traded dollars, by the rule the server ranks on (`home/rank.ts` `volumeOf`): the one
 * `dex_volume` figure when the read carries it, else everything bought, sold and committed that the
 * indexer could price. Without `dex_volume` this is the only volume a tracked pool has, so reading
 * it is what keeps an ecosystem coin off `$0`.
 */
function rowVolume(coin: HomeCoin): string {
  const priced = usd(coin.dex_volume?.usd);
  if (priced !== null) return priced;
  const { bought, sold, committed } = coin.activity;
  const amounts = [...bought ?? [], ...sold ?? [], ...committed ?? []].filter((amount) => amount.usd !== null);
  if (amounts.length === 0) return "0.00";
  const total = amounts.reduce((sum, amount) => sum + servedUsd(amount.usd!, amount.atoms), 0);
  return usd(String(total)) ?? "0.00";
}

/**
 * A coin from a Home read as a Home row, whatever it is: a Blast curve, a graduated coin, a presale
 * or a tracked ecosystem pool. A filling curve's live pool is the curve itself; a graduated coin's
 * numbers come from the price stream instead (the read names no DEX pool), and a coin with no launch
 * has no curve pool at all.
 */
export function homeRow(coin: HomeCoin): AppHomeCoin {
  const lifecycle = coin.curve?.lifecycle ?? coin.lifecycle;
  const migrated = lifecycle === "migrated";
  return {
    ...coin,
    activity: coin.activity,
    market_cap_usd: usd(coin.mobile_market?.market_cap_usd),
    volume_usd: rowVolume(coin),
    // A presale backer's claim moves `latest_ms` too: with one in the window it may not be a trade's time.
    last_trade_ms: coin.activity.claimers > 0 ? null : coin.activity.latest_ms,
    progress_bps: migrated ? 10_000 : coin.curve?.progress_bps ?? null,
    known_deployer: false,
    links: NO_LINKS,
    pool_key: coin.pool_key ?? (migrated || coin.launch_id === null ? null : `blast_curve:${coin.launch_id}`),
  };
}

/**
 * A coin from the Following read as a Home row. Only Blast bonding coins pass (filling or graduated):
 * a presale, or a tracked pool with no launch, is dropped. Trending has no such filter — it lists
 * whatever the read ranked — so it uses `homeRow` through `discoverRows`.
 */
export function followingRow(coin: HomeCoin): AppHomeCoin | null {
  if (coin.launch_id === null || coin.sale !== null) return null;
  return homeRow(coin);
}

/** Each coin once, in the read's order, as `row` makes it. */
function rowsOf(coins: readonly HomeCoin[], row: (coin: HomeCoin) => AppHomeCoin | null): readonly AppHomeCoin[] {
  const seen = new Set<string>();
  return coins.flatMap((coin) => {
    const made = row(coin);
    const key = made && statKey(made.coin_type);
    if (!made || !key || seen.has(key)) return [];
    seen.add(key);
    return [made];
  });
}

/** The Following rows: bonding and graduated coins only, each once, in the read's order. */
export function followingRows(coins: readonly HomeCoin[]): readonly AppHomeCoin[] {
  return rowsOf(coins, followingRow);
}

/**
 * The Discover rows (Trending): every coin the read ranked, each once, in its order. Tracked
 * ecosystem pools and presales belong here — the read already decided what is trending, so the row
 * layer drops nothing.
 */
export function discoverRows(coins: readonly HomeCoin[]): readonly AppHomeCoin[] {
  return rowsOf(coins, homeRow);
}

/**
 * The followed rows with the market's figures: each coin's row from the by-id read (every trader's
 * trades, Net, Top 10, Dev, the hour), in the followed order; a coin that read has not answered for
 * keeps its Following row. Which coins show is still the Following read's choice.
 */
export function withMarketFigures(followed: readonly AppHomeCoin[], market: readonly HomeCoin[]): readonly AppHomeCoin[] {
  const rows = new Map(discoverRows(market).map((row) => [statKey(row.coin_type), row]));
  return followed.map((row) => rows.get(statKey(row.coin_type)) ?? row);
}

/**
 * Following's rows: the coins people you follow bought, then the ones you follow yourself. A coin in both is
 * one row, in the first one's place.
 */
export function joinFollowing(bought: readonly AppHomeCoin[], own: readonly AppHomeCoin[]): readonly AppHomeCoin[] {
  return [...new Map([...bought, ...own].map((row) => [statKey(row.coin_type), row])).values()];
}

/**
 * What the Following list shows: its rows, its loading rows, a failed read, or why it is empty
 * (`none`: you follow no coin and nobody; `quiet`: you follow no coin, and your people bought nothing in the timeframe).
 */
export type FollowingState = "rows" | "loading" | "failed" | "none" | "quiet";

/** What the Following list shows, from its read. */
export function followingState(read: Readonly<{ rows: number; failed: boolean; swept: boolean; unread: boolean; follows: number | null }>): FollowingState {
  if (read.rows > 0) return "rows";
  if (read.failed) return "failed";
  // Empty so far, with pages still to read (after a retried page, say): not empty yet.
  if (!read.swept || read.unread) return "loading";
  return read.follows === 0 ? "none" : "quiet";
}

/** A Following row a followed account bought in the window; a coin they only sold is left out. */
export function boughtByFollows(row: Pick<HomeCoin, "activity">): boolean {
  return row.activity.buyers > 0;
}

/**
 * Every coin Following holds: what people you follow bought, by coin type, and your own followed coins under the key
 * you followed them by, which for a presale is its presale id. `inFollowing` matches a coin by either.
 */
export function followingKeys(coins: readonly Pick<HomeCoin, "activity" | "coin_type">[], own: ReadonlySet<string>): ReadonlySet<string> {
  return new Set([...coins.filter(boughtByFollows).map((coin) => coin.coin_type), ...own].map(statKey));
}

/** Whether one of these keys is this coin's. */
export function inFollowing(keys: ReadonlySet<string>, { coin_type, presale_id }: Pick<HomeCoin, "coin_type"> & Partial<Pick<HomeCoin, "presale_id">>): boolean {
  return keys.has(statKey(coin_type)) || (presale_id != null && keys.has(presale_id));
}

/** The line over a Following list that shows only the half that loaded; null while neither half failed. */
export function followingGap(peopleFailed: boolean, coinsFailed: boolean): string | null {
  if (peopleFailed && coinsFailed) return "Some followed coins didn’t load.";
  if (peopleFailed) return "Coins bought by people you follow didn’t load.";
  return coinsFailed ? "Some coins you follow didn’t load." : null;
}

/** The presale each of these coins came from, by coin type: the by-id read knows such a coin only by its presale. */
export function presaleIdsOf(coins: readonly Readonly<{ coin_type: string; presale_id?: string | null }>[]): ReadonlyMap<string, string> {
  return new Map(coins.flatMap(({ coin_type, presale_id }) => presale_id ? [[statKey(coin_type), presale_id] as const] : []));
}

/**
 * The Following rows in Trending's sort: by the sort's figure, highest first, rows with no figure
 * last, ties in the read's order (the coins the traders you follow bought most recently first).
 */
export function followedOrder<T>(rows: readonly T[], sort: string, figure: (row: T, sort: string) => number | null): readonly T[] {
  return rows
    .map((row) => ({ row, value: figure(row, sort) }))
    .toSorted((a, b) => highFirst(a.value, b.value))
    .map(({ row }) => row);
}

/** The viewer's positions, the most valuable first, as in their portfolio. */
export function byWorth(rows: readonly AppHomeCoin[], heldOf: (coinType: string) => Readonly<{ usd: number | null }>): readonly AppHomeCoin[] {
  return followedOrder(rows, "worth", (row) => heldOf(row.coin_type).usd);
}

/** The orders that go by that worth in Trending's Positions: the list's own, and the column that shows it. */
export const byOwnWorth = (sort: string) => sort === "trending" || sort === "marketCap";

function highFirst(a: number | null, b: number | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return b - a;
}

/** The most Following pages one open reads, so follows that trade mostly presales stop at a bound. */
export const FOLLOWING_PAGE_CAP = 4;

/**
 * Whether to read the next Following page: the list ranks the whole set, so read on while the source
 * has more pages and fewer than the cap are read. Only from a settled read (`idle`: enabled, not
 * fetching, not failed): a failed page waits for the query's own recheck.
 */
export function followingNeedsMore(read: readonly FollowingPageNumber[], idle: boolean): boolean {
  return idle && followingHasMore(read);
}

type FollowingPageNumber = Readonly<{ page: number; pages: number }>;

/**
 * Whether a Following list's first read is settled, so its rows may show: every page (to the cap) is in,
 * or a later page failed with rows already read. A failed first read has none, so its retry loads afresh.
 */
export function followingSettled(read: readonly FollowingPageNumber[] | undefined, failed: boolean): boolean {
  if (read === undefined) return false;
  return failed || !followingHasMore(read);
}

export function followingTruncated(read: readonly FollowingPageNumber[]): boolean {
  const last = read.at(-1);
  return read.length >= FOLLOWING_PAGE_CAP && last !== undefined && last.page < last.pages;
}

export function followingHasMore(read: readonly FollowingPageNumber[]): boolean {
  const last = read.at(-1);
  return last !== undefined && last.page < last.pages && read.length < FOLLOWING_PAGE_CAP;
}

/** The pools to stream for the Following rows in view, up to the full Home page. */
export function followingPools(rows: readonly AppHomeCoin[], inView: ReadonlySet<string>): readonly string[] {
  const pools = new Set<string>();
  for (const row of rows) {
    if (!inView.has(statKey(row.coin_type))) continue;
    const pool = rowPool(row);
    if (pool) pools.add(pool);
  }
  return [...pools].slice(0, MARKET_STREAM_BUDGET.maxSetPools).toSorted();
}

/** Top traders: named accounts with a public, positive PnL, best first as the read ranks them. */
export function winningTraders(traders: readonly HomeTrader[]): readonly HomeTrader[] {
  return traders.filter((trader) => {
    if (trader.actor.type !== "account" || !trader.portfolio.public) return false;
    const pnl = Number(trader.portfolio.pnl_usd);
    return Number.isFinite(pnl) && pnl > 0;
  });
}

import { APP_HOME_PROGRESS_CUT_BPS, type AppHomeCoin, type AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import type { HomeCoin, HomeTrader } from "@blast/core/modules/social/contracts/home.ts";

import { APP_HOME_LIVE_POOLS, rowPool, statKey } from "./app-home-live";

const NO_LINKS = Object.freeze({ x: null, telegram: null, website: null });
const usd = (value: string | null | undefined) => {
  const number = value == null ? NaN : Number(value);
  return Number.isFinite(number) ? Math.max(0, number).toFixed(2) : null;
};

/** Where a Following coin stands, so its row draws like the board's: filling, past 40 %, or graduated. */
export function followingColumn(coin: Pick<AppHomeCoin, "curve" | "lifecycle" | "progress_bps">): AppHomeColumn {
  const lifecycle = coin.curve?.lifecycle ?? coin.lifecycle;
  if (lifecycle === "migrated") return "graduated";
  if (lifecycle === "migration_ready" || (coin.progress_bps ?? 0) >= APP_HOME_PROGRESS_CUT_BPS) return "graduating";
  return "new";
}

/**
 * A coin from the Following read as a Home row. Only Blast bonding coins pass (filling or graduated):
 * a presale, or a tracked pool with no launch, is dropped. Its live pool is the curve while it fills;
 * a graduated coin's numbers come from the price stream instead (the read names no DEX pool).
 */
export function followingRow(coin: HomeCoin): AppHomeCoin | null {
  if (coin.launch_id === null || coin.sale !== null) return null;
  const lifecycle = coin.curve?.lifecycle ?? coin.lifecycle;
  const migrated = lifecycle === "migrated";
  return {
    ...coin,
    activity: coin.activity,
    market_cap_usd: usd(coin.mobile_market?.market_cap_usd),
    volume_usd: usd(coin.dex_volume?.usd) ?? "0.00",
    last_trade_ms: coin.activity.latest_ms,
    progress_bps: migrated ? 10_000 : coin.curve?.progress_bps ?? null,
    known_deployer: false,
    links: NO_LINKS,
    pool_key: migrated ? null : `blast_curve:${coin.launch_id}`,
  };
}

/** The Following rows: bonding and graduated coins only, each once, in the read's order. */
export function followingRows(coins: readonly HomeCoin[]): readonly AppHomeCoin[] {
  const seen = new Set<string>();
  return coins.flatMap((coin) => {
    const row = followingRow(coin);
    const key = row && statKey(row.coin_type);
    if (!row || !key || seen.has(key)) return [];
    seen.add(key);
    return [row];
  });
}

/** The most Following pages one open reads, so follows that trade mostly presales stop at a bound. */
export const FOLLOWING_PAGE_CAP = 4;

/**
 * Whether to read the next Following page: presales drop out of every page, so read on while fewer than
 * `want` rows qualify, the source has more pages, and fewer than the cap are read. Only from a settled
 * read (`idle`: enabled, not fetching, not failed): a failed page waits for the query's own recheck.
 */
export function followingNeedsMore(rows: number, want: number, read: readonly Readonly<{ page: number; pages: number }>[], idle: boolean): boolean {
  const last = read.at(-1);
  return idle && last !== undefined && rows < want && last.page < last.pages && read.length < FOLLOWING_PAGE_CAP;
}

/** The pools to stream for the Following rows in view, capped as the board's are. */
export function followingPools(rows: readonly AppHomeCoin[], inView: ReadonlySet<string>): readonly string[] {
  const pools = new Set<string>();
  for (const row of rows) {
    if (!inView.has(statKey(row.coin_type))) continue;
    const pool = rowPool(row);
    if (pool) pools.add(pool);
  }
  return [...pools].slice(0, APP_HOME_LIVE_POOLS).toSorted();
}

/** Top traders: named accounts with a public, positive PnL, best first as the read ranks them. */
export function winningTraders(traders: readonly HomeTrader[]): readonly HomeTrader[] {
  return traders.filter((trader) => {
    if (trader.actor.type !== "account" || !trader.portfolio.public) return false;
    const pnl = Number(trader.portfolio.pnl_usd);
    return Number.isFinite(pnl) && pnl > 0;
  });
}

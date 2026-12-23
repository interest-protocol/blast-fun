import { isCommunityMarket } from "../community-trending.ts";
import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import { identitySql, namedWalletsSql } from "@blast/core/modules/social/read-model/naming.ts";
import { tinyTradeSql, tradeUsdSql } from "@blast/core/modules/social/read-model/trade-size.ts";
import { optionalSource } from "../optional-source.ts";
import { displayPriceOf } from "@blast/core/modules/social/prices/test-sui.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { PORTFOLIO_PRICE_MAX_AGE_MS } from "@blast/core/modules/social/contracts/portfolio.ts";
import { PUBLIC_PRESALES } from "@blast/core/modules/social/read-model/chain-presales.ts";
import { VIEWER_STATE_MAX_IDS } from "@blast/core/modules/social/contracts/viewer-state.ts";
import { SOCIAL_TRADE_BASE_COINS } from "@blast/core/modules/social/contracts/trades.ts";
import { TOP_COIN_MIN_USD, TRENDING_HOLDERS_OFFSET, TRENDING_MIN_BUYERS, type HappeningCoin, type TopCoins } from "@blast/core/modules/social/contracts/happening.ts";
import { changeBps } from "@blast/core/modules/social/prices/change.ts";
import { positionWalletSql } from "@blast/server/modules/social/home/trader-stats.ts";
import type { ReadCache } from "@blast/server/modules/social/read-cache.ts";
import type { TopCoinCount, TopCoinCounts, TopCoinCountsHold } from "@blast/server/modules/social/happening/top-coin-counts.ts";
import { UNSOLD_LEFTOVER } from "@blast/core/modules/social/read-model/trade-leftover.ts";

/** Runtime uses a dedicated read for counts. Callers with a single transaction keep that snapshot. */
export type HappeningDatabase = ReadableDatabase & { readonly countReader?: ReadableDatabase };

/** `wallet` may hold a position: not a counted coin's sale, launch or pool, nor any address Home's holders read leaves out. */
const countedWalletSql = (wallet: string, services: boolean) =>
  positionWalletSql(wallet, `${wallet} IN (SELECT s.address FROM supply_addresses s)`, services);

/** A sell's dollars: the trade's own, else its coins at the counted coin's price, else NULL. `trade` is an activity row, `coin` a `counted_coins` row. */
const sellUsdSql = (trade: string, coin: string) => `coalesce(${tradeUsdSql(trade)}, ${trade}.coin_amount * ${coin}.usd_price / ${coin}.coin_atoms)`;

/** The migrated public sales and SUI, each with a fresh price. $2 now. */
const PRICED_COINS_SQL = `WITH shown_coins AS MATERIALIZED (
  SELECT p.sale_token AS coin_type, p.presale_id, coalesce(p.sale_name,'') AS name, coalesce(p.sale_symbol,'') AS symbol, p.sale_icon_url AS icon_url,
    coalesce(trust.verified_team, false) AS verified_team, p.sale_decimals::int AS sale_decimals, p.pool_id
  FROM ${PUBLIC_PRESALES} p LEFT JOIN social_sale_trust trust ON trust.presale_id = p.presale_id WHERE p.lifecycle = 'migrated'
  UNION ALL SELECT '${SOCIAL_TRADE_BASE_COINS.sui}', NULL, 'Sui', 'SUI', NULL, false, NULL, NULL
), priced AS MATERIALIZED (
  SELECT c.*, trim_scale(pr.usd_price)::text AS price_usd
  FROM shown_coins c CROSS JOIN ${displayPriceOf("c.coin_type")} pr
  WHERE pr.usd_price > 0 AND pr.as_of_ms >= $2::bigint - ${PORTFOLIO_PRICE_MAX_AGE_MS} AND pr.as_of_ms <= $2::bigint
)`;

/** Each coin with its price and the one a day earlier: cheap reads by key, kept for `TOP_COINS_MARKET_TTL_MS`. $1 the chain clock, $2 now. */
export const TOP_COINS_MARKET_SQL = `SELECT market.* FROM (${PRICED_COINS_SQL}
SELECT c.coin_type, c.presale_id, c.name, c.symbol, c.icon_url, c.verified_team, c.price_usd,
  (SELECT trim_scale(ph.usd_price)::text FROM chain_read_v1.price_history ph
    WHERE ph.coin_type = c.coin_type AND ph.resolution = '5m'
      AND ph.bucket_ms > $1::bigint - 90000000 AND ph.bucket_ms <= $1::bigint - 86400000
      AND ph.as_of_ms <= $1::bigint - 86400000
    ORDER BY ph.bucket_ms DESC LIMIT 1) AS price_24h_usd
FROM priced c) market`;
assertChainReadThroughViews(TOP_COINS_MARKET_SQL);

/**
 * Every count is of identities anyone can recompute from public data
 * (`identitySql`): the account that publicly names a wallet now, its wallets
 * together, else the wallet on its own. One name per wallet, the one it has
 * now, covers its fills and its balance alike, so a buyer's trades and holding
 * are always the same wallets'. Addresses that hold no position are left out
 * wallet by wallet (`positionWalletSql`; the listed service wallets too when
 * `services`).
 *
 * - `holders`: identities holding at least `TOP_COIN_MIN_USD` of the coin at
 *   its price when counted.
 * - `buyers_24h`: those holders whose buys in the last 24 hours less their
 *   sells are at least `TOP_COIN_MIN_USD`. Tiny buys are left out and every
 *   sell counts, each at its trade dollars (`tradeUsdSql`). A buy without
 *   known dollars adds nothing. A sell without them counts its coins at the
 *   price the holdings are valued at (`sellUsdSql`); one whose coins are
 *   unknown too leaves the net unproven, so its seller is no buyer.
 *
 * A wallet nobody names is one balance row per coin, so one too small is dropped
 * before the rows are grouped. Trades are joined to the holders found first, so
 * a buyer is always one of them. Numbered keys keep the groups narrow, and the
 * "C" collation compares identities byte by byte.
 *
 * Limit: past the database's 8 s statement timeout the read fails. The last
 * counts then serve until they are `TOP_COIN_COUNTS_MAX_AGE_MS` old, after which
 * Top coins is unavailable. Measured on 19 December 2026 at about 10 times that
 * day's size (90 coins, 75,000 holders, 65,000 trades in 24 hours): 1.5 to 2.5 s
 * with up to 20 million other balances stored. The size it fails at is not
 * measured. A read of half the timeout or more is logged as slow
 * (`TOP_COIN_COUNTS_SLOW_MS`). The next step is counts prepared by blast-infra.
 *
 * SUI has no counts and no row. $1 the chain clock, $2 now, $3 the market checkpoint.
 */
const topCoinCountsSql = (services: boolean) => `SELECT counted.* FROM (${PRICED_COINS_SQL}, counted_coins AS MATERIALIZED (
  -- Keep the grouping keys narrow even when canonical coin types are long.
  SELECT coin_type, usd_price, coin_atoms, row_number() OVER () AS coin_key
  FROM (SELECT coin_type, min(price_usd::numeric) AS usd_price, min(10::numeric ^ sale_decimals) AS coin_atoms
    FROM priced WHERE presale_id IS NOT NULL GROUP BY coin_type) distinct_coins
), supply_addresses AS MATERIALIZED (
  SELECT held.address FROM (
    SELECT p.presale_id AS address FROM priced p
    UNION ALL SELECT p.pool_id FROM priced p
    UNION ALL SELECT launch.pool_id FROM counted_coins c JOIN chain_read_v1.pools launch ON launch.coin_type = c.coin_type AND launch.venue = 'blast_curve'
  ) held WHERE held.address IS NOT NULL
), named AS MATERIALIZED (
  SELECT n.address, n.account_id FROM (${namedWalletsSql()}) n
  JOIN social_account_identities i ON i.account_id = n.account_id
  WHERE n.named_from_ms <= $2::bigint AND i.callsign IS NOT NULL
), balance_owners AS (
  -- A sole-owner filter can make Postgres estimate a single named wallet, then scan all names
  -- for each balance. FULL JOIN requires a hash or merge. OFFSET 0 keeps the balance filter
  -- below from restoring a left join. Names with no balance never reach holding.
  SELECT c.coin_key, c.usd_price, c.coin_atoms, cb.owner, cb.balance, n.account_id
  FROM counted_coins c
  -- Each coin probes only its own balances, even when other coins have millions.
  CROSS JOIN LATERAL (SELECT b.owner, b.balance FROM chain_read_v1.coin_balances b WHERE b.coin_type = c.coin_type OFFSET 0) cb
  FULL JOIN named n ON n.address = cb.owner
  OFFSET 0
), holding AS MATERIALIZED (
  SELECT h.coin_key, h.who, row_number() OVER () AS holder_key
  FROM (SELECT cb.coin_key, (${identitySql("cb.account_id", "cb.owner")}) COLLATE "C" AS who
    FROM balance_owners cb
    WHERE cb.balance > 0 AND ${countedWalletSql("cb.owner", services)}
      AND (cb.account_id IS NOT NULL OR cb.balance * cb.usd_price >= ${TOP_COIN_MIN_USD} * cb.coin_atoms)
    GROUP BY cb.coin_key, who
    HAVING sum(cb.balance) * min(cb.usd_price) >= ${TOP_COIN_MIN_USD} * min(cb.coin_atoms)) h
), buying AS MATERIALIZED (
  SELECT h.coin_key
  FROM (
    -- Keep this subquery and its OFFSET 0: without it Postgres may join every trade to every holder of its coin, and only then compare who they are.
    SELECT c.coin_key, (${identitySql("n.account_id", "a.actor")}) COLLATE "C" AS who, a.kind,
      -- What a swap's route kept or sent on was sold for nothing. A filter would make Postgres expect half the trades.
      CASE WHEN a.kind = 'trade_sell' AND ${UNSOLD_LEFTOVER} THEN 0
        WHEN a.kind = 'trade_sell' THEN ${sellUsdSql("a", "c")}
        WHEN NOT ${tinyTradeSql("a")} THEN ${tradeUsdSql("a")} END AS usd
    FROM chain_read_v1.activity a
    JOIN counted_coins c ON c.coin_type = a.coin_type
    LEFT JOIN named n ON n.address = a.actor
    WHERE a.kind IN ('trade_buy', 'trade_sell') AND a.timestamp_ms > $1::bigint - 86400000 AND a.timestamp_ms <= $1::bigint
      AND a.checkpoint <= $3::bigint AND ${countedWalletSql("a.actor", services)}
    OFFSET 0
  ) t
  JOIN holding h ON h.coin_key = t.coin_key AND h.who = t.who
  GROUP BY h.coin_key, h.holder_key
  HAVING coalesce(sum(t.usd) FILTER (WHERE t.kind = 'trade_buy'), 0) - coalesce(sum(t.usd) FILTER (WHERE t.kind = 'trade_sell'), 0) >= ${TOP_COIN_MIN_USD}
    AND count(*) FILTER (WHERE t.kind = 'trade_sell' AND t.usd IS NULL) = 0
), holder_counts AS (
  SELECT h.coin_key, count(*)::int AS total FROM holding h GROUP BY h.coin_key
), buyer_counts AS (
  SELECT b.coin_key, count(*)::int AS total FROM buying b GROUP BY b.coin_key
)
SELECT k.coin_type, coalesce(b.total, 0) AS buyers_24h, coalesce(h.total, 0) AS holders
FROM counted_coins k
LEFT JOIN buyer_counts b ON b.coin_key = k.coin_key
LEFT JOIN holder_counts h ON h.coin_key = k.coin_key) counted`;
export const TOP_COIN_COUNTS_SQL = topCoinCountsSql(false);
export const TOP_COIN_COUNTS_SERVICES_SQL = topCoinCountsSql(true);
assertChainReadThroughViews(TOP_COIN_COUNTS_SQL);
assertChainReadThroughViews(TOP_COIN_COUNTS_SERVICES_SQL);

/** Trending's score, from the two published counts alone. A coin without counts, as SUI, goes last. */
function trendingScore({ buyers_24h: buyers, holders }: HappeningCoin): number {
  if (buyers === null || holders === null) return -1;
  return buyers < TRENDING_MIN_BUYERS ? 0 : buyers / (holders + TRENDING_HOLDERS_OFFSET);
}

export function rankTopCoins(coins: readonly HappeningCoin[], communityOnly = false): TopCoins {
  const trending = communityOnly ? coins.filter(coin => isCommunityMarket(coin.coin_type)) : [...coins];
  return {
    trending: trending.sort((a, b) => trendingScore(b) - trendingScore(a) || a.coin_type.localeCompare(b.coin_type)).slice(0, VIEWER_STATE_MAX_IDS),
    gainers: coins.filter((coin) => coin.change_24h_bps !== null && coin.change_24h_bps > 0)
      .sort((a, b) => b.change_24h_bps! - a.change_24h_bps! || a.coin_type.localeCompare(b.coin_type)).slice(0, VIEWER_STATE_MAX_IDS),
  };
}

/** When and as of what the counts are read; `walletServices`: this reader may read the service wallets list. */
export type TopCoinsAsOf = Readonly<{ clockMs: number; nowMs: number; marketCheckpoint: number; walletServices: boolean }>;

/** The coins and their prices one process keeps between responses. */
export type TopCoinsMarketHold = ReadCache<readonly MarketRow[]>;
/** Ours: how long one read's prices are reused, counted from the read's start. */
export const TOP_COINS_MARKET_TTL_MS = 10_000;

/**
 * Top coins now: prices and moves as of this response or of the read `held` keeps, the counts and so the Trending
 * order from one read that `counts` holds. A coin priced since that read has no counts yet and ranks after the counted
 * ones. Null when there are no recent counts, or the prices could not be read; a failed read is never kept.
 */
export async function readTopCoins(db: HappeningDatabase, asOf: TopCoinsAsOf, counts: TopCoinCountsHold, held?: TopCoinsMarketHold, communityOnly = false): Promise<TopCoins | null> {
  const readMarket = async () => (await db.read<MarketRow>(TOP_COINS_MARKET_SQL, [asOf.clockMs, asOf.nowMs])).rows;
  const [market, counted] = await Promise.all([
    optionalSource("top_coins", () => held ? held.read("market", readMarket) : readMarket(), null),
    counts.read(() => readTopCoinCounts(db.countReader ?? db, asOf)),
  ]);
  if (!market || !counted) return null;
  return rankTopCoins(market.map(({ price_24h_usd, verified_team, ...coin }) => {
    const { buyers_24h, holders } = counted.get(coin.coin_type) ?? { buyers_24h: null, holders: null };
    return { ...coin, ...(verified_team ? { verified_team } : {}), change_24h_bps: changeBps(coin.price_usd, price_24h_usd), buyers_24h, holders };
  }), communityOnly);
}

type MarketRow = Omit<HappeningCoin, "change_24h_bps" | "buyers_24h" | "holders"> & { price_24h_usd: string | null };

async function readTopCoinCounts(db: ReadableDatabase, { clockMs, nowMs, marketCheckpoint, walletServices }: TopCoinsAsOf): Promise<TopCoinCounts> {
  const { rows } = await db.read<TopCoinCount & { coin_type: string }>(walletServices ? TOP_COIN_COUNTS_SERVICES_SQL : TOP_COIN_COUNTS_SQL, [clockMs, nowMs, marketCheckpoint]);
  return new Map(rows.map(({ coin_type, buyers_24h, holders }) => [coin_type, { buyers_24h, holders }]));
}

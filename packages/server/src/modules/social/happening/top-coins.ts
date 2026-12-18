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

/** `wallet` may hold a position: not a counted sale's own object or pool, nor any address Home's holders read leaves out. */
const countedWalletSql = (wallet: string, services: boolean) =>
  positionWalletSql(wallet, `${wallet} IN (SELECT s.address FROM supply_addresses s)`, services);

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
 *   the row's own price.
 * - `buyers_24h`: those holders whose buys in the last 24 hours less their
 *   sells are at least `TOP_COIN_MIN_USD`. Tiny buys are left out and every
 *   sell counts, each at its trade dollars (`tradeUsdSql`). A buy without
 *   known dollars adds nothing; a sell without them leaves the net unproven,
 *   so its seller is no buyer.
 *
 * The trades are joined to the holders found first, so a buyer is always one of
 * them and only holders' trades are summed. Numbered keys keep those groups
 * narrow, and the "C" collation compares identities byte by byte.
 *
 * SUI has no indexed counts. $1 the chain clock, $2 now, $3 the market checkpoint.
 */
const topCoinsSql = (services: boolean) => `SELECT market.* FROM (WITH shown_coins AS MATERIALIZED (
  SELECT p.sale_token AS coin_type, p.presale_id, coalesce(p.sale_name,'') AS name, coalesce(p.sale_symbol,'') AS symbol, p.sale_icon_url AS icon_url,
    coalesce(trust.verified_team, false) AS verified_team, p.sale_decimals::int AS sale_decimals, p.pool_id
  FROM ${PUBLIC_PRESALES} p LEFT JOIN social_sale_trust trust ON trust.presale_id = p.presale_id WHERE p.lifecycle = 'migrated'
  UNION ALL SELECT '${SOCIAL_TRADE_BASE_COINS.sui}', NULL, 'Sui', 'SUI', NULL, false, NULL, NULL
), priced AS MATERIALIZED (
  SELECT c.*, trim_scale(pr.usd_price)::text AS price_usd
  FROM shown_coins c CROSS JOIN ${displayPriceOf("c.coin_type")} pr
  WHERE pr.usd_price > 0 AND pr.as_of_ms >= $2::bigint - ${PORTFOLIO_PRICE_MAX_AGE_MS} AND pr.as_of_ms <= $2::bigint
), counted_coins AS MATERIALIZED (
  -- Keep the grouping keys narrow even when canonical coin types are long.
  SELECT coin_type, usd_price, coin_atoms, row_number() OVER () AS coin_key
  FROM (SELECT coin_type, min(price_usd::numeric) AS usd_price, min(10::numeric ^ sale_decimals) AS coin_atoms
    FROM priced WHERE presale_id IS NOT NULL GROUP BY coin_type) distinct_coins
), supply_addresses AS MATERIALIZED (
  SELECT held.address FROM priced p CROSS JOIN LATERAL (VALUES (p.presale_id), (p.pool_id)) held(address) WHERE held.address IS NOT NULL
), named AS MATERIALIZED (
  SELECT n.address, n.account_id FROM (${namedWalletsSql()}) n WHERE n.named_from_ms <= $2::bigint
), holding AS MATERIALIZED (
  SELECT h.coin_key, h.who, row_number() OVER () AS holder_key
  FROM (SELECT c.coin_key, (${identitySql("n.account_id", "cb.owner")}) COLLATE "C" AS who
    FROM counted_coins c
    JOIN chain_read_v1.coin_balances cb ON cb.coin_type = c.coin_type
    LEFT JOIN named n ON n.address = cb.owner
    WHERE cb.balance > 0 AND ${countedWalletSql("cb.owner", services)}
    GROUP BY c.coin_key, who
    HAVING sum(cb.balance) * min(c.usd_price) >= ${TOP_COIN_MIN_USD} * min(c.coin_atoms)) h
), buying AS MATERIALIZED (
  SELECT h.coin_key
  FROM chain_read_v1.activity a
  JOIN counted_coins c ON c.coin_type = a.coin_type
  LEFT JOIN named n ON n.address = a.actor
  JOIN holding h ON h.coin_key = c.coin_key AND h.who = (${identitySql("n.account_id", "a.actor")}) COLLATE "C"
  WHERE a.kind IN ('trade_buy', 'trade_sell') AND a.timestamp_ms > $1::bigint - 86400000 AND a.timestamp_ms <= $1::bigint
    AND a.checkpoint <= $3::bigint AND ${countedWalletSql("a.actor", services)}
  GROUP BY h.coin_key, h.holder_key
  HAVING coalesce(sum(${tradeUsdSql("a")}) FILTER (WHERE a.kind = 'trade_buy' AND NOT ${tinyTradeSql("a")}), 0)
      - coalesce(sum(${tradeUsdSql("a")}) FILTER (WHERE a.kind = 'trade_sell'), 0) >= ${TOP_COIN_MIN_USD}
    AND count(*) FILTER (WHERE a.kind = 'trade_sell' AND ${tradeUsdSql("a")} IS NULL) = 0
), holder_counts AS (
  SELECT h.coin_key, count(*)::int AS total FROM holding h GROUP BY h.coin_key
), buyer_counts AS (
  SELECT b.coin_key, count(*)::int AS total FROM buying b GROUP BY b.coin_key
)
SELECT c.coin_type, c.presale_id, c.name, c.symbol, c.icon_url, c.verified_team, c.price_usd,
  (SELECT trim_scale(ph.usd_price)::text FROM chain_read_v1.price_history ph
    WHERE ph.coin_type = c.coin_type AND ph.resolution = '5m'
      AND ph.bucket_ms > $1::bigint - 90000000 AND ph.bucket_ms <= $1::bigint - 86400000
      AND ph.as_of_ms <= $1::bigint - 86400000
    ORDER BY ph.bucket_ms DESC LIMIT 1) AS price_24h_usd,
  CASE WHEN c.presale_id IS NULL THEN NULL ELSE coalesce(b.total, 0) END AS buyers_24h,
  CASE WHEN c.presale_id IS NULL THEN NULL ELSE coalesce(h.total, 0) END AS holders
FROM priced c
LEFT JOIN counted_coins k ON k.coin_type = c.coin_type
LEFT JOIN buyer_counts b ON b.coin_key = k.coin_key
LEFT JOIN holder_counts h ON h.coin_key = k.coin_key) market`;
export const TOP_COINS_SQL = topCoinsSql(false);
export const TOP_COINS_SERVICES_SQL = topCoinsSql(true);
assertChainReadThroughViews(TOP_COINS_SQL);
assertChainReadThroughViews(TOP_COINS_SERVICES_SQL);

/** Trending's score, from the two published counts alone. SUI, without counts, goes last. */
function trendingScore({ buyers_24h: buyers, holders }: HappeningCoin): number {
  if (buyers === null || holders === null) return -1;
  return buyers < TRENDING_MIN_BUYERS ? 0 : buyers / (holders + TRENDING_HOLDERS_OFFSET);
}

export function rankTopCoins(coins: readonly HappeningCoin[]): TopCoins {
  return {
    trending: [...coins].sort((a, b) => trendingScore(b) - trendingScore(a) || a.coin_type.localeCompare(b.coin_type)).slice(0, VIEWER_STATE_MAX_IDS),
    gainers: coins.filter((coin) => coin.change_24h_bps !== null && coin.change_24h_bps > 0)
      .sort((a, b) => b.change_24h_bps! - a.change_24h_bps! || a.coin_type.localeCompare(b.coin_type)).slice(0, VIEWER_STATE_MAX_IDS),
  };
}

export function readTopCoins(db: ReadableDatabase, clockMs: number, nowMs: number, marketCheckpoint: number, walletServices = false): Promise<TopCoins | null> {
  return optionalSource("top_coins", () => readRankedCoins(db, clockMs, nowMs, marketCheckpoint, walletServices), null);
}

async function readRankedCoins(db: ReadableDatabase, clockMs: number, nowMs: number, marketCheckpoint: number, walletServices: boolean): Promise<TopCoins> {
  const { rows } = await db.read<Omit<HappeningCoin, "change_24h_bps"> & { price_24h_usd: string | null }>(walletServices ? TOP_COINS_SERVICES_SQL : TOP_COINS_SQL, [clockMs, nowMs, marketCheckpoint]);
  return rankTopCoins(rows.map(({ price_24h_usd, verified_team, ...coin }) => ({ ...coin, ...(verified_team ? { verified_team } : {}), change_24h_bps: changeBps(coin.price_usd, price_24h_usd) })));
}

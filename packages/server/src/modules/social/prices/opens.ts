import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { PRICE_OPEN_WINDOWS, PRICE_WINDOW_MS, type SocialPriceOpens } from "@blast/core/modules/social/contracts/prices.ts";
import { poolDetails } from "@blast/server/config/exact-pool.ts";
import { rollingPriceAtSql, tradeAnchorSql } from "@blast/server/modules/social/prices/price-at.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

/** A coin's last price by a cutoff in the `1h` tier, kept 400 days. A bucket holds its hour's last price, so this is up to an hour old. */
function hourlyPriceSql(coin: string, cutoff: string): string {
  return `SELECT ph.usd_price FROM chain_read_v1.price_history ph
      WHERE ph.coin_type = ${coin} AND ph.resolution = '1h' AND ph.usd_price > 0
        AND ph.bucket_ms > ${cutoff} - ${7 * DAY_MS} AND ph.bucket_ms <= ${cutoff} AND ph.as_of_ms <= ${cutoff}
      ORDER BY ph.bucket_ms DESC LIMIT 1`;
}

/** A listed coin's last whole minute by a cutoff, in dollars at its quote's price then, while its price now is the pool's too. $4 pool key, $5 quote type, $6 decimals less the quote's. */
function listedPriceSql(cutoff: string): string {
  return `SELECT candle.close * 10::numeric ^ $6::int * coalesce(
        (SELECT near.usd_price FROM (${rollingPriceAtSql("$5::text", cutoff)}) near), (${hourlyPriceSql("$5::text", cutoff)}))
      FROM (SELECT c.close FROM chain_read_v1.price_at_candles_1m c
        WHERE c.pool_key = $4::text AND c.bucket_start <= ${cutoff} - 60000 AND c.close > 0
        ORDER BY c.bucket_start DESC LIMIT 1) candle
      WHERE EXISTS (SELECT 1 FROM chain_read_v1.prices now WHERE now.coin_type = $1::text AND now.source = 'pool')`;
}

/** The mark a coin's last priced trade by a cutoff left. $3 is the checkpoint. */
function lastTradePriceSql(coin: string, cutoff: string): string {
  return `SELECT mark.usd_price FROM (${tradeAnchorSql(coin, cutoff, "$3::bigint", "DESC")}) trade
      CROSS JOIN LATERAL chain_read_v1.native_coin_price_at(${coin}, trade.timestamp_ms) mark
      WHERE mark.as_of_ms = trade.timestamp_ms AND mark.usd_price > 0`;
}

/**
 * USD price at a cutoff of any age: the last price at or before it, however long the coin was quiet. A listed coin's
 * minutes come first, as its history rows can miss the last minutes before the cutoff or hold one after it. The `5m`
 * tier is pruned at 7 days, so an older cutoff goes on to the `1h` tier, then to the coin's own last trade.
 */
function openAtSql(coin: string, cutoff: string): string {
  const sources = [
    listedPriceSql(cutoff),
    `SELECT near.usd_price FROM (${rollingPriceAtSql(coin, cutoff)}) near`,
    hourlyPriceSql(coin, cutoff),
    lastTradePriceSql(coin, cutoff),
  ];
  // The first source with a price ends the read: the later ones never run.
  return `coalesce(${sources.map((source) => `(${source})`).join(",\n      ")})`;
}

/**
 * $1 coin type, $2 the chain clock, $3 the checkpoint, $4 to $6 a listed coin's pool, or nulls: its USD price at each period's start.
 * The sources are written once and run for each period. Written out for all five, planning them took far longer than running them.
 */
export const PRICE_OPENS_SQL = `SELECT period.name, trim_scale(${openAtSql("$1::text", "period.cutoff")})::text AS usd
  FROM (SELECT p.name, $2::bigint - p.ms AS cutoff
    FROM (VALUES ${PRICE_OPEN_WINDOWS.map((name) => `('${name}', ${PRICE_WINDOW_MS[name]}::bigint)`).join(", ")}) p(name, ms)) period`;
assertChainReadThroughViews(PRICE_OPENS_SQL);

/** The coin's opening prices, null for a period it had no price before. */
export async function readPriceOpens(db: ReadableDatabase, coin: string, clockMs: number, checkpoint: number): Promise<SocialPriceOpens> {
  const listed = poolDetails().find((entry) => entry.coinType === coin);
  const { rows } = await db.read<Readonly<{ name: string; usd: string | null }>>(PRICE_OPENS_SQL, [
    coin, clockMs, checkpoint, listed?.poolKey ?? null, listed?.quote.coinType ?? null, listed ? listed.decimals - listed.quote.decimals : null,
  ]);
  return Object.fromEntries(rows.map((row) => [row.name, row.usd])) as SocialPriceOpens;
}

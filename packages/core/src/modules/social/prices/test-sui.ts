import { PRICE_TIP_READY } from "./keyed.ts";
import { liveCoinSql } from "../read-model/test-markets.ts";

/**
 * One coin's display price as a lateral source (`coin_type`, `usd_price`,
 * `as_of_ms`, `source`), probed by `coin`, an SQL expression over the outer
 * row: `LEFT JOIN ${displayPriceOf("p.sale_token")} pr ON TRUE`. `when` skips
 * the probe for rows that do not use the price.
 *
 * The `LIMIT 1` is the fence that keeps this a per-row index probe: without
 * it the planner flattens the lateral back into a hash join over every
 * coin's price. It also keeps the estimate at one row per outer row.
 */
export function displayPriceOf(coin: string, when?: string): string {
  return `LATERAL (SELECT display_price.coin_type, display_price.usd_price, display_price.as_of_ms, display_price.source
    FROM chain_read_v1.prices display_price
    WHERE display_price.coin_type = ${coin}
      AND ${PRICE_TIP_READY}
      AND ${liveCoinSql("display_price.coin_type")}${when ? ` AND (${when})` : ""} LIMIT 1)`;
}

/** The display prices of the coin types in `coinTypes`, an SQL `text[]` expression: one probe per coin. */
export function displayPricesIn(coinTypes: string): string {
  return `(SELECT price.coin_type, price.usd_price, price.as_of_ms, price.source
    FROM (SELECT DISTINCT unnest(${coinTypes}) AS coin_type) asked CROSS JOIN ${displayPriceOf("asked.coin_type")} price)`;
}

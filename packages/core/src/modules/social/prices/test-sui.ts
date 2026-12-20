import { PRICE_TIP_READY } from "./keyed.ts";
import { quotePriceType, CREATE_TEST_SUI_QUOTE_TYPE } from "../contracts/create.ts";
import { PORTFOLIO_PRICE_MAX_AGE_MS } from "../contracts/portfolio.ts";

/**
 * The display prices: blast-infra's, with the canonical TSUI quote at the
 * current SUI rate. Coins quoted in TSUI (sale pools and curves) are priced
 * by blast-infra itself. One row per coin type.
 *
 * Read them only by key, through `displayPriceOf` or `displayPricesIn`. A join
 * on `coin_type` cannot push the key into the union view, so Postgres builds
 * the price of every coin on each statement, and the estimate of a join to it
 * multiplies until JIT compiles the plan (Home's 57014s, 2026-11-28).
 *
 * Name the view once per probe. Postgres expands it at every mention, and each
 * takes about 15 MB of memory to plan, which `work_mem` does not limit. So
 * TSUI looks up SUI's row in the same probe, never in one of its own.
 */
const TEST_SUI = `'${CREATE_TEST_SUI_QUOTE_TYPE}'`;
const TEST_SUI_PRICED_AS = `'${quotePriceType(CREATE_TEST_SUI_QUOTE_TYPE)}'`;
/** TSUI takes SUI's price only while it is positive and fresh. */
const FRESH_SUI = `display_price.usd_price > 0
      AND display_price.as_of_ms BETWEEN extract(epoch FROM statement_timestamp()) * 1000 - ${PORTFOLIO_PRICE_MAX_AGE_MS}
        AND extract(epoch FROM statement_timestamp()) * 1000`;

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
  return `LATERAL (SELECT ${coin} AS coin_type, display_price.usd_price, display_price.as_of_ms,
      CASE WHEN ${coin} = ${TEST_SUI} THEN 'test_sui_proxy' ELSE display_price.source END AS source
    FROM chain_read_v1.prices display_price
    WHERE display_price.coin_type = CASE WHEN ${coin} = ${TEST_SUI} THEN ${TEST_SUI_PRICED_AS} ELSE ${coin} END
      AND ${PRICE_TIP_READY}
      AND (${coin} <> ${TEST_SUI} OR (${FRESH_SUI}))${when ? ` AND (${when})` : ""} LIMIT 1)`;
}

/** The display prices of the coin types in `coinTypes`, an SQL `text[]` expression: one probe per coin. */
export function displayPricesIn(coinTypes: string): string {
  return `(SELECT price.coin_type, price.usd_price, price.as_of_ms, price.source
    FROM (SELECT DISTINCT unnest(${coinTypes}) AS coin_type) asked CROSS JOIN ${displayPriceOf("asked.coin_type")} price)`;
}

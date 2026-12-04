import { TINY_TRADE_USD } from "../contracts/coin-market.ts";
import { CREATE_QUOTE_TYPE, createQuoteOf } from "../contracts/create.ts";

const USDC_ATOMS = 10n ** BigInt(createQuoteOf(CREATE_QUOTE_TYPE)!.decimals);

/**
 * True when the activity row `alias` is a trade proven under `usd` dollars (a
 * numeric SQL expression): USDC at par by its atoms, any other quote by its
 * recorded USD. A trade without that amount is never under, so `NOT` keeps it.
 * The web judges streamed trades the same way (`small-trades.ts`).
 */
export function tradeUnderUsdSql(alias: string, usd: string): string {
  return `(${alias}.kind IN ('trade_buy', 'trade_sell') AND CASE
      WHEN ${alias}.quote_type = '${CREATE_QUOTE_TYPE}' THEN coalesce(${alias}.quote_amount < ${usd} * ${USDC_ATOMS}::numeric, false)
      ELSE coalesce(${alias}.usd_value < ${usd}, false) END)`;
}

/**
 * True when the activity row `alias` is a trade **proven at or over** `usd`
 * dollars, by the same two quote branches as `tradeUnderUsdSql`.
 *
 * Not the negation of that helper. Among trade rows they differ in exactly one
 * case: a trade whose dollar amount is unknown is not proven, so this is false
 * where `NOT tradeUnderUsdSql` is true. (On a row that is not a trade both are
 * false here and true there, which no caller relies on.) Use this where a
 * count has to stand on money that was shown (the HOT flame, whose gates are
 * dollars and wallets); use `NOT tradeUnderUsdSql` where an unpriced trade
 * should still be listed, as Home's own dust floor does.
 */
export function tradeAtLeastUsdSql(alias: string, usd: string): string {
  return `(${alias}.kind IN ('trade_buy', 'trade_sell') AND CASE
      WHEN ${alias}.quote_type = '${CREATE_QUOTE_TYPE}' THEN coalesce(${alias}.quote_amount >= ${usd} * ${USDC_ATOMS}::numeric, false)
      ELSE coalesce(${alias}.usd_value >= ${usd}, false) END)`;
}

/**
 * A trade row's dollars, by the same two branches as the size tests: USDC at
 * par from its atoms, any other quote by its recorded USD, and NULL when that
 * is unknown.
 *
 * Use it wherever a sum has to agree with `tradeAtLeastUsdSql`, so that a row
 * counted for its size also brings the dollars it was counted for. Summing
 * `usd_value` instead leaves a USDC trade priced by atoms contributing nothing,
 * because that column is stamped from a quote feed and can be NULL.
 */
export function tradeUsdSql(alias: string): string {
  return `CASE WHEN ${alias}.quote_type = '${CREATE_QUOTE_TYPE}' THEN ${alias}.quote_amount / ${USDC_ATOMS}::numeric ELSE ${alias}.usd_value END`;
}

/** A tiny trade (`TINY_TRADE_USD`): no list shows it and no count counts it; volume sums it. */
export function tinyTradeSql(alias: string): string {
  return tradeUnderUsdSql(alias, `${TINY_TRADE_USD}::numeric`);
}

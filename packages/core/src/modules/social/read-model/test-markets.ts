import { TEST_SUI_COIN_TYPES } from "../contracts/create.ts";

// Only the package hex is case-insensitive. Move identifiers are not.
const canonicalType = (type: string) => type?.replace(/^0x[0-9a-fA-F]+(?=::)/, address => address.toLowerCase());
export const canonicalQuoteSql = (column: string) => `(lower(left(${column}, 66)) || substr(${column}, 67))`;

export function isTestMarket(coin: string, quote?: string | null): boolean {
  return TEST_SUI_COIN_TYPES.includes(canonicalType(coin)) || (quote != null && TEST_SUI_COIN_TYPES.includes(canonicalType(quote)));
}

export const TEST_SUI_COIN_TYPES_SQL = TEST_SUI_COIN_TYPES.map((type) => `'${type}'`).join(", ");

/** Include the original quote before and after graduation, even without display metadata. */
export const TEST_SUI_LAUNCH_TYPES = `(
  SELECT sale_token AS coin_type FROM chain_read_v1.presales
  WHERE ${canonicalQuoteSql("quote_type")} IN (${TEST_SUI_COIN_TYPES_SQL})
  UNION ALL
  SELECT coin_type FROM chain_read_v1.pools
  WHERE venue = 'blast_curve' AND ${canonicalQuoteSql("quote_type")} IN (${TEST_SUI_COIN_TYPES_SQL})
  UNION ALL
  SELECT meme_type FROM chain_read_v1.vaults
  WHERE origin_kind = 'launch' AND ${canonicalQuoteSql("quote_type")} IN (${TEST_SUI_COIN_TYPES_SQL})
)`;

// Only use trusted column expressions here. Unknown origins remain visible so
// incomplete accounting never turns into a false gain or loss.
export function liveOriginSql(coin: string, quote: string): string {
  return `(${coin} NOT IN (${TEST_SUI_COIN_TYPES_SQL}) AND coalesce(${canonicalQuoteSql(quote)} NOT IN (${TEST_SUI_COIN_TYPES_SQL}), true))`;
}

/** For balances, prices and secondary pools, look up the original launch,
 * even when its metadata is incomplete or it graduated into a real pair. */
export function liveCoinSql(coin: string): string {
  return `(${coin} NOT IN (${TEST_SUI_COIN_TYPES_SQL}) AND ${coin} NOT IN
    (SELECT blocked.coin_type FROM ${TEST_SUI_LAUNCH_TYPES} blocked WHERE blocked.coin_type IS NOT NULL))`;
}

// Keep saved entries for markets whose metadata is temporarily unavailable.
export const visibleSaleSql = (id: string) => `NOT EXISTS (
  SELECT 1 FROM chain_read_v1.presales s WHERE s.presale_id = ${id}
    AND NOT ${liveOriginSql("s.sale_token", "s.quote_type")})`;

import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { TEST_SUI_COIN_TYPES } from "@blast/core/modules/social/contracts/create.ts";
import { canonicalQuoteSql, TEST_SUI_LAUNCH_TYPES } from "@blast/core/modules/social/read-model/test-markets.ts";

// Include secondary pool IDs so a direct chart URL cannot bypass the original quote.
const HIDDEN_MARKETS = `SELECT hidden.coin_type, p.pool_id
  FROM (SELECT coin_type FROM ${TEST_SUI_LAUNCH_TYPES} launches
        UNION SELECT unnest($1::text[])) hidden
  LEFT JOIN chain_read_v1.pools p ON p.coin_type = hidden.coin_type OR p.quote_type = hidden.coin_type
  WHERE hidden.coin_type IS NOT NULL
  UNION ALL
  -- A sale's id is its coin's launch id among the pads.
  SELECT s.sale_token, s.presale_id FROM chain_read_v1.presales s WHERE ${canonicalQuoteSql("s.quote_type")} = ANY($1::text[])
  UNION ALL
  SELECT ${canonicalQuoteSql("quote_type")}, pool_id FROM chain_read_v1.pools
  WHERE ${canonicalQuoteSql("quote_type")} = ANY($1::text[]) AND quote_type <> ALL($1::text[])`;

/** Share a single short-lived lookup across coin, chart and holder requests.
 * Never serve an unfiltered response when the directory cannot be read. */
export function marketVisibility(database: () => ReadableDatabase, now = Date.now) {
  let snapshot: Promise<Set<string>> | undefined;
  let next = 0;
  async function load() {
    const { rows } = await database().read<{ coin_type: string; pool_id: string | null }>(HIDDEN_MARKETS, [TEST_SUI_COIN_TYPES]);
    return new Set(rows.flatMap(row => row.pool_id ? [row.coin_type, row.pool_id] : [row.coin_type]));
  }
  return async (url: URL) => {
    const [, , section, id, pool] = url.pathname.split("/");
    // `/v1/pools/{venue}/{pool}` and `/v1/pads/coins/{launch}`, whose launch is its curve's pool or its sale.
    const key = section === "pools" || section === "pads" ? pool : section === "coins" || section === "launches" ? id : null;
    if (!key) return true;
    if (!snapshot || now() >= next) {
      next = now() + 5_000;
      snapshot = load();
    }
    return !(await snapshot).has(decodeURIComponent(key));
  };
}

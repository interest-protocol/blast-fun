import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { optionalWithinBudget } from "@blast/server/modules/social/optional-source.ts";
import type { HomeBounds } from "./sql.ts";
import { UNSOLD_LEFTOVER } from "@blast/core/modules/social/read-model/trade-leftover.ts";

// Cap work on the (coin_type, timestamp_ms DESC) index. The extra row distinguishes the
// exact limit from truncation. Never pass a high from a trailing window off as a lifetime high.
const MAX_ROWS = 10_000;
const HIGH_SQL = `
SELECT * FROM (
WITH history AS MATERIALIZED (
  SELECT a.market_cap_usd, a.timestamp_ms, a.checkpoint, a.kind, ${UNSOLD_LEFTOVER} AS unsold
  FROM chain_read_v1.activity a
  WHERE a.coin_type = $1 AND a.timestamp_ms <= $2
  ORDER BY a.timestamp_ms DESC LIMIT $4
), recorded_trades AS (
  SELECT market_cap_usd, timestamp_ms FROM history
  WHERE checkpoint <= $3 AND kind IN ('trade_buy','trade_sell') AND NOT unsold
)
SELECT trim_scale(market_cap_usd)::text AS usd, timestamp_ms::text AS at_ms,
       NOT EXISTS (SELECT 1 FROM recorded_trades WHERE market_cap_usd IS NULL) AS all_stamped
FROM recorded_trades
WHERE market_cap_usd > 0 AND (SELECT count(*) FROM history) < $4
ORDER BY market_cap_usd DESC, timestamp_ms ASC LIMIT 1
) AS observation`;
assertChainReadThroughViews(HIGH_SQL);

type Observation = Readonly<{ usd: string; at_ms: string; all_stamped: boolean }>;

/** Quote and circulating supply are frozen together by the indexer at the trade. */
export function readRecordedHigh(db: ReadableDatabase, coinType: string, bounds: HomeBounds) {
  const { marketClockMs, marketCheckpoint } = bounds;
  if (marketClockMs === undefined) return undefined;
  return optionalWithinBudget("recorded_high", async () => {
    const { rows: [high] } = await db.read<Observation>(HIGH_SQL, [coinType, marketClockMs, marketCheckpoint, MAX_ROWS + 1]);
    return high && { usd: high.usd, at_ms: Number(high.at_ms), all_stamped: high.all_stamped };
  }, 750, undefined);
}

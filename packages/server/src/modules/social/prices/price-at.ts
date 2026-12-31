const PRICE_AT_LOOKBACK_MS = 3_600_000;
/** Ours: how far back the latest price is looked for before the whole window. Three five-minute prices. */
const LATEST_PRICE_FIRST_LOOK_MS = 900_000;
/** `coin_price_in_window` answers nothing for a longer window. */
const PRICE_WINDOW_MAX_MS = 86_400_000;

/** Latest observed 5m USD price in the hour leading up to a cutoff. */
export function recentPriceAtSql(coin: string, cutoff: string, requirePositive = false, trackingStart?: string): string {
  return `SELECT ph.usd_price, ph.as_of_ms, ph.bucket_ms
    FROM chain_read_v1.price_history ph
    WHERE ph.coin_type = ${coin} AND ph.resolution = '5m'
      AND ph.bucket_ms > ${cutoff} - ${PRICE_AT_LOOKBACK_MS} AND ph.bucket_ms <= ${cutoff} AND ph.as_of_ms <= ${cutoff}
      ${requirePositive ? "AND ph.usd_price > 0" : ""}
      ${trackingStart ? `AND ph.as_of_ms >= ${trackingStart}` : ""}
    ORDER BY ph.bucket_ms DESC LIMIT 1`;
}

/** USD price at a window's cutoff: the last price at or before it, optionally shortened to the first priced observation. */
export function rollingPriceAtSql(coin: string, cutoff: string, windowEnd?: string, trackingStart?: string): string {
  // Prefer the indexer's price at the cutoff even when no trades happened in the preceding hour.
  const prior = `WITH native AS MATERIALIZED (
    SELECT usd_price, as_of_ms FROM chain_read_v1.native_coin_price_at(${coin}, ${cutoff})
    ${trackingStart ? `WHERE as_of_ms >= ${trackingStart}` : ""}
  ), prior AS MATERIALIZED (
    SELECT usd_price, as_of_ms, as_of_ms AS bucket_ms FROM native
    UNION ALL
    SELECT recent.* FROM (${recentPriceAtSql(coin, cutoff, true, trackingStart)}) recent WHERE NOT EXISTS (SELECT 1 FROM native)
  )`;
  if (windowEnd === undefined) return `${prior} SELECT * FROM prior`;

  const from = trackingStart ? `greatest(${cutoff}, ${trackingStart} - 1)` : cutoff;
  return `${prior}
  SELECT * FROM prior
  UNION ALL
  SELECT usd_price, as_of_ms, as_of_ms AS bucket_ms
  FROM chain_read_v1.coin_price_in_window(${coin}, ${from}, ${windowEnd}, TRUE)
  WHERE NOT EXISTS (SELECT 1 FROM prior)`;
}

/**
 * Latest dated USD observation newer than the current projection. The function reads every five-minute price of its
 * window to keep the last one: a day of them for a coin whose shown price is missing or newer than the clock. The last
 * price of the final minutes is the window's too, so `recentFirst` looks there first, and further back only when the
 * window goes further. A list of quiet coins finds little there and would look twice. A window the function refuses
 * (no start, one before the epoch, more than a day) has no price in its final minutes either.
 */
export function latestWindowPriceSql(coin: string, from: string, to: string, recentFirst: boolean): string {
  const latest = (start: string) => `SELECT usd_price, as_of_ms FROM chain_read_v1.coin_price_in_window(${coin}, ${start}, ${to}, FALSE)`;
  if (!recentFirst) return latest(from);
  const lately = `${to} - ${LATEST_PRICE_FIRST_LOOK_MS}`;
  return `WITH recent AS MATERIALIZED (
      ${latest(`greatest(${from}, ${lately})`)} WHERE (${from}) >= 0 AND ${to} - (${from}) <= ${PRICE_WINDOW_MAX_MS}
    )
    SELECT usd_price, as_of_ms FROM recent
    UNION ALL
    ${latest(from)} WHERE (${from}) < ${lately} AND NOT EXISTS (SELECT 1 FROM recent)`;
}

/**
 * The time of a coin's first or last priced trade by `cutoff`, sought through activity_coin. Five-minute curve closes
 * expire, but at an actual trade timestamp the native reader can still use the USD stamp recorded on that swap.
 * Never use an execution average as a closing price.
 */
export function tradeAnchorSql(coin: string, cutoff: string, checkpoint: string, direction: "ASC" | "DESC"): string {
  // Bound work even if pricing went offline or this coin has never been priced.
  // Never read a mark from a millisecond that straddles the checkpoint fence.
  return `SELECT candidate.timestamp_ms
    FROM (
      SELECT edge.timestamp_ms FROM (
        SELECT a.timestamp_ms, a.usd_value
        FROM chain_read_v1.activity a
        WHERE a.coin_type = ${coin} AND a.kind IN ('trade_buy', 'trade_sell')
          AND a.timestamp_ms <= ${cutoff} AND a.checkpoint <= ${checkpoint}
        ORDER BY a.timestamp_ms ${direction}, a.checkpoint, a.tx_slot, a.event_slot, a.part LIMIT 64
      ) edge WHERE edge.usd_value > 0 ORDER BY edge.timestamp_ms ${direction} LIMIT 1
    ) candidate
    WHERE NOT EXISTS (
      SELECT 1 FROM chain_read_v1.activity later
      WHERE later.coin_type = ${coin} AND later.timestamp_ms = candidate.timestamp_ms
        AND later.kind IN ('trade_buy', 'trade_sell') AND later.checkpoint > ${checkpoint}
    )`;
}

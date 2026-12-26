// The other rows (o) and the pool swaps (d) of the same coin in the transaction of the row a.
export const SAME_TRADE = "(o.actor, o.timestamp_ms, o.checkpoint, o.tx_slot, o.coin_type) = (a.actor, a.timestamp_ms, a.checkpoint, a.tx_slot, a.coin_type)";
export const SAME_SWAP = "(d.checkpoint, d.tx_slot, d.coin_type) = (a.checkpoint, a.tx_slot, a.coin_type)";

// The transaction's pool swaps of the coin that no trade row of the wallet stands for yet.
export const UNCLAIMED_SWAPS = `chain_read_v1.dex_swap_volume d WHERE ${SAME_SWAP} AND NOT EXISTS (
      SELECT FROM chain_read_v1.activity o WHERE ${SAME_TRADE} AND o.kind IN ('trade_buy','trade_sell') AND o.event_slot = d.event_slot)`;

// Beside a swap event, a balance row without dollars that repeats the event's payment is not a trade: it
// is what the route kept of the coin, or what the transaction sent on to another wallet. Scalar lookups,
// here and below, keep PostgreSQL from hashing every trade when a whole market is read.
const leftoverSql = (size: string) => `(a.event_slot = 4294967295 AND a.usd_value IS NULL AND (
  SELECT true FROM chain_read_v1.activity o WHERE ${SAME_TRADE} AND o.kind IN ('trade_buy','trade_sell')
    AND o.event_slot < 4294967295 AND (o.quote_type, o.quote_amount) = (a.quote_type, a.quote_amount)${size}
  LIMIT 1) IS TRUE)`;
export const ROUTE_LEFTOVER = leftoverSql("");

// The wallet's receipts prove what this very row was paid.
const OWN_PAYMENT = `(SELECT true FROM chain_read_v1.blast_pnl_receipt_settlements p
  WHERE (p.checkpoint, p.tx_slot, p.event_slot, p.part) = (a.checkpoint, a.tx_slot, a.event_slot, a.part) LIMIT 1) IS TRUE`;

// A leftover of at most 1% of its swap is the route's fee, which no list shows as a sale. A larger one may
// have been sold for something the rows do not say, and one with a payment of its own was sold.
export const ROUTE_FEE = `(${leftoverSql(" AND a.coin_amount <= o.coin_amount * 0.01")} AND NOT ${OWN_PAYMENT})`;

// The transaction also swapped the coin outside the rows: two or more such swaps leave an unresolved row,
// and a single one shows in its pool.
const SWAPPED_ELSEWHERE = `((SELECT true FROM chain_read_v1.activity o WHERE ${SAME_TRADE} AND o.kind = 'trade_unresolved' LIMIT 1) IS TRUE
  OR (SELECT true FROM ${UNCLAIMED_SWAPS} LIMIT 1) IS TRUE)`;

// A coin's counts and sums leave out a larger leftover too: buying 100 and sending them on is one buy and
// no sale. It stays when it may be a sale: paid on its own, or beside a swap the rows do not show.
export const UNSOLD_LEFTOVER = `(${ROUTE_FEE} OR (${ROUTE_LEFTOVER} AND NOT ${OWN_PAYMENT} AND NOT ${SWAPPED_ELSEWHERE}))`;

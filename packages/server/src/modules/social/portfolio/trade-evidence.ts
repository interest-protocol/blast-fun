// The receipt publisher proves one net buy and, optionally, one exact fee row.
// Exclude that row before pagination or per-wallet caps. A scalar lookup keeps
// PostgreSQL from building a hash of every wallet's fees. No match means no fee.
export const EXCLUDE_BUY_FEE = `NOT (a.kind = 'trade_sell' AND a.event_slot = 4294967295 AND (
  SELECT true FROM chain_read_v1.blast_pnl_trade_evidence f
  WHERE f.kind = 'trade_buy' AND (f.checkpoint, f.tx_slot, f.owner, f.coin_type, f.digest, f.fee_part)
    = (a.checkpoint, a.tx_slot, a.actor, a.coin_type, a.digest, a.part)
) IS TRUE)`;

// The two evidence sources are disjoint and unique by transaction. Bind both
// primary keys before joining so a wallet read never scans the historical book.
export function transactionEvidence(source: "a" | "d") {
  return `LEFT JOIN LATERAL (
    SELECT e.* FROM chain_read_v1.blast_pnl_trade_evidence e
    WHERE (e.checkpoint, e.tx_slot) = (${source}.checkpoint, ${source}.tx_slot)
    LIMIT 1
  ) b`;
}

export const TRADE_EVIDENCE_JOIN = `${transactionEvidence("a")} ON a.kind = b.kind
  AND (b.owner, b.coin_type, b.digest, b.event_slot, b.part)
    = (a.actor, a.coin_type, a.digest, a.event_slot, a.part)`;

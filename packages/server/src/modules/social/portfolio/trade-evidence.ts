// The receipt publisher proves one net buy and, optionally, one exact fee row.
// Exclude that row before pagination or per-wallet caps. Other sales stay visible.
export const EXCLUDE_BUY_FEE = `NOT (a.kind = 'trade_sell' AND a.event_slot = 4294967295 AND EXISTS (
  SELECT FROM chain_read_v1.blast_pnl_trade_evidence f
  WHERE f.kind = 'trade_buy' AND (f.checkpoint, f.tx_slot, f.owner, f.coin_type, f.digest, f.fee_part)
    = (a.checkpoint, a.tx_slot, a.actor, a.coin_type, a.digest, a.part)
))`;

export const TRADE_EVIDENCE_JOIN = `LEFT JOIN chain_read_v1.blast_pnl_trade_evidence b ON a.kind = b.kind
  AND (b.checkpoint, b.tx_slot, b.owner, b.coin_type, b.digest, b.event_slot, b.part)
    = (a.checkpoint, a.tx_slot, a.actor, a.coin_type, a.digest, a.event_slot, a.part)`;

// The receipt publisher proves one net buy and, optionally, one exact fee row.
// Exclude that row before pagination or per-wallet caps. A scalar lookup keeps
// PostgreSQL from building a hash of every wallet's fees. No match means no fee.
const EXCLUDE_BUY_FEE = `NOT (a.kind = 'trade_sell' AND a.event_slot = 4294967295 AND (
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

// Keep the market tape intact. A vault operator signs the trade, but the
// vault owns both legs. Older indexers also inferred an opposite balance
// trade. Only pair that exact mirror with its native event. Never infer
// custody from a missing movement, an event name or a signer alone.
const CURVE = "0x9c2cef371c0e80648136f7ae65378ac9476e3fdb860538d00290e6e4f975b192::events";
const VAULT = "0x844091722d1b6f1e0a782e64a884b50fca7bc418cdc4e377e479ab149495e843::vault";
const SWAP = "0x1eabed72c53feb3805120a081dc15963c204dc8d091542592abaf7a35689b2fb::pool::SwapEvent";

// The published SUI strategy key is two BCS TypeNames (85 and 74 bytes).
// A position starts with vault ID, strategy key and launch ID. A pair buy
// can convert SUI first, so its curve quote need not itself be SUI.
// Bind Filled.tokens to Bought.meme_out_net (bytes 49-56), after fees.
const STRATEGY = `decode('55','hex') || convert_to('d235c76addfe5f5500812bc82dd24d0f6a36db13f819b561e188e7090816d0c7::blast::BlastWitness','UTF8')
  || decode('4a','hex') || convert_to(repeat('0',63) || '2::sui::SUI','UTF8')`;

const VAULT_RECEIPT = `(
  SELECT true
  FROM (
    SELECT e.events FROM chain_read_v1.transaction_evidence e
    WHERE e.digest = a.digest AND e.checkpoint = a.checkpoint AND e.sender = a.actor AND e.success
    LIMIT 1
  ) tx
  CROSS JOIN LATERAL (
    SELECT a.event_slot AS slot, a.kind WHERE a.venue = 'blast_curve' AND a.event_slot IN (0,1) AND a.part = 0
    UNION ALL
    SELECT n.event_slot, n.kind FROM chain_read_v1.activity n
    WHERE a.event_slot = 4294967295 AND a.part = 1 AND n.venue = 'blast_curve'
      AND n.event_slot IN (0,1) AND n.part = 0 AND n.kind IN ('trade_buy','trade_sell') AND n.kind <> a.kind
      AND (n.checkpoint,n.tx_slot,n.digest,n.actor,n.coin_type,n.quote_type,n.coin_amount,n.quote_amount)
        = (a.checkpoint,a.tx_slot,a.digest,a.actor,a.coin_type,a.quote_type,a.coin_amount,a.quote_amount)
  ) n
  CROSS JOIN LATERAL (
    SELECT tx.events->n.slot::int AS trade, tx.events->(n.slot::int+1) AS position_event, tx.events->-1 AS last_event
  ) ev
  CROSS JOIN LATERAL (
    SELECT decode(trade->>'bcs','base64') AS curve, decode(position_event->>'bcs','base64') AS pos,
      decode(last_event->>'bcs','base64') AS fill
  ) bytes
  WHERE substring(pos,33,161) = ${STRATEGY} AND substring(pos,194,32) = substring(curve,1,32)
    AND CASE WHEN n.kind = 'trade_sell' THEN
      n.slot = 0 AND jsonb_array_length(tx.events) = 2 AND length(curve) = 104
      AND trade->>'eventType' = '${CURVE}::Sold<' || a.coin_type || ',' || a.quote_type || '>'
      AND ((position_event->>'eventType' = '${VAULT}::PositionSold<' || a.coin_type || '>' AND length(pos) = 233)
        OR (position_event->>'eventType' = '${VAULT}::PositionReduced<' || a.coin_type || '>' AND length(pos) = 249))
    ELSE
      (n.slot = 0 OR tx.events->0->>'eventType' = '${SWAP}')
      AND jsonb_array_length(tx.events) = n.slot + 3 AND length(curve) = 112
      AND trade->>'eventType' = '${CURVE}::Bought<' || a.coin_type || ',' || a.quote_type || '>'
      AND position_event->>'eventType' = '${VAULT}::PositionOpened<' || a.coin_type || '>' AND length(pos) = 233
      AND last_event->>'eventType' = '${VAULT}::Filled<' || a.coin_type || '>' AND length(fill) = 337
      AND substring(fill,1,32) = substring(pos,1,32) AND substring(fill,41,32) = substring(curve,1,32)
      AND substring(fill,137,161) = substring(pos,33,161) AND substring(fill,113,8) = substring(curve,49,8)
    END
  LIMIT 1
) IS TRUE`;

// Check cheap selectors and indexed movement keys before reading any event
// payload. Missing coverage or contradictory wallet evidence keeps the row.
export const WALLET_ACTIVITY = `${EXCLUDE_BUY_FEE} AND CASE
  WHEN a.kind IN ('trade_buy','trade_sell') AND (
    (a.venue = 'blast_curve' AND a.event_slot IN (0,1) AND a.part = 0)
    OR (a.event_slot = 4294967295 AND a.part = 1)
  ) THEN CASE
    WHEN (SELECT true FROM chain_read_v1.blast_pnl_receipt_movements m
      WHERE (m.owner,m.coin_type,m.checkpoint,m.tx_slot) = (a.actor,a.coin_type,a.checkpoint,a.tx_slot) LIMIT 1) IS TRUE THEN true
    WHEN (SELECT true FROM chain_read_v1.blast_pnl_receipt_coverage c
      WHERE c.coin_type = a.coin_type AND a.checkpoint BETWEEN c.first_checkpoint AND c.through_checkpoint LIMIT 1) IS NOT TRUE THEN true
    WHEN (SELECT true FROM chain_read_v1.blast_pnl_receipt_settlements s
      WHERE (s.checkpoint,s.tx_slot) = (a.checkpoint,a.tx_slot) LIMIT 1) IS TRUE THEN true
    WHEN (SELECT true FROM chain_read_v1.blast_pnl_trade_evidence b
      WHERE (b.checkpoint,b.tx_slot) = (a.checkpoint,a.tx_slot) LIMIT 1) IS TRUE THEN true
    ELSE NOT ${VAULT_RECEIPT}
  END
  ELSE true END`;

import { liveOriginSql } from "@blast/core/modules/social/read-model/test-markets.ts";
import { PUBLIC_PRESALES } from "@blast/core/modules/social/read-model/chain-presales.ts";
import { UNSOLD_LEFTOVER } from "@blast/core/modules/social/read-model/trade-leftover.ts";
import { TRADE_EVIDENCE_JOIN, WALLET_ACTIVITY } from "./trade-evidence.ts";

// Use the original sale or curve to decide visibility. A public swap venue
// cannot make an excluded launch visible. Only a sale depends on presale progress.
export const GROUP_COVERAGE = `SELECT w.market_checkpoint::text AS market,
    CASE WHEN s.presale_id IS NOT NULL THEN w.presale_checkpoint::text END AS presale,
    s.presale_id, w.chain_id, w.deployment_fingerprint,
    r.first_checkpoint::text AS first, r.through_checkpoint::text AS receipts
  FROM chain_read_v1.watermark w
  LEFT JOIN ${PUBLIC_PRESALES} s ON s.sale_token=$1
  LEFT JOIN chain_read_v1.blast_pnl_receipt_coverage r ON r.coin_type=$1
  WHERE s.presale_id IS NOT NULL OR (
    NOT EXISTS (SELECT 1 FROM chain_read_v1.presales p WHERE p.sale_token=$1)
    AND EXISTS (SELECT 1 FROM chain_read_v1.pools p WHERE p.venue='blast_curve'
      AND p.coin_type=$1 AND ${liveOriginSql("p.coin_type", "p.quote_type")}))
  LIMIT 2`;

// $1 coin, $2 prior addresses, $3 first included checkpoint, $4 last,
// $5-$7 page position, $8 lookahead limit, $9-$11 deployment binding.
// Restrict each member before merging, then evaluate custody only for this
// page. The cursor advances over rejected rows too. A busy wallet cannot
// cause an unbounded page of JSON or per-row evidence lookups.
export const GROUP_PAGE = `SELECT page.key,page.checkpoint::text,page.tx_slot::text,page.action,page.event
FROM (WITH bounds AS MATERIALIZED (
  SELECT lo.timestamp_ms AS start_ms, hi.timestamp_ms AS end_ms, s.presale_id
  FROM chain_read_v1.checkpoint_headers lo
  JOIN chain_read_v1.checkpoint_headers hi ON hi.checkpoint=$4
  JOIN chain_read_v1.watermark w ON w.chain_id=$9 AND w.deployment_fingerprint=$10
  JOIN chain_read_v1.blast_pnl_receipt_coverage r ON r.coin_type=$1
  LEFT JOIN ${PUBLIC_PRESALES} s ON s.sale_token=$1
  WHERE lo.checkpoint=$5 AND lo.timestamp_ms<=hi.timestamp_ms
    AND r.first_checkpoint <= $3 AND r.through_checkpoint >= $4
    AND w.market_checkpoint >= $4 AND s.presale_id IS NOT DISTINCT FROM $11::text
    AND (s.presale_id IS NULL OR w.presale_checkpoint >= $4)
), candidates AS MATERIALIZED (
  SELECT x.* FROM bounds b CROSS JOIN unnest($2::text[]) owners(wallet)
  CROSS JOIN LATERAL (
    (SELECT 'a:' || a.activity_id AS key, a.activity_id, a.checkpoint, a.tx_slot, a.event_slot, a.part,
      a.timestamp_ms, a.digest, a.kind, a.actor, a.tx_sender, $1::text AS coin_type, a.venue, a.coin_amount,
      a.quote_type, a.quote_amount, a.usd_value, NULL::text AS peer, NULL::numeric AS sent, NULL::numeric AS received,
      false AS ambiguous
    FROM chain_read_v1.activity a
    WHERE a.actor=owners.wallet AND a.product='market' AND a.kind IN ('trade_buy','trade_sell')
      AND (a.coin_type=$1 OR (a.coin_type IS NULL AND a.presale_id=b.presale_id))
      AND (a.presale_id IS NULL OR a.presale_id=b.presale_id)
      AND a.timestamp_ms BETWEEN b.start_ms AND b.end_ms
      AND a.checkpoint BETWEEN $5 AND $4
      AND (a.checkpoint,a.tx_slot,'a:' || a.activity_id)>($5,$6::bigint,$7::text)
    ORDER BY a.timestamp_ms,a.checkpoint,a.tx_slot,key LIMIT $8)
    UNION ALL
    (SELECT 'm:' || m.owner || ':' || coalesce(m.counterparty,''), NULL, m.checkpoint,m.tx_slot,NULL,NULL,
      m.timestamp_ms,m.digest,'movement',m.owner,NULL,m.coin_type,NULL,NULL,NULL,NULL,NULL,
      m.counterparty,m.sent,m.received,m.custody_ambiguous
    FROM chain_read_v1.blast_pnl_receipt_movements m
    WHERE m.owner=owners.wallet AND m.coin_type=$1 AND m.checkpoint BETWEEN $5 AND $4
      AND m.timestamp_ms BETWEEN b.start_ms AND b.end_ms
      AND (m.counterparty IS NULL OR m.sent>0 OR NOT (m.counterparty=ANY($2)))
      AND (m.checkpoint,m.tx_slot,'m:' || m.owner || ':' || coalesce(m.counterparty,''))>($5,$6,$7)
    ORDER BY m.checkpoint,m.tx_slot,1 LIMIT $8)
  ) x
  ORDER BY x.checkpoint,x.tx_slot,x.key LIMIT $8
), classified AS (
  SELECT a.*,coalesce(b.coin_amount,a.coin_amount) AS settled_coin,
    coalesce(b.quote_type,s.quote_type,a.quote_type) AS settled_quote_type,
    coalesce(b.quote_amount,s.quote_amount,a.quote_amount) AS settled_quote,
    CASE WHEN b.checkpoint IS NOT NULL OR s.checkpoint IS NOT NULL THEN 'wallet' ELSE 'gross' END AS settlement,
    CASE
      WHEN a.kind <> 'movement' THEN CASE
        WHEN NOT (${WALLET_ACTIVITY}) OR ${UNSOLD_LEFTOVER} THEN 'skip'
        WHEN coalesce(b.coin_amount,a.coin_amount,0)<=0 THEN 'unknown'
        ELSE a.kind END
      -- A fee buy may first be published as an ambiguous net receipt.
      -- Suppress only the exact movement subsequently proven by the buy.
      WHEN a.peer IS NULL AND EXISTS (
        SELECT 1 FROM chain_read_v1.activity t
        WHERE (t.checkpoint,t.tx_slot,t.digest,t.actor,t.coin_type)=(a.checkpoint,a.tx_slot,a.digest,a.actor,a.coin_type)
          AND t.product='market' AND t.kind IN ('trade_buy','trade_sell')
          AND (NOT a.ambiguous OR (t.kind='trade_buy' AND a.sent=0 AND a.received>0 AND EXISTS (
            SELECT 1 FROM chain_read_v1.blast_pnl_trade_evidence e
            WHERE (e.checkpoint,e.tx_slot,e.digest,e.owner,e.coin_type,e.kind,e.event_slot,e.part,e.coin_amount)
              = (t.checkpoint,t.tx_slot,t.digest,t.actor,t.coin_type,t.kind,t.event_slot,t.part,a.received)
          )))
      ) THEN 'skip'
      WHEN a.ambiguous OR a.peer IS NULL OR a.peer=a.actor
        OR EXISTS (SELECT 1 FROM chain_read_v1.activity t
          WHERE (t.checkpoint,t.tx_slot,t.digest)=(a.checkpoint,a.tx_slot,a.digest)
            AND t.product='market' AND t.kind IN ('trade_buy','trade_sell'))
        OR a.peer IN ('0x'||repeat('0',64),'0x'||repeat('0',60)||'dead')
        OR (a.sent>0)=(a.received>0)
        OR EXISTS (SELECT 1 FROM chain_read_v1.utility_vesting_events v
          WHERE (v.checkpoint,v.tx_slot,v.digest)=(a.checkpoint,a.tx_slot,a.digest))
        THEN 'unknown'
      WHEN a.peer=ANY($2) THEN 'transfer_internal'
      WHEN a.sent>0 THEN 'transfer_out' ELSE 'transfer_in' END AS action
  FROM candidates a
  ${TRADE_EVIDENCE_JOIN}
  LEFT JOIN chain_read_v1.blast_pnl_receipt_settlements s ON
    (s.checkpoint,s.tx_slot,s.event_slot,s.part)=(a.checkpoint,a.tx_slot,a.event_slot,a.part)
)
SELECT a.key, a.checkpoint, a.tx_slot, a.action,
  CASE WHEN a.action LIKE 'trade_%' THEN jsonb_build_object(
    'id',a.activity_id,'kind',a.action,'wallet',a.actor,'coin_atoms',a.settled_coin::text,
    'quote_type',a.settled_quote_type,'quote_atoms',a.settled_quote::text,
    'settlement',a.settlement,'venue',a.venue)
  WHEN a.action LIKE 'transfer_%' THEN jsonb_build_object(
    'id',concat_ws(':','transfer',a.checkpoint,a.tx_slot,
      CASE WHEN a.sent>0 THEN a.actor ELSE a.peer END,
      CASE WHEN a.sent>0 THEN a.peer ELSE a.actor END),'kind',a.action,
    'from',CASE WHEN a.sent>0 THEN a.actor ELSE a.peer END,
    'to',CASE WHEN a.sent>0 THEN a.peer ELSE a.actor END,
    'coin_atoms',greatest(a.sent,a.received)::text) END
  || jsonb_build_object('digest',a.digest,'checkpoint',a.checkpoint::text,'tx_slot',a.tx_slot::text,
    'timestamp_ms',a.timestamp_ms::text) AS event
FROM bounds LEFT JOIN classified a ON true) page
ORDER BY page.checkpoint,page.tx_slot,page.key`;

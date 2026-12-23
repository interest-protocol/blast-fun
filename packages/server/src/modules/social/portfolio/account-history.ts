import { createHash } from "node:crypto";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { accountHistorySchema, HISTORY_LIMIT, type HistoryEvent } from "@blast/core/modules/social/contracts/account-history.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { decodeActivityCursor } from "../activity/read.ts";
import { RECEIPT_PRESALES } from "@blast/core/modules/social/read-model/chain-presales.ts";
import { SETTLED_AT_STAMP_USD, SWAP_USD, TRADE_EVIDENCE_JOIN, WALLET_ACTIVITY } from "./trade-evidence.ts";

// Keep the original receipts, including test markets. A curve pool identifies its launch
// even before display metadata arrives, including after graduation.
const HISTORY_COINS = `(
  SELECT presale_id, sale_token AS coin_type, coalesce(sale_symbol, split_part(sale_token, '::', 3)) AS symbol,
    sale_decimals AS decimals FROM ${RECEIPT_PRESALES} shown
  UNION ALL
  SELECT NULL::text, curve.coin_type, NULL::text, NULL
  FROM (SELECT DISTINCT coin_type FROM chain_read_v1.pools WHERE venue = 'blast_curve') curve
  WHERE NOT EXISTS (SELECT 1 FROM chain_read_v1.presales p WHERE p.sale_token = curve.coin_type)
)`;

type Row = HistoryEvent & { cursor: string };
type Bounds = { receipts: string | null; market: string | null; presale: string | null };

function invalid(): never {
  throw new SocialRouteError("invalid_parameter", { extra: { parameter: "before" } });
}

/** Pin both pipelines and the wallet set throughout paging. Reauthorize independently on each request. */
function page(params: URLSearchParams, hash: string, market: string, presale: string, receipts: string) {
  const values = params.getAll("before");
  if (!values.length) return { market, presale, receipts, before: null, tie: null };
  if (values.length !== 1 || values[0]!.length > 200) invalid();
  const [scope, m, p, r, cursor, tie, ...rest] = values[0]!.split(".");
  if (rest.length || scope !== hash || !m || !p || !r || !cursor || !tie || !/^[a-f0-9]{32}$/.test(tie)) invalid();
  if (![m, p, r].every((part) => /^[0-9]{1,19}$/.test(part))) invalid();
  if (BigInt(m) > BigInt(market) || BigInt(p) > BigInt(presale) || BigInt(r) > BigInt(receipts)) invalid();
  const before = decodeActivityCursor(cursor);
  if (BigInt(before.checkpoint) > 9223372036854775807n) invalid();
  return { market: m, presale: p, receipts: r, before, tie };
}

/** Bounded newest-first scan per verified actor. The same coin keeps its identity after graduation. */
export async function accountHistory(db: ReadableDatabase, addresses: readonly string[], params: URLSearchParams) {
  const wallets = [...new Set(addresses)].sort();
  // Reject pre-repair exports. Historical corrections run with these readers
  // offline and require a new version before resuming. Forward trades share the receipt cut.
  const hash = createHash("sha256").update("wallet-trades-v3:").update(wallets.join(",")).digest("hex").slice(0, 32);
  const { rows: [high] } = await db.read<Bounds>(
    `SELECT market_checkpoint::text AS market, presale_checkpoint::text AS presale,
      (SELECT through_checkpoint::text FROM chain_read_v1.blast_pnl_receipt_coverage LIMIT 1) AS receipts
     FROM chain_read_v1.watermark`,
  );
  if (!high?.market || !high.presale) throw new SocialRouteError("service_unavailable");
  const { market, presale, receipts, before, tie } = page(params, hash, high.market, high.presale, high.receipts ?? "0");
  const order = "timestamp_ms DESC, checkpoint DESC, tx_slot DESC, event_slot DESC, part DESC, md5(activity_id) DESC";
  // A transfer can involve both linked wallets and multiple assets at one chain slot.
  function bounded(source: string) {
    return `(SELECT * FROM (${source}) events(activity_id, actor, timestamp_ms, checkpoint, tx_slot, event_slot, part, kind, digest,
        coin_type, symbol, decimals, coin_amount, quote_type, quote_amount, quote_refund, venue, usd_value, counterparty)
      ${before ? `WHERE timestamp_ms <= $6::bigint AND (timestamp_ms, checkpoint, tx_slot, event_slot, part, md5(activity_id))
        < ($6::bigint, $7::bigint, $8::bigint, $9::bigint, $10::bigint, $11::text)` : ""}
      ORDER BY ${order} LIMIT $4)`;
  }
  // Share the eligibility set across wallets and event kinds. Only enrich the bounded
  // curve events below. Hydrating every curve for every activity row makes exports time out.
  const { rows } = await db.read<Row>(`SELECT a.activity_id AS id, a.actor AS wallet, a.timestamp_ms::text AS timestamp_ms,
    a.kind, a.digest, a.coin_type, CASE WHEN a.decimals IS NULL THEN coalesce(meta.symbol, split_part(a.coin_type, '::', 3)) ELSE a.symbol END AS symbol,
    coalesce(a.decimals, meta.decimals) AS decimals, coalesce(b.coin_amount, a.coin_amount)::text AS coin_atoms,
    q.symbol AS quote_symbol, q.decimals AS quote_decimals,
    coalesce(b.quote_type, s.quote_type, a.quote_type) AS quote_type, coalesce(b.quote_amount, s.quote_amount, a.quote_amount)::text AS quote_atoms,
    CASE WHEN b.checkpoint IS NOT NULL OR s.checkpoint IS NOT NULL THEN 'wallet' WHEN a.kind IN ('trade_buy','trade_sell') THEN 'gross' END AS settlement, a.quote_refund::text AS refund_atoms,
    coverage.first_checkpoint::text AS transfers_from,
    a.venue, a.counterparty, (CASE WHEN b.checkpoint IS NOT NULL THEN b.usd_value WHEN s.checkpoint IS NOT NULL THEN coalesce(s.usd_value, ${SETTLED_AT_STAMP_USD})
      WHEN a.kind IN ('trade_buy','trade_sell') THEN ${SWAP_USD} ELSE a.usd_value END)::text AS usd_value,
    concat_ws(':', a.timestamp_ms, a.checkpoint, a.tx_slot, a.event_slot, a.part) || '.' || md5(a.activity_id) AS cursor
  FROM (
    WITH eligible_coins AS MATERIALIZED ${HISTORY_COINS},
    history_identifiers AS MATERIALIZED (
      SELECT launch.*, key.lookup FROM eligible_coins launch
      CROSS JOIN LATERAL unnest(array_remove(ARRAY[launch.presale_id, launch.coin_type], NULL)) AS key(lookup)
    )
    SELECT chosen.* FROM unnest($1::text[]) AS w(address)
    CROSS JOIN LATERAL (
      ${bounded(`SELECT a.activity_id, a.actor, a.timestamp_ms, a.checkpoint, a.tx_slot, a.event_slot, a.part,
        a.kind, a.digest, c.coin_type, c.symbol, c.decimals, a.coin_amount, a.quote_type, a.quote_amount,
        a.quote_refund, a.venue, a.usd_value, NULL::text AS counterparty
      FROM chain_read_v1.activity a
      JOIN history_identifiers c ON c.lookup = coalesce(a.presale_id, a.coin_type)
      WHERE a.actor = w.address AND a.kind IN ('trade_buy','trade_sell','presale_commit','presale_claim')
        AND a.checkpoint <= CASE WHEN a.kind IN ('trade_buy','trade_sell') THEN $2::bigint ELSE $3::bigint END
        AND (a.checkpoint > $5::bigint OR ${WALLET_ACTIVITY})
      `)}
      UNION ALL
      ${bounded(`SELECT concat_ws(':','reward',p.round_id,p.index), p.beneficiary, p.timestamp_ms, p.checkpoint,
        p.tx_slot, p.event_slot, 0, 'reward_paid', p.tx_digest, c.coin_type, c.symbol, c.decimals, p.meme_amount,
        v.quote_type, p.quote_amount, NULL::numeric, NULL::text, NULL::numeric, NULL::text
      FROM chain_read_v1.vault_reward_payouts p
      JOIN chain_read_v1.vaults v USING (vault_id)
      JOIN eligible_coins c ON c.coin_type = v.meme_type
      WHERE p.beneficiary = w.address AND p.checkpoint <= $2::bigint`)}
      UNION ALL
      ${bounded(`SELECT concat_ws(':','transfer',d.digest,d.owner,d.coin_type,d.counterparty), d.owner, d.timestamp_ms,
        d.checkpoint, d.tx_slot, 0, 0, CASE WHEN d.sent > 0 THEN 'transfer_out' ELSE 'transfer_in' END,
        d.digest, c.coin_type, c.symbol, c.decimals, d.sent + d.received, NULL::text, NULL::numeric, NULL::numeric,
        NULL::text, NULL::numeric, d.counterparty
      FROM chain_read_v1.blast_pnl_receipt_movements d
      JOIN eligible_coins c ON c.coin_type = d.coin_type
      WHERE d.owner = w.address AND d.counterparty IS NOT NULL AND NOT d.custody_ambiguous AND d.checkpoint <= $5::bigint`)}
    ) chosen
  ) a
  ${TRADE_EVIDENCE_JOIN} AND a.checkpoint <= $5::bigint
  LEFT JOIN chain_read_v1.blast_pnl_receipt_settlements s ON a.kind IN ('trade_buy','trade_sell')
    AND a.checkpoint <= $5::bigint
    AND (a.checkpoint,a.tx_slot,a.event_slot,a.part)=(s.checkpoint,s.tx_slot,s.event_slot,s.part)
  LEFT JOIN chain_read_v1.blast_pnl_receipt_coverage coverage ON coverage.coin_type = a.coin_type AND coverage.first_checkpoint <= $5::bigint
  LEFT JOIN chain_read_v1.coins meta ON a.decimals IS NULL AND meta.coin_type = a.coin_type
  LEFT JOIN chain_read_v1.coins q ON q.coin_type=coalesce(b.quote_type, s.quote_type, a.quote_type)
  ORDER BY a.timestamp_ms DESC, a.checkpoint DESC, a.tx_slot DESC, a.event_slot DESC, a.part DESC, md5(a.activity_id) DESC
  LIMIT $4`, [wallets, market, presale, HISTORY_LIMIT + 1, receipts,
    ...(before ? [before.timestampMs, before.checkpoint, before.txSlot, before.eventSlot, before.part, tie] : [])]);
  const next = rows.length > HISTORY_LIMIT ? [hash, market, presale, receipts, rows[HISTORY_LIMIT - 1]!.cursor].join(".") : null;
  const events = rows.slice(0, HISTORY_LIMIT).map(({ cursor, ...event }) => {
    void cursor;
    return event;
  });
  return accountHistorySchema.parse({ scope: "blast_activity", events, next, transfers_through: receipts === "0" ? null : receipts });
}

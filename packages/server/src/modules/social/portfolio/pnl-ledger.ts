import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { BLAST_LAUNCH_COINS } from "@blast/server/modules/social/read-model/blast-launch-coins.ts";
import { ACCOUNTING_COMPLETE_SQL, ACCOUNTING_FLOW_JOIN_SQL, COST_BASIS_KINDS, COST_BASIS_ROWS_PER_WALLET, type CostBasisLedger } from "./cost-basis.ts";
import { mergePnlBalances, type PnlActivity, type PnlBalanceChange } from "./pnl-balance-ledger.ts";
import type { WalletHoldings } from "./wallet-holdings.ts";

type LedgerRow = Omit<PnlActivity, "asset_id"> & { asset_id: string | null; coin_type: string | null; presale_origin: boolean; missing_curve: boolean };
type BalanceRow = PnlBalanceChange & { owner: string };
type CoverageRow = { asset_id: string; owner: null; checkpoint: null; tx_slot: null };
type Asset = { asset_id: string; coin_type: string; presale: boolean; first_activity: string };

const BALANCE_SQL = `SELECT evidence.* FROM (
  WITH assets AS (
    SELECT * FROM jsonb_to_recordset($1::jsonb) AS a(asset_id text, coin_type text, presale boolean, first_activity bigint)
  ), covered_assets AS MATERIALIZED (
    SELECT a.asset_id, a.coin_type, greatest(c.first_checkpoint, $3::bigint) AS first_checkpoint
    FROM assets a JOIN chain_read_v1.blast_pnl_receipt_coverage c USING (coin_type)
    WHERE c.first_checkpoint <= greatest(a.first_activity, $3::bigint) AND c.through_checkpoint >= $4::bigint
      AND (NOT a.presale OR $5::bigint >= $4::bigint)
  )
  SELECT asset_id, NULL::text AS owner, NULL::text AS checkpoint, NULL::text AS tx_slot,
    NULL::text AS timestamp_ms, NULL::text AS received, NULL::text AS sent, NULL::text AS counterparty, false AS custody_ambiguous
  FROM covered_assets
  UNION ALL
  SELECT b.asset_id, wallet.owner, b.checkpoint, b.tx_slot, b.timestamp_ms, b.received, b.sent, b.counterparty, b.custody_ambiguous
  FROM unnest($2::text[]) AS wallet(owner)
  CROSS JOIN LATERAL (
    SELECT a.asset_id, d.checkpoint::text, d.tx_slot::text, d.timestamp_ms::text, d.received::text, d.sent::text, d.counterparty, d.custody_ambiguous
    FROM covered_assets a
    CROSS JOIN LATERAL (
      SELECT d.checkpoint, d.tx_slot, d.timestamp_ms, d.received, d.sent, d.counterparty, d.custody_ambiguous
      FROM chain_read_v1.blast_pnl_receipt_movements d
      WHERE d.owner = wallet.owner AND d.coin_type = a.coin_type
        AND d.checkpoint BETWEEN a.first_checkpoint AND $4::bigint
      ORDER BY d.checkpoint, d.tx_slot
      LIMIT $6
    ) d
    LIMIT $6
  ) b
) evidence`;

async function readActivities(db: ReadableDatabase, addresses: readonly string[], cut: string, basisStart?: string) {
  // Acquisition history can predate the trading period. It still needs complete receipt
  // coverage. Never count the period's synthetic openings alongside the original trades.
  const columns = "checkpoint, tx_slot, event_slot, part, timestamp_ms, kind, actor, presale_id, coin_type, quote_amount, coin_amount, quote_refund, usd_value";
  const source = basisStart ? `(
      SELECT ${columns}, ${ACCOUNTING_COMPLETE_SQL} AS accounting_complete
      FROM chain_read_v1.activity r ${ACCOUNTING_FLOW_JOIN_SQL}
      WHERE r.checkpoint < $5::bigint AND EXISTS (
        SELECT FROM chain_read_v1.blast_pnl_receipt_coverage WHERE first_checkpoint < $5::bigint
      ) AND EXISTS (
        SELECT FROM chain_read_v1.blast_pnl_receipt_coverage c
        WHERE c.coin_type = r.coin_type AND c.first_checkpoint <= r.checkpoint)
      UNION ALL
      SELECT ${columns}, p.accounting_complete FROM chain_read_v1.blast_pnl_activity p
      WHERE p.checkpoint >= $5::bigint OR NOT EXISTS (
        SELECT FROM chain_read_v1.blast_pnl_receipt_coverage c
        WHERE c.coin_type = p.coin_type AND c.first_checkpoint < $5::bigint)
    )` : "chain_read_v1.blast_pnl_activity";
  const { rows } = await db.read<LedgerRow>(`SELECT a.kind, a.accounting_complete, c.asset_id, a.presale_id, a.timestamp_ms::text,
      c.coin_type, c.presale_origin, a.actor,
      c.asset_id IS NULL AND a.presale_id IS NULL AND curve.coin_type IS NOT NULL AS missing_curve, coalesce(s.quote_amount, a.quote_amount)::text AS quote_amount, a.coin_amount::text AS coin_amount,
      a.quote_refund::text AS quote_refund, (CASE WHEN a.kind IN ('trade_buy','trade_sell') THEN s.usd_value ELSE a.usd_value END)::text AS usd_value,
      a.checkpoint::text, a.tx_slot::text
    FROM unnest((SELECT $1::text[])) AS w(address)
    CROSS JOIN LATERAL (
      SELECT * FROM ${source} a
      WHERE a.actor = w.address AND a.kind = ANY($2::text[]) AND a.checkpoint <= $4::bigint
      ORDER BY a.timestamp_ms, a.checkpoint, a.tx_slot, a.event_slot, a.part
      LIMIT $3
    ) a
    LEFT JOIN (SELECT DISTINCT coin_type FROM chain_read_v1.pools WHERE venue='blast_curve') curve
      ON curve.coin_type = a.coin_type
    LEFT JOIN chain_read_v1.blast_pnl_receipt_settlements s
      ON (s.checkpoint, s.tx_slot, s.event_slot, s.part) = (a.checkpoint, a.tx_slot, a.event_slot, a.part)
    LEFT JOIN (
      SELECT c.asset_id, c.coin_type, c.presale_id IS NOT NULL AS presale_origin, k.lookup_key
      FROM ${BLAST_LAUNCH_COINS} c
      CROSS JOIN LATERAL unnest(array_remove(ARRAY[c.presale_id, c.coin_type], NULL)) AS k(lookup_key)
    ) c ON c.lookup_key = coalesce(a.presale_id, a.coin_type)
    ORDER BY a.checkpoint, a.tx_slot, a.event_slot, a.part`,
  [addresses, [...COST_BASIS_KINDS, "pnl_opening_balance", "pnl_opening_commitment"], COST_BASIS_ROWS_PER_WALLET + 1, cut, ...(basisStart ? [basisStart] : [])]);
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(row.actor, (counts.get(row.actor) ?? 0) + 1);
  return { rows, truncated: rows.some(row => row.missing_curve) || [...counts.values()].some((count) => count > COST_BASIS_ROWS_PER_WALLET) };
}

export async function readPnlBoundary(db: ReadableDatabase) {
  const { rows: period } = await db.read<{ first_checkpoint: string; market_checkpoint: string | null; presale_checkpoint: string | null }>(
    `SELECT first_checkpoint::text, w.market_checkpoint::text, w.presale_checkpoint::text
      FROM chain_read_v1.blast_pnl_period LEFT JOIN chain_read_v1.watermark w ON true`,
  );
  if (period.length !== 1) throw new SocialRouteError("service_unavailable");
  return period[0]!;
}

/** Read the same checkpoint for settlements, custody and balances, including full exits. */
export async function readPnlLedger(db: ReadableDatabase, wallets: readonly string[], wallet?: WalletHoldings,
  { boundary, scope }: { boundary?: Awaited<ReturnType<typeof readPnlBoundary>>; scope?: "pnl" | "basis" } = {}): Promise<CostBasisLedger> {
  const period = boundary ?? await readPnlBoundary(db);
  const addresses = [...new Set(wallets)];
  if (addresses.length === 0) return { rows: [], truncated: false };
  const { first_checkpoint: first, market_checkpoint: market, presale_checkpoint: presale } = period;
  const cut = wallet?.sync.checkpoint;
  if (!wallet || !cut || !market || BigInt(cut) > BigInt(market) || BigInt(cut) < BigInt(first)) {
    return { rows: [], truncated: true };
  }
  const { rows, truncated } = await readActivities(db, addresses, cut, scope === "basis" ? first : undefined);
  if (truncated) return { rows: [], truncated };

  const heldAssets = wallet.holdings.flatMap((holding): Asset[] => {
    const assetId = holding.launch_id ?? holding.presale_id;
    return assetId === null ? [] : [{ asset_id: assetId, coin_type: holding.coin_type, presale: holding.presale_id !== null, first_activity: cut }];
  });
  const assets = new Map(heldAssets.map((asset) => [asset.asset_id, asset]));
  const activity = rows.flatMap((row): PnlActivity[] => {
    if (row.asset_id === null || row.coin_type === null) return [];
    const asset = assets.get(row.asset_id);
    if (!asset || BigInt(row.checkpoint) < BigInt(asset.first_activity)) {
      assets.set(row.asset_id, {
        asset_id: row.asset_id, coin_type: row.coin_type, presale: row.presale_origin, first_activity: row.kind.startsWith("pnl_opening_") ? first : row.checkpoint,
      });
    }
    return [{ ...row, asset_id: row.asset_id }];
  });
  if (assets.size === 0) return { rows: [], truncated: false };

  // Later catalog entries can be covered when their first accounting activity is present.
  // The final wallet balance still has to reconcile from the observed opening inventory.
  const balance = await db.read<BalanceRow | CoverageRow>(BALANCE_SQL, [
    JSON.stringify([...assets.values()]), addresses, scope === "basis" ? "0" : first, cut, presale ?? "-1", COST_BASIS_ROWS_PER_WALLET + 1,
  ]);
  const uncoveredAssets = new Set(assets.keys());
  const changes: BalanceRow[] = [];
  const counts = new Map<string, number>();
  for (const row of balance.rows) {
    if (row.owner === null) {
      uncoveredAssets.delete(row.asset_id);
      continue;
    }
    const count = (counts.get(row.owner) ?? 0) + 1;
    if (count > COST_BASIS_ROWS_PER_WALLET) return { rows: [], truncated: true };
    counts.set(row.owner, count);
    changes.push(row);
  }
  return {
    rows: mergePnlBalances(activity, changes, uncoveredAssets, new Set(addresses)), truncated: false, uncoveredAssets,
    heldAssets: heldAssets.map((asset) => asset.asset_id),
  };
}

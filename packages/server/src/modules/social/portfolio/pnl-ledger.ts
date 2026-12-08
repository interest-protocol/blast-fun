import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { BLAST_LAUNCH_COINS } from "@blast/server/modules/social/read-model/blast-launch-coins.ts";
import { COST_BASIS_KINDS, COST_BASIS_ROWS_PER_WALLET, type CostBasisLedger } from "./cost-basis.ts";
import { mergePnlBalances, type PnlActivity, type PnlBalanceChange } from "./pnl-balance-ledger.ts";
import type { WalletHoldings } from "./wallet-holdings.ts";

type LedgerRow = Omit<PnlActivity, "presale_id"> & { presale_id: string | null; coin_type: string | null; presale_origin: boolean };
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
    NULL::text AS received, NULL::text AS sent, NULL::text AS counterparty, false AS custody_ambiguous
  FROM covered_assets
  UNION ALL
  SELECT b.asset_id, wallet.owner, b.checkpoint, b.tx_slot, b.received, b.sent, b.counterparty, b.custody_ambiguous
  FROM unnest($2::text[]) AS wallet(owner)
  CROSS JOIN LATERAL (
    SELECT a.asset_id, d.checkpoint::text, d.tx_slot::text, d.received::text, d.sent::text, d.counterparty, d.custody_ambiguous
    FROM covered_assets a
    CROSS JOIN LATERAL (
      SELECT d.checkpoint, d.tx_slot, d.received, d.sent, d.counterparty, d.custody_ambiguous
      FROM chain_read_v1.blast_pnl_receipt_movements d
      WHERE d.owner = wallet.owner AND d.coin_type = a.coin_type
        AND d.checkpoint BETWEEN a.first_checkpoint AND $4::bigint
      ORDER BY d.checkpoint, d.tx_slot
      LIMIT $6
    ) d
    LIMIT $6
  ) b
) evidence`;

async function readActivities(db: ReadableDatabase, addresses: readonly string[], cut?: string) {
  const quoteAmount = cut === undefined ? "a.quote_amount" : "coalesce(s.quote_amount, a.quote_amount)";
  const usdValue = cut === undefined ? "a.usd_value"
    : "CASE WHEN a.kind IN ('trade_buy', 'trade_sell') THEN s.usd_value ELSE a.usd_value END";
  const { rows } = await db.read<LedgerRow>(`SELECT a.activity_id, a.kind, a.accounting_complete, c.asset_id AS presale_id,
      c.coin_type, c.presale_origin, a.actor, (${quoteAmount})::text AS quote_amount, a.coin_amount::text AS coin_amount,
      a.quote_refund::text AS quote_refund, (${usdValue})::text AS usd_value,
      a.checkpoint::text, a.tx_slot::text
    FROM unnest((SELECT $1::text[])) AS w(address)
    CROSS JOIN LATERAL (
      SELECT * FROM chain_read_v1.blast_pnl_activity a
      WHERE a.actor = w.address AND a.kind = ANY($2::text[]) ${cut === undefined ? "" : "AND a.checkpoint <= $4::bigint"}
      ORDER BY a.timestamp_ms, a.checkpoint, a.tx_slot, a.event_slot, a.part
      LIMIT $3
    ) a
    ${cut === undefined ? "" : `LEFT JOIN chain_read_v1.blast_pnl_receipt_settlements s
      ON (s.checkpoint, s.tx_slot, s.event_slot, s.part) = (a.checkpoint, a.tx_slot, a.event_slot, a.part)`}
    LEFT JOIN (
      SELECT c.asset_id, c.coin_type, c.presale_id IS NOT NULL AS presale_origin, k.lookup_key
      FROM ${BLAST_LAUNCH_COINS} c
      CROSS JOIN LATERAL unnest(array_remove(ARRAY[c.presale_id, c.coin_type], NULL)) AS k(lookup_key)
    ) c ON c.lookup_key = coalesce(a.presale_id, a.coin_type)
    ORDER BY ${cut === undefined ? "a.timestamp_ms, " : ""}a.checkpoint, a.tx_slot, a.event_slot, a.part`,
  [addresses, [...COST_BASIS_KINDS, "pnl_opening_balance", "pnl_opening_commitment"], COST_BASIS_ROWS_PER_WALLET + 1, ...(cut === undefined ? [] : [cut])]);
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(row.actor, (counts.get(row.actor) ?? 0) + 1);
  return { rows, truncated: [...counts.values()].some((count) => count > COST_BASIS_ROWS_PER_WALLET) };
}

/** All indexed venues, bounded per wallet. The accounting key is the coin's original launch ID. */
export async function readPnlLedger(db: ReadableDatabase, wallets: readonly string[]): Promise<CostBasisLedger> {
  const { rows: period } = await db.read<{ first_checkpoint: string }>("SELECT first_checkpoint::text FROM chain_read_v1.blast_pnl_period");
  if (period.length !== 1) throw new SocialRouteError("service_unavailable");
  const addresses = [...new Set(wallets)];
  if (addresses.length === 0) return { rows: [], truncated: false };
  const { rows, truncated } = await readActivities(db, addresses);
  return { rows: rows.flatMap((row) => row.presale_id === null ? [] : [{ ...row, presale_id: row.presale_id }]), truncated };
}

/** Shadow comparison at the common holdings, activity and receipt cut. */
export async function readTransferAwarePnlLedger(db: ReadableDatabase, wallets: readonly string[], wallet: WalletHoldings): Promise<CostBasisLedger> {
  const { rows: period } = await db.read<{ first_checkpoint: string; market_checkpoint: string | null; presale_checkpoint: string | null }>(
    `SELECT first_checkpoint::text, w.market_checkpoint::text, w.presale_checkpoint::text
      FROM chain_read_v1.blast_pnl_period LEFT JOIN chain_read_v1.watermark w ON true`,
  );
  if (period.length !== 1) throw new SocialRouteError("service_unavailable");
  const addresses = [...new Set(wallets)];
  if (addresses.length === 0) return { rows: [], truncated: false };
  const { first_checkpoint: first, market_checkpoint: market, presale_checkpoint: presale } = period[0];
  const cut = wallet.sync.checkpoint;
  if (!cut || !market || BigInt(cut) > BigInt(market) || BigInt(cut) < BigInt(first)) {
    return { rows: [], truncated: true };
  }
  const { rows, truncated } = await readActivities(db, addresses, cut);
  if (truncated) return { rows: [], truncated };

  const heldAssets = wallet.holdings.flatMap((holding): Asset[] => {
    const assetId = holding.launch_id ?? holding.presale_id;
    return assetId === null ? [] : [{ asset_id: assetId, coin_type: holding.coin_type, presale: holding.launch_id === undefined, first_activity: cut }];
  });
  const assets = new Map(heldAssets.map((asset) => [asset.asset_id, asset]));
  const activity = rows.flatMap((row): PnlActivity[] => {
    if (row.presale_id === null || row.coin_type === null) return [];
    const asset = assets.get(row.presale_id);
    if (!asset || BigInt(row.checkpoint) < BigInt(asset.first_activity)) {
      assets.set(row.presale_id, {
        asset_id: row.presale_id, coin_type: row.coin_type, presale: row.presale_origin, first_activity: row.checkpoint,
      });
    }
    return [{ ...row, presale_id: row.presale_id }];
  });
  if (assets.size === 0) return { rows: [], truncated: false };

  // Later catalog entries can be covered when their first accounting activity is present.
  // The final wallet balance still has to reconcile from the observed opening inventory.
  const balance = await db.read<BalanceRow | CoverageRow>(BALANCE_SQL, [
    JSON.stringify([...assets.values()]), addresses, first, cut, presale ?? "-1", COST_BASIS_ROWS_PER_WALLET + 1,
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

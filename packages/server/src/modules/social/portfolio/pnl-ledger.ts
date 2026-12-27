import { liveCoinSql, liveOriginSql } from "@blast/core/modules/social/read-model/test-markets.ts";
import { recordMetric } from "@blast/core/lib/metrics.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { BLAST_LAUNCH_COINS } from "@blast/server/modules/social/read-model/blast-launch-coins.ts";
import { ACCOUNTING_COMPLETE_SQL, ACCOUNTING_FLOW_JOIN_SQL, COST_BASIS_KINDS, COST_BASIS_ROWS_PER_WALLET, type CostBasisLedger } from "./cost-basis.ts";
import { compareInteger, mergePnlBalances, type PnlActivity, type PnlBalanceChange } from "./pnl-balance-ledger.ts";
import { readListedTrades } from "./listed-basis.ts";
import { readWalletHoldings, type WalletHoldings } from "./wallet-holdings.ts";
import { ROUTE_LEFTOVER } from "@blast/core/modules/social/read-model/trade-leftover.ts";
import {
  ADDED_UP_UNRESOLVED, PASSED_THROUGH, SETTLED_AT_STAMP_USD, SIGNED_TRADE, SWAP_USD, TRADE_PAYMENT_JOINS, VESTED_CLAIM, WALLET_ACTIVITY, transactionEvidence,
} from "./trade-evidence.ts";

type LedgerRow = Omit<PnlActivity, "asset_id"> & { asset_id: string | null; coin_type: string | null; presale_origin: boolean; missing_curve: boolean; event_slot: string };
type BalanceRow = PnlBalanceChange & { owner: string };
type CoverageRow = { asset_id: string; owner: null; checkpoint: null; tx_slot: null };
type Asset = { asset_id: string; coin_type: string; presale: boolean; first_activity: string };

// A batch carries the wallet set and checkpoint of each owner separately.
// Neither another account's transfers nor its watermark may change this book.
type LedgerScope = "pnl" | "basis" | { presales: ReadonlySet<string> };
type Slice = { owner_key: string; wallets: string[]; cut: string };
type Evidence = Slice & { assets: Asset[]; observation?: CostBasisLedger["observation"] };

const BALANCE_SQL = `SELECT batch.owner_key, evidence.*
FROM jsonb_to_recordset($1::jsonb) AS batch(owner_key text, assets jsonb, wallets text[], cut bigint)
CROSS JOIN LATERAL (
  WITH assets AS (
    SELECT * FROM jsonb_to_recordset(batch.assets) AS a(asset_id text, coin_type text, presale boolean, first_activity bigint)
  ), unread_unlocks AS MATERIALIZED (
    -- Sale coins the wallet received that the vesting reader has not reached, or whose schedule it never saw: an
    -- unlock among them would pass for a gift. A reader a few checkpoints behind the receipts hides nothing.
    SELECT p.sale_token AS coin_type
    FROM chain_read_v1.vesting_schedules v JOIN chain_read_v1.presales p USING (presale_id)
    WHERE v.beneficiary = ANY(batch.wallets) AND v.share = 'participant' AND NOT EXISTS (
      SELECT FROM chain_read_v1.projection_coverage r
      JOIN chain_read_v1.utility_vesting_events e ON e.schedule_id = v.schedule_id AND e.kind = 'created'
      WHERE r.pipeline = 'vesting' AND r.network = 'mainnet' AND r.checkpoint IS NOT NULL AND NOT EXISTS (
        SELECT FROM chain_read_v1.blast_pnl_receipt_movements d
        WHERE d.owner = v.beneficiary AND d.coin_type = p.sale_token AND d.received > 0
          AND d.checkpoint > r.checkpoint AND d.checkpoint <= batch.cut))
  ), covered_assets AS MATERIALIZED (
    SELECT a.asset_id, a.coin_type, greatest(c.first_checkpoint, $2::bigint) AS first_checkpoint
    FROM assets a JOIN chain_read_v1.blast_pnl_receipt_coverage c USING (coin_type)
    WHERE c.first_checkpoint <= greatest(a.first_activity, $2::bigint) AND c.through_checkpoint >= batch.cut
      AND (NOT a.presale OR $3::bigint >= batch.cut)
      AND NOT EXISTS (SELECT FROM unread_unlocks u WHERE u.coin_type = a.coin_type)
  )
  SELECT asset_id, NULL::text AS owner, NULL::text AS checkpoint, NULL::text AS tx_slot,
    NULL::text AS timestamp_ms, NULL::text AS received, NULL::text AS sent, NULL::text AS counterparty, false AS custody_ambiguous,
    NULL::text AS unlocked
  FROM covered_assets
  UNION ALL
  (
    SELECT a.asset_id, v.beneficiary, e.checkpoint::text, e.tx_slot::text, e.timestamp_ms::text, '0', '0', NULL, false, e.payload->>'amount'
    FROM chain_read_v1.vesting_schedules v
    JOIN chain_read_v1.presales p USING (presale_id)
    JOIN covered_assets a ON a.coin_type = p.sale_token
    JOIN chain_read_v1.utility_vesting_events e USING (schedule_id)
    WHERE v.beneficiary = ANY(batch.wallets) AND v.share = 'participant' AND e.kind IN ('claimed', 'canceled')
      AND e.checkpoint BETWEEN a.first_checkpoint AND batch.cut
    LIMIT $4
  )
  UNION ALL
  SELECT b.asset_id, wallet.owner, b.checkpoint, b.tx_slot, b.timestamp_ms, b.received, b.sent, b.counterparty, b.custody_ambiguous, NULL
  FROM unnest(batch.wallets) AS wallet(owner)
  CROSS JOIN LATERAL (
    SELECT a.asset_id, d.checkpoint::text, d.tx_slot::text, d.timestamp_ms::text, d.received::text, d.sent::text, d.counterparty, d.custody_ambiguous
    FROM covered_assets a
    CROSS JOIN LATERAL (
      SELECT d.checkpoint, d.tx_slot, d.timestamp_ms,
        CASE b.kind WHEN 'trade_buy' THEN b.coin_amount WHEN 'trade_sell' THEN 0 ELSE d.received END AS received,
        CASE b.kind WHEN 'trade_sell' THEN b.coin_amount WHEN 'trade_buy' THEN 0 ELSE d.sent END AS sent, d.counterparty,
        d.custody_ambiguous AND b.checkpoint IS NULL AS custody_ambiguous
      FROM chain_read_v1.blast_pnl_receipt_movements d
      ${transactionEvidence("d")} ON d.counterparty IS NULL
        AND (b.owner, b.coin_type, b.digest) = (d.owner, d.coin_type, d.digest)
        AND d.received - d.sent = CASE b.kind WHEN 'trade_buy' THEN b.coin_amount WHEN 'trade_sell' THEN -b.coin_amount END
      WHERE d.owner = wallet.owner AND d.coin_type = a.coin_type
        AND d.checkpoint BETWEEN a.first_checkpoint AND batch.cut
      ORDER BY d.checkpoint, d.tx_slot
      LIMIT $4
    ) d
    LIMIT $4
  ) b
) evidence`;

// Owner rule (2026-12-17): PnL takes the oracle price, else the quote's pinned SUI pool price.
// Wallet evidence, where there is some, is exact. A trade without it counts at its swap's price.
const UNPRICED_TRADE_USD = `CASE WHEN s.checkpoint IS NOT NULL THEN ${SETTLED_AT_STAMP_USD}
  WHEN b.checkpoint IS NULL AND ${SIGNED_TRADE} THEN ${SWAP_USD} END`;

/**
 * $1..$3 each wallet's owner key, address and cut, $4 rows per wallet, $5 the period's first checkpoint, $6 whether
 * the read wants the cost from before it: the holder rewards each wallet was paid. As with trades, history from
 * before the period counts only where the receipts cover it.
 */
const REWARDS_SQL = `SELECT w.owner_key, 'reward_paid' AS kind, true AS accounting_complete, p.asset_id, NULL::text AS presale_id,
    p.timestamp_ms::text, p.coin_type, p.presale_id IS NOT NULL AS presale_origin, p.beneficiary AS actor, false AS missing_curve,
    '0' AS quote_amount, p.meme_amount::text AS coin_amount, NULL::text AS quote_refund, '0' AS usd_value,
    p.checkpoint::text, p.tx_slot::text, p.event_slot::text
  FROM unnest((SELECT $1::text[]), (SELECT $2::text[]), (SELECT $3::bigint[])) AS w(owner_key, address, cut)
  CROSS JOIN LATERAL (
    SELECT p.*, c.asset_id, c.coin_type, c.presale_id
    FROM chain_read_v1.vault_reward_payouts p JOIN chain_read_v1.vaults v USING (vault_id)
    JOIN ${BLAST_LAUNCH_COINS} c ON c.coin_type = v.meme_type AND ${liveCoinSql("c.coin_type")}
    WHERE p.beneficiary = w.address AND p.meme_amount > 0 AND p.checkpoint <= w.cut
      AND (p.checkpoint >= $5::bigint OR ($6::boolean AND EXISTS (
        SELECT FROM chain_read_v1.blast_pnl_receipt_coverage e
        WHERE e.coin_type = v.meme_type AND e.first_checkpoint <= p.checkpoint)))
    ORDER BY p.checkpoint, p.tx_slot, p.event_slot
    LIMIT $4
  ) p
  ORDER BY w.owner_key, p.checkpoint, p.tx_slot, p.event_slot`;

/** A reward paid and sold in one transaction keeps its place between the trades. */
function inChainOrder(a: LedgerRow, b: LedgerRow): number {
  return compareInteger(a.checkpoint, b.checkpoint) || compareInteger(a.tx_slot, b.tx_slot) || compareInteger(a.event_slot, b.event_slot);
}

async function readActivities(db: ReadableDatabase, slices: Slice[], first: string, wholeCost: boolean, rowsPerWallet: number) {
  // Acquisition history can predate the trading period. It still needs complete receipt
  // coverage. Never count the period's synthetic openings alongside the original trades.
  const columns = "venue, tx_sender, quote_type, digest, checkpoint, tx_slot, event_slot, part, timestamp_ms, kind, actor, presale_id, coin_type, quote_amount, coin_amount, quote_refund, usd_value";
  const source = wholeCost ? `(
      SELECT ${columns}, ${ACCOUNTING_COMPLETE_SQL} AS accounting_complete
      FROM chain_read_v1.activity r ${ACCOUNTING_FLOW_JOIN_SQL}
      WHERE r.checkpoint < $6::bigint AND EXISTS (
        SELECT FROM chain_read_v1.blast_pnl_receipt_coverage WHERE first_checkpoint < $6::bigint
      ) AND EXISTS (
        SELECT FROM chain_read_v1.blast_pnl_receipt_coverage c
        WHERE c.coin_type = r.coin_type AND c.first_checkpoint <= r.checkpoint)
      UNION ALL
      SELECT ${columns}, p.accounting_complete FROM chain_read_v1.blast_pnl_activity p
      WHERE p.checkpoint >= $6::bigint OR NOT EXISTS (
        SELECT FROM chain_read_v1.blast_pnl_receipt_coverage c
        WHERE c.coin_type = p.coin_type AND c.first_checkpoint < $6::bigint)
    )` : "chain_read_v1.blast_pnl_activity";
  const pairs = slices.flatMap(({ owner_key, wallets, cut }) => wallets.map(address => ({ owner_key, address, cut })));
  const wallets = [pairs.map(p => p.owner_key), pairs.map(p => p.address), pairs.map(p => p.cut)] as const;
  const [{ rows }, { rows: rewards }] = await Promise.all([db.read<LedgerRow & { owner_key: string }>(`SELECT w.owner_key, a.kind, a.accounting_complete, c.asset_id, a.presale_id, a.timestamp_ms::text,
      c.coin_type, c.presale_origin, a.actor,
      c.asset_id IS NULL AND a.presale_id IS NULL AND curve.coin_type IS NOT NULL AS missing_curve, coalesce(b.quote_amount, s.quote_amount, a.quote_amount)::text AS quote_amount, coalesce(b.coin_amount, a.coin_amount)::text AS coin_amount,
      a.quote_refund::text AS quote_refund, (CASE WHEN a.kind IN ('trade_buy','trade_sell') THEN coalesce(b.usd_value, s.usd_value, ${UNPRICED_TRADE_USD}) ELSE a.usd_value END)::text AS usd_value,
      a.checkpoint::text, a.tx_slot::text, a.event_slot::text,
      (${SIGNED_TRADE}) IS TRUE AS signed_trade,
      a.event_slot = 4294967295 AS from_balances, ${ROUTE_LEFTOVER} AS route_leftover,
      ${ADDED_UP_UNRESOLVED} AS added_up, ${PASSED_THROUGH} AS passed_through, ${VESTED_CLAIM} AS vested
    FROM unnest((SELECT $1::text[]), (SELECT $2::text[]), (SELECT $5::bigint[])) AS w(owner_key, address, cut)
    CROSS JOIN LATERAL (
      SELECT * FROM ${source} a
      WHERE a.actor = w.address AND a.kind = ANY($3::text[]) AND a.checkpoint <= w.cut AND ${WALLET_ACTIVITY}
        AND (a.coin_type IS NULL OR ${liveCoinSql("a.coin_type")})
        AND (a.presale_id IS NULL OR NOT EXISTS (
          SELECT 1 FROM chain_read_v1.presales source_sale WHERE source_sale.presale_id = a.presale_id
            AND NOT ${liveOriginSql("source_sale.sale_token", "source_sale.quote_type")}))
      ORDER BY a.timestamp_ms, a.checkpoint, a.tx_slot, a.event_slot, a.part
      LIMIT $4
    ) a
    LEFT JOIN (SELECT DISTINCT coin_type FROM chain_read_v1.pools WHERE venue='blast_curve') curve
      ON curve.coin_type = a.coin_type
    ${TRADE_PAYMENT_JOINS}
    LEFT JOIN (
      SELECT c.asset_id, c.coin_type, c.presale_id IS NOT NULL AS presale_origin, k.lookup_key
      FROM ${BLAST_LAUNCH_COINS} c
      CROSS JOIN LATERAL unnest(array_remove(ARRAY[c.presale_id, c.coin_type], NULL)) AS k(lookup_key)
    ) c ON c.lookup_key = coalesce(a.presale_id, a.coin_type)
    ORDER BY w.owner_key, a.checkpoint, a.tx_slot, a.event_slot, a.part`,
  [wallets[0], wallets[1], [...COST_BASIS_KINDS, "pnl_opening_balance", "pnl_opening_commitment"],
    rowsPerWallet + 1, wallets[2], ...(wholeCost ? [first] : [])]),
  db.read<LedgerRow & { owner_key: string }>(REWARDS_SQL, [...wallets, rowsPerWallet + 1, first, wholeCost])]);
  const byOwner = new Map<string, LedgerRow[]>(slices.map(s => [s.owner_key, []]));
  for (const { owner_key, ...activity } of [...rows, ...rewards]) byOwner.get(owner_key)!.push(activity);
  for (const owner of new Set(rewards.map(row => row.owner_key))) byOwner.get(owner)!.sort(inChainOrder);
  return byOwner;
}

function groupRows<T extends { owner_key: string }>(rows: readonly T[]) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(row.owner_key);
    if (group) group.push(row);
    else groups.set(row.owner_key, [row]);
  }
  return groups;
}

function overLimit(wallets: readonly string[], rowsPerWallet: number) {
  const counts = new Map<string, number>();
  for (const wallet of wallets) {
    const count = (counts.get(wallet) ?? 0) + 1;
    if (count > rowsPerWallet) return true;
    counts.set(wallet, count);
  }
  return false;
}

type Boundary = {
  first_checkpoint: string; market_checkpoint: string | null; presale_checkpoint: string | null;
  receipt: string | null; receipt_ms: string | null; unchanged: string[] | null;
};

async function readPnlBoundary(db: ReadableDatabase, owners: ReadonlyMap<string, readonly string[]>) {
  const addresses = [...new Set([...owners.values()].flat())];
  const { rows: period } = await db.read<Boundary>(
    `SELECT first_checkpoint::text, w.market_checkpoint::text, w.presale_checkpoint::text,
        r.receipt, r.receipt_ms, r.unchanged
      FROM chain_read_v1.blast_pnl_period LEFT JOIN chain_read_v1.watermark w ON true
      LEFT JOIN (
        SELECT through_checkpoint::text AS receipt, timestamp_ms::text AS receipt_ms, array_agg(owner) AS unchanged
        FROM chain_read_v1.blast_pnl_receipt_wallets WHERE owner = ANY($1::text[])
          AND timestamp_ms BETWEEN (extract(epoch FROM now()) * 1000)::bigint - 120000
            AND (extract(epoch FROM now()) * 1000)::bigint
        GROUP BY through_checkpoint, timestamp_ms
      ) r ON true`, [addresses],
  );
  if (period.length !== 1) throw new SocialRouteError("service_unavailable");
  return period[0]!;
}

// A live wallet snapshot often leads the receipt follower by a few blocks. Use the
// earlier observation only with proof for every wallet and no later account event.
function receiptObservation(slice: Slice, boundary: Boundary, unchanged: ReadonlySet<string>, rows: LedgerRow[]) {
  const { receipt, receipt_ms: timestamp } = boundary;
  if (!receipt || !timestamp || BigInt(receipt) >= BigInt(slice.cut)) return;
  if (!slice.wallets.every(address => unchanged.has(address))) return;
  if (rows.some(row => BigInt(row.checkpoint) > BigInt(receipt))) return;
  return { checkpoint: receipt, as_of_ms: Number(timestamp) };
}

function prepare(wallet: WalletHoldings, cut: string, first: string, rows: LedgerRow[], presales?: ReadonlySet<string>) {
  const heldAssets = wallet.holdings.flatMap((holding): Asset[] => {
    const assetId = holding.launch_id ?? holding.presale_id;
    return assetId === null || (presales && !presales.has(assetId)) ? [] : [{ asset_id: assetId, coin_type: holding.coin_type, presale: holding.presale_id !== null, first_activity: cut }];
  });
  const assets = new Map(heldAssets.map((asset) => [asset.asset_id, asset]));
  const activity = rows.flatMap((row): PnlActivity[] => {
    if (row.asset_id === null || row.coin_type === null || (presales && !presales.has(row.asset_id))) return [];
    const asset = assets.get(row.asset_id);
    if (!asset || BigInt(row.checkpoint) < BigInt(asset.first_activity)) {
      assets.set(row.asset_id, {
        asset_id: row.asset_id, coin_type: row.coin_type, presale: row.presale_origin, first_activity: row.kind.startsWith("pnl_opening_") ? first : row.checkpoint,
      });
    }
    return [{ ...row, asset_id: row.asset_id }];
  });

  return { heldAssets: heldAssets.map(a => a.asset_id).sort(), assets: [...assets.values()], activity };
}

const empty: CostBasisLedger = { rows: [], truncated: false, heldAssets: [] };
const unknown: CostBasisLedger = { rows: [], truncated: true };
const unread: CostBasisLedger = { ...unknown, unread: true };
const overBound: CostBasisLedger = { rows: [], truncated: true, overLimit: true };

/**
 * A wallet's activity the ledger cannot price: a coin with no known curve, or more rows than the read takes. Each read
 * has its own limit, so the rewards a wallet was paid never make its trades unreadable.
 */
function unreadable(rows: readonly LedgerRow[], rowsPerWallet: number): CostBasisLedger | null {
  if (rows.some(row => row.missing_curve)) return unknown;
  const over = (rewards: boolean) =>
    overLimit(rows.filter(row => (row.kind === "reward_paid") === rewards).map(row => row.actor), rowsPerWallet);
  return over(false) || over(true) ? overBound : null;
}

function settledLedger(
  { assets, wallets, observation }: Evidence,
  { activity, heldAssets }: ReturnType<typeof prepare>,
  rows: readonly (BalanceRow | CoverageRow)[],
  rowsPerWallet: number,
): CostBasisLedger {
  const uncoveredAssets = new Set(assets.map(asset => asset.asset_id));
  const changes: BalanceRow[] = [];
  for (const row of rows) {
    if (row.owner === null) uncoveredAssets.delete(row.asset_id);
    else changes.push(row);
  }
  if (overLimit(changes.map(row => row.owner), rowsPerWallet)) return overBound;
  const merged = mergePnlBalances(activity, changes, uncoveredAssets, new Set(wallets));
  // A coin the wallet was only ever paid as a reward and no longer holds has no cost or profit to be unsure about.
  const counted = new Set([...heldAssets, ...merged.map(row => row.asset_id)]);
  for (const id of uncoveredAssets) if (!counted.has(id)) uncoveredAssets.delete(id);
  return {
    rows: merged,
    truncated: false, uncoveredAssets, heldAssets, ...(observation && { observation }),
  };
}

function walletSlices(
  owners: ReadonlyMap<string, readonly string[]>,
  holdings: ReadonlyMap<string, WalletHoldings>,
  first: string,
  market: string | null,
) {
  const ledgers = new Map<string, CostBasisLedger>();
  const slices: Slice[] = [];
  for (const [owner_key, addresses] of owners) {
    const cut = holdings.get(owner_key)?.sync.checkpoint;
    ledgers.set(owner_key, addresses.length ? unread : empty);
    if (!addresses.length || !cut || !market || BigInt(cut) > BigInt(market) || BigInt(cut) < BigInt(first)) continue;
    slices.push({ owner_key, wallets: [...new Set(addresses)], cut });
  }
  return { ledgers, slices };
}

/**
 * Four bounded reads per group: period, settled activity with holder rewards, then movements. `rowsPerWallet` bounds
 * each wallet's history in memory; requests keep the default, and only the leaderboard's background
 * refresher (`trader-pnl.ts`) reads one long history at a time with a higher bound.
 */
export async function readPnlLedgers(db: ReadableDatabase, owners: ReadonlyMap<string, readonly string[]>,
  holdings: ReadonlyMap<string, WalletHoldings>, scope: LedgerScope = "pnl",
  timing: "current" | "as-of" = "current", rowsPerWallet = COST_BASIS_ROWS_PER_WALLET): Promise<ReadonlyMap<string, CostBasisLedger>> {
  const boundary = await readPnlBoundary(db, owners);
  const { first_checkpoint: first, market_checkpoint: market, presale_checkpoint: presale } = boundary;
  const unchanged = new Set(boundary.unchanged);
  const { ledgers, slices } = walletSlices(owners, holdings, first, market);
  if (!slices.length) return ledgers;
  const activities = await readActivities(db, slices, first, scope !== "pnl", rowsPerWallet);
  const prepared = new Map<string, ReturnType<typeof prepare>>();
  const inputs: Evidence[] = [];
  for (const slice of slices) {
    const key = slice.owner_key;
    const rows = activities.get(key) ?? [];
    const blocked = unreadable(rows, rowsPerWallet);
    if (blocked) {
      ledgers.set(key, blocked);
      continue;
    }
    // Bound the complete wallet first, then fetch movements only for the summary's
    // presales. The launch ID includes post-graduation trades without a presale_id.
    const observation = timing === "as-of" ? receiptObservation(slice, boundary, unchanged, rows) : undefined;
    const cut = observation?.checkpoint ?? slice.cut;
    const book = prepare(holdings.get(key)!, cut, first, rows, typeof scope === "object" ? scope.presales : undefined);
    if (!book.assets.length) {
      ledgers.set(key, empty);
      continue;
    }
    prepared.set(key, book);
    inputs.push({ ...slice, cut, observation, assets: book.assets });
  }
  if (!inputs.length) return ledgers;
  const { rows } = await db.read<(BalanceRow | CoverageRow) & { owner_key: string }>(BALANCE_SQL, [
    JSON.stringify(inputs), scope !== "pnl" ? "0" : first, presale ?? "-1", rowsPerWallet + 1,
  ]);
  const balances = groupRows(rows);
  for (const input of inputs) {
    const key = input.owner_key;
    ledgers.set(key, settledLedger(input, prepared.get(key)!, balances.get(key) ?? [], rowsPerWallet));
  }
  return ledgers;
}

export async function readPnlLedger(db: ReadableDatabase, wallets: readonly string[], wallet?: WalletHoldings,
  scope: LedgerScope = "pnl", timing: "current" | "as-of" = "as-of"): Promise<CostBasisLedger> {
  const holdings = new Map<string, WalletHoldings>();
  if (wallet) holdings.set("", wallet);
  return (await readPnlLedgers(db, new Map([["", wallets]]), holdings, scope, timing)).get("")!;
}

/** Portfolio and presales use token types for the same launch-keyed book. */
export async function readSettledBasis(db: ReadableDatabase, addresses: readonly string[], snapshot?: WalletHoldings, presaleIds?: readonly string[]): Promise<CostBasisLedger | null> {
  try {
    const wallet = snapshot ?? await readWalletHoldings(db, addresses);
    if (wallet.sync.status !== "ready") return null;
    // Only the portfolio route passes a snapshot and reports its checkpoint.
    const scope = presaleIds ? { presales: new Set(presaleIds) } : "basis";
    const [settled, listed] = await Promise.all([
      readPnlLedger(db, addresses, wallet, scope, snapshot ? "as-of" : "current"),
      // The presales page passes no snapshot and asks for sale coins only.
      presaleIds || !snapshot ? [] : readListedTrades(db, addresses),
    ]);
    const ids = new Map(wallet.holdings.map(h => [h.launch_id ?? h.presale_id, h.coin_type]));
    const key = (id: string) => ids.get(id) ?? id;
    const rows = settled.rows.map(row => ({ ...row, asset_id: key(row.asset_id) }));
    // The receipts stay the only word on a launched coin that is listed too.
    const launched = new Set(wallet.holdings.filter(h => h.launch_id ?? h.presale_id).map(h => h.coin_type));
    return { ...settled, rows: [...rows, ...listed.filter(row => !launched.has(row.asset_id))],
      uncoveredAssets: new Set(Array.from(settled.uncoveredAssets ?? [], key)) };
  } catch {
    recordMetric("social.cost_basis", { outcome: "unavailable" });
    return null;
  }
}

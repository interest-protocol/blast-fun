import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { BLAST_LAUNCH_COINS } from "@blast/server/modules/social/read-model/blast-launch-coins.ts";
import { COST_BASIS_KINDS, COST_BASIS_ROWS_PER_WALLET, type CostBasisLedger, type CostBasisRow } from "@blast/server/modules/social/portfolio/cost-basis.ts";

const EMPTY_LEDGER: CostBasisLedger = Object.freeze({ rows: [], truncated: false });
const LEDGER_KINDS = [...COST_BASIS_KINDS, "pnl_opening_balance", "pnl_opening_commitment"];

/** The period the indexed ledger covers; it moves only when the indexer reopens the period. */
const PNL_PERIOD_SQL = "SELECT first_checkpoint::text FROM chain_read_v1.blast_pnl_period";

/**
 * One statement for every owner's bounded history: the owner's key travels
 * beside its wallet address through `unnest`, so the per-wallet bound and the
 * ordering are the ones a single owner's read uses and the rows are grouped by
 * owner afterwards. Both arrays keep the house `(SELECT ...)` wrap: it is what
 * gives the pair list a stable estimate, so a prepared read on the primary
 * (the profile's own PnL) reuses one generic plan instead of re-planning this
 * statement and the `chain_read_v1` views it names on every call, which was
 * measured at about 13 ms a call against 0.15 ms with the wrap. `cost-basis.ts` and `wallet-holdings.ts`
 * wrap their wallet arrays for the same reason; `cost-basis.ts` records what
 * breaks without it.
 */
const PNL_LEDGER_SQL = `SELECT w.owner_key, a.kind, a.accounting_complete, c.asset_id, a.presale_id,
      a.actor, a.quote_amount::text AS quote_amount, a.coin_amount::text AS coin_amount,
      a.quote_refund::text AS quote_refund, a.usd_value::text AS usd_value,
      a.timestamp_ms, a.checkpoint, a.tx_slot, a.event_slot, a.part
    FROM unnest((SELECT $1::text[]), (SELECT $2::text[])) AS w(owner_key, address)
    CROSS JOIN LATERAL (
      SELECT * FROM chain_read_v1.blast_pnl_activity a
      WHERE a.actor = w.address AND a.kind = ANY($3::text[])
      ORDER BY a.timestamp_ms, a.checkpoint, a.tx_slot, a.event_slot, a.part
      LIMIT $4
    ) a
    LEFT JOIN (
      SELECT c.asset_id, k.lookup_key FROM ${BLAST_LAUNCH_COINS} c
      CROSS JOIN LATERAL unnest(array_remove(ARRAY[c.presale_id, c.coin_type], NULL)) AS k(lookup_key)
    ) c ON c.lookup_key = coalesce(a.presale_id, a.coin_type)
    ORDER BY w.owner_key, a.timestamp_ms, a.checkpoint, a.tx_slot, a.event_slot, a.part`;

type LedgerRow = Omit<CostBasisRow, "asset_id"> & { asset_id: string | null };

/**
 * All indexed venues, bounded per wallet. The accounting key (`asset_id`) is
 * the coin's original launch ID, so a presale's coin and its curve's trades
 * are one position; `presale_id` stays the sale a commit and its claim share.
 */
export async function readPnlLedger(db: ReadableDatabase, wallets: readonly string[]): Promise<CostBasisLedger> {
  return (await readPnlLedgers(db, new Map([["", wallets]]))).get("")!;
}

/**
 * The same read for many owners (the leaderboard's accounts) in one statement
 * instead of one per owner: the period is read once, and every owner's
 * history comes back bounded per wallet, ordered and counted exactly as its
 * own read would have returned it. `truncated` stays a per-wallet fact — an
 * owner is truncated when any one of its wallets has more than
 * `COST_BASIS_ROWS_PER_WALLET` rows.
 */
export async function readPnlLedgers(db: ReadableDatabase, owners: ReadonlyMap<string, readonly string[]>): Promise<ReadonlyMap<string, CostBasisLedger>> {
  const { rows: period } = await db.read<{ first_checkpoint: string }>(PNL_PERIOD_SQL);
  if (period.length !== 1) throw new SocialRouteError("service_unavailable");
  const answer = new Map<string, CostBasisLedger>([...owners.keys()].map((key) => [key, EMPTY_LEDGER]));
  const pairs = [...owners].flatMap(([key, wallets]) => [...new Set(wallets)].map((address) => [key, address] as const));
  if (pairs.length === 0) return answer;
  const { rows } = await db.read<LedgerRow & { owner_key: string }>(PNL_LEDGER_SQL,
    [pairs.map(([key]) => key), pairs.map(([, address]) => address), LEDGER_KINDS, COST_BASIS_ROWS_PER_WALLET + 1]);
  const byOwner = new Map<string, LedgerRow[]>([...owners.keys()].map((key) => [key, []]));
  for (const { owner_key, ...row } of rows) byOwner.get(owner_key)?.push(row);
  for (const [key, owned] of byOwner) answer.set(key, ledgerOf(owned));
  return answer;
}

/** One owner's rows as its own read returns them: the raw history counted per wallet, then scoped to known origins. */
function ledgerOf(rows: readonly LedgerRow[]): CostBasisLedger {
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(row.actor, (counts.get(row.actor) ?? 0) + 1);
  // Count the bounded raw history before dropping hidden or unrecognized origins.
  const scoped = rows.flatMap((row) => row.asset_id === null ? [] : [{ ...row, asset_id: row.asset_id }]);
  return { rows: scoped, truncated: [...counts.values()].some((count) => count > COST_BASIS_ROWS_PER_WALLET) };
}

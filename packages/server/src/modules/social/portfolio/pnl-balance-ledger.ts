import type { CostBasisRow } from "./cost-basis.ts";

export type PnlActivity = CostBasisRow & Readonly<{
  checkpoint: string; timestamp_ms: string; tx_slot: string;
  /** A swap the wallet itself signed, on any venue: it paid, or got, the swap's price. */
  signed_trade?: boolean;
}>;
export type PnlBalanceChange = Readonly<{
  asset_id: string;
  checkpoint: string; timestamp_ms: string;
  tx_slot: string;
  received: string;
  sent: string;
  counterparty: string | null;
  custody_ambiguous: boolean;
}>;

type Movement = {
  assetId: string;
  checkpoint: string; timestamp_ms: string;
  txSlot: string;
  activity: PnlActivity[];
  received: bigint;
  sent: bigint;
  ambiguous: boolean;
};

function compareInteger(first: string, second: string): number {
  return first.length - second.length || (first < second ? -1 : first > second ? 1 : 0);
}

function custodyRow({ assetId, timestamp_ms }: Movement, kind: CostBasisRow["kind"], atoms: bigint): CostBasisRow {
  return {
    kind, asset_id: assetId, timestamp_ms, presale_id: null, actor: "", quote_amount: "0", quote_refund: null,
    coin_amount: atoms.toString(), usd_value: null,
  };
}

function executionBalance(rows: readonly PnlActivity[]) {
  let opening = 0n;
  let bought = 0n;
  let sold = 0n;
  for (const row of rows) {
    const atoms = BigInt(row.coin_amount ?? "0");
    if (atoms === 0n) continue;
    switch (row.kind) {
      case "pnl_opening_balance":
        opening += atoms;
        break;
      case "trade_buy":
      case "presale_claim":
        bought += atoms;
        break;
      case "trade_sell":
        sold += atoms;
        break;
    }
  }
  return { opening, bought, sold };
}

/**
 * The most a route may keep of the coins it swaps and still be its fee, in basis points. Ours: the
 * routes seen take 0.3% or 0.5%. A larger difference is a transfer.
 */
const MAX_ROUTE_FEE_BPS = 100n;

/**
 * Owner rule (2026-12-23): whoever signs a swap made it, at the swap's own price. The indexer marks
 * every movement of a transaction it cannot parse as unproven custody, yet a signed swap that moved
 * the wallet's coins needs no other proof. What the wallet's net change says beyond its swaps is the
 * route's fee, part of the price, or else a transfer. False when this rule cannot tell: a row the
 * wallet did not sign, or a swap that moved none of its coins.
 */
function appendSignedTrades(result: CostBasisRow[], movement: Movement, bought: bigint, sold: bigint): boolean {
  const { activity, received, sent } = movement;
  // A route's swaps leave one unresolved row beside its net trade, or alone when it only passed
  // through the coin. It says nothing the wallet's net change does not.
  const trades = activity.filter((row) => row.kind !== "trade_unresolved");
  const net = received - sent;
  const rest = net - (bought - sold);
  if (trades.length === 0) return activity.length > 0 && rest === 0n;
  if (!trades.every((row) => row.signed_trade) || (received === 0n && sent === 0n)) return false;

  const complete = trades.map((row) => ({ ...row, accounting_complete: true }));
  const fee = -rest;
  if (complete.length === 1 && fee > 0n && fee * 10_000n <= (bought + sold) * MAX_ROUTE_FEE_BPS) {
    const moved = net < 0n ? -net : net;
    result.push({ ...complete[0]!, coin_amount: moved.toString() });
    return true;
  }
  // Buys first: a route that sells what it just bought sells coins the wallet has a cost for.
  result.push(...complete.filter((row) => row.kind === "trade_buy"), ...complete.filter((row) => row.kind === "trade_sell"));
  if (rest > 0n) result.push(custodyRow(movement, "pnl_transfer_in", rest));
  if (rest < 0n) result.push(custodyRow(movement, "pnl_transfer_out", -rest));
  return true;
}

function appendCustody(result: CostBasisRow[], movement: Movement, after: bigint, bought: bigint, sold: bigint): void {
  const { activity: rows, received, sent, ambiguous } = movement;
  const inbound = received - bought;
  const outbound = sent - sold;
  const unprovedCustody = inbound < 0n || outbound < 0n || (inbound > 0n && outbound > 0n)
    || ((bought > 0n || sold > 0n) && (inbound > 0n || outbound > 0n));
  const exactly = rows.length > 0 && inbound === 0n && outbound === 0n;
  const incomplete = rows.some((row) => row.accounting_complete === false);
  if (ambiguous || unprovedCustody || incomplete) {
    result.push(...rows.map((row) => row.kind === "trade_sell" ? { ...row, pnl_cost_unknown: true } : row));
    // A routed trade the wallet did not sign still moved the coin by exactly these rows. Their own cost
    // keeps the evidence-only rule, and the cost of what was held before them stands: a reset here
    // erased a presale claim's cost (NOGAS, 2026-12-18).
    if (!exactly || incomplete) result.push(custodyRow(movement, "pnl_unordered_balance", after));
    return;
  }
  result.push(...rows);
  if (inbound > 0n) result.push(custodyRow(movement, "pnl_transfer_in", inbound));
  if (outbound > 0n) result.push(custodyRow(movement, "pnl_transfer_out", outbound));
}

/** Match each direction of custody movement to indexed fills before updating basis. */
export function mergePnlBalances(
  activity: readonly PnlActivity[],
  changes: readonly PnlBalanceChange[],
  uncoveredAssets: Set<string>,
  wallets: ReadonlySet<string>,
): readonly CostBasisRow[] {
  const movements = new Map<string, Movement>();
  function transaction(assetId: string, checkpoint: string, txSlot: string, timestamp_ms: string): Movement {
    const key = `${checkpoint}:${txSlot}:${assetId}`;
    const current = movements.get(key);
    if (current) return current;
    const created = { assetId, checkpoint, txSlot, timestamp_ms, activity: [], received: 0n, sent: 0n, ambiguous: false };
    movements.set(key, created);
    return created;
  }

  for (const row of activity) {
    transaction(row.asset_id, row.checkpoint, row.tx_slot, row.timestamp_ms).activity.push(row);
  }
  for (const change of changes) {
    if (change.counterparty !== null && wallets.has(change.counterparty)) continue;
    const movement = transaction(change.asset_id, change.checkpoint, change.tx_slot, change.timestamp_ms);
    movement.received += BigInt(change.received);
    movement.sent += BigInt(change.sent);
    movement.ambiguous ||= change.custody_ambiguous === true;
  }

  const balances = new Map<string, bigint>();
  const ordered = [...movements.values()].sort((a, b) =>
    compareInteger(a.checkpoint, b.checkpoint) || compareInteger(a.txSlot, b.txSlot));
  const result: CostBasisRow[] = [];
  for (const movement of ordered) {
    const { assetId, activity: rows, received, sent } = movement;
    if (uncoveredAssets.has(assetId)) {
      result.push(...rows);
      continue;
    }
    const { opening, bought, sold } = executionBalance(rows);
    const after = (balances.get(assetId) ?? 0n) + opening + received - sent;
    if (after < 0n) {
      uncoveredAssets.add(assetId);
      result.push(...rows);
      continue;
    }
    balances.set(assetId, after);
    if (!appendSignedTrades(result, movement, bought, sold)) appendCustody(result, movement, after, bought, sold);
  }
  return result;
}

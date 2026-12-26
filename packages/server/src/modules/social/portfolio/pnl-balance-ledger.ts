import type { CostBasisRow } from "./cost-basis.ts";

export type PnlActivity = CostBasisRow & Readonly<{
  checkpoint: string; timestamp_ms: string; tx_slot: string;
  /** A swap the wallet itself signed, on any venue: it paid, or got, the swap's price. */
  signed_trade?: boolean;
  /** Read from the transaction's balance changes, not from a swap event. */
  from_balances?: boolean;
  /** Not a trade: what the route of the swap event beside it kept of the coin. */
  route_leftover?: boolean;
  /** An unresolved row that hides no trade: the transaction's pool swaps add up to the trades beside it. */
  added_up?: boolean;
  /** An unresolved row whose two pool swaps are worth the same: the coin went in and out again. */
  passed_through?: boolean;
}>;
export type PnlBalanceChange = Readonly<{
  asset_id: string;
  checkpoint: string; timestamp_ms: string;
  tx_slot: string;
  received: string;
  sent: string;
  counterparty: string | null;
  custody_ambiguous: boolean;
  /** Only on a row that is no balance change: what the wallet's sale schedule paid it in this transaction. */
  unlocked?: string | null;
}>;

type Movement = {
  assetId: string;
  checkpoint: string; timestamp_ms: string;
  txSlot: string;
  activity: PnlActivity[];
  received: bigint;
  sent: bigint;
  /** What the wallet's sale schedule paid it, whether it kept the coins or not. */
  unlocked: bigint;
  ambiguous: boolean;
};

export function compareInteger(first: string, second: string): number {
  return first.length - second.length || (first < second ? -1 : first > second ? 1 : 0);
}

function custodyRow({ assetId, timestamp_ms }: Movement, kind: CostBasisRow["kind"], atoms: bigint): CostBasisRow {
  return {
    kind, asset_id: assetId, timestamp_ms, presale_id: null, actor: "", quote_amount: "0", quote_refund: null,
    coin_amount: atoms.toString(), usd_value: null,
  };
}

/** Unlocked coins come before the rest of their transaction, which can have sold them. Its balance change is then the rest's. */
function takeUnlocked(movement: Movement): readonly CostBasisRow[] {
  const { unlocked, received, sent } = movement;
  if (unlocked === 0n) return [];
  const rest = received - unlocked;
  movement.received = rest > 0n ? rest : 0n;
  movement.sent = rest > 0n ? sent : sent - rest;
  return [{ ...custodyRow(movement, "pnl_transfer_in", unlocked), unlocked: true }];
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
      case "reward_paid":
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
 * The trades in the order they were made, or null when it is not known: a net trade and the opposite
 * swap event have no order between them, except that a wallet holding less than it sold bought first.
 */
function inOrder(trades: readonly PnlActivity[], held: bigint, sold: bigint): readonly PnlActivity[] | null {
  const buys = trades.filter((row) => row.kind === "trade_buy");
  const sells = trades.filter((row) => row.kind === "trade_sell");
  if (buys.length === 0 || sells.length === 0 || trades.every((row) => !row.from_balances)) return trades;
  return buys.length === 1 && sells.length === 1 && held < sold ? [...buys, ...sells] : null;
}

/** Whether a route only passed through the coin: of a wallet that held none, it can have sold nothing. */
function isPassedThrough({ activity, received, sent }: Movement, held: bigint): boolean {
  return activity.length > 0 && activity.every((row) => row.passed_through) && received === sent && held === 0n;
}

/**
 * Owner rule (2026-12-23): whoever signs a swap made it, at the swap's own price. The indexer marks
 * every movement of a transaction it cannot parse as unproven custody, yet a signed swap that moved
 * the wallet's coins needs no other proof. What the wallet's net change says beyond its swaps is the
 * route's fee, part of the price, or else a transfer. Null when this rule cannot tell, and the
 * evidence-only rule decides.
 */
function signedTrades(movement: Movement, held: bigint): readonly CostBasisRow[] | null {
  const { activity, received, sent } = movement;
  const marks = activity.filter((row) => row.kind === "trade_unresolved");
  const rewards = activity.filter((row) => row.kind === "reward_paid");
  const swaps = activity.filter((row) => row.kind !== "trade_unresolved" && row.kind !== "reward_paid");
  if (swaps.length === 0) return isPassedThrough(movement, held) ? [] : null;
  const trades = swaps.filter((row) => !row.route_leftover);
  if (!marks.every((row) => row.added_up) || !trades.every((row) => row.signed_trade)
    || (received === 0n && sent === 0n && rewards.length === 0)) return null;

  // A holder reward paid in the same transaction is no part of the swap.
  const rewarded = executionBalance(rewards).bought;
  const net = received - sent - rewarded;
  const { bought, sold } = executionBalance(trades);
  const ordered = inOrder(trades, held + rewarded, sold);
  if (!ordered) return null;
  const asRead = ordered.every((row, at) => row === trades[at]);
  const rows = asRead ? activity.filter((row) => rewards.includes(row) || trades.includes(row)) : [...rewards, ...ordered];
  const complete = rows.map((row) => ({ ...row, accounting_complete: true }));
  const rest = net - (bought - sold);
  if (rest === 0n) return complete;
  if (trades.length === 1 && rest < 0n && -rest * 10_000n <= (bought + sold) * MAX_ROUTE_FEE_BPS) {
    const moved = net < 0n ? -net : net;
    return complete.map((row) => row.kind === "reward_paid" ? row : { ...row, coin_amount: moved.toString() });
  }
  // A leftover larger than a fee may have been sold for something the rows do not say.
  if (trades.length < swaps.length) return null;
  return [...complete, rest > 0n ? custodyRow(movement, "pnl_transfer_in", rest) : custodyRow(movement, "pnl_transfer_out", -rest)];
}

function appendCustody(result: CostBasisRow[], movement: Movement, after: bigint, bought: bigint, sold: bigint): void {
  const { activity: rows, received, sent, ambiguous } = movement;
  // A trade the indexer saw has a row, also one it could not work out. Without one, coins that leave and come back are the same coins,
  // and only the difference moved: what somebody sends in never touches the cost of what is held.
  if (rows.length === 0) {
    if (received > sent) result.push(custodyRow(movement, "pnl_transfer_in", received - sent));
    if (sent > received) result.push(custodyRow(movement, "pnl_transfer_out", sent - received));
    return;
  }
  const inbound = received - bought;
  const outbound = sent - sold;
  const unprovedCustody = inbound < 0n || outbound < 0n || (inbound > 0n && outbound > 0n)
    || ((bought > 0n || sold > 0n) && (inbound > 0n || outbound > 0n));
  const exactly = inbound === 0n && outbound === 0n;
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
    const created = { assetId, checkpoint, txSlot, timestamp_ms, activity: [], received: 0n, sent: 0n, unlocked: 0n, ambiguous: false };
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
    movement.unlocked += BigInt(change.unlocked ?? "0");
    movement.ambiguous ||= change.custody_ambiguous === true;
  }

  const balances = new Map<string, bigint>();
  const ordered = [...movements.values()].sort((a, b) =>
    compareInteger(a.checkpoint, b.checkpoint) || compareInteger(a.txSlot, b.txSlot));
  const result: CostBasisRow[] = [];
  for (const movement of ordered) {
    const { assetId, unlocked } = movement;
    // The coins of a vested claim never reached the wallet, so its balance says nothing about them.
    result.push(...movement.activity.filter((row) => row.vested));
    movement.activity = movement.activity.filter((row) => !row.vested);
    result.push(...takeUnlocked(movement));
    if (uncoveredAssets.has(assetId)) {
      result.push(...movement.activity);
      continue;
    }
    const { opening, bought, sold } = executionBalance(movement.activity);
    const held = (balances.get(assetId) ?? 0n) + unlocked + opening;
    const after = held + movement.received - movement.sent;
    if (after < 0n) {
      uncoveredAssets.add(assetId);
      result.push(...movement.activity);
      continue;
    }
    balances.set(assetId, after);
    const signed = signedTrades(movement, held);
    if (signed) result.push(...signed);
    else appendCustody(result, movement, after, bought, sold);
  }
  // Without receipts nothing says whether a reward is still held, so it is no holding at a known cost.
  return result.filter((row) => row.kind !== "reward_paid" || !uncoveredAssets.has(row.asset_id));
}

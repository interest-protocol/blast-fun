import type { CostBasisRow } from "@blast/server/modules/social/portfolio/cost-basis.ts";

/** One row of a holder's ledger, with what the wallet's own swap proves about it. */
export type HolderFill = CostBasisRow & Readonly<{
  timestamp_ms: string;
  checkpoint: string;
  tx_slot: string;
  /** What the route of the swap beside it kept of the coins (`ROUTE_FEE`), never a sale. */
  route_fee: boolean;
  /** A swap the wallet signed itself (`SIGNED_TRADE`). */
  signed_trade: boolean;
}>;

function isSwap(fill: HolderFill): boolean {
  return (fill.kind === "trade_buy" || fill.kind === "trade_sell") && !fill.route_fee;
}

function transactionOf(fill: HolderFill): string {
  return `${fill.actor}:${fill.checkpoint}:${fill.tx_slot}`;
}

/** The coins the wallet's balance moved by: a route that keeps 3 of 1,000 bought delivers 997 for the whole price. */
function movedAtoms(swap: HolderFill, fee: HolderFill): string {
  const swapped = BigInt(swap.coin_amount ?? "0");
  const kept = BigInt(fee.coin_amount ?? "0");
  return (fee.kind === swap.kind ? swapped + kept : swapped - kept).toString();
}

/**
 * The ledger by the profile's rule (`signedTrades`): whoever signs a swap made it, at the swap's own price, and what
 * the route kept is part of that price. A transaction with two swaps of the coin, or one somebody else signed, keeps
 * its rows as they were read: a fee among them leaves the holder's cost unknown.
 */
export function settledFills(fills: readonly HolderFill[]): readonly HolderFill[] {
  const swaps = new Map<string, HolderFill[]>();
  const fees = new Map<string, HolderFill>();
  for (const fill of fills) {
    const transaction = transactionOf(fill);
    if (fill.route_fee) fees.set(transaction, fill);
    if (isSwap(fill)) swaps.set(transaction, [...(swaps.get(transaction) ?? []), fill]);
  }
  return fills.flatMap((fill) => {
    const transaction = transactionOf(fill);
    const [swap, second] = swaps.get(transaction) ?? [];
    if (!swap?.signed_trade || second) return [fill];
    if (fill.route_fee) return [];
    if (fill !== swap) return [fill];
    const fee = fees.get(transaction);
    return [{ ...swap, accounting_complete: true, ...(fee ? { coin_amount: movedAtoms(swap, fee) } : {}) }];
  });
}

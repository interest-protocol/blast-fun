import type { CostBasisRow } from "@blast/server/modules/social/portfolio/cost-basis.ts";

/** One row of a holder's ledger, with what the wallet's own swap proves about it. */
export type HolderFill = CostBasisRow & Readonly<{
  timestamp_ms: string;
  checkpoint: string;
  tx_slot: string;
  /** What the route of the swap beside it kept of the coins (`ROUTE_FEE`), never a sale. */
  route_fee: boolean;
  /** Read from the balance changes of a swap the wallet signed itself (`SIGNED_TRADE`). */
  signed_from_balances: boolean;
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
 * the route kept is part of that price. A transaction with two swaps of the coin has no certain order between a swap
 * event and a balance change, so its rows stay as they were read.
 */
export function settledFills(fills: readonly HolderFill[]): readonly HolderFill[] {
  const swapCounts = new Map<string, number>();
  const fees = new Map<string, HolderFill>();
  for (const fill of fills) {
    const transaction = transactionOf(fill);
    if (fill.route_fee) fees.set(transaction, fill);
    if (isSwap(fill)) swapCounts.set(transaction, (swapCounts.get(transaction) ?? 0) + 1);
  }
  return fills.filter((fill) => !fill.route_fee).map((fill) => {
    const transaction = transactionOf(fill);
    if (!isSwap(fill) || swapCounts.get(transaction) !== 1) return fill;
    const fee = fees.get(transaction);
    return {
      ...fill,
      ...(fee ? { coin_amount: movedAtoms(fill, fee) } : {}),
      ...(fill.signed_from_balances ? { accounting_complete: true } : {}),
    };
  });
}

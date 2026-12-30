import { exactDecimal, unitsAt } from "@blast/core/lib/exact-amount.ts";
import type { ThesisCard, ThesisHolding } from "@blast/core/modules/social/contracts/coin-theses.ts";
import type { PadProfit } from "../pads/read.ts";
import type { PositionEvidence } from "./position.ts";

/** Dollars, gains and losses together, in millionths. Null when any is not known. */
function micros(amounts: readonly (string | null)[]): bigint | null {
  let total = 0n;
  for (const amount of amounts) {
    const loss = amount?.startsWith("-");
    const exact = exactDecimal(loss ? amount!.slice(1) : amount);
    if (!exact) return null;
    const units = unitsAt(exact, 6, "half-up");
    total += loss ? -units : units;
  }
  return total;
}

/** Cents, rounded: "-12.34". */
const dollars = (amount: bigint) => (Number(amount) / 1e6).toFixed(2).replace(/^-0\.00$/, "0.00");

/**
 * What the author has in the coin now, beside a position that is shown and never without one. `profits` are the coin's
 * traders among the authors' wallets: a wallet of theirs that is not in it never traded, and adds nothing.
 */
export function thesisHoldingOf(position: ThesisCard["position"], evidence: PositionEvidence | undefined, wallets: readonly string[], profits: ReadonlyMap<string, PadProfit> | null): ThesisHolding | null {
  if (!position || !evidence) return null;
  const traded = wallets.flatMap((wallet) => profits?.get(wallet) ?? []);
  const [profit, bought] = traded.length ? [micros(traded.map((row) => row.profitUsd)), micros(traded.map((row) => row.boughtUsd))] : [null, null];
  return {
    balance_atoms: evidence.held,
    profit_usd: profit === null ? null : dollars(profit),
    profit_bps: profit !== null && bought ? Math.round(Number(profit) / Number(bought) * 10_000) : null,
  };
}

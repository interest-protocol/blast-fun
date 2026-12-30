import { cents } from "@blast/core/web/format.ts";

/** One fee of a trade, as its own row names it. */
export type TicketFee = Readonly<{
  /** The label of its row: "Blast fee", "Network fee". */
  label: string;
  /** What it costs in dollars; null while that is not known. */
  usd: number | null;
  /** What stands for it without dollars: "0.3%", "0.004 SUI", "network fee". */
  said: string;
  /** What its own row says, where `said` is only its name: "Set by the pool". */
  row?: string;
}>;

/**
 * What a trade costs in all, in a few words: the dollars where every fee has them, and any fee that has none beside
 * them ("$0.15 + 0.004 SUI"), so none is ever left out of what reads as a total. Null before there is a trade to price.
 */
export function feeTotal(fees: readonly TicketFee[] | null): string | null {
  if (!fees) return null;
  const priced = fees.flatMap(({ usd }) => (usd === null ? [] : [usd]));
  const sum = priced.reduce((total, usd) => total + usd, 0);
  const unpriced = fees.flatMap(({ usd, said }) => (usd === null ? [said] : []));
  if (unpriced.length === 0) return sum === 0 ? "$0" : cents(sum);
  return [...(sum > 0 ? [cents(sum)] : []), ...unpriced].join(" + ");
}

import { divideExact, exactAtoms, exactDecimal, fixedExact, multiplyExact, type Exact } from "@blast/core/web/exact-amount.ts";

/** A holding and the part of it somebody sent, in atoms. A read that does not name that part has none. */
export type HeldParts = Readonly<{ balance: string; received_atoms?: string }>;

/** The coins the cost and the gain are about: bought, claimed or paid as a reward. The rest was sent, and has no cost. */
export function boughtAtoms({ balance, received_atoms = "0" }: HeldParts): bigint {
  const bought = BigInt(balance) - BigInt(received_atoms);
  return bought > 0n ? bought : 0n;
}

/** Whether somebody sent every coin of the holding. */
export function neverBought(holding: HeldParts): boolean {
  return holding.balance !== "0" && boughtAtoms(holding) === 0n;
}

/** What the bought part is worth, when the whole holding is worth `value`. */
export function boughtValue(holding: HeldParts, value: Exact): Exact {
  const bought = boughtAtoms(holding);
  if (holding.balance === "0" || bought === BigInt(holding.balance)) return value;
  return divideExact(multiplyExact(value, exactAtoms(bought, 0)!), exactAtoms(holding.balance, 0)!)!;
}

/** The same in dollars and cents, from a served amount. */
export function boughtUsd(holding: HeldParts & Readonly<{ value_usd: string | null; value_usd_exact?: string | null }>): string | null {
  if (holding.value_usd === null || boughtAtoms(holding) === BigInt(holding.balance)) return holding.value_usd;
  const value = exactDecimal(holding.value_usd_exact ?? holding.value_usd);
  return value && fixedExact(boughtValue(holding, value), 2);
}

/** The sent part when it is worth naming beside a cost: at least 1% of the holding. A stranger's dust is not. */
export function notableReceived(holding: HeldParts): bigint | null {
  const received = BigInt(holding.received_atoms ?? "0");
  return received * 100n >= BigInt(holding.balance) && received > 0n && !neverBought(holding) ? received : null;
}

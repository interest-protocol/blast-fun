import { atomsGrouped } from "@blast/core/lib/format.ts";

import type { BatchView } from "./airdrop-run.ts";

/** "51,200 PIP": grouped, every decimal the coin has, never rounded. */
export function amountText(atoms: bigint, decimals: number, symbol: string): string {
  return `${atomsGrouped(atoms, decimals)}\u00a0${symbol}`;
}

/** Network gas at most, in SUI rounded up to four decimals so it never reads lower than it can be. */
export function gasText(atoms: bigint): string {
  const step = 100_000n;
  const rounded = ((atoms + step - 1n) / step) * step;
  return `up to ${rounded === 0n ? "0" : atomsGrouped(rounded, 9)}\u00a0SUI`;
}

/** "You have 40,000 PIP, 11,200 short", when the wallet holds less than the airdrop sends. While amounts are hidden it names neither: what is short gives the balance away. */
export function shortfallText(balance: bigint | null, total: bigint, decimals: number, symbol: string, hidden: boolean): string | null {
  if (balance === null || total <= balance) return null;
  if (hidden) return `Not enough ${symbol} in your wallet`;
  return `You have ${amountText(balance, decimals, symbol)}, ${atomsGrouped(total - balance, decimals)} short`;
}

/** What has landed so far, and the whole airdrop. */
export function progressTexts(batches: readonly BatchView[], decimals: number, symbol: string): Readonly<{ sent: string; total: string }> {
  const total = batches.reduce((sum, batch) => sum + batch.atoms, 0n);
  const sent = batches.reduce((sum, batch) => sum + (batch.phase === "sent" ? batch.atoms : 0n), 0n);
  return { sent: amountText(sent, decimals, symbol), total: amountText(total, decimals, symbol) };
}

export function hasAtoms(atoms: bigint): boolean {
  return atoms > 0n;
}

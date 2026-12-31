import { exactAtoms, exactText, groupDigits, numShortExact, type Exact } from "@blast/core/web/exact-amount.ts";
import { compactFigure } from "#web/lib/market-format.ts";

export type TradeAmount = Readonly<{ atoms: bigint | string | null | undefined; decimals: number | null; symbol: string; fee?: bigint }>;

/** `132.7K`, `376`, `0.0125`: short, and never zero for an amount above it. */
export function shortAmount({ atoms, decimals }: TradeAmount): string {
  const amount = exactAtoms(atoms, decimals);
  if (!amount) return "—";
  return amount.n >= 1_000n * 10n ** BigInt(amount.scale) ? numShortExact(amount) : compactFigure(atoms?.toString(), decimals) ?? "—";
}

const inFull = (value: Exact | null, symbol: string) => value ? groupDigits(exactText(value)) + " " + symbol : "";

/** Every digit of it, with its coin; empty while it is not known. */
export const wholeAmount = ({ atoms, decimals, symbol }: TradeAmount): string => inFull(exactAtoms(atoms, decimals), symbol);

/** The fee inside it, every digit; empty where there is none. */
export const wholeFee = ({ fee, decimals, symbol }: TradeAmount): string => fee ? inFull(exactAtoms(fee, decimals), symbol) : "";

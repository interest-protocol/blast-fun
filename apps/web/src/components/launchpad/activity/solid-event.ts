import { atLeastPow10, exactAtoms, exactDecimal, numShortExact } from "@blast/core/web/exact-amount.ts";
import { formatAmountShort } from "../coin/coin-format.ts";

/** A display-side bound for late indexer arrivals. Transport replay is checked separately. */
const FRESH_MS = 30_000;
const FUTURE_SKEW_MS = 5_000;

export function solidFresh(timestampMs: number, nowMs: number, visibleSince = 0): boolean {
  return timestampMs >= visibleSince - FUTURE_SKEW_MS
    && timestampMs >= nowMs - FRESH_MS && timestampMs <= nowMs + FUTURE_SKEW_MS;
}

export function solidNativeAmount(atoms: string | bigint, decimals: number | null, symbol: string): string | null {
  const amount = exactAtoms(atoms, decimals);
  if (!amount || amount.n <= 0n || decimals === null || !symbol) return null;
  const compact = atLeastPow10(amount, 3) ? numShortExact(amount) : formatAmountShort(BigInt(atoms), decimals);
  return compact + "\u00a0" + symbol;
}

export function solidLarge(usd: string | null | undefined): boolean {
  const amount = exactDecimal(usd);
  return amount !== null && atLeastPow10(amount, 2);
}

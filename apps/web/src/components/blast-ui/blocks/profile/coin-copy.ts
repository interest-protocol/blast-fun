import { coreCoin } from "@blast/core/modules/social/portfolio/core-coins.ts";

/** A coin type copies from its ticker. Core coins (SUI, USDC…) read by name alone, as in the Swap picker. */
export function coinCopy(coinType: string | null | undefined, symbol: string) {
  return coinType && !coreCoin(coinType) ? { value: coinType, label: `Copy the ${symbol} coin address` } : undefined;
}

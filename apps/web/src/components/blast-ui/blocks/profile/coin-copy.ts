/** Every coin with a known type copies from its ticker, so no row reads as the odd one out. */
export function coinCopy(coinType: string | null | undefined, symbol: string) {
  return coinType ? { value: coinType, label: `Copy the ${symbol} coin address` } : undefined;
}

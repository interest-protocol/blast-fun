import { coreCoin } from "@blast/core/modules/social/portfolio/core-coins.ts";

/** Trending and the ticker share the same markets. Use the coin type, since a
 * launch can share a major's ticker. FAITH is a verified community despite
 * its Sui ecosystem category. Search and swap keep the full catalog. */
export function homeTickerCoin(coinType: string): boolean {
  const coin = coreCoin(coinType);
  return !coin || coin.category === "Community" || coin.category === "Legacy"
    || ("verifiedCommunity" in coin && coin.verifiedCommunity === true);
}

export function isTrendingCoin(coin: Readonly<{ coin_type: string }>): boolean {
  return homeTickerCoin(coin.coin_type);
}

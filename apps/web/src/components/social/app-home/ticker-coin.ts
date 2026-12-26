import { coreCoin, listedMeme } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { hasSlur } from "@blast/core/modules/social/create/coin-text-policy.ts";

/**
 * Whether a coin's trades and events may take Home's ticker. The big coins everybody knows (SUI, stablecoins,
 * wrapped BTC and ETH, liquid-staked SUI, real assets and the Sui ecosystem's majors such as DEEP,
 * WAL and CETUS) trade all day, tell a trader nothing and would crowd out the trades that do, so
 * they stay off it. Blast launches, Blast's V1 coins and community coins (ONE, LOFI, FAITH...) take it.
 * Only this ticker skips them: they keep their row's pop on Trending and their trades everywhere else.
 * A coin Home does not list (`hasSlur`) stays off it too.
 */
export function homeTickerCoin({ coinType, name, symbol }: Readonly<{ coinType: string; name: string; symbol: string }>): boolean {
  if (hasSlur({ name, symbol })) return false;
  return coreCoin(coinType) === undefined || listedMeme(coinType) !== undefined;
}

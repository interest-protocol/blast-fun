import { tickerStem } from "@blast/core/modules/social/contracts/coin-names.ts";
import { areCoinNamesEnabled } from "#web/lib/site.ts";
import { isTestQuoteSymbol, isTestQuoteType } from "#web/lib/test-launches.ts";

/**
 * A coin whose page has a Promote card, at every stage: a raising presale, a
 * curve coin, a graduated coin, a coin listed from its pool.
 */
export type PromotedCoin = Readonly<{
  /** The key Home reads the coin by: a presale's id, else the coin type. */
  key: string;
  symbol: string;
  iconUrl: string | null;
  coinType?: string;
  /** What it trades in: a test launch cannot be boosted. */
  quoteType?: string | null;
  quoteSymbol?: string | null;
  /** Names are for coins launched on Blast. */
  listed?: boolean;
}>;

/** The keys to read, null for what this coin cannot have: a test launch gets neither, a listed coin or a ticker without letters no name. */
export function promotionKeys(coin: PromotedCoin) {
  if (isTestQuoteType(coin.quoteType) || isTestQuoteSymbol(coin.quoteSymbol)) return { boost: null, name: null };
  return {
    boost: coin.key,
    name: areCoinNamesEnabled() && !coin.listed && tickerStem(coin.symbol) !== "" ? coin.key : null,
  };
}

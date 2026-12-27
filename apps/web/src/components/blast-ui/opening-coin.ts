import type { CoinStats } from "./blocks/home/coin-stats.ts";
import type { Move } from "./kit/Delta.tsx";

/**
 * What the pressed row already shows of its coin. The coin page's own frame draws it at once, while the page is on
 * its way. Both Home row shapes (`DesktopCoin`, `PhoneCoin`) are one; a link that knows less leaves the figures out.
 */
export type OpeningCoin = Readonly<{
  symbol: string;
  name: string;
  /** The full coin type. */
  address?: string;
  /** The sale it was sold in, for a link by coin type: the page then opens on that sale. */
  presaleId?: string | null;
  /** Where the coin is in its life; a link that does not know leaves it out. */
  kind?: "bonding" | "graduating" | "graduated";
  logo: string | null;
  verified?: boolean;
  verifiedCommunity?: boolean;
  /** As shown: "$9.4K". */
  marketCap?: string | null;
  /** Dollars per token as a decimal string. */
  priceUsd?: string | null;
  holders?: number | null;
  change?: Move | null;
  /** Read only for the mark a row puts on figures its live feed stopped renewing. */
  stats?: CoinStats;
  activity?: Readonly<{
    volume: Readonly<{ window: string; text: string | null; followed?: true }>;
    liquidity?: Readonly<{ text: string }>;
  }>;
}>;

/** The coin with the sale its link opens, so its frame looks for the read the press starts by that sale. */
export function withLinkedSale(pathname: string, coin: OpeningCoin): OpeningCoin {
  return pathname.startsWith("/presale/") ? { ...coin, presaleId: pathname.slice("/presale/".length) } : coin;
}

/** Whether a link opens a coin's market. A coin sold in a presale keeps the sale's address when it graduates. */
export function opensMarket(href: string, coin: OpeningCoin | undefined): boolean {
  if (!coin) return false;
  return href.startsWith("/coin/") || (coin.kind === "graduated" && href.startsWith("/presale/"));
}

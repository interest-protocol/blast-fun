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

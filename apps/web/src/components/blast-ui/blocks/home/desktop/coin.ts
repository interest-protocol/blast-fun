import { readableUsd, readableUsdPrice } from "../../../../../lib/market-format.ts";
import type { PayCoin } from "../../../kit/icons-coin.tsx";
import { bondingPercent } from "../../../kit/Tile.tsx";
import type { CoinActivityView } from "../CoinActivity.tsx";
import { holdersLabel, type RecentHolderChange } from "../holder-count-text.ts";

/**
 * One coin as the desktop Home draws it. The field names match the phone blocks, so the screen
 * feeds both from one mapper; `address` is the full coin type the copy control writes.
 */
export type DesktopCoin = Readonly<{
  key: string;
  href: string;
  symbol: string;
  name: string;
  /** The full coin type, copied whole by the row's copy control. */
  address: string;
  logo: string | null;
  kind: "bonding" | "graduating" | "graduated";
  /** The bonding curve's fill, 0 to 100; null once graduated. */
  progress: number | null;
  priceUsd: string | null;
  marketCap: string | null;
  holders?: number | null;
  holderChange?: RecentHolderChange;
  change: Readonly<{ text: string; dir: "up" | "down" | "flat" }> | null;
  /** How long ago it launched, short ("3m", "2h", "1d"). */
  age: string | null;
  /**
   * Launched inside the last 24 hours, so it has no 24-hour move to show yet: the missing
   * change reads "New" rather than a dash. Optional here because the kit's fixtures are
   * written by hand and absent means "not young", which is the safe reading; the mapper that
   * feeds the real screens (`HomeCoinView`) must set it.
   */
  young?: boolean;
  changeMissing?: "no-trades" | "no-baseline";
  changePeriod?: string;
  links: Readonly<{ x?: string; web?: string; telegram?: string }>;
  hot: boolean;
  verified: boolean;
  spark?: readonly number[];
  /** The line's window, the same as the change beside it; "Live" for the screen's observed trail. */
  sparkPeriod?: "5m" | "1h" | "6h" | "24h" | "Live";
  /** The line's colour: the change beside it when the line covers the same window, else its own shape. */
  sparkTrend?: "up" | "down";
  creator?: Readonly<{ name: string; avatar: string | null }>;
  /** Counts live updates; each new value rolls the changed digits and flashes the change once. */
  tick?: number;
  activity?: CoinActivityView;
}>;

/**
 * A press on a coin's ⚡. A plain press is the one-tap quick buy (the screen opens the amount when it
 * is unset or short, as the board does); with Shift (click or Enter) `dialog` is true: the buy dialog.
 */
export type QuickBuyPress = (coin: DesktopCoin, dialog: boolean) => void;

/** The footer's one quick-buy amount, which every bolt on the screen buys. */
export type QuickBuySetting = Readonly<{
  /** The amount as typed, e.g. "2"; null before one is set. */
  amount: string | null;
  coin: PayCoin;
  /** False when the wallet holds less than the amount. */
  enough: boolean;
  /** What the wallet does hold, as shown ("0.09"); absent while the balance is unknown. */
  held?: string | null;
}>;

/** A trade that just landed on a coin, shown once as a bubble when `id` changes. */
export type TradePop = Readonly<{
  id: number;
  side: "buy" | "sell";
  expiresAt?: number;
}> & (Readonly<{ usd: string | number; huge?: boolean }> | Readonly<{ usd: null; quote: string | null }>);

/**
 * The bolt's spoken name, as the board words it for each state. A bolt that cannot buy says what the
 * wallet holds: "not enough" on its own leaves a reader to go and look the figure up.
 */
export function quickBuyLabel(setting: QuickBuySetting, name: string): string {
  if (!setting.amount) return "Quick buy: set an amount first";
  const amount = `${setting.amount} ${setting.coin}`;
  if (setting.enough) return `Quick buy ${amount} of ${name}`;
  return setting.held
    ? `You have ${setting.held} ${setting.coin}, this buy needs ${setting.amount}`
    : `Not enough ${setting.coin} to quick buy ${amount} of ${name}`;
}

/** The bubble's tier and text: sells stay small, buys of $100 or more fill green, $1K and up shorten to K. */
export function popView(pop: TradePop): Readonly<{ tier: "small" | "big" | "huge"; text: string }> {
  const tier = pop.side === "sell" || pop.usd === null ? "small" : pop.huge ? "huge" : Number(pop.usd) >= 100 ? "big" : "small";
  const amount = pop.usd === null ? pop.quote : readableUsd(String(pop.usd));
  const text = amount ? `${pop.side === "sell" ? "−" : "+"}${amount}` : pop.side === "buy" ? "Buy" : "Sell";
  return { tier, text };
}

/**
 * What a money cell shows where its figure is missing, as `NoFigure` props.
 *
 * No cell is ever left blank. A blank reads as zero — "nobody traded this" and "it did not move"
 * look identical on a row, and on a launchpad the first is the common case. The dash says the
 * figure is unknown, the tooltip says why, and a reason with a word of its own gets the word: a
 * coin launched an hour ago has no 24-hour move because the day has not happened yet, which is
 * "New", not an absence.
 *
 * Both Home blocks draw these cells from the same mapper, so the wording lives here once rather
 * than being retyped in each row and card.
 */
export function missingChange(coin: Pick<DesktopCoin, "young" | "changeMissing" | "changePeriod">) {
  const period = coin.changePeriod ?? "24 hours";
  if (coin.young) return { text: "New", note: `Launched less than ${period} ago, so it has no full-window move yet` };
  return { note: coin.changeMissing === "no-baseline"
    ? `Price comparison over the last ${period} unavailable`
    : `No trades in the last ${period}` };
}

/** As `missingChange`, for a coin the read has not priced yet. */
export function missingMarketCap(coin: Pick<DesktopCoin, "name">) {
  return { note: `No market cap read for ${coin.name} yet` };
}

/** Every activity figure the row's gray line shows, in its words. */
function activityWords(activity: NonNullable<DesktopCoin["activity"]>): string[] {
  const { volume, recentVolume, dexSwaps, tradeSides, liquidity } = activity;
  return [volume.label, recentVolume?.label, dexSwaps?.label, tradeSides?.label, liquidity?.label].filter((label): label is string => Boolean(label));
}

/** A lane row link's spoken summary (rich or line row), in the board's order. */
export function rowLabel(coin: DesktopCoin, showAge: boolean): string {
  const parts = [coin.name, coin.symbol];
  if (coin.priceUsd) {
    parts.push(`price ${readableUsdPrice(coin.priceUsd)}`);
  }
  if (coin.marketCap) parts.push(`market cap ${coin.marketCap}`);
  if (coin.holders) parts.push(holdersLabel(coin.holders));
  if (coin.change) parts.push(`${coin.change.text} in ${coin.changePeriod ?? "24 hours"}`);
  if (showAge && coin.age) parts.push(`${coin.age} old`);
  if (coin.progress !== null) parts.push(`Bonding ${bondingPercent(coin.progress)}%`);
  if (coin.hot) parts.push("hot");
  if (coin.activity) parts.push(...activityWords(coin.activity));
  return parts.join(", ");
}

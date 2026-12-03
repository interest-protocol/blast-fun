import type { PayCoin } from "../../../kit/icons-coin.tsx";
import { priceParts } from "../../../kit/Price.tsx";
import { bondingPercent } from "../../../kit/Tile.tsx";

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
  change: Readonly<{ text: string; dir: "up" | "down" | "flat" }> | null;
  /** How long ago it launched, short ("3m", "2h", "1d"). */
  age: string | null;
  links: Readonly<{ x?: string; web?: string; telegram?: string }>;
  hot: boolean;
  verified: boolean;
  spark?: readonly number[];
  creator?: Readonly<{ name: string; avatar: string | null }>;
  /** Counts live updates; each new value rolls the changed digits and flashes the change once. */
  tick?: number;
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
}>;

/** A trade that just landed on a coin, shown once as a bubble when `id` changes. */
export type TradePop = Readonly<{
  id: number;
  side: "buy" | "sell";
  usd: number;
  /** The rare big buy: the gradient bubble. The screen decides how often one may show. */
  huge?: boolean;
}>;

/** The bolt's spoken name, as the board words it for each state. */
export function quickBuyLabel(setting: QuickBuySetting, name: string): string {
  if (!setting.amount) return "Quick buy: set an amount first";
  const amount = `${setting.amount} ${setting.coin}`;
  return setting.enough ? `Quick buy ${amount} of ${name}` : `Not enough ${setting.coin} to quick buy ${amount} of ${name}`;
}

/** The bubble's tier and text: sells stay small, buys of $100 or more fill green, $1K and up shorten to K. */
export function popView(pop: TradePop): Readonly<{ tier: "small" | "big" | "huge"; text: string }> {
  const tier = pop.side === "sell" ? "small" : pop.huge ? "huge" : pop.usd >= 100 ? "big" : "small";
  const amount = pop.usd >= 1000 ? `${Math.round(pop.usd / 100) / 10}K` : String(pop.usd);
  return { tier, text: `${pop.side === "sell" ? "−" : "+"}$${amount}` };
}

const SUBSCRIPT = "₀₁₂₃₄₅₆₇₈₉";

/** A lane row link's spoken summary (rich or line row), in the board's order. */
export function rowLabel(coin: DesktopCoin, showAge: boolean): string {
  const parts = [coin.name, coin.symbol];
  if (coin.priceUsd) {
    const price = priceParts(coin.priceUsd);
    const zeros = [...price.zeros].map((digit) => SUBSCRIPT[Number(digit)]).join("");
    parts.push(`price ${price.lead}${zeros}${price.tail}`);
  }
  if (coin.marketCap) parts.push(`market cap ${coin.marketCap}`);
  if (coin.change) parts.push(`${coin.change.text} in 24 hours`);
  if (showAge && coin.age) parts.push(`${coin.age} old`);
  if (coin.progress !== null) parts.push(`Bonding ${bondingPercent(coin.progress)}%`);
  if (coin.hot) parts.push("hot");
  return parts.join(", ");
}

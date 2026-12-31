import type { SaleRaise } from "../sale-raise.ts";
import type { RecentHolderChange } from "../holder-count-text.ts";

import type { Move } from "../../../kit/Delta.tsx";
import type { PayCoin } from "../../../kit/icons-coin.tsx";
import type { TileTone } from "../../../kit/Tile.tsx";
import type { CoinActivityView } from "../CoinActivity.tsx";
import type { CoinCreator, CoinStats } from "../coin-stats.ts";
import { showsGain, spokenGain, type DesktopCoin, type Standouts } from "../desktop/coin.ts";
import { presaleQuickBuyText } from "../presale-quick-buy-text.ts";

/**
 * One coin as the phone Home draws it. The field names match the desktop blocks' coin, so the
 * screen feeds both from one mapper.
 */
export type PhoneCoin = Readonly<{
  key: string;
  href: string;
  address?: string;
  symbol: string;
  name: string;
  logo: string | null;
  kind: "bonding" | "graduating" | "graduated";
  /** The bonding curve's fill, 0 to 100; null once graduated. */
  progress: number | null;
  /** Dollars per token as a decimal string ("0.0000094"); null before the first trade. */
  priceUsd: string | null;
  /** As shown: "$9.4K". */
  marketCap: string | null;
  /** The price of a coin with no market cap here (SUI, for one), shown where others show the cap; null while it has none. */
  soloPrice?: string | null;
  /** Why its market cap is marked: almost no money is behind it. */
  thinCap?: string;
  holders?: number | null;
  holderChange?: RecentHolderChange;
  /** The 24-hour change as shown ("+1.8%", "−6.0%"). */
  change: Move | null;
  /** How long ago it launched, short ("2m", "1h", "3d"). */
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
  verifiedCommunity?: boolean;
  postQuantum?: string;
  /** A presale raising now: tagged, led by its fill, its raise in the market cap's place. */
  presale?: SaleRaise;
  /** Market caps over the card's window, oldest first, the last one now. */
  spark?: readonly number[];
  sparkSeries?: string;
  sparkPeriod?: DesktopCoin["sparkPeriod"];
  sparkSpan?: DesktopCoin["sparkSpan"];
  /** The line's colour: the change's when both cover one window, neutral over another window. */
  sparkTrend?: "up" | "down" | "flat";
  /** Who launched it, as a handle, callsign, or short wallet address. */
  creator?: CoinCreator;
  activity?: CoinActivityView;
  /** Trader stats supplied by the Home feed. */
  stats?: CoinStats;
  /** The Home feed is still loading trader stats and creator information. */
  statsPending?: boolean;
  /** The figures at the top of the coin's lane (`laneStandouts`), drawn in bold. */
  standout?: Standouts | undefined;
  /** Set in a list of the viewer's positions. */
  held?: DesktopCoin["held"];
  /** A tint the screen picked for the letter tile; otherwise it draws the coin's generated art. */
  tone?: TileTone;
}>;

/** Which list a coin sits in: New shows its age, Graduated draws the compact line row. */
export type PhoneLane = "new" | "graduating" | "graduated";

/** The one quick-buy amount every bolt on the screen spends. */
export type PhoneQuickBuy = Readonly<{
  /** As typed, e.g. "10". */
  amount: string;
  coin: PayCoin;
  /** False when the wallet holds less than the amount. */
  enough: boolean;
  /** True when the wallet is short of `coin` but the buy may still pay from another wallet coin. */
  routes?: boolean;
  /** What the wallet does hold, as shown ("0.09"); absent while the balance is unknown. */
  held?: string | null;
  /** True when a press signs a trade, so it waits for the signing wallet; a presale join opens its sheet and never waits. */
  signs: boolean;
  onIntent?: () => void;
}>;

/** Announce the same ticker before and after hydration. */
export function phoneCoinLink(coin: PhoneCoin) {
  return {
    href: coin.href,
    destinationCoin: coin,
    "data-early-coin": coin.symbol,
  };
}

/**
 * The bolt's spoken name, the board's words for each state. A bolt that cannot buy says what the
 * wallet holds: "not enough" on its own leaves a reader to go and look the figure up.
 */
export function quickBuyLabel(setting: PhoneQuickBuy, name: string): string {
  if (!setting.signs) return presaleQuickBuyText(setting, name);
  const amount = `${setting.amount} ${setting.coin}`;
  if (setting.enough) return `Quick buy ${amount} of ${name}`;
  if (setting.routes) return `Quick buy ${amount} of ${name}, paid with another coin.${setting.held ? ` You have ${setting.held} ${setting.coin}.` : ""}`;
  const have = setting.held ? `You have ${setting.held} ${setting.coin}, this buy needs ${setting.amount}.` : `Not enough ${setting.coin} to quick buy ${amount} of ${name}.`;
  return `${have} Change amount`;
}

/** "up 1.8%", "down 6.0%", "flat": the change as the row's label speaks it. */
export function spokenChange(change: NonNullable<PhoneCoin["change"]>): string {
  const figure = change.text.replace(/^[+−-]/, "");
  return change.dir === "flat" ? figure : `${change.dir} ${figure}`;
}

/** The viewer's gain, or the coin's move over what it covers: "up 1.8% over 24 hours". */
export function spokenMove(coin: Pick<PhoneCoin, "change" | "changePeriod" | "held">, over: "in" | "over"): string | null {
  if (showsGain(coin)) return spokenGain(coin);
  return coin.change && `${spokenChange(coin.change)} ${over} ${coin.changePeriod ?? "24 hours"}`;
}

/** "on X, web, Telegram": the links a coin has, in the board's order. */
export function spokenLinks(links: PhoneCoin["links"]): string | null {
  const names = [links.x ? "X" : null, links.web ? "web" : null, links.telegram ? "Telegram" : null].filter(Boolean);
  return names.length ? `on ${names.join(", ")}` : null;
}

export { useBefore } from "../use-before.ts";

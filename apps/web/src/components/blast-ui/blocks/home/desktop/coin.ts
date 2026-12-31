import { saleRaiseWords, type SaleRaise } from "../sale-raise.ts";
import type { SellReturn } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import { sellReturnLabel } from "../../../sell-return.ts";
import { atLeastPow10, exactDecimal, exactNumber } from "@blast/core/lib/exact-amount.ts";
import { readableUsd, readableUsdPrice } from "../../../../../lib/market-format.ts";
import type { Move } from "../../../kit/Delta.tsx";
import type { PayCoin } from "../../../kit/icons-coin.tsx";
import type { QuickBuyTip } from "../../../kit/QuickBuy.tsx";
import { bondingPercent } from "../../../kit/Tile.tsx";
import type { CoinActivityView } from "../CoinActivity.tsx";
import type { CoinCreator, CoinStats } from "../coin-stats.ts";
import { holdersLabel, type RecentHolderChange } from "../holder-count-text.ts";
import { presaleQuickBuyText } from "../presale-quick-buy-text.ts";

/**
 * What a row is beside the others in its list. The figures that stand out are bold. `sharesTicker`: another coin there has
 * the same ticker, so a card shows the name too.
 */
export type Standouts = Readonly<Partial<Record<"marketCap" | "change" | "holders" | "volume" | "buys" | "liquidity" | "sharesTicker", boolean>>>;

/** The viewer's own figures on a coin, in the places of its market cap and its change. */
export type HeldFigures = Readonly<{
  /** What theirs is worth, as shown; empty while nobody can say. */
  worth: string;
  /** What they are up or down on it ("+$14.10"). Null while their cost is unknown. Left out where the list is about the coin's own move. */
  gain?: Move | null;
}>;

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
  /** The price of a coin with no market cap here (SUI, for one), shown where others show the cap; null while it has none. */
  soloPrice?: string | null;
  /** Why its market cap is marked: almost no money is behind it. */
  thinCap?: string;
  holders?: number | null;
  holderChange?: RecentHolderChange;
  change: Move | null;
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
  verifiedCommunity?: boolean;
  postQuantum?: string;
  /** A presale raising now: tagged, led by its fill, its raise in the market cap's place. */
  presale?: SaleRaise;
  spark?: readonly number[];
  sparkSeries?: string;
  /** The line's window, the same as the change beside it; "Live" for the screen's observed trail, "Past" for the last line seen, its price held level since. */
  sparkPeriod?: "1m" | "5m" | "1h" | "6h" | "24h" | "Live" | "Past";
  /** What the line covers when that is not its window: a coin recorded for less than a day ("3h"), a past line's reach ("12d"). */
  sparkSpan?: string;
  /** The line's colour: the change's when both cover one window, neutral over another window. */
  sparkTrend?: "up" | "down" | "flat";
  /** Who launched it: the card's creator line and the List row's byline. */
  creator?: CoinCreator;
  activity?: CoinActivityView;
  /** Trader stats; the card and the List view show TX, Net, Top 10 and Dev. */
  stats?: CoinStats;
  /** The read that carries the stats and the creator is on the way: they draw same-size placeholders. */
  statsPending?: boolean;
  /** The figures at the top of the coin's lane (`laneStandouts`), drawn in bold. */
  standout?: Standouts | undefined;
  /** Set in a list of the viewer's positions. */
  held?: HeldFigures;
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
  /** True when the wallet is short of `coin` but the buy may still pay from another wallet coin. */
  routes?: boolean;
  /** What the wallet does hold, as shown ("0.09"); absent while the balance is unknown. */
  held?: string | null;
  /** True when a press signs a trade, so it waits for the signing wallet; a presale join opens its sheet and never waits. */
  signs: boolean;
  onIntent?: () => void;
}>;

/** A trade that just landed on a coin, shown once as a bubble when `id` changes. */
export type TradePop = Readonly<{
  id: number;
  side: "buy" | "sell";
  sellPosition?: string;
  sellReturn?: SellReturn;
  expiresAt?: number;
}> & (Readonly<{ usd: string | number; huge?: boolean }> | Readonly<{ usd: null; quote: string | null }>);

/**
 * The bolt's spoken name, as the board words it for each state. A bolt that cannot buy says what the
 * wallet holds: "not enough" on its own leaves a reader to go and look the figure up.
 */
export function quickBuyLabel(setting: QuickBuySetting, name: string): string {
  if (!setting.signs) return presaleQuickBuyText(setting, name);
  if (!setting.amount) return "Quick buy: set an amount first";
  const amount = `${setting.amount} ${setting.coin}`;
  if (setting.enough) return `Quick buy ${amount} of ${name}`;
  if (setting.routes) return `Quick buy ${amount} of ${name}, paid with another coin${setting.held ? `. You have ${setting.held} ${setting.coin}` : ""}`;
  return setting.held
    ? `You have ${setting.held} ${setting.coin}, this buy needs ${setting.amount}`
    : `Not enough ${setting.coin} to quick buy ${amount} of ${name}`;
}

/** The tip's quiet line where Shift opens the buy dialog: the trader picks any amount there. */
export const QUICK_BUY_SHIFT_HINT = "Shift-click to set the amount";

/**
 * The ⚡'s hover and focus tip: one tap and what it spends ("Buy 5 SUI in one tap"), or the next move
 * when it cannot buy. On an open presale (`signs` false) the press opens the join sheet with that
 * amount, so the tip says join, and Shift does the same, so it has no Shift line. `shift` adds that
 * line where a Shift press opens the buy dialog.
 */
export function quickBuyTip(setting: Pick<QuickBuySetting, "amount" | "coin" | "enough" | "routes" | "signs">, shift: boolean): QuickBuyTip {
  if (!setting.signs) return { say: presaleQuickBuyText(setting) };
  if (!setting.amount) return { say: "Set an amount to buy in one tap" };
  const amount = `${setting.amount} ${setting.coin}`;
  const say = setting.enough ? `Buy ${amount} in one tap` : setting.routes ? `Buy ${amount} in one tap, paid with another coin` : `Top up ${setting.coin} to buy ${amount}`;
  return shift ? { say, hint: QUICK_BUY_SHIFT_HINT } : { say };
}

function greenBuy(usd: string | number): boolean {
  const value = typeof usd === "number" ? exactNumber(usd) : exactDecimal(usd);
  return value !== null && atLeastPow10(value, 2);
}

/** A trade's size as it rises: a sell's keeps one size, a buy of $100 or more is larger, and $1K and up shorten to K. */
export function popView(pop: TradePop): Readonly<{ tier: "small" | "big" | "huge"; text: string }> {
  const tier = pop.side === "sell" || pop.usd === null ? "small" : pop.huge ? "huge" : greenBuy(pop.usd) ? "big" : "small";
  const amount = pop.usd === null ? pop.quote : readableUsd(String(pop.usd));
  const text = amount ? `${pop.side === "sell" ? "−" : "+"}${amount}` : pop.side === "buy" ? "Buy" : "Sell";
  return { tier, text };
}

/** A description on the row link, never a live region that interrupts the reader on every fill. */
export function tradeDescription(pop: TradePop | null | undefined): string | undefined {
  if (!pop) return undefined;
  const { text } = popView(pop);
  const action = pop.usd === null && !pop.quote ? text : (pop.side === "buy" ? "Buy " : "Sell ") + text;
  const result = pop.side === "sell" && sellReturnLabel(pop.sellReturn);
  return result ? `${action}, return on tokens sold ${result}` : action;
}

/**
 * Why a money figure is missing, as `NoFigure` props on a card, and as spoken words on a list row.
 *
 * Home never draws a dash (Jose, 2026-12-08). A figure that is known to be missing shows nothing:
 * its column keeps its width, and its reason is spoken (`missingFigureWords` on a row). A reason
 * with a word of its own gets the word: a coin launched an hour ago has no 24-hour move because
 * the day has not happened yet, which is "New", not an absence. A coin nobody has ever traded gets
 * the `First buy` cue on its volume line instead.
 *
 * Both Home blocks draw these from the same mapper, so the wording lives here once rather than
 * being retyped in each row and card.
 */
export function missingChange(coin: Pick<DesktopCoin, "young" | "changeMissing" | "changePeriod">) {
  const period = coin.changePeriod ?? "24 hours";
  if (coin.young) return { text: "New", note: `Launched less than ${period} ago, so it has no full-window move yet` };
  if (coin.changeMissing === "no-trades") return { note: `No trades in the last ${period}` };
  return { note: coin.changeMissing === "no-baseline"
    ? `Price comparison over the last ${period} unavailable`
    : `Price change over the last ${period}: no reading yet` };
}

/** What leads a row or card: what the viewer's coins are worth among their positions, else the market cap, or the price of a coin that has none here. */
export function leadFigure(coin: Pick<DesktopCoin, "marketCap" | "soloPrice" | "held">): Readonly<{ word: "yours worth" | "market cap" | "price"; text: string }> | null {
  if (coin.held) return coin.held.worth ? { word: "yours worth", text: coin.held.worth } : null;
  if (coin.marketCap) return { word: "market cap", text: coin.marketCap };
  return coin.soloPrice ? { word: "price", text: coin.soloPrice } : null;
}

/** What stands beside the lead: the viewer's gain among their positions, else the coin's move. */
export function moveFigure({ change, held }: Pick<DesktopCoin, "change" | "held">): Move | null {
  return held?.gain === undefined ? change : held.gain;
}

/** Whether `moveFigure` is about the viewer's coins, which have no window and miss nothing the coin could explain. */
export const showsGain = ({ held }: Pick<DesktopCoin, "held">) => held?.gain !== undefined;

/** The viewer's gain as a row's label speaks it: "up $14.10 on what you paid". */
export function spokenGain({ held }: Pick<DesktopCoin, "held">): string | null {
  const gain = held?.gain;
  return gain ? `${gain.dir === "flat" ? "even" : `${gain.dir} ${gain.text.replace(/^[+\u2212]/, "")}`} on what you paid` : null;
}

/** As `missingChange`, for a coin the read has not priced yet. */
export function missingMarketCap(coin: Pick<DesktopCoin, "name" | "soloPrice" | "held">) {
  return { note: coin.soloPrice === undefined && !coin.held ? `No market cap read for ${coin.name} yet` : `No price for ${coin.name} right now` };
}

/**
 * A figure worth showing on a list row's gray line: a real value above zero. "0", "$0" and blanks
 * say nothing. The line (`CoinMeta`) and the row's spoken label use this one test, so what a
 * screen reader hears never drifts from what the eye sees.
 */
export function shownCount(text: string | null | undefined): text is string {
  return Boolean(text) && !/^\$?0$/.test(text!);
}

/** The noun after a shown count, singular for exactly one: "1 buy", "2 buys". */
export function countNoun(text: string, one: string, many: string): string {
  return text === "1" ? one : many;
}

/** Every activity figure the row's gray line shows, in its words. */
function activityWords(activity: NonNullable<DesktopCoin["activity"]>): string[] {
  const { lastTrade, volume, tradeSides, liquidity } = activity;
  const sides = tradeSides && (shownCount(tradeSides.buys) || shownCount(tradeSides.sells)) ? tradeSides : null;
  return [
    shownCount(volume.text) ? volume.label : lastTrade?.label,
    sides?.label,
    shownCount(liquidity?.text) ? liquidity!.label : null,
  ].filter((label): label is string => Boolean(label));
}

/** What a list row says for a market cap or change it does not show: the same reasons a card's dash gives. */
export function missingFigureWords(coin: Pick<DesktopCoin, "name" | "marketCap" | "soloPrice" | "change" | "young" | "changeMissing" | "changePeriod" | "held">): string[] {
  return [leadFigure(coin) ? null : missingMarketCap(coin).note, showsGain(coin) || coin.change ? null : missingChange(coin).note]
    .filter((words): words is string => words !== null);
}

const leadWords = (coin: DesktopCoin) => {
  const lead = leadFigure(coin);
  return lead ? [`${lead.word} ${lead.text}`] : [];
};

/** The viewer's gain, or the coin's move with what it covers. */
export function moveWords(coin: Pick<DesktopCoin, "change" | "changePeriod" | "held">): string[] {
  const words = showsGain(coin) ? spokenGain(coin) : coin.change && `${coin.change.text} in ${coin.changePeriod ?? "24 hours"}`;
  return words ? [words] : [];
}

/** A lane row link's spoken summary (rich or line row), in the board's order. */
export function rowLabel(coin: DesktopCoin, showAge: boolean): string {
  const parts = [coin.name, coin.symbol];
  if (coin.priceUsd) {
    parts.push(`price ${readableUsdPrice(coin.priceUsd)}`);
  }
  if (coin.held || coin.marketCap) parts.push(...leadWords(coin));
  if (coin.thinCap) parts.push(coin.thinCap);
  if (coin.holders) parts.push(holdersLabel(coin.holders));
  parts.push(...moveWords(coin));
  if (!coin.presale) parts.push(...missingFigureWords(coin));
  if (showAge && coin.age) parts.push(`${coin.age} old`);
  if (coin.presale) parts.push(...saleRaiseWords(coin.presale, coin.progress));
  else if (coin.progress !== null) parts.push(`Bonding ${bondingPercent(coin.progress)}%`);
  if (coin.hot) parts.push("hot");
  if (coin.activity) parts.push(...activityWords(coin.activity));
  return parts.join(", ");
}

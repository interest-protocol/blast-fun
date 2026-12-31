import { SPOKEN_WINDOW } from "#web/lib/home-window.ts";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { tinyTargetFigures, ago, bxSigned, dollarsText, fillPercent, flooredDollars, qs, qsRaised, personName, qm, raisedShort, servedUsd, short, shortAddress, shortDollars, signPct, timeUntil } from "@blast/core/web/format.ts";
import { amtExact, atLeastPow10, bxUsdExact, compareExact, exactAtoms, exactDecimal, exactNumber, exactText, fixedExact, groupedExact, numShortExact, shortFloorExact, shortQtyExact, unitsAt } from "@blast/core/web/exact-amount.ts";
import type { FeedItemActor } from "@blast/core/web/contracts/items.ts";
import type { SocialTradeCoin } from "@blast/core/web/contracts/trades.ts";
import type { HomeRankSnapshot } from "@blast/core/web/contracts/home-rank.ts";
import { HOME_RECENT_BUY_MIN_USD, type HomeTapeEvent, type HomeActivity, type HomeAmount, type HomeCoin, type HomeEvent, type HomeKind, type HomeParticipant, type HomeRecentBuy, type HomeSide, type HomeTrendingWindow } from "@blast/core/web/contracts/home.ts";
import { presaleHref } from "../feed-ui/shell-bridge-model";
import { numberDecimal, readableUsd, readableUsdPrice } from "#web/lib/market-format.ts";
import { compactQuoteAmount } from "#web/components/launchpad/discovery/discovery-model.ts";
import { saleLifecycleAt } from "@blast/core/web/contracts/presales.ts";
import type { FreshnessHint } from "../home/feed-freshness";

/**
 * Every word and figure the coin-centred Home draws, as plain values. Pure,
 * so each rule is tested without a DOM: how an amount names its asset, how a
 * participant's directions read, what a card's summary says and what its
 * thread entry point counts.
 *
 * Amounts (the brief's §10): "bought 100" is never enough. A figure names the
 * asset spent or received, the coin bought or sold, whether it is one trade
 * or several, and its window. Sums are per asset and never mixed; USD only
 * as the indexer priced the rows (`usd_complete`), otherwise the coin figure
 * stands and nothing reads $0.
 */

/** A coin's identity as the words need it. */
export type CoinWords = Readonly<{ symbol: string; decimals: number }>;

const COIN = (symbol: string | null, decimals: number | null) => (symbol !== null && decimals !== null ? { symbol, decimals } : null);

/** A whole-coin figure from atoms: `100 SUI`, `1,234.5 SUI`; null for an asset the web cannot name. */
export function coinFigure(atoms: string, symbol: string | null, decimals: number | null, places = 2): string | null {
  const coin = COIN(symbol, decimals);
  if (coin === null) return null;
  const value = exactAtoms(atoms, coin.decimals);
  if (value === null) return null;
  const text = groupedExact(value, places);
  // A real amount never reads as nothing.
  return `${text === "0" && value.n > 0n ? `<${fixedExact({ n: 1n, scale: places }, places)}` : text} ${coin.symbol}`;
}

/**
 * An amount as a card writes it: a USDC sum as dollars (`$370`; USDC is the
 * dollar quote), any other named asset in its own coin (`100 SUI`), an
 * unnamed one as "an unlisted coin". Nothing is converted: a SUI sum does not
 * become dollars here.
 */
export function amountText(amount: Pick<HomeAmount, "atoms" | "quote_symbol" | "quote_decimals">): string {
  if (amount.quote_symbol?.toUpperCase() === "USDC" && amount.quote_decimals !== null) {
    const value = exactAtoms(amount.atoms, amount.quote_decimals);
    if (value === null) return "an unlisted coin";
    const dollars = Number(exactText(value));
    return dollars < 1 ? dollarsText(dollars) : `$${groupedExact(value, 0)}`;
  }
  return coinFigure(amount.atoms, amount.quote_symbol, amount.quote_decimals) ?? "an unlisted coin";
}

/** A compact amount in the coin it was traded in: "400K SUI", "1.3K USDC". */
export function amountShort(amount: HomeAmount): string {
  const coin = COIN(amount.quote_symbol, amount.quote_decimals);
  const value = coin && exactAtoms(amount.atoms, coin.decimals);
  return coin && value ? `${numShortExact(value)} ${coin.symbol}` : "an unlisted coin";
}

/** How loud a buy lands on its row: a quiet figure, a filled one from $100, and an icon that pops from $1,000. */
export type HomeBuyTier = "small" | "big" | "huge";
export type HomeBuyCue = Readonly<{ text: string; tier: HomeBuyTier }>;
export type HomeTradeSide = "buy" | "sell";
/** A trade as its row pops it: a buy rises in green, sized by its dollars; a sell sinks in red, always quiet. */
export type HomeTradeCue = HomeBuyCue & Readonly<{ side: HomeTradeSide }>;

/**
 * A buy the cue can draw: a read's `recent_buys` entry, or a priced trade hint,
 * which names no quote symbol or decimals (it always carries dollars).
 */
export type HomeCueBuy = Pick<HomeRecentBuy, "coin_key" | "activity_id" | "occurred_at_ms" | "quote_atoms" | "usd"> &
  Readonly<{ quote_symbol: string | null; quote_decimals: number | null }>;

/** A trade a row can pop: a read's buy, or a priced buy or sell hint. */
export type HomeCueTrade = HomeCueBuy & Readonly<{ side: HomeTradeSide; quoteType?: string; venue?: string; timestampMs?: number }>;

/**
 * A live buy as its row flashes it, short enough to read in a glance: dollars
 * when the indexer priced it (`+$0.42`, `+$13`, `+$1.2K`), else the coin it
 * was paid in (`+13.5 SUI`). Null for an amount the web cannot read.
 */
export function buyCueOf(buy: Pick<HomeCueBuy, "quote_atoms" | "quote_decimals" | "quote_symbol" | "usd">): HomeBuyCue | null {
  const usd = exactDecimal(buy.usd);
  if (usd) {
    const text = atLeastPow10(usd, 1) ? `$${numShortExact(usd)}` : bxUsdExact(usd);
    // Sized by the dollars as shown, so "+$100" always lands the same way.
    const dollars = unitsAt(usd, 0, "half-up");
    if (dollars >= 1_000n) return { text: `+${text}`, tier: "huge" };
    return { text: `+${text}`, tier: dollars >= 100n ? "big" : "small" };
  }
  const paid = exactAtoms(buy.quote_atoms, buy.quote_decimals);
  if (!paid || !buy.quote_symbol) return null;
  return { text: `+${atLeastPow10(paid, 0) ? shortQtyExact(paid) : amtExact(paid)} ${buy.quote_symbol}`, tier: "small" };
}

/** A trade's pop: a buy's cue, or a sell's figure with a minus sign and no size tier. */
export function tradeCueOf(trade: Pick<HomeCueTrade, "quote_atoms" | "quote_decimals" | "quote_symbol" | "usd" | "side">): HomeTradeCue | null {
  const cue = buyCueOf(trade);
  if (!cue) return null;
  return trade.side === "buy" ? { ...cue, side: "buy" } : { text: `\u2212${cue.text.slice(1)}`, tier: "small", side: "sell" };
}

/** Home pops a trade with a confirmed value above this many dollars. */
export const HOME_POP_MIN_USD = "1";
const MIN_POP_USD = exactDecimal(HOME_POP_MIN_USD)!;

/** Whether a trade earns a pop: above `HOME_POP_MIN_USD`, compared as an exact decimal. */
export function popsOn(trade: Pick<HomeCueTrade, "usd">): boolean {
  const usd = exactDecimal(trade.usd);
  return usd !== null && compareExact(usd, MIN_POP_USD) > 0;
}

/** Pops a row holds at once, and pops the page holds at once. */
export const HOME_POPS_PER_ROW = 3;
export const HOME_POPS_PER_PAGE = 12;

/** One pop on a row. `slot` (0 to `HOME_POPS_PER_ROW - 1`) fixes its offset for its whole life. */
export type HomePop = Readonly<{ id: string; coinKey: string; slot: number; cue: HomeTradeCue }>;

/**
 * The pops after a batch of trades lands on `showing`: the biggest trades first, each in its row's first free slot,
 * while its row and the page have room. Pops already showing keep their place; a trade with no room is skipped.
 */
export function addPops(showing: readonly HomePop[], trades: readonly HomeCueTrade[]): readonly HomePop[] {
  const pops = [...showing];
  for (const trade of [...trades].sort(biggestFirst)) {
    if (pops.length >= HOME_POPS_PER_PAGE) break;
    const cue = tradeCueOf(trade);
    const taken = new Set(pops.filter(pop => pop.coinKey === trade.coin_key).map(pop => pop.slot));
    const slot = Array.from({ length: HOME_POPS_PER_ROW }, (_, index) => index).find(free => !taken.has(free));
    if (cue && slot !== undefined) pops.push({ id: trade.activity_id, coinKey: trade.coin_key, slot, cue });
  }
  // Nothing added (page or rows full): the same array, so the list does not re-render.
  return pops.length === showing.length ? showing : pops;
}

/** The trade worth naming from one batch: the most dollars, the newest among equals; an unpriced one only when none is priced. */
export function biggestTrade<T extends HomeCueBuy>(buys: readonly T[]): T | undefined {
  return [...buys].sort(biggestFirst)[0];
}

/** Most dollars first (an unpriced buy counts as none), the newest among equals. */
function biggestFirst(a: HomeCueBuy, b: HomeCueBuy): number {
  const usd = (buy: HomeCueBuy) => exactDecimal(buy.usd) ?? { n: 0n, scale: 0 };
  return compareExact(usd(b), usd(a)) || b.occurred_at_ms - a.occurred_at_ms;
}

/** Whether a hint is a priced trade, a buy or a sell (quote atoms and dollars both kept by `hintOf`). */
function pricedTrade(hint: FreshnessHint): boolean {
  return hint.trade?.kind !== undefined && hint.trade.usd !== undefined && hint.trade.quoteAtoms !== undefined;
}

/**
 * Whether Home re-reads its list for a hint. A priced buy or sell goes to the pop only
 * (cue only, never data): its rank, volume and counts wait for the 30 s poll.
 * Every other hint (unpriced, a bad amount, not a trade) reads as before.
 */
export function homeHintReads(hint: FreshnessHint): boolean {
  return !pricedTrade(hint);
}

const MIN_CUE_USD = exactDecimal(HOME_RECENT_BUY_MIN_USD)!;

/**
 * The buy or sell a priced hint stands for, keyed like Home's rows (`presale_id ?? coin_type`),
 * when it clears the server's `recent_buys` floor as an exact decimal: atoms above
 * zero and at least `HOME_RECENT_BUY_MIN_USD`. Null otherwise.
 */
export function hintTrade(hint: FreshnessHint): HomeCueTrade | null {
  const trade = hint.trade;
  if (!trade?.kind || !pricedTrade(hint)) return null;
  const coinKey = trade.presaleId ?? trade.coinType;
  const usd = exactDecimal(trade.usd);
  if (!coinKey || !usd || !/[1-9]/.test(trade.quoteAtoms ?? "") || compareExact(usd, MIN_CUE_USD) < 0) return null;
  return {
    coin_key: coinKey, activity_id: trade.cursor, occurred_at_ms: hint.atMs, quote_atoms: trade.quoteAtoms!, usd: trade.usd!,
    quote_symbol: null, quote_decimals: null, ...(trade.quoteType ? { quoteType: trade.quoteType } : {}),
    ...(trade.venue ? { venue: trade.venue } : {}), ...(trade.timestampMs ? { timestampMs: trade.timestampMs } : {}),
    side: trade.kind === "trade_buy" ? "buy" : "sell",
  };
}

/**
 * The indexer's dollar value of an amount: `$370`. When some rows were unpriced it is the priced
 * part, rounded down so it never claims more than was priced; null when none was priced. Never a
 * figure for a sum that was not priced.
 */
export function usdText(amount: HomeAmount): string | null {
  if (amount.usd === null) return null;
  const value = servedUsd(amount.usd, amount.atoms);
  return amount.usd_complete ? dollarsText(value) : atLeast(value, dollarsText(flooredDollars(value)));
}

/**
 * The priced part `value` of a partial sum, written as `floored` (rounded down, so it never claims more than was
 * priced); null under a cent, zero included, which says nothing. Traders read a `+` suffix as noise, so none is shown.
 */
function atLeast(value: number, floored: string): string | null {
  return value < 0.01 ? null : floored;
}

/** The amounts of a side, every asset named, joined: `100 SUI`, or `100 SUI + $20`. */
export function sideAmounts(side: HomeSide): string {
  return side.amounts.map(amountText).join(" + ");
}

/** A count of events as the thread names them: `3 trades`, `1 commitment`. */
export function eventsWord(count: number, kind: "trade" | "commitment" | "claim" | "event"): string {
  return `${count.toLocaleString("en-US")} ${kind}${count === 1 ? "" : "s"}`;
}

/** Tokens of the sale's coin from atoms: `24,000 ORBIT`; null without a figure. */
export function tokensText(atoms: string | null, coin: CoinWords): string | null {
  if (atoms === null) return null;
  const value = exactAtoms(atoms, coin.decimals);
  return value === null ? null : `${groupedExact(value, 0)} ${coin.symbol}`;
}

/**
 * One direction of a participant in words, with its count when it is more
 * than one trade:
 *
 *     Bought 100 SUI of ORBIT across 3 trades
 *     Sold ORBIT for 40 SUI
 *     Backed with $150 across 2 commitments
 *     Claimed 500 ORBIT
 */
export function sideLine(kind: HomeKind, side: HomeSide, coin: CoinWords): string {
  const amounts = sideAmounts(side);
  switch (kind) {
    case "trade_buy":
      return `Bought ${amounts}${side.count > 1 ? ` · ${eventsWord(side.count, "trade")}` : ""}`;
    case "trade_sell":
      return `Sold for ${amounts}${side.count > 1 ? ` · ${eventsWord(side.count, "trade")}` : ""}`;
    case "presale_commit":
      return `Backed with ${amounts}${side.count > 1 ? ` · ${eventsWord(side.count, "commitment")}` : ""}`;
    case "presale_claim": {
      const tokens = tokensText(side.tokens, coin);
      // A zero refund (the sale filled exactly) is nothing to say.
      const refund = side.amounts.some((amount) => /[1-9]/.test(amount.atoms)) ? ` and ${amounts} back` : "";
      return `Claimed ${tokens ?? "tokens"}${refund}${side.count > 1 ? ` · ${eventsWord(side.count, "claim")}` : ""}`;
    }
  }
}

/** The directions a participant has, in the order a row lists them: its latest first, then the rest. */
export function participantSides(participant: HomeParticipant): readonly (readonly [HomeKind, HomeSide])[] {
  const sides: (readonly [HomeKind, HomeSide])[] = [];
  if (participant.buys) sides.push(["trade_buy", participant.buys]);
  if (participant.sells) sides.push(["trade_sell", participant.sells]);
  if (participant.commits) sides.push(["presale_commit", participant.commits]);
  if (participant.claims) sides.push(["presale_claim", participant.claims]);
  return sides.sort((a, b) => (a[0] === participant.latest_kind ? -1 : b[0] === participant.latest_kind ? 1 : b[1].latest_ms - a[1].latest_ms));
}

/** The same lines, each with its direction, for a row that draws a glyph by each. */
export function participantSideLines(participant: HomeParticipant, coin: CoinWords): readonly (readonly [HomeKind, string])[] {
  return participantSides(participant).map(([kind, side]) => [kind, sideLine(kind, side, coin)] as const);
}

/** The row's counts by direction, in the gate's order; only the directions that happened. */
export function directionCounts(activity: Pick<HomeActivity, "buyers" | "sellers" | "backers" | "claimers">): readonly (readonly [HomeKind, number])[] {
  const counts: (readonly [HomeKind, number])[] = [];
  if (activity.buyers > 0) counts.push(["trade_buy", activity.buyers]);
  if (activity.sellers > 0) counts.push(["trade_sell", activity.sellers]);
  if (activity.backers > 0) counts.push(["presale_commit", activity.backers]);
  if (activity.claimers > 0) counts.push(["presale_claim", activity.claimers]);
  return counts;
}

/**
 * A tape line after the name, around the coin's symbol (the component links
 * it): `sold $25 of ORBIT`, `bought 100 SUI of NOVA`, `backed HALO with
 * $150`, `claimed ORBIT`: what happened, in the asset it happened in.
 */
export function tapeParts(event: Pick<HomeTapeEvent, "kind" | "quote">): Readonly<{ before: string; after: string }> {
  const amount = event.quote ? amountText(event.quote) : null;
  switch (event.kind) {
    case "trade_buy":
      return { before: amount ? `bought ${amount} of` : "bought", after: "" };
    case "trade_sell":
      return { before: amount ? `sold ${amount} of` : "sold", after: "" };
    case "presale_commit":
      return { before: "backed", after: amount ? `with ${amount}` : "" };
    case "presale_claim":
      return { before: "claimed", after: "" };
  }
}

/** Compact dollars that never round a positive amount to `$0`: `$1.2K`, `$435`, `$0.05`; under a cent, `$0.01` or `<$0.01`. */
function dollars(value: number): string {
  if (value <= 0 || value >= 1) return short(value);
  return value < 0.01 ? dollarsText(value) : readableUsd(numberDecimal(value));
}

/** A dollar or more, rounded down to the step `dollars` prints: `$1.1K` for 1,199.99. */
function flooredCompact(value: number): string {
  const exact = exactNumber(value);
  return exact === null ? dollars(value) : `$${shortFloorExact(exact)}`;
}

/**
 * The window's volume in dollars: everything bought and sold (a presale's
 * commitments), `$1.2K`, the priced trades' sum where the indexer left a row unpriced;
 * null without a dollar figure at all.
 */
export function volumeText(activity: Pick<HomeActivity, "bought" | "sold" | "committed">): string | null {
  const amount = activityVolume(activity);
  return amount ? usdVolumeText(amount) : activity.bought.length + activity.sold.length + activity.committed.length === 0 ? "$0" : null;
}

function activityVolume(activity: Pick<HomeActivity, "bought" | "sold" | "committed">) {
  const amounts = [...activity.bought, ...activity.sold, ...activity.committed];
  const priced = amounts.filter((amount) => amount.usd !== null);
  if (priced.length === 0) return null;
  const sum = priced.reduce((added, amount) => added + servedUsd(amount.usd!, amount.atoms), 0);
  // The served amounts are cents: drop the float sum's noise, so rounding down never loses a step.
  const total = Number(sum.toFixed(8)) || sum;
  return { usd: numberDecimal(total), usd_complete: amounts.every((amount) => amount.usd !== null && amount.usd_complete) };
}

/** A USD amount for a tight figure, as volumes read: `$1.2K`, `$821`, `$0.42`. */
export function compactUsdText(usd: string): string {
  return dollars(Number(usd));
}

/**
 * The spoken and hover label of a volume. A partial sum shows a clean figure, so its label says it is the priced
 * subtotal and that some trades are left out: unpriced swaps, or coverage short of the window (design system,
 * "Missing optional metrics").
 */
export function volumeLabel(window: HomeTrendingWindow, text: string | null, scope?: HomeActivity["scope"], partial = false): string {
  if (text === null) return `${window} volume unavailable`;
  // Short enough to speak in six words: "24h volume: $1.2K (priced tracked trades)".
  const coverage = scope === "followed" ? "followed trades" : scope ? "tracked trades" : null;
  const detail = partial ? (coverage ? `priced ${coverage}` : "priced subtotal") : coverage;
  return `${window} volume: ${text}${detail ? ` (${detail})` : ""}`;
}

/** Whether a window's volume is the priced part of a larger sum. */
export function volumeIsPartial(activity: Pick<HomeActivity, "bought" | "sold" | "committed">): boolean {
  return activityVolume(activity)?.usd_complete === false;
}

/** The one 24h volume (`dex_volume`, or a `coin_stats` frame's `volume_24h`) as a tight figure: `$1.2K`, `<$1`, the priced part rounded down on a partial sum. */
export function usdVolumeText(volume: Readonly<{ usd: string; usd_complete: boolean }>): string | null {
  const value = Number(volume.usd);
  // Under a dollar a volume reads `<$1`: a figure said at a glance, never cents to count (trader-arcade ANS-7).
  // A partial sum under a dollar says nothing, since its unpriced trades may take it past one.
  if (value > 0 && value < 1) return volume.usd_complete ? "<$1" : null;
  if (volume.usd_complete) return compactUsdText(volume.usd);
  return value < 1 ? null : flooredCompact(value);
}

export type MarketVolume = Readonly<{
  window: HomeTrendingWindow;
  usd: string | null;
  text: string | null;
  label: string;
  /** A priced subtotal: the figure leaves some trades out, and `label` says so. */
  partial?: boolean;
  /** Only the trades of the people the viewer follows, not the coin's own volume. */
  followed?: true;
}>;

export function volumeFigure(window: HomeTrendingWindow, amount: Readonly<{ usd: string | null; usd_complete: boolean }> | null, scope?: HomeActivity["scope"]): MarketVolume {
  const text = amount?.usd == null ? null : usdVolumeText({ usd: amount.usd, usd_complete: amount.usd_complete });
  const partial = text !== null && amount?.usd_complete === false;
  // A partial sum under a dollar shows no figure, since its unpriced trades may take it past one: its cell says why.
  // A priced part ("0" included) proves the window traded. A null `usd` does not: the contract reads it as unknown
  // (a curve's activity row with no trades has the same shape as a DEX window whose every swap is unpriced).
  const pricing = text === null && amount?.usd_complete === false && amount.usd !== null && Number(amount.usd) >= 0;
  const label = pricing ? `${window} volume: trades still being priced` : volumeLabel(window, text, scope, partial);
  return { window, usd: text === null ? null : amount?.usd ?? null, text, label, partial, ...(scope === "followed" && { followed: true }) };
}

export { SPOKEN_WINDOW };

/**
 * A window the stream counted no trade in (its exact roll emptied it): a known zero, so no figure and no
 * "being priced"; the cell stays empty and says why (design system, "Missing optional metrics": no `$0`, no dash).
 */
export function noTradesVolume(window: HomeTrendingWindow): MarketVolume {
  return { window, usd: "0", text: null, label: `No trades in the last ${SPOKEN_WINDOW[window]}` };
}

export function rankVolume(row: HomeRankSnapshot["rows"][number], window: HomeTrendingWindow): MarketVolume {
  const scope = row.volume_source === "activity" ? "pool" : undefined;
  if (row.volume_below_cent && row.volume_complete && row.volume_usd !== null) {
    const text = "<$1";
    return { window, usd: row.volume_usd, text, label: volumeLabel(window, text, scope) };
  }
  return volumeFigure(window, { usd: row.volume_usd, usd_complete: row.volume_complete }, scope);
}

/**
 * Use the coin's one volume when present (curve trades plus DEX swaps); every page shows it this way.
 * Label the narrower fallback from tracked trades.
 */
export function marketVolume(coin: Readonly<{
  activity: Omit<Pick<HomeActivity, "bought" | "sold" | "committed" | "scope" | "window">, "window"> & Readonly<{ window: HomeTrendingWindow }>;
  dex_volume?: Readonly<{ usd: string | null; usd_complete: boolean }> | null;
}>): MarketVolume {
  const { activity, dex_volume: volume } = coin;
  if (volume) return volumeFigure(activity.window, volume);
  return volumeFigure(activity.window, activityVolume(activity), activity.scope);
}

type DayMarket = Parameters<typeof marketVolume>[0] & Pick<HomeCoin, "venue" | "curve"> & Readonly<{ activity: Pick<HomeActivity, "events" | "from_ms"> }>;

/**
 * A coin page's 24h volume by Home's rule: a newer `coin_stats` frame's `volume_24h` once the stream sends one,
 * else Home's read of the coin (`marketVolume`), else `$0` when nobody traded (`isQuietCurve`). Null when the volume is unknown.
 */
export function dayVolume(
  coin: DayMarket | null,
  live: Readonly<{ volumeUsd: string | null; volumeComplete: boolean; tradedSinceMs: number }> | null,
): MarketVolume | null {
  const streamed = live?.volumeUsd != null ? volumeFigure("24h", { usd: live.volumeUsd, usd_complete: live.volumeComplete }) : null;
  if (!streamed && coin && isQuietCurve(coin, live?.tradedSinceMs ?? 0)) return { ...noTradesVolume("24h"), text: "$0" };
  const volume = streamed ?? (coin && marketVolume(coin));
  return volume?.text == null ? null : volume;
}

/**
 * The read proves nobody traded in the window. Only a coin still on its Blast curve: its tracked trades are all its
 * trades. A coin on a DEX has its own covered sum (`dex_volume`), and without one an empty tape proves nothing.
 */
function isQuietCurve({ venue, curve, dex_volume, activity }: DayMarket, tradedSinceMs: number): boolean {
  return venue === "blast_curve" && curve?.lifecycle !== "migrated" && !dex_volume
    && activity.scope === "pool" && activity.window === "24h" && tradedSinceMs < activity.from_ms
    // Trades under a cent are volume but no `events`.
    && activity.events === 0 && activity.bought.length + activity.sold.length === 0;
}

/** A portfolio's value for a tight row: `$1.2K`, `<$0.01` for a `0.00` with `atoms` behind it; null when it is not shown. */
export function portfolioText(value: string | null, atoms: string | null | undefined): string | null {
  return value === null ? null : dollars(servedUsd(value, atoms));
}

/** A trader's total has no units of its own: a priced holding behind it makes a `0.00` total a real amount. */
export function heldBehind(holdings: readonly Readonly<{ balance: string; value_usd: string | null }>[] | undefined): "1" | "0" {
  return holdings?.some((holding) => holding.value_usd !== null && holding.balance !== "0") ? "1" : "0";
}

/**
 * A PnL with its tone; null when unknown. `compact` for a tight row (`+$120`,
 * `−$45`, `+$1.2K`); `full` where the board writes the whole figure, as Home's
 * Top traders do (`+$184,220`, `−$12.40`). Below half a cent it is `$0`.
 */
export function pnlText(pnl: string | null, form: "compact" | "full" = "compact"): Readonly<{ text: string; tone: "up" | "down" | "flat" }> | null {
  if (pnl === null) return null;
  const value = Number(pnl);
  if (Math.abs(value) < 0.005) return { text: "$0", tone: "flat" };
  const text = form === "full" ? bxSigned(value) : `${value > 0 ? "+" : "−"}${dollars(Math.abs(value))}`;
  return { text, tone: value > 0 ? "up" : "down" };
}

/** A share of the supply in basis points as the row writes it: `41%`, `0.5%`, `<0.1%`; null without one. */
export function shareText(bps: number | null): string | null {
  if (bps === null) return null;
  if (bps === 0) return "0%";
  if (bps < 10) return "<0.1%";
  if (bps < 100) return `${(bps / 100).toFixed(1)}%`;
  return `${Math.round(bps / 100)}%`;
}

/** The person's name as a row shows it: the display name, else the callsign; a wallet by its short address. */
export function actorName(actor: FeedItemActor): string {
  return actor.type === "account" ? personName(actor) : actor.short;
}

/** The first name: `Maya` for Maya Park; the callsign without a display name; a wallet's short address. */
export function firstName(actor: FeedItemActor): string {
  const name = actorName(actor);
  return actor.type === "account" ? (name.split(/\s+/)[0] || name) : name;
}

/** `24 followers on Blast`; nothing under 5 (a count that small says nothing useful) or when unknown. */
export function followersText(count: number | null): string | null {
  if (count === null || count < 5) return null;
  return `${count.toLocaleString("en-US")} followers on Blast`;
}

export function windowWord(window: HomeTrendingWindow): string {
  if (window === "1h") return "the last hour";
  if (window === "24h") return "the last 24h";
  return `the last ${SPOKEN_WINDOW[window]}`;
}

function people(count: number, word: string): string {
  return `${count.toLocaleString("en-US")} ${word}`;
}

/** Up to two first names and a count of the rest: `Maya, Leo and 2 more`. */
export function namesOf(participants: readonly HomeParticipant[], total: number): string {
  const names = participants.slice(0, 2).map((row) => firstName(row.actor));
  const rest = total - names.length;
  if (names.length === 0) return people(total, total === 1 ? "person" : "people");
  if (rest <= 0) return names.length === 1 ? names[0]! : `${names[0]} and ${names[1]}`;
  return `${names.join(", ")} and ${rest.toLocaleString("en-US")} more`;
}

/**
 * The pool summary in parts, for a card that draws each count's glyph:
 * the counts with their directions (`["trade_buy", "5 bought"]`), then
 * the tail (` in the last 24h · 6 participants`, or the whole line when
 * nothing happened).
 */
export function poolSummaryParts(activity: HomeActivity): Readonly<{ counts: readonly (readonly [HomeKind, string])[]; tail: string }> {
  const window = windowWord(activity.window);
  const n = (value: number) => value.toLocaleString("en-US");
  const counts: (readonly [HomeKind, string])[] = [];
  if (activity.buyers > 0) counts.push(["trade_buy", `${n(activity.buyers)} bought`]);
  if (activity.sellers > 0) counts.push(["trade_sell", `${n(activity.sellers)} sold`]);
  if (activity.backers > 0) counts.push(["presale_commit", `${n(activity.backers)} backed`]);
  if (activity.claimers > 0) counts.push(["presale_claim", `${n(activity.claimers)} claimed`]);
  if (counts.length === 0) return { counts, tail: `No activity in its pool in ${window}` };
  const who = people(activity.participants, activity.participants === 1 ? "participant" : "participants");
  return { counts, tail: ` in ${window} · ${who}` };
}

/**
 * A presale's raise as the card writes it, in the sale's own coin: a USDC
 * sale in dollars (`$184K of $250K`, rounded down while it fills, as every
 * raise figure on Blast), any other quote in that coin (`399K SUI of 400K
 * SUI`). Null when a figure cannot be formed.
 */
export function raiseFigures(coin: Pick<HomeCoin, "quote" | "sale">): Readonly<{ raised: string | null; target: string | null }> {
  if (coin.sale === null) return { raised: null, target: null };
  const quote = { symbol: coin.quote.symbol, decimals: coin.quote.decimals };
  const tiny = tinyTargetFigures(quote, coin.sale.raised, coin.sale.raise_target);
  if (quote.symbol.toUpperCase() === "USDC") {
    const raised = exactAtoms(coin.sale.raised, quote.decimals);
    const target = exactAtoms(coin.sale.raise_target, quote.decimals);
    // Exact: rounding the atoms to cents first would lose an amount under half a cent, or round a raise onto its target.
    const dollars = (value: ReturnType<typeof exactAtoms>) => (value === null ? null : Number(exactText(value)));
    const raisedUsd = dollars(raised);
    const targetUsd = dollars(target);
    const compactRaised = raisedUsd === null || targetUsd === null ? null : raisedShort(raisedUsd, targetUsd);
    const compactTarget = targetUsd === null ? null : shortDollars(targetUsd);
    return {
      raised: tiny?.raised != null ? `$${tiny.raised}` : compactRaised,
      target: tiny ? `$${tiny.target}` : compactTarget,
    };
  }
  return {
    raised: tiny?.raised != null ? `${tiny.raised} ${quote.symbol}` : qsRaised(quote, { usd: null, atoms: coin.sale.raised }, { usd: null, atoms: coin.sale.raise_target }),
    target: tiny ? `${tiny.target} ${quote.symbol}` : qs(quote, { usd: null, atoms: coin.sale.raise_target }),
  };
}

/** The market facts, each with an explicit period and an honest absence (nothing, never 0). */
export type MarketFacts = Readonly<{
  price: string | null;
  /** `+12.5%` over 24 hours; null without a price a day ago. */
  change: Readonly<{ text: string; up: boolean }> | null;
  holders: string | null;
  fdv: string | null;
  age: string | null;
}>;

export function marketFacts(coin: HomeCoin, nowMs: number): MarketFacts {
  const price = coin.price_usd === null ? null : readableUsdPrice(coin.price_usd);
  const change = coin.change_24h_bps === null ? null : { text: signPct(coin.change_24h_bps / 100), up: coin.change_24h_bps >= 0 };
  return {
    price,
    change,
    holders: coin.holders === null ? null : coin.holders.toLocaleString("en-US"),
    fdv: coin.fdv_usd === null ? null : readableUsd(coin.fdv_usd),
    age: coin.launched_ms === null ? null : ageText(coin.launched_ms, nowMs),
  };
}

/** `Launched 2h ago`, `Launched 3d ago`. */
export function ageText(launchedMs: number, nowMs: number): string {
  const text = ago(launchedMs, nowMs);
  return text === "now" ? "Launched just now" : `Launched ${text} ago`;
}

/** The event line of the thread: what was spent or received, and the coin the other way. */
export function eventLine(event: HomeEvent, coin: CoinWords): string {
  const quote = event.quote === null ? null : amountText(event.quote);
  const tokens = tokensText(event.tokens, coin);
  switch (event.kind) {
    case "trade_buy":
      return tradeLine("Spent", quote, tokens, coin, "Bought");
    case "trade_sell":
      return tokens && quote ? `${tokens} → ${quote}` : quote ? `Sold for ${quote}` : `Sold ${tokens ?? coin.symbol}`;
    case "presale_commit":
      return quote ? `Committed ${quote}` : "Committed";
    case "presale_claim":
      return claimLine(event, tokens);
  }
}

function tradeLine(verb: string, quote: string | null, tokens: string | null, coin: CoinWords, bare: string): string {
  if (quote && tokens) return `${quote} → ${tokens}`;
  if (quote) return `${verb} ${quote}`;
  return `${bare} ${tokens ?? coin.symbol}`;
}

function claimLine(event: HomeEvent, tokens: string | null): string {
  const refund = event.refund === null || event.quote === null || !/[1-9]/.test(event.refund) ? null : amountText({ ...event.quote, atoms: event.refund });
  if (tokens) return `Claimed ${tokens}${refund ? ` and ${refund} back` : ""}`;
  return refund ? `Refunded ${refund}` : "Claimed";
}

/**
 * An event as one sentence, the verb first and both legs after it:
 * `Bought $250 → 5,000 ORBIT`, `Sold 800 ORBIT → $40`, `Backed with $5`,
 * `Claimed 500 ORBIT`. The thread's one line for a single event, and each
 * row of a disclosure, so a direction is never said twice.
 */
export function eventSentence(event: HomeEvent, coin: CoinWords): string {
  const line = eventLine(event, coin);
  switch (event.kind) {
    case "trade_buy":
      return /^[A-Z]/.test(line) ? line : `Bought ${line}`;
    case "trade_sell":
      return /^[A-Z]/.test(line) ? line : `Sold ${line}`;
    case "presale_commit":
      return line.replace(/^Committed/, "Backed with");
    case "presale_claim":
      return line;
  }
}

/** The event's USD, said as the indexer priced it, with its own time. */
export function eventUsd(event: HomeEvent): string | null {
  return event.quote === null ? null : usdText(event.quote);
}

/** A participant's accessible name: `Maya, you follow, 24 followers on Blast`. */
export function participantLabel(participant: HomeParticipant): string {
  const parts = [actorName(participant.actor)];
  if (participant.actor.type === "address") parts.push("a wallet");
  if (participant.relation === "followed") parts.push("you follow");
  const followers = followersText(participant.followers);
  if (followers) parts.push(followers);
  return parts.join(", ");
}

export { shortAddress, qm };

/** Flatten the newest indexed events, rather than presenting per-person aggregates as transactions. */
export function recentEvents(rows: readonly HomeParticipant[]) {
  return rows.flatMap((participant) => (participant.events ?? []).map((event) => ({ participant, event })))
    .sort((a, b) => b.event.occurred_at_ms - a.event.occurred_at_ms || a.event.activity_id.localeCompare(b.event.activity_id))
    .slice(0, 5);
}

/** A coin's own page: a sale's presale page, a curve coin's launch page; null for a coin with neither. */
export function homeCoinHref(coin: Pick<HomeCoin, "presale_id" | "launch_id" | "coin_type">): string | null {
  if (coin.presale_id !== null) return presaleHref(coin.presale_id);
  return coin.launch_id === null ? null : coinPagePath(coin.coin_type);
}

/** The existing presale identity or a standalone coin’s canonical type. */
export function homeCoinKey(coin: Pick<HomeCoin, "presale_id" | "coin_type">): string {
  return coin.presale_id ?? coin.coin_type;
}

/**
 * The row's Status cell (plan decision 7), one short line: where the coin is
 * in its life. A filling curve or an open sale also gives its fill (0–100)
 * for the row's one bar; a coin on a DEX with no Blast history names its venue.
 * `label` is what a screen reader hears when the line leaves out the bar's figure.
 */
export type HomeStatus = Readonly<{ text: string; fill?: number; venue?: string; label?: string }>;

export function homeStatus(coin: HomeCoin, nowMs: number): HomeStatus {
  if (coin.curve) return curveStatus(coin, coin.curve, nowMs);
  if (coin.sale && coin.lifecycle !== "migrated") return saleStatus(coin, coin.sale, nowMs);
  // The age already sits beside the ticker, so a listed coin's status is the word alone.
  if (coin.lifecycle === "migrated" && (coin.presale_id !== null || coin.launch_id !== null)) return { text: "Listed" };
  return coin.venue ? { text: "", venue: coin.venue } : { text: "—" };
}

function since(word: string, ms: number | null | undefined, nowMs: number): string {
  if (ms == null) return word;
  const text = ago(ms, nowMs);
  return text === "now" ? `${word} just now` : `${word} ${text} ago`;
}

function curveStatus(coin: HomeCoin, curve: NonNullable<HomeCoin["curve"]>, nowMs: number): HomeStatus {
  if (curve.lifecycle === "migrated") return { text: since("Graduated", coin.graduated_ms, nowMs) };
  if (curve.lifecycle === "opening_round") return { text: "Opening round" };
  if (curve.progress_bps === null) return { text: "Bonding curve" };
  if (curve.lifecycle === "migration_ready" || curve.progress_bps >= 10_000) return { text: "Graduating", fill: 100 };
  // Whole percent, rounded down, so a curve never reads 100% before it is full.
  const fill = Math.floor(curve.progress_bps / 100);
  if (curve.quote_remaining === null) return { text: `${fill}%`, fill };
  return { text: `${fill}% · ${compactQuoteAmount(curve.quote_remaining, coin.quote.decimals)} ${coin.quote.symbol} to go`, fill };
}

/** A sale's time, coarse enough for a row (`3h`, `1h 11m`, `39m`, `<1m`): a row never ticks by the second. */
function coarseUntil(ms: number, nowMs: number): string {
  return ms - nowMs < 60_000 ? "<1m" : timeUntil(ms, nowMs).replace(/ (\d+s|0[mh])$/, "");
}

/**
 * A sale's line. Upcoming: when it opens and how many saved it ("Opens in 3h ·
 * 12 saved"; the count only comes with Trending's presales and only when
 * someone saved it). Live: when it ends, the bar giving the fill. Then
 * Ended (time is up, not settled yet), Funded or Cancelled.
 */
function saleStatus(coin: HomeCoin, sale: NonNullable<HomeCoin["sale"]>, nowMs: number): HomeStatus {
  const fill = Math.min(100, fillPercent(Number(sale.raised), Number(sale.raise_target)));
  const lifecycle = saleLifecycleAt(coin.lifecycle, sale.start_ms, nowMs);
  if (lifecycle === "pending") {
    const saved = sale.savers ? ` · ${sale.savers.toLocaleString("en-US")} saved` : "";
    return { text: `${sale.start_ms > nowMs ? `Opens in ${coarseUntil(sale.start_ms, nowMs)}` : "Upcoming"}${saved}` };
  }
  if (lifecycle === "open") {
    if (sale.end_ms <= nowMs) return { text: "Ended", fill };
    const text = `Live · ends in ${coarseUntil(sale.end_ms, nowMs)}`;
    return { text, fill, label: `${text} · ${fill}% filled` };
  }
  if (lifecycle === "funded") return { text: "Funded", fill: 100 };
  if (lifecycle === "cancelled") return { text: "Cancelled" };
  return { text: lifecycle.charAt(0).toUpperCase() + lifecycle.slice(1) };
}

/** The quote coins that ship a logo, so a row draws the mark in place of the symbol. */
export function quoteHasMark(symbol: string): boolean {
  const key = symbol.toLowerCase();
  return key === "usdc" || key === "sui";
}

/**
 * What a sale's row shows where a listed coin shows its market cap, move and holders. A sale has no price, cap or
 * holders until it lists (`isUnsettled` on the server), so: `raise` (open, time up or funded) shows the raise and its
 * backers, kept until the coin lists; `quiet` (upcoming or cancelled) shows empty cells; null is a coin with a market,
 * or a sale whose figures the read does not carry.
 */
export type HomeSaleCells =
  | Readonly<{ kind: "raise"; raisedAtoms: string; raised: string | null; target: string | null; backers: number }>
  | Readonly<{ kind: "quiet" }>;

export function homeSaleCells(coin: HomeCoin, nowMs: number): HomeSaleCells | null {
  const { sale } = coin;
  if (coin.presale_id === null || coin.lifecycle === "migrated" || coin.curve) return null;
  const lifecycle = saleLifecycleAt(coin.lifecycle, sale?.start_ms, nowMs);
  if (lifecycle === "pending" || lifecycle === "cancelled") return { kind: "quiet" };
  if (!sale) return null;
  const { decimals } = coin.quote;
  return { kind: "raise", raisedAtoms: sale.raised, raised: saleAmountText(sale.raised, decimals), target: saleAmountText(sale.raise_target, decimals), backers: sale.participants };
}

/**
 * A raise in its own coin, rounded down so it never reads as a figure it has not reached: the quote amount as rows
 * write it below 1,000 (`compactQuoteAmount`: `2.5`, `0.05`), the short figure from 1,000 (`1.2K`, `19.9K`, `399K`),
 * which keeps the column narrow. Null for nothing (no raise yet, or no target).
 */
function saleAmountText(atoms: string, decimals: number): string | null {
  const exact = exactAtoms(atoms, decimals);
  if (exact === null || exact.n === 0n) return null;
  return atLeastPow10(exact, 3) ? shortFloorExact(exact) : compactQuoteAmount(atoms, decimals, undefined, "floor");
}

/** How a Home row's Buy trades: on the curve, in the swap, or by joining the open sale; null draws no Buy. */
export type HomeBuyRoute = "curve" | "swap" | "join";

/**
 * The route a row's Buy opens. A curve coin buys on its live curve, a listed coin the
 * swap can trade buys in the swap (the server's `tradable`), and an open sale is joined
 * before it ends. Anything else (an opening round, a curve ready to migrate, an upcoming,
 * ended, funded or cancelled sale) has nothing to buy right now, so it shows no Buy.
 */
export function homeBuyRoute(coin: HomeCoin, nowMs: number): HomeBuyRoute | null {
  if (coin.curve?.lifecycle === "live" && coin.launch_id !== null) return "curve";
  if (coin.lifecycle === "migrated") return coin.tradable ? "swap" : null;
  const sale = coin.sale;
  if (!sale || coin.presale_id === null) return null;
  return saleLifecycleAt(coin.lifecycle, sale.start_ms, nowMs) === "open" && sale.end_ms > nowMs ? "join" : null;
}

/**
 * The row's coin as the trade sheet names it. A curve buy carries its launch, so the sheet
 * mounts the coin page's curve rail; an open sale carries its quote, so the sheet joins it.
 */
export function tradeCoinOf(coin: HomeCoin, route: HomeBuyRoute): SocialTradeCoin {
  const base = { coin_type: coin.coin_type, symbol: coin.symbol, name: coin.name, decimals: coin.decimals, icon_url: coin.icon_url, usd_price: coin.price_usd, presale_id: coin.presale_id };
  if (route === "curve" && coin.launch_id !== null) return { ...base, launch_id: coin.launch_id };
  if (route === "join") return { ...base, in_presale: true, quote_symbol: coin.quote.symbol, quote_type: coin.quote.type };
  return base;
}

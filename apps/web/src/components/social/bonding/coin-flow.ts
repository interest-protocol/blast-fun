import { useLayoutEffect, useRef } from "react";

import { FLOW_WINDOWS, type CoinFlowModel, type FlowDollars, type FlowReading, type FlowWindow } from "#web/components/blast-ui/blocks/coin/flow-windows.ts";
import { rememberShellPref, setShellPref } from "#web/components/blast-ui/use-shell-prefs.ts";
import { JOIN_HOLD_MS, type LiveCoinStats, type LiveWindow } from "#web/components/launchpad/coin/live-coin.ts";
import { sectionData } from "#web/components/launchpad/coin/coin-view.ts";
import { useServingClock } from "#web/components/social/prices/day-open.ts";
import { numberDecimal, readableUsd } from "#web/lib/market-format.ts";
import { servedUsd } from "@blast/core/lib/format.ts";
import type { CoinPage } from "@blast/core/modules/launchpad-coin/contracts.ts";
import type { HomeCoin } from "@blast/core/web/contracts/home.ts";

/**
 * One rule for every figure of the block: a window shows one answer of the server as it is. Its counts, dollars and bar
 * are all of that answer (its move is the page's own, `CoinFlow`), a figure the answer lacks is a dash, and nothing is worked out or added here. The line
 * always says the time the answer was counted to, for its figures and for the dashes once it has outlived the window: a
 * launch's windows are not sent again once its last day is empty, and an older server sends them with a trade alone, so
 * the page cannot tell quiet from cut off.
 */

const MINUTE = 60_000;
/** An answer stands, with its time, for as long as its window is long: after that it has no trade in common with now. */
const WINDOW_MS: Readonly<Record<FlowWindow, number>> = { "5m": 5 * MINUTE, "1h": 60 * MINUTE, "6h": 360 * MINUTE, "24h": 1_440 * MINUTE };

/** The windows that only a message has. */
const SHORTER = ["5m", "1h", "6h"] as const;
const READING: FlowReading = { move: undefined, trades: undefined };
const NOT_KNOWN: FlowReading = { move: null, trades: null };

const clockTime = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" }).format;
const calendarDay = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" }).format;
/** When an answer was counted, on the viewer's clock: "12:04", and "30 Dec" once that is not today. */
const countedAt = (ms: number, now: number) => calendarDay(ms) === calendarDay(now) ? clockTime(ms) : calendarDay(ms);

/** Dollars bought less dollars sold, with a true minus sign: "Net +$4.1K". Less than half a cent is what adding up leaves, not a lean. */
function netText(bought: number, sold: number): string {
  const net = Math.abs(bought - sold) < 0.005 ? 0 : bought - sold;
  const size = readableUsd(numberDecimal(Math.abs(net)));
  return net === 0 ? `Net ${size}` : `Net ${net > 0 ? "+" : "\u2212"}${size}`;
}

/** One side's dollars. The server leaves out a side with a trade nobody priced, and trades recorded with $0 have no price either. */
function sideDollars(trades: number | null, usd: string | null): number | null {
  const dollars = usd === null ? null : Number(usd);
  return dollars !== null && trades! > 0 === dollars > 0 ? dollars : null;
}

/** Each side's dollars where it has them, and their net where both do. */
function dollarsOf({ buys, sells, boughtUsd, soldUsd, buyers, sellers, ownRates, unpriced }: LiveCoinStats["windows"][FlowWindow], onCurve: boolean, quote: string): FlowDollars | null {
  const [bought, sold] = [sideDollars(buys, boughtUsd), sideDollars(sells, soldUsd)];
  if (bought === null && sold === null) return null;
  // A trade without a price takes its side's dollars away: with both there, nobody can say which of them is short.
  if (bought !== null && sold !== null && unpriced) return null;
  const text = (dollars: number | null) => dollars === null ? null : readableUsd(numberDecimal(dollars));
  return {
    boughtText: text(bought), soldText: text(sold), net: bought === null || sold === null ? null : { bought, sold, text: netText(bought, sold) },
    // They are the curve's own wallets, so after graduation they are not the coin's.
    buyers: onCurve ? buyers : null, sellers: onCurve ? sellers : null, pricedIn: ownRates ? null : quote,
  };
}

type Counted = Pick<LiveCoinStats, "windows" | "asOfMs">;

/** One side of Home's day: its priced dollars, null without any, and whether every trade of the side is in them. */
function pricedSide(amounts: HomeCoin["activity"]["bought"]) {
  const usd = amounts.reduce((sum, amount) => sum + (amount.usd === null ? 0 : servedUsd(amount.usd, amount.atoms)), 0);
  const whole = amounts.every((amount) => amount.usd !== null && amount.usd_complete);
  return { usd, whole, text: whole || usd > 0 ? readableUsd(numberDecimal(usd)) : null };
}

/**
 * Home's own day of a coin: the dollars on each side, of the trades that have a price. It is what Blast knows
 * until the stream has a whole day, so nobody waits for a trade to see it. Without a price on every trade it has no net:
 * the trades left out could turn its sign. Neither has one so small that rounding could: Home rounds each coin paid with to
 * a cent, up to half a cent off. Null without a dollar on either side.
 */
function pricedDay(activity: HomeCoin["activity"] | null | undefined, now: number): FlowReading | null {
  if (activity?.window !== "24h" || activity.scope !== "pool" || now - activity.to_ms > WINDOW_MS["24h"]) return null;
  const [bought, sold] = [pricedSide(activity.bought), pricedSide(activity.sold)];
  if (!(bought.usd + sold.usd > 0)) return null;
  const whole = bought.whole && sold.whole;
  const sure = Math.round(Math.abs(bought.usd - sold.usd) * 100) * 2 >= activity.bought.length + activity.sold.length;
  return {
    trades: null, asOf: countedAt(activity.to_ms, now),
    dollars: {
      boughtText: bought.text, soldText: sold.text, net: whole ? { bought: bought.usd, sold: sold.usd, text: sure ? netText(bought.usd, sold.usd) : "" } : null,
      buyers: null, sellers: null, pricedIn: null,
    },
  };
}

/** One window of the coin's stream message: dashes when the message does not have it, or has outlived it. */
function streamedWindow(window: FlowWindow, { windows, asOfMs }: Counted, onCurve: boolean, now: number, quote: string): FlowReading {
  const sent = windows[window];
  const asOf = countedAt(asOfMs, now);
  if (sent.buys === null || sent.sells === null || now - asOfMs > WINDOW_MS[window]) return { ...NOT_KNOWN, asOf };
  return { move: sent.changeBps, trades: { buys: sent.buys, sells: sent.sells }, dollars: dollarsOf(sent, onCurve, quote), unpriced: sent.unpriced ?? undefined, asOf };
}

/** The DEXes' own count of a listed coin's day: no dollars and no move. */
function countedDay(day: HomeCoin["dex_swaps"], now: number): FlowReading {
  if (!day?.sides) return { trades: null };
  return { trades: now - day.to_ms > WINDOW_MS["24h"] ? null : { buys: day.sides.buys, sells: day.sides.sells }, asOf: countedAt(day.to_ms, now) };
}

/** The coin's own answer that nobody traded it in the last day, and when that was. */
export type QuietDay = Readonly<{ checkpoint: number; atMs: number }>;
export function quietDay(read: CoinPage["coin"]): QuietDay | null {
  const { checkpoint = null, timestampMs: atMs = null } = read.provenance ?? {};
  return sectionData(read)?.stats.day.trades === 0 && checkpoint !== null && atMs !== null ? { checkpoint, atMs } : null;
}

const NO_TRADES: LiveWindow = { buyers: null, sellers: null, buys: 0, sells: 0, trades: 0, volumeUsd: null, boughtUsd: "0", soldUsd: "0", ownRates: true, unpriced: 0, changeBps: null };
/** A day without a trade is four windows without one. */
const quietWindows = ({ atMs }: Pick<QuietDay, "atMs">): Counted => ({ windows: { "5m": NO_TRADES, "1h": NO_TRADES, "6h": NO_TRADES, "24h": NO_TRADES }, asOfMs: atMs });

const hasWindows = (stats: LiveCoinStats | null): stats is LiveCoinStats => stats !== null && FLOW_WINDOWS.some((window) => stats.windows[window].buys !== null);

/**
 * Home's answer that nobody traded the coin in its last day: no message comes when the last trade leaves the day. Home's
 * activity has the curve's trades and may lack a DEX's, so off the curve its own count of those has to say none as well.
 */
function homeQuiet({ activity, day, swaps = day, onCurve }: Pick<Known, "activity" | "day" | "swaps" | "onCurve">): Counted | null {
  if (activity?.window !== "24h" || activity.scope !== "pool" || activity.bought.length + activity.sold.length > 0) return null;
  if (onCurve) return quietWindows({ atMs: activity.to_ms });
  return swaps?.count === 0 ? quietWindows({ atMs: Math.min(activity.to_ms, swaps.to_ms) }) : null;
}

/** The answer the four windows are of: the message, or a newer one that the day was empty, for which no message comes. A listed coin's block waits for a message (`useListedFlowPlace`). */
function newestWindows(known: Known): Counted | null {
  const own = ownWindows(known);
  const home = own || !known.day ? homeQuiet(known) : null;
  return home && home.asOfMs > (own?.asOfMs ?? 0) ? home : own;
}

/** The message, or a launch's own newer answer that its day was empty. */
function ownWindows({ stats, quiet }: Pick<Known, "stats" | "quiet">): Counted | null {
  if (hasWindows(stats) && stats.checkpoint >= (quiet?.checkpoint ?? 0)) return stats;
  return quiet ? quietWindows(quiet) : null;
}

/**
 * Whether Home's day stands in place of an answer's. The later of the two does: trades leave a day without a new one coming.
 * An older one of Home stands only for a day that the answer has no net for.
 */
function homeLeads({ to_ms: to }: HomeCoin["activity"], { windows, asOfMs }: Counted, now: number): boolean {
  const day = windows["24h"];
  if (day.buys === null || day.sells === null || now - asOfMs > WINDOW_MS["24h"]) return true;
  return to > asOfMs || (day.buys + day.sells > 0 && !dollarsOf(day, false, "")?.net);
}

type Known = Readonly<{
  /** The stream's newest message. */
  stats: LiveCoinStats | null;
  /** The symbol of the coin it is priced in. */
  quote: string;
  /** Home's activity of the coin's day. It stands for the day while it is the later answer (`homeLeads`), and alone where no other window is known since the newest trade. */
  activity?: HomeCoin["activity"];
  /** The DEXes' own count of a listed coin's day: it stands alone, and only while no message has windows. */
  day?: HomeCoin["dex_swaps"];
  /** The same count of a launch, whose block shows the day in dollars alone: only for whether nobody traded it. */
  swaps?: HomeCoin["dex_swaps"];
  /** The coin trades on its curve alone, so the wallets of a message are all of the coin's. */
  onCurve?: boolean;
  /** A launch's own answer that its last day had no trade. */
  quiet?: QuietDay | null;
  /** The first answer is still on its way. */
  waiting?: boolean;
}>;

/** The windows to draw. */
export function flowOf({ now, ...known }: Known & Readonly<{ now: number | null }>): CoinFlowModel {
  const { quote, activity, day, onCurve = false, waiting = false } = known;
  const counted = newestWindows(known);
  const home = now === null ? null : pricedDay(activity, now);
  if (counted && now !== null) {
    const sent = Object.fromEntries(FLOW_WINDOWS.map((window) => [window, streamedWindow(window, counted, onCurve, now, quote)])) as Record<FlowWindow, FlowReading>;
    if (!home || !homeLeads(activity!, counted, now)) return sent;
    // Each window says its own time. Those of an answer from before the newest trade are out of date. The day keeps the message's move, for a page that has none of its own.
    if ((activity!.latest_ms ?? 0) <= counted.asOfMs && SHORTER.some((window) => sent[window].trades)) return { ...sent, "24h": { ...home, move: sent["24h"].move } };
  }
  if (home) return { "24h": home };
  if (day?.sides && now !== null) return { "24h": countedDay(day, now) };
  const reading = now === null || waiting;
  return Object.fromEntries(FLOW_WINDOWS.map((window) => [window, reading ? READING : NOT_KNOWN]));
}

/**
 * Whether the block has a place on a listed coin's page; a launch's always has one. A server that sends the windows sends
 * them as the page joins its stream, and one that does not would leave dashes over the ticket. So this visit decides for the
 * next: numbers that come at any time give it the place, also late on a slow connection or gone again before the page
 * closes, and a first answer without any takes it away. The block never comes or goes over a ticket someone is reading.
 * Null for a page without the block. Every server sending the windows makes `coinFlow` true from the start.
 */
export function useListedFlowPlace(model: CoinFlowModel | null) {
  const counts = model !== null;
  const came = FLOW_WINDOWS.some((window) => model?.[window]?.trades || model?.[window]?.dollars);
  const place = useRef<boolean | null>(null);
  useLayoutEffect(() => {
    if (!came) return;
    place.current = true;
    rememberShellPref("coinFlow", true);
  }, [came]);
  useLayoutEffect(() => {
    if (!counts) return;
    const timer = window.setTimeout(() => {
      // A page nobody looks at has not joined.
      if (place.current || document.visibilityState === "hidden") return;
      place.current = false;
      rememberShellPref("coinFlow", false);
    }, JOIN_HOLD_MS);
    return () => {
      window.clearTimeout(timer);
      if (place.current !== null) setShellPref("coinFlow", place.current);
    };
  }, [counts]);
}

/** What `CoinFlow` draws, from what the page already hears and reads. */
export function useCoinFlow(known: Known): CoinFlowModel {
  return flowOf({ ...known, now: useServingClock(true) });
}

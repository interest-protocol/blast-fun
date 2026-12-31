import { useEffectEvent, useLayoutEffect } from "react";

import { FLOW_WINDOWS, type CoinFlowModel, type FlowDollars, type FlowReading, type FlowWindow } from "#web/components/blast-ui/blocks/coin/flow-windows.ts";
import { rememberShellPref, setShellPref } from "#web/components/blast-ui/use-shell-prefs.ts";
import { JOIN_HOLD_MS, type LiveCoinStats } from "#web/components/launchpad/coin/live-coin.ts";
import { useServingClock } from "#web/components/social/prices/day-open.ts";
import { numberDecimal, readableUsd } from "#web/lib/market-format.ts";
import type { HomeCoin } from "@blast/core/web/contracts/home.ts";

/**
 * One rule for every figure of the block: a window shows one answer of the server as it is. Its counts, dollars, bar and
 * move are all of that answer, a figure the answer lacks is a dash, and nothing is worked out or added here. The line
 * always says the time the answer was counted to, for its figures and for the dashes once it has outlived the window: the
 * server does not send a quiet coin's windows again as time passes, and the page cannot tell quiet from cut off.
 */

const MINUTE = 60_000;
/** An answer stands, with its time, for as long as its window is long: after that it has no trade in common with now. */
const WINDOW_MS: Readonly<Record<FlowWindow, number>> = { "5m": 5 * MINUTE, "1h": 60 * MINUTE, "6h": 360 * MINUTE, "24h": 1_440 * MINUTE };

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

/** Both sides' dollars. Null unless every side that traded has a price: a side recorded with $0 has none. */
function dollarsOf({ buys, sells, boughtUsd, soldUsd, buyers, sellers, ownRates }: LiveCoinStats["windows"][FlowWindow], onCurve: boolean, quote: string): FlowDollars | null {
  if (boughtUsd === null || soldUsd === null) return null;
  const [bought, sold] = [Number(boughtUsd), Number(soldUsd)];
  if ((buys! > 0) !== (bought > 0) || (sells! > 0) !== (sold > 0)) return null;
  return {
    bought, sold, boughtText: readableUsd(numberDecimal(bought)), soldText: readableUsd(numberDecimal(sold)), netText: netText(bought, sold),
    // They are the curve's own wallets, so after graduation they are not the coin's.
    buyers: onCurve ? buyers : null, sellers: onCurve ? sellers : null, pricedIn: ownRates ? null : quote,
  };
}

/** One window of the coin's stream message: dashes when the message does not have it, or has outlived it. */
function streamedWindow(window: FlowWindow, { windows, asOfMs, lifecycle }: LiveCoinStats, now: number, quote: string): FlowReading {
  const sent = windows[window];
  const asOf = countedAt(asOfMs, now);
  if (sent.buys === null || sent.sells === null || now - asOfMs > WINDOW_MS[window]) return { ...NOT_KNOWN, asOf };
  return { move: sent.changeBps, trades: { buys: sent.buys, sells: sent.sells }, dollars: dollarsOf(sent, lifecycle === "live", quote), unpriced: sent.unpriced, asOf };
}

/** The DEXes' own count of a listed coin's day: no dollars and no move. */
function countedDay(day: HomeCoin["dex_swaps"], now: number): FlowReading {
  if (!day?.sides) return { trades: null };
  return { trades: now - day.to_ms > WINDOW_MS["24h"] ? null : { buys: day.sides.buys, sells: day.sides.sells }, asOf: countedAt(day.to_ms, now) };
}

type Known = Readonly<{
  /** The stream's newest message. */
  stats: LiveCoinStats | null;
  /** The symbol of the coin it is priced in. */
  quote: string;
  /** The DEXes' own count of a listed coin's day: it stands alone until the message has windows. */
  day?: HomeCoin["dex_swaps"];
  /** The first answer is still on its way. */
  waiting?: boolean;
}>;

/** The windows to draw. */
export function flowOf({ stats, quote, day, waiting = false, now }: Known & Readonly<{ now: number | null }>): CoinFlowModel {
  if (stats && now !== null && FLOW_WINDOWS.some((window) => stats.windows[window].buys !== null)) {
    const windows = Object.fromEntries(FLOW_WINDOWS.map((window) => [window, streamedWindow(window, stats, now, quote)]));
    // A day the message lacks, or has outlived, is the DEXes' own where they count one, with its own time.
    return day?.sides && !windows["24h"]!.trades ? { ...windows, "24h": { move: null, ...countedDay(day, now) } } : windows;
  }
  if (day?.sides && now !== null) return { "24h": countedDay(day, now) };
  const reading = now === null || waiting;
  return Object.fromEntries(FLOW_WINDOWS.map((window) => [window, reading ? READING : NOT_KNOWN]));
}

/**
 * Whether the block has a place at all. A server that sends the windows sends them as the page joins its stream, and one
 * that does not would leave dashes over the ticket. So the first answer of this visit decides for the next: the block
 * never comes or goes over a ticket someone is reading. Every server sending them makes `coinFlow` true from the start.
 */
function useFlowPlace(known: boolean) {
  const seen = useEffectEvent(() => known);
  useLayoutEffect(() => {
    let decided: boolean | null = null;
    const timer = window.setTimeout(() => {
      // A page nobody looks at has not joined.
      if (document.visibilityState === "hidden") return;
      decided = seen();
      rememberShellPref("coinFlow", decided);
    }, JOIN_HOLD_MS);
    return () => {
      window.clearTimeout(timer);
      const next = decided ?? (seen() || null);
      if (next !== null) setShellPref("coinFlow", next);
    };
  }, []);
}

/** What `CoinFlow` draws, from what the page already hears and reads. */
export function useCoinFlow(known: Known): CoinFlowModel {
  const model = flowOf({ ...known, now: useServingClock(true) });
  useFlowPlace(FLOW_WINDOWS.some((window) => model[window]?.trades));
  return model;
}

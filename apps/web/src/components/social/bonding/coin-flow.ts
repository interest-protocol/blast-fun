import { FLOW_WINDOWS, type CoinFlowModel, type FlowDollars, type FlowReading, type FlowWindow } from "#web/components/blast-ui/blocks/coin/flow-windows.ts";
import type { LiveCoinStats } from "#web/components/launchpad/coin/live-coin.ts";
import { useServingClock } from "#web/components/social/prices/day-open.ts";
import { numberDecimal, readableUsd } from "#web/lib/market-format.ts";
import type { HomeCoin } from "@blast/core/web/contracts/home.ts";

/**
 * One rule for every figure of the block: a window shows one answer of the server as it is. Its counts, dollars, bar and
 * move are all of that answer, a figure the answer lacks is a dash, and nothing is worked out or added here. Unless the
 * answer is live, the line says the time it was counted to.
 */

const MINUTE = 60_000;
/** An answer stands, with its time, for as long as its window is long: after that it has no trade in common with now. */
const WINDOW_MS: Readonly<Record<FlowWindow, number>> = { "5m": 5 * MINUTE, "1h": 60 * MINUTE, "6h": 360 * MINUTE, "24h": 1_440 * MINUTE };
/** Live: the server sends a coin's windows with each trade, and again a minute later. The clock here steps by five seconds. */
export const FLOW_LIVE_MS = 75_000;

const READING: FlowReading = { move: undefined, trades: undefined };
const NOT_KNOWN: FlowReading = { move: null, trades: null };

/** A time of day on the viewer's clock. */
const clockTime = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" }).format;

/** Dollars bought less dollars sold, with a true minus sign: "Net +$4.1K". Less than half a cent is what adding up leaves, not a lean. */
function netText(bought: number, sold: number): string {
  const net = Math.abs(bought - sold) < 0.005 ? 0 : bought - sold;
  const size = readableUsd(numberDecimal(Math.abs(net)));
  return net === 0 ? `Net ${size}` : `Net ${net > 0 ? "+" : "\u2212"}${size}`;
}

/** Both sides' dollars. Null unless every side that traded has a price: a side recorded with $0 has none. */
function dollarsOf({ buys, sells, boughtUsd, soldUsd, buyers, sellers, ownRates }: LiveCoinStats["windows"][FlowWindow], onCurve: boolean): FlowDollars | null {
  if (boughtUsd === null || soldUsd === null) return null;
  const [bought, sold] = [Number(boughtUsd), Number(soldUsd)];
  if ((buys! > 0) !== (bought > 0) || (sells! > 0) !== (sold > 0)) return null;
  return {
    bought, sold, boughtText: readableUsd(numberDecimal(bought)), soldText: readableUsd(numberDecimal(sold)), netText: netText(bought, sold),
    // They are the curve's own wallets, so after graduation they are not the coin's.
    buyers: onCurve ? buyers : null, sellers: onCurve ? sellers : null, ownRates,
  };
}

/** One window of the coin's stream message. Null when the message does not have it, or has outlived it. */
function streamedWindow(window: FlowWindow, { windows, asOfMs, lifecycle }: LiveCoinStats, now: number): FlowReading | null {
  const sent = windows[window];
  const age = now - asOfMs;
  if (sent.buys === null || sent.sells === null || age > WINDOW_MS[window]) return null;
  return {
    move: sent.changeBps, trades: { buys: sent.buys, sells: sent.sells }, dollars: dollarsOf(sent, lifecycle === "live"), unpriced: sent.unpriced,
    ...(age > FLOW_LIVE_MS && { asOf: clockTime(asOfMs) }),
  };
}

/** The DEXes' own count of a listed coin's day: no dollars and no move, and always with its time. One without a trade is a coin they do not count. */
function countedDay(day: HomeCoin["dex_swaps"], now: number): FlowReading | null {
  if (!day?.sides || !day.count || now - day.to_ms > WINDOW_MS["24h"]) return null;
  return { trades: { buys: day.sides.buys, sells: day.sides.sells }, asOf: clockTime(day.to_ms) };
}

type Known = Readonly<{
  /** The stream's newest message. */
  stats: LiveCoinStats | null;
  /**
   * `launch`: the server counts it, so its windows keep their place. `listed`: until its message has windows, the DEXes'
   * day stands alone. `other`: nothing is drawn before its message has windows.
   */
  kind: "launch" | "listed" | "other";
  day?: HomeCoin["dex_swaps"];
  /** The first answer is still on its way. */
  waiting?: boolean;
}>;

/** The windows to draw. None for a coin that nobody counts. */
export function flowOf({ stats, kind, day, waiting = false, now }: Known & Readonly<{ now: number | null }>): CoinFlowModel {
  const known = new Map(FLOW_WINDOWS.flatMap((window) => {
    const reading = stats && now !== null ? streamedWindow(window, stats, now) : null;
    return reading ? [[window, reading] as const] : [];
  }));
  const streamed = known.size > 0;
  const counted = now === null ? null : countedDay(day, now);
  if (!known.has("24h") && counted) known.set("24h", streamed ? { move: null, ...counted } : counted);
  const reading = waiting || now === null;
  if (streamed || kind === "launch") {
    const blank = reading && !streamed ? READING : NOT_KNOWN;
    return Object.fromEntries(FLOW_WINDOWS.map((window) => [window, known.get(window) ?? blank]));
  }
  if (kind === "other" || (!counted && !reading)) return {};
  return { "24h": counted ?? { trades: undefined } };
}

/** What `CoinFlow` draws, from what the page already hears and reads. */
export function useCoinFlow(known: Known): CoinFlowModel {
  return flowOf({ ...known, now: useServingClock(true) });
}

import { createContext } from "react";
import { isOwnTrade, type PersonTrade } from "./people-bubbles.ts";
import type { LegendNote } from "#web/components/blast-ui/blocks/coin/ChartLegend.tsx";
import { DEFAULT_MIN_TRADE, MIN_TRADE_SIZES, type MinTradeChoice, type MinTradeSize } from "#web/components/blast-ui/blocks/coin/overlay-choices.ts";

export { DEFAULT_MIN_TRADE, MIN_TRADE_SIZES, minTradeLabel, type MinTradeChoice, type MinTradeSize } from "#web/components/blast-ui/blocks/coin/overlay-choices.ts";

/** The saved choice, or the default for a viewer who never picked one. */
export function parseMinTrade(saved: string | null | undefined): MinTradeSize {
  const value = Number(saved);
  return saved && MIN_TRADE_SIZES.includes(value as MinTradeSize) ? value as MinTradeSize : DEFAULT_MIN_TRADE;
}

type Sized = Readonly<{ usd: number | null; side: "buy" | "sell"; dev?: boolean; own?: boolean }>;

/**
 * Whether a trade clears the size filter. A dev sell always shows, whatever its size, and so do the viewer's own
 * trades. A trade whose dollar size is unknown (no rate yet, or a source without one) is drawn: the filter hides
 * only what it can show is small, so the note never counts a trade "under $100" that nobody measured.
 */
export function clearsMinimum({ usd, side, dev, own }: Sized, min: MinTradeSize): boolean {
  if (min === 0 || own || (dev && side === "sell") || usd === null) return true;
  return usd >= min;
}

/**
 * The trades that clear `min`, whether any was left off, and whether any stayed only because its size is unknown.
 * `own` and `callsign` are the viewer's (`isOwnTrade`).
 */
export function filterPersonTrades(trades: readonly PersonTrade[], min: MinTradeSize, own: ReadonlySet<string>, callsign?: string) {
  const clears = (trade: PersonTrade, usd: number | null) =>
    clearsMinimum({ usd, side: trade.side, dev: trade.labels.includes("deployer"), own: isOwnTrade(trade, own, callsign) }, min);
  const shown = trades.filter(trade => clears(trade, trade.usd));
  return { shown, hidden: shown.length < trades.length, unsized: shown.some(trade => trade.usd === null && !clears(trade, 0)) };
}

/**
 * What the marks leave out, in one line: the trades under the size filter, and every trade before `since`, the day or
 * time the marks begin. It names no count: the page reads only the marked trades, so it cannot know how many it hid.
 * `unsized`: some marks are of trades with no known size, so the line does not call them all big.
 */
export function marksNote({ hidden, unsized }: Readonly<{ hidden: boolean; unsized: boolean }>, min: MinTradeSize, since: string | null): LegendNote | null {
  const under = min === 0 ? null : min;
  if (since) {
    const orUnknown = unsized ? ", or of unknown size," : "";
    return { text: under ? `Markers for trades of $${under} or more${orUnknown} since ${since}` : `Markers since ${since}`, short: `Since ${since}`, under };
  }
  return hidden && under ? { text: `Markers under $${under} hidden`, short: null, under } : null;
}

/** The chart's size filter, shared by its Overlays menu, the markers and the hidden-trades note. */
export const MinTrade = createContext<MinTradeChoice>({ value: DEFAULT_MIN_TRADE, set: () => {} });

import { createContext } from "react";
import { isOwnTrade, type PersonTrade } from "./people-bubbles.ts";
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
 * only what it can show is small, so the note never counts a trade "under $10" that nobody measured.
 */
export function clearsMinimum({ usd, side, dev, own }: Sized, min: MinTradeSize): boolean {
  if (min === 0 || own || (dev && side === "sell") || usd === null) return true;
  return usd >= min;
}

/** The trades that clear `min`, and the ids of those left off, so the chart can say how many it hid. `own` and `callsign` are the viewer's (`isOwnTrade`). */
export function filterPersonTrades(trades: readonly PersonTrade[], min: MinTradeSize, own: ReadonlySet<string>, callsign?: string) {
  const shown: PersonTrade[] = [];
  const hidden: string[] = [];
  for (const trade of trades) {
    if (clearsMinimum({ usd: trade.usd, side: trade.side, dev: trade.labels.includes("deployer"), own: isOwnTrade(trade, own, callsign) }, min)) shown.push(trade);
    else hidden.push(hiddenKey(trade.timestampMs, trade.side, trade.meme));
  }
  return { shown, hidden };
}

/**
 * One hidden trade, keyed by time, side and coin atoms (a sale's feed has no quote atoms), so a trade both the tape and a trader group report counts
 * once while two trades in the same checkpoint (one timestamp) still count twice.
 */
export const hiddenKey = (timestampMs: number, side: "buy" | "sell", meme?: bigint | null) => `${timestampMs}:${side}:${meme ?? ""}`;

/** "31 trades under $10 hidden": nothing when none are. */
export function hiddenText(count: number, min: MinTradeSize): string | null {
  if (!count || min === 0) return null;
  return `${count.toLocaleString("en-US")} ${count === 1 ? "trade" : "trades"} under $${min} hidden`;
}

/** The chart's size filter, shared by its Overlays menu, the markers and the hidden-trades note. */
export const MinTrade = createContext<MinTradeChoice>({ value: DEFAULT_MIN_TRADE, set: () => {} });

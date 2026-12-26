/** The Overlays menu's fixed choices, shared by the menu (here) and the chart that applies them (`charts/kline`). */
import { TRADE_MIN_USD } from "@blast/core/modules/launchpad-contract/trade-sizes.ts";

/** The minimum trade sizes the chart offers, in USD; 0 is All. The rest are the ones the trades read answers to. */
export const MIN_TRADE_SIZES = [0, ...TRADE_MIN_USD] as const;
export type MinTradeSize = (typeof MIN_TRADE_SIZES)[number];
/** A fresh chart marks trades of $100 or more, so a busy coin shows who matters and not everyone (Jose, 2026-12-25). */
export const DEFAULT_MIN_TRADE: MinTradeSize = 100;
export const minTradeLabel = (min: MinTradeSize) => min === 0 ? "All" : `$${min}`;
export type MinTradeChoice = Readonly<{ value: MinTradeSize; set: (value: MinTradeSize) => void }>;

/** Reference lines across the plot. */
export type KeyLevelId = "ath" | "graduation" | "entry" | "orders";
export const KEY_LEVEL_IDS = ["ath", "graduation", "entry", "orders"] as const satisfies readonly KeyLevelId[];
export const KEY_LEVEL_LABELS: Record<KeyLevelId, string> = { ath: "Chart high", graduation: "Graduation", entry: "Your entry", orders: "Your limits" };
/** Each line's switch in the Overlays menu, and what it means. */
export const KEY_LEVEL_HINTS: Record<KeyLevelId, string> = {
  ath: "The highest price in daily candles, on the chart's own scale. In dollars, each day counts at its own rate.",
  graduation: "Where the bonding curve completes and the coin moves to its pool, projected from the curve's reserves now.",
  entry: "Your average cost, from the same record as your position card.",
  orders: "The market cap each of your open limit orders waits for.",
};

"use client";

import { createContext } from "react";

/** The trade the reader tapped in the list, for the chart to move to and mark. `request` grows with every tap, so the same trade can be asked for twice. */
export type ChartMomentRequest = Readonly<{ position: string; timestampMs: number; side: "buy" | "sell"; request: number }>;
export const ChartMoment = createContext<ChartMomentRequest | null>(null);

export type ChartTraderFill = Readonly<{ id: string; timestampMs: number; side: "buy" | "sell"; usd: string | null; tokens: string | null }>;

/** The trader whose panel is open, for the chart to mark their buys, sells and average. Null while none is. */
export type ChartTraderMarks = Readonly<{
  address: string;
  name: string;
  fills: readonly ChartTraderFill[];
  /** Dollars per whole coin over everything they bought, or null when it is not known. */
  averageBuyUsd: string | null;
}>;
export const ChartTrader = createContext<ChartTraderMarks | null>(null);

/**
 * One candle's trades. The chart says while a tap on a candle can answer (`offer`, undone by what it returns), marks
 * its candles as tappable while `asked`, and gives the one that was tapped to `show`, from its first to its last
 * millisecond. A candle's own card may call `show` at any time.
 */
export type ChartCandlesView = Readonly<{
  offered: boolean; asked: boolean;
  offer: () => () => void;
  ask: () => void; cancel: () => void;
  show: (fromMs: number, toMs: number) => void;
}>;
export const ChartCandles = createContext<ChartCandlesView | null>(null);

import { createContext } from "react";
import type { PersonTrade } from "./people-bubbles.ts";

/** The coin the chart draws, for its floating trades; null draws none. */
export const ChartCoin = createContext<string | null>(null);

/** The modal top layer must own every interactive trader card while expanded. */
export const ChartPopupHost = createContext<HTMLElement | null>(null);

export const CreatorMarks = createContext<readonly PersonTrade[]>([]);

export const RETURN_WINDOWS = ["1h", "6h", "24h", "7d", "all"] as const;
export type CoinReturns = Readonly<Partial<Record<(typeof RETURN_WINDOWS)[number], number | null>>>;

/** Only the launch page has rolling USD returns. An empty object still keeps all five ranges usable. */
export const CoinPageRanges = createContext<CoinReturns | null>(null);

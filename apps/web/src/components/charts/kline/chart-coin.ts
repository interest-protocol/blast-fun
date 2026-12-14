import { createContext } from "react";
import type { PersonTrade } from "./people-bubbles.ts";

/** The coin the chart draws, for its floating trades; null draws none. */
export const ChartCoin = createContext<string | null>(null);

export const CreatorMarks = createContext<readonly PersonTrade[]>([]);

export { CoinPageRanges, type CoinReturns, RETURN_WINDOWS } from "#web/components/blast-ui/blocks/coin/coin-returns.ts";

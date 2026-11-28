import { createContext } from "react";

/** The coin the chart draws, for its floating trades; null draws none. */
export const ChartCoin = createContext<string | null>(null);

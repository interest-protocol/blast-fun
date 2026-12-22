import { createContext } from "react";

/** The chart's ranges, as tiles under the plot. 30d has no return figure yet, so its tile is the shortcut alone. */
export const RETURN_WINDOWS = ["1h", "6h", "24h", "7d", "30d", "all"] as const;
/** `partialDay`: we have recorded the coin for less than a day, so its 24h move is no 1D return. */
export type CoinReturns = Readonly<Partial<Record<(typeof RETURN_WINDOWS)[number], number | null>> & { partialDay?: boolean }>;

/** An unsupported window has no figure. A null reading shows a dash. Both keep the shortcut usable. */
export const CoinPageRanges = createContext<CoinReturns | null>(null);

export type ReturnWindow = (typeof RETURN_WINDOWS)[number];

/** Outside a narrow coin terminal the chart always offers its own toolbar. */
export const CoinChartToolsOpen = createContext<boolean | null>(null);

import { createContext } from "react";

/** Price windows returned by the market data service. */
export const RETURN_WINDOWS = ["1h", "6h", "24h", "7d", "30d", "all"] as const;
/** `before`: the periods that began before the coin had a price, which are left out. */
export type CoinReturns = Readonly<Partial<Record<(typeof RETURN_WINDOWS)[number], number | null>> & { before?: readonly (typeof RETURN_WINDOWS)[number][] }>;

/** An undefined reading is on its way and has no figure. A null one shows a dash. Both keep the shortcut usable. */
export const CoinPageRanges = createContext<CoinReturns | null>(null);

export type ReturnWindow = (typeof RETURN_WINDOWS)[number];

/** Outside a narrow coin terminal the chart always offers its own toolbar. */
export const CoinChartToolsOpen = createContext<boolean | null>(null);

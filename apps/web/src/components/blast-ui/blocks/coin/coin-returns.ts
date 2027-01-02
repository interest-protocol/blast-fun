import { createContext } from "react";
import type { FlowWindow } from "./flow-windows.ts";
import { formatChange } from "./price-change.ts";

/** Price windows returned by the market data service. */
export const RETURN_WINDOWS = ["1h", "6h", "24h", "7d", "30d", "all"] as const;
/** `before`: the periods that began before the coin had a price, which are left out. Only the block of buys and sells and a phone's row of changes have "5m". */
export type CoinReturns = Readonly<Partial<Record<(typeof RETURN_WINDOWS)[number] | "5m", number | null>> & { before?: readonly (typeof RETURN_WINDOWS)[number][] }>;

/** An undefined reading is on its way and has no figure. A null one shows a dash. Both keep the shortcut usable. */
export const CoinPageRanges = createContext<CoinReturns | null>(null);

/** The time a phone's chart shows, whose buys and sells stand under its row of changes. Null where they have buttons of their own. */
export const PhoneFlowWindow = createContext<Readonly<{ window: FlowWindow; pick: (window: FlowWindow) => void }> | null>(null);

export type ReturnWindow = (typeof RETURN_WINDOWS)[number];

/** Outside a narrow coin terminal the chart always offers its own toolbar. */
export const CoinChartToolsOpen = createContext<boolean | null>(null);

/** The same intraday moves in the day hint and in the touch settings. */
export function intradayMoves(returns: CoinReturns, before = returns.before && new Set(returns.before)) {
  return (["1h", "6h"] as const).flatMap(period => {
    const move = returns[period];
    return move == null || before?.has(period) ? [] : [period + " " + formatChange(move)];
  });
}

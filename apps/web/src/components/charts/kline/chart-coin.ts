import type { TradeLevel } from "./trade-levels.ts";
import type { ChartIndicatorId } from "#web/components/blast-ui/blocks/coin/chart-indicators.ts";
import { createContext, type RefObject } from "react";
import type { PersonTrade } from "./people-bubbles.ts";

/** The coin the chart draws, for its floating trades; null draws none. */
export const ChartCoin = createContext<string | null>(null);

/** The type of the coin the chart's trades are paid in, for its logo on a mark's card. */
export const QuoteCoinType = createContext<string | null>(null);

/** False for a coin listed from its pool: the server keeps no trades by trader for it and refuses to be asked. */
export const OwnTradeHistory = createContext(true);
/** The frame of a pressed coin draws no overlay that needs a read: the page's own chart reads and draws those. Indicators are worked out from the candles, so they stay. */
export const CandlesOnly = createContext(false);

/** Only the page's own historical choice may open on a closer look at recent activity. */
export const AutomaticChartRange = createContext(false);

/** Return the mounted plot to its opening scales without replacing the selected history. */
export const ChartReset = createContext<RefObject<(() => void) | null> | null>(null);

/** Selected window start when the plot also shows earlier activity. */
export const EarlierCandlesFrom = createContext<number | undefined>(undefined);

export const ShowDevTrades = createContext(true);
/** The viewer's own buys and sells, drawn whatever the size filter and the wallet-bubbles switch say. */
export const ShowOwnTrades = createContext(true);
/** Buys and sells by people the viewer follows, drawn even with everyone else's off. */
export const ShowFollowedTrades = createContext(false);
/** The upright line where the coin graduated. */
export const ShowGraduated = createContext(true);
export const CreatorMarks = createContext<readonly PersonTrade[]>([]);

export { CoinPageRanges, type CoinReturns, RETURN_WINDOWS } from "#web/components/blast-ui/blocks/coin/coin-returns.ts";

export const ChartLevels = createContext<readonly TradeLevel[] | null>(null);

/** The technical indicators the viewer turned on (Indicators menu); none by default. */
export const ChartIndicators = createContext<readonly ChartIndicatorId[]>([]);

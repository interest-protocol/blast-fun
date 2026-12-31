import type { FloatState } from "./trade-floats.ts";
import type { TradeLevel } from "./trade-levels.ts";
import type { ChartIndicatorId, IndicatorSettings } from "#web/components/blast-ui/blocks/coin/chart-indicators.ts";
import type { ChartStyleId } from "#web/components/blast-ui/blocks/coin/chart-styles.ts";
import type { ChartDrawing, DrawTool } from "#web/components/blast-ui/blocks/coin/chart-drawings.ts";
import type { ChangeDrawings } from "#web/components/launchpad/chart/coin-drawings.ts";
import type { OlderCandles } from "#web/components/launchpad/chart/use-older-seconds.ts";
import { createContext, useContext, type RefObject } from "react";
import type { PriceAlert } from "@blast/core/web/contracts/price-alerts.ts";
import type { AlertChanges } from "#web/components/social/price-alerts/use-alert-changes.ts";
import type { PriceAlertCalls } from "#web/components/social/price-alerts/use-price-alerts.ts";
import type { PersonTrade } from "./people-bubbles.ts";
import type { PriceScale } from "./price-scale.ts";

/** Live's floats, held above its chart: a coin's first trade is what draws the chart, and its row is there when it does. */
export const LandedFloats = createContext<Readonly<{ state: FloatState; draws: (pools: readonly string[]) => void }> | null>(null);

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

/** Set while the coin has candles from before the ones drawn. */
export const ChartOlder = createContext<OlderCandles | null>(null);

/** How the price axis is spaced and who sets its range. `follows` hears whether the axis fits the candles by itself; `control` has it do so, or hold still. */
export type PriceAxisChoice = Readonly<{ scale: PriceScale; follows: (auto: boolean) => void; control: RefObject<((auto: boolean) => void) | null> }>;
export const ChartPriceAxis = createContext<PriceAxisChoice | null>(null);

export const usePriceScale = (): PriceScale => useContext(ChartPriceAxis)?.scale ?? "plain";

/**
 * A moment the viewer asked to see. `older` asks for candles that reach it and says whether any are on their way;
 * `waiting`: a pool has not answered yet. `done` hears which candle the chart went to, and the moment is over.
 */
export const ChartGoal = createContext<Readonly<{ goal: Readonly<{ at: number }>; waiting: boolean; older: () => boolean; done: (candle: number) => void }> | null>(null);

/** Return the mounted plot to its opening scales without replacing the selected history. */
export const ChartReset = createContext<RefObject<(() => void) | null> | null>(null);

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
/** The lengths the viewer set for them, where they are not the usual ones. */
export const ChartIndicatorSettings = createContext<IndicatorSettings>({});

/** How the prices are drawn: candles, bars, a line. */
export const ChartStyle = createContext<ChartStyleId>("candles");

/** Draws the plot as it stands to a PNG data URL; null until the canvas mounts. */
export const ChartPicture = createContext<RefObject<(() => string | null) | null> | null>(null);

/** The first UTC day (days since 1970) whose candles are all on the plot, so a day's average is of the whole day. */
export const FirstFullDay = createContext(0);

/**
 * The viewer's drawings on the coin and the tool in hand. `pick(null)` puts it down. `open`: the drawing tools are out,
 * which on a touch plot is when a finger can draw. `picked` is the drawing taken hold of. `undo` and `redo` are null with nothing to do.
 */
export type ChartDrawingChoice = Readonly<{
  drawings: readonly ChartDrawing[]; change: ChangeDrawings; tool: DrawTool | null; pick: (tool: DrawTool | null) => void;
  open?: boolean; setOpen?: (open: boolean) => void; picked?: string | null; setPicked?: (id: string | null) => void;
  undo?: (() => void) | null; redo?: (() => void) | null;
}>;
/** The viewer's price alerts that wait on the coin, and the panel that sets one. Null where none can be set. */
export type ChartAlertChoice = AlertChanges & Pick<PriceAlertCalls, "read" | "accountId"> & Readonly<{
  coin: string; alerts: readonly PriceAlert[]; open: boolean; setOpen: (open: boolean) => void;
}>;
export const AlertsOnChart = createContext<ChartAlertChoice | null>(null);

export const DrawnOnChart = createContext<ChartDrawingChoice | null>(null);

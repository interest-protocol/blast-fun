/**
 * The coin chart's technical indicators, KLineCharts built-ins and our own VWAP, all off until the viewer turns one on.
 * `price` ones draw over the candles; `pane` ones get their own pane under the price, which grows the plot
 * rather than shrinking the candles. Volume is not here: every coin chart already draws it.
 */
export const CHART_INDICATORS = [
  { id: "MA", kind: "price", label: "Moving average", detail: "7 · 25", params: [7, 25] },
  { id: "EMA", kind: "price", label: "EMA", detail: "12 · 26", params: [12, 26] },
  { id: "BOLL", kind: "price", label: "Bollinger bands", detail: "20 · 2", params: [20, 2] },
  { id: "BLAST_VWAP", kind: "price", label: "VWAP", detail: "Days with trades, from 00:00 UTC", params: [] },
  { id: "MACD", kind: "pane", label: "MACD", detail: "12 · 26 · 9", params: [12, 26, 9] },
  { id: "RSI", kind: "pane", label: "RSI", detail: "14", params: [14] },
] as const;

export type ChartIndicatorId = (typeof CHART_INDICATORS)[number]["id"];

const IDS = new Set<string>(CHART_INDICATORS.map(({ id }) => id));

/** A saved list ("MA,RSI") as indicator ids, dropping anything unknown; kept in the menu's order. */
export function parseIndicators(saved: string | null | undefined): readonly ChartIndicatorId[] {
  const picked = new Set((saved ?? "").split(",").filter(id => IDS.has(id)));
  return CHART_INDICATORS.filter(({ id }) => picked.has(id)).map(({ id }) => id);
}

/** The list with one indicator turned on or off, in the menu's order. */
export function toggleIndicator(on: readonly ChartIndicatorId[], id: ChartIndicatorId, shown: boolean): readonly ChartIndicatorId[] {
  const next = new Set<string>(on);
  if (shown) next.add(id);
  else next.delete(id);
  return parseIndicators([...next].join(","));
}

/** An indicator pane's height in px (MACD, RSI), under the price and any volume pane. */
export const INDICATOR_PANE = 88;

/** How many of the list get their own pane under the price. */
export function indicatorPanes(on: readonly ChartIndicatorId[]): number {
  return CHART_INDICATORS.filter(({ id, kind }) => kind === "pane" && on.includes(id)).length;
}

/** The px the list's panes add under the price, each with its 1 px separator: the plot grows by this, the candles keep theirs. */
export function indicatorRoom(on: readonly ChartIndicatorId[]): number {
  return indicatorPanes(on) * (INDICATOR_PANE + 1);
}

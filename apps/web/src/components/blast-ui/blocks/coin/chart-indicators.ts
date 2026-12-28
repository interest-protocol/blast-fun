/**
 * The coin chart's technical indicators, KLineCharts built-ins and our own VWAP, all off until the viewer turns one on.
 * `price` ones draw over the candles; `pane` ones get their own pane under the price, which grows the plot
 * rather than shrinking the candles. Volume is not here: every coin chart already draws it.
 */
export const CHART_INDICATORS = [
  { id: "MA", kind: "price", label: "Moving average", say: "Average price of the last candles", params: [7, 25], fields: ["Fast", "Slow"] },
  { id: "EMA", kind: "price", label: "EMA", say: "Average price, newest candles count more", params: [12, 26], fields: ["Fast", "Slow"] },
  { id: "BOLL", kind: "price", label: "Bollinger bands", say: "Average price, with its usual high and low", params: [20, 2], fields: ["Candles", "Width"] },
  { id: "BLAST_VWAP", kind: "price", label: "VWAP", say: "Average price paid today, bigger trades count more", params: [], fields: [] },
  { id: "MACD", kind: "pane", label: "MACD", say: "Is the move speeding up or slowing down", params: [12, 26, 9], fields: ["Fast", "Slow", "Signal"] },
  { id: "RSI", kind: "pane", label: "RSI", say: "Over 70 has risen fast, under 30 has fallen fast", params: [14], fields: ["Candles"] },
] as const;

export type ChartIndicatorId = (typeof CHART_INDICATORS)[number]["id"];

/** The numbers the viewer set, only where they differ from the usual ones above. */
export type IndicatorSettings = Partial<Record<ChartIndicatorId, readonly number[]>>;

/** The most candles one setting reads back over. */
const MAX_LENGTH = 200;

/** Whole candles from 1 to 200; a band's width is 0.5 to 5 in halves. Null for anything else. */
export function indicatorNumber(id: ChartIndicatorId, index: number, text: string): number | null {
  const value = text.trim() ? Number(text) : NaN;
  const width = id === "BOLL" && index === 1;
  const fits = width ? value >= .5 && value <= 5 && Number.isInteger(value * 2) : Number.isInteger(value) && value >= 1 && value <= MAX_LENGTH;
  return fits ? value : null;
}

const usualParams = (id: ChartIndicatorId): readonly number[] => CHART_INDICATORS.find(item => item.id === id)?.params ?? [];

export const indicatorParamsOf = (id: ChartIndicatorId, settings: IndicatorSettings): readonly number[] => settings[id] ?? usualParams(id);

/** The settings with one indicator's numbers replaced; the usual ones are left out, so they follow a later change of ours. */
export function withIndicatorParams(settings: IndicatorSettings, id: ChartIndicatorId, params: readonly number[]): IndicatorSettings {
  const next = { ...settings, [id]: params };
  if (params.join() === usualParams(id).join()) delete next[id];
  return next;
}

/** "BOLL:20:2.5,RSI:10". */
export const savedSettings = (settings: IndicatorSettings): string => Object.entries(settings).map(([id, params]) => [id, ...params].join(":")).join(",");

export function parseSettings(saved: string | null | undefined): IndicatorSettings {
  return (saved ?? "").split(",").reduce<IndicatorSettings>((all, part) => {
    const [name, ...texts] = part.split(":");
    const item = CHART_INDICATORS.find(({ id }) => id === name);
    if (!item || texts.length !== item.params.length) return all;
    const params = texts.map((text, index) => indicatorNumber(item.id, index, text));
    return params.some(value => value === null) ? all : withIndicatorParams(all, item.id, params as number[]);
  }, {});
}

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

/** The ones that draw on the price itself and so take no height. */
export const onThePrice = (on: readonly ChartIndicatorId[]): readonly ChartIndicatorId[] => on.filter(id => CHART_INDICATORS.some(item => item.id === id && item.kind === "price"));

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

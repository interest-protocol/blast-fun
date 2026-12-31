/** The ways the chart draws a price, in the menu's order. */
export const CHART_STYLES = [
  { id: "candles", label: "Candles" },
  { id: "heikin-ashi", label: "Heikin Ashi" },
  { id: "hollow", label: "Hollow candles" },
  { id: "bars", label: "Bars" },
  { id: "line", label: "Line" },
  { id: "area", label: "Area" },
] as const;

export type ChartStyleId = (typeof CHART_STYLES)[number]["id"];

/** KLineCharts' own names; a line is its area without the fill. */
export const STYLE_TYPES = { candles: "candle_solid", "heikin-ashi": "candle_solid", hollow: "candle_up_stroke", bars: "ohlc", line: "area", area: "area" } as const satisfies Record<ChartStyleId, string>;

export type ChartStyleChoice = Readonly<{ value: ChartStyleId; set: (value: ChartStyleId) => void }>;

/** Missing and unknown preferences use the default for this chart. */
export const parseChartStyle = (saved: string | null | undefined, fallback: ChartStyleId = "candles"): ChartStyleId =>
  CHART_STYLES.find(({ id }) => id === saved)?.id ?? fallback;

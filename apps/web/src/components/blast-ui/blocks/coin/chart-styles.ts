/** The ways the chart draws a price, in the menu's order. `type` is KLineCharts' own name; a line is its area without the fill. */
export const CHART_STYLES = [
  { id: "candles", label: "Candles", type: "candle_solid" },
  { id: "hollow", label: "Hollow candles", type: "candle_up_stroke" },
  { id: "bars", label: "Bars", type: "ohlc" },
  { id: "line", label: "Line", type: "area" },
  { id: "area", label: "Area", type: "area" },
] as const;

export type ChartStyleId = (typeof CHART_STYLES)[number]["id"];

export type ChartStyleChoice = Readonly<{ value: ChartStyleId; set: (value: ChartStyleId) => void }>;

/** A saved style, or candles for none and for anything unknown. */
export const parseChartStyle = (saved: string | null | undefined): ChartStyleId => CHART_STYLES.find(({ id }) => id === saved)?.id ?? "candles";

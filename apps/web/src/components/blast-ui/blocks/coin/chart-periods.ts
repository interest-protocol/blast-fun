/** A shortcut is a promise about both the history window and the candle size. */
export const CHART_PERIODS_BY_RANGE = {
  "24h": { range: "24h", label: "1D", duration: "1 day", interval: "5m", candles: "5-minute" },
  "7d": { range: "7d", label: "1W", duration: "1 week", interval: "1h", candles: "1-hour" },
  "30d": { range: "30d", label: "1M", duration: "30 days", interval: "4h", candles: "4-hour" },
  "90d": { range: "90d", label: "3M", duration: "90 days", interval: "12h", candles: "12-hour" },
  "365d": { range: "365d", label: "1Y", duration: "365 days", interval: "1d", candles: "1-day" },
} as const;
export const CHART_PERIODS = Object.values(CHART_PERIODS_BY_RANGE);
export type ChartPeriod = (typeof CHART_PERIODS)[number]["range"] | "all";

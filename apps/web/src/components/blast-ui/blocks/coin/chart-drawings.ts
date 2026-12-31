/** The Draw menu's tools, in its order. `points` is how many clicks or taps place one, `hint` where. */
export const DRAW_TOOLS = [
  { id: "line", label: "Price line", points: 1, hint: "a price" },
  { id: "trend", label: "Trend line", points: 2, hint: "where the line starts, then where it ends" },
  { id: "measure", label: "Measure", points: 2, hint: "where to start, then where to stop" },
] as const;
export type DrawTool = (typeof DRAW_TOOLS)[number]["id"];

export const drawTool = (id: DrawTool) => DRAW_TOOLS.find(tool => tool.id === id)!;

/**
 * A point kept as it was placed at `at` (ms): one coin's price in dollars or in the quote coin, never a market cap. Each
 * view works out its own figure from it, so switching back and forth cannot wear it down. `rate`: USD per quote coin at
 * that candle, when known.
 */
export type DrawnPoint = Readonly<{ at: number; price: number; unit: "usd" | "quote"; quote: string; rate?: number }>;

export type ChartDrawing = Readonly<{ id: string; tool: DrawTool; points: readonly DrawnPoint[] }>;

/** A coin past this many drawings takes no more until one is removed. */
export const MAX_DRAWINGS = 40;

/** What the plot shows: `coins` turns a price into a market cap (1 for a price), `rate` is USD per quote coin now. */
export type PlotScale = Readonly<{ dollar: boolean; quote: string; rate: number | null; coins: number | null }>;

/** The value on the plot's axis where a point stands; null when this view cannot tell. */
export function plotValue({ price, unit, quote, rate: then }: DrawnPoint, plot: PlotScale): number | null {
  const same = quote === plot.quote;
  if (!plot.dollar) {
    if (unit === "quote") return same ? price : null;
    const rate = (same && then) || plot.rate;
    return rate ? price / rate : null;
  }
  if (!plot.coins) return null;
  if (unit === "usd") return price * plot.coins;
  // A line drawn on another quote coin has no rate here.
  const rate = same ? then ?? plot.rate : null;
  return rate ? price * rate * plot.coins : null;
}

/** A value on the plot's axis as the price a drawing keeps. */
export function drawnPrice(value: number, plot: PlotScale): number | null {
  if (!plot.dollar) return value;
  return plot.coins ? value / plot.coins : null;
}

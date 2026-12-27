import { registerIndicator, registerOverlay, type Coordinate, type KLineData } from "klinecharts";
import { MINUS } from "@blast/core/web/format.ts";
import type { DrawTool } from "#web/components/blast-ui/blocks/coin/chart-drawings.ts";

/** The library's names for each tool's drawing. */
export const DRAWING_STUDIES: Record<DrawTool, string> = { line: "blastDrawLine", trend: "blastDrawTrend", measure: "blastDrawMeasure" };
export type DrawingPaint = Readonly<{ up: string; down: string; ink: string; card: string; upFill: string; downFill: string }>;
export const BLAST_VWAP = "BLAST_VWAP";

const DAY_MS = 86_400_000;
/** Px either side of a line that still take hold of it: the library's own reach is 2. */
const REACH = 6;

/** "2d 4h", "3h 15m", "40s": the two largest units of a span. */
export function spanText(ms: number): string {
  const seconds = Math.round(Math.abs(ms) / 1_000);
  const parts = [[Math.floor(seconds / 86_400), "d"], [Math.floor(seconds % 86_400 / 3_600), "h"], [Math.floor(seconds % 3_600 / 60), "m"], [seconds % 60, "s"]] as const;
  const first = parts.findIndex(([count]) => count > 0);
  return first < 0 ? "0m" : parts.slice(first, first + 2).filter(([count]) => count > 0).map(([count, unit]) => `${count}${unit}`).join(" ");
}

/** The four corners of a band around a line, for the pointer to take hold of. */
export function band(from: Coordinate, to: Coordinate): Coordinate[] {
  const length = Math.hypot(to.x - from.x, to.y - from.y) || 1;
  const x = (to.y - from.y) / length * REACH, y = (from.x - to.x) / length * REACH;
  return [{ x: from.x + x, y: from.y + y }, { x: to.x + x, y: to.y + y }, { x: to.x - x, y: to.y - y }, { x: from.x - x, y: from.y - y }];
}

const grip = (from: Coordinate, to: Coordinate) => ({ type: "polygon", attrs: { coordinates: band(from, to) }, styles: { style: "fill", color: "transparent" } });
const stroke = (color: string) => ({ style: "solid", size: 1.5, color });
const chip = ({ card }: DrawingPaint, backgroundColor: string, family: string) => ({
  color: card, backgroundColor, family, size: 12, weight: 600, borderSize: 0, borderRadius: 0, paddingLeft: 6, paddingRight: 6, paddingTop: 4, paddingBottom: 4,
});

/** Half the room a measure's label needs, so it never runs off the plot's sides. */
const LABEL_HALF = 70;
const LABEL_HEIGHT = 30;

function registerOverlays() {
  const own = { needDefaultPointFigure: true, needDefaultXAxisFigure: false, needDefaultYAxisFigure: false };
  registerOverlay<DrawingPaint>({
    ...own, name: DRAWING_STUDIES.line, totalStep: 2,
    createYAxisFigures: ({ chart, overlay, coordinates: [at], yAxis }) => {
      const value = overlay.points[0]?.value;
      if (!at || value === undefined || !yAxis || !overlay.extendData) return [];
      const text = chart.getDecimalFold().format(yAxis.displayValueToText(value, chart.getSymbol()?.pricePrecision ?? 2));
      return [{ type: "text", attrs: { x: 0, y: at.y, text, align: "left", baseline: "middle" }, styles: chip(overlay.extendData, overlay.extendData.ink, chart.getStyles().yAxis.tickText.family), ignoreEvent: true }];
    },
    createPointFigures: ({ overlay, coordinates: [at], bounding }) => {
      if (!at || !overlay.extendData) return [];
      const from = { x: 0, y: at.y }, to = { x: bounding.width, y: at.y };
      return [grip(from, to), { type: "line", attrs: { coordinates: [from, to] }, styles: stroke(overlay.extendData.ink) }];
    },
  });
  registerOverlay<DrawingPaint>({
    ...own, name: DRAWING_STUDIES.trend, totalStep: 3,
    createPointFigures: ({ overlay, coordinates: [from, to] }) => {
      if (!from || !to || !overlay.extendData) return [];
      return [grip(from, to), { type: "line", attrs: { coordinates: [from, to] }, styles: stroke(overlay.extendData.ink) }];
    },
  });
  registerOverlay<DrawingPaint>({
    ...own, name: DRAWING_STUDIES.measure, totalStep: 3,
    createPointFigures: ({ chart, overlay, coordinates: [from, to], bounding }) => {
      const paint = overlay.extendData, [start, end] = overlay.points;
      if (!from || !to || !paint || !start?.value || !end?.value) return [];
      const change = (end.value / start.value - 1) * 100;
      const size = Math.abs(change).toFixed(1);
      const sign = Number(size) === 0 ? "" : change > 0 ? "+" : MINUS;
      const color = change >= 0 ? paint.up : paint.down;
      const time = start.timestamp && end.timestamp ? ` · ${spanText(end.timestamp - start.timestamp)}` : "";
      const middle = (from.x + to.x) / 2;
      // Past the end the viewer dragged to, or inside it where the plot ends.
      const above = to.y <= from.y ? to.y >= LABEL_HEIGHT : to.y > bounding.height - LABEL_HEIGHT;
      return [
        { type: "rect", attrs: { x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), width: Math.abs(to.x - from.x), height: Math.abs(to.y - from.y) }, styles: { style: "fill", color: change >= 0 ? paint.upFill : paint.downFill } },
        { type: "line", attrs: { coordinates: [{ x: middle, y: from.y }, { x: middle, y: to.y }] }, styles: stroke(color) },
        { type: "text", attrs: { x: Math.max(LABEL_HALF, Math.min(bounding.width - LABEL_HALF, middle)), y: to.y + (above ? -6 : 6), text: `${sign}${size}%${time}`, align: "center", baseline: above ? "bottom" : "top" },
          styles: chip(paint, color, chart.getStyles().yAxis.tickText.family) },
      ];
    },
  });
}

/**
 * Each day's average price weighted by volume, from 00:00 UTC. What a bar's trades paid is its
 * turnover in the shown unit (its volume, in the quote coin), and the coins they bought are that over its price. `firstDay` is the first UTC day whose candles are all here: an average from part of a
 * day is another number, so an earlier day draws none. A finished day leaves out its last candle: the line breaks there
 * instead of dropping to the next day's start.
 */
export function dailyVwap(bars: readonly KLineData[], firstDay: number): { vwap?: number }[] {
  let day = -1, paid = 0, bought = 0;
  return bars.map((bar, index) => {
    const now = Math.floor(bar.timestamp / DAY_MS);
    if (now !== day) { day = now; paid = 0; bought = 0; }
    const typical = (bar.high + bar.low + bar.close) / 3;
    if (now < firstDay) return {};
    const spent = bar.turnover ?? bar.volume ?? 0;
    if (typical > 0) { paid += spent; bought += spent / typical; }
    const next = bars[index + 1];
    if (next && Math.floor(next.timestamp / DAY_MS) !== now) return {};
    return bought > 0 ? { vwap: paid / bought } : {};
  });
}

let registered = false;
/** The Draw menu's overlays and the VWAP indicator, once per page. */
export function registerDrawings() {
  if (registered) return;
  registered = true;
  registerOverlays();
  registerIndicator<{ vwap?: number }>({
    name: BLAST_VWAP, shortName: "VWAP", series: "price", figures: [{ key: "vwap", title: "VWAP", type: "line" }],
    calc: (bars, { calcParams }) => dailyVwap(bars, Number(calcParams[0] ?? 0)),
  });
}

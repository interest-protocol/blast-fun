import { registerFigure, registerIndicator, registerOverlay, type Coordinate, type IndicatorDrawCallback, type KLineData, type Overlay, type OverlayFigure } from "klinecharts";
import { formatPercentChange } from "#web/components/blast-ui/kit/Delta.tsx";
import type { DrawTool } from "#web/components/blast-ui/blocks/coin/chart-drawings.ts";

/** The library's names for each tool's drawing. */
export const DRAWING_STUDIES: Record<DrawTool, string> = { line: "blastDrawLine", trend: "blastDrawTrend", measure: "blastDrawMeasure" };
export type DrawingPaint = Readonly<{ up: string; down: string; ink: string; card: string; upFill: string; downFill: string }>;
/** `timeOf`: when a point is, while longer candles than it was placed on have hold of it. */
type DrawingData = DrawingPaint & Readonly<{ timeOf?: (id: string, index: number, timestamp: number) => number }>;
/** A filled box no press can meet: one the library is only told to ignore still counts as clicked, and keeps a drawing picked. */
const FILL = "blastDrawFill";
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
/** A phone's drawings are only looked at: a tap on one is the chart's. */
const figuresOf = ({ lock }: Pick<Overlay, "lock">, figures: OverlayFigure[]) => lock ? figures.map(figure => ({ ...figure, ignoreEvent: true })) : figures;
const stroke = (color: string) => ({ style: "solid", size: 1.5, color });
const chip = ({ card }: DrawingPaint, backgroundColor: string, family: string) => ({
  color: card, backgroundColor, family, size: 12, weight: 600, borderSize: 0, borderRadius: 0, paddingLeft: 6, paddingRight: 6, paddingTop: 4, paddingBottom: 4,
});

/** Half the room a measure's label needs, so it never runs off the plot's sides. */
const LABEL_HALF = 70;
const LABEL_HEIGHT = 30;

export function measureFigures(overlay: Pick<Overlay<DrawingData>, "id" | "lock" | "points" | "extendData">, [from, to]: readonly Coordinate[], bounding: Readonly<{ width: number; height: number }>, family: string): OverlayFigure[] {
  const paint = overlay.extendData, [start, end] = overlay.points;
  if (!from || !to || !paint || !start?.value || !end?.value) return [];
  const left = Math.min(from.x, to.x), right = Math.max(from.x, to.x);
  if (right < 0 || left > bounding.width || Math.max(from.y, to.y) < 0 || Math.min(from.y, to.y) > bounding.height) return [];
  const change = (end.value / start.value - 1) * 100;
  const color = change >= 0 ? paint.up : paint.down;
  const [began, ended] = [start.timestamp, end.timestamp].map((timestamp, index) => timestamp && (paint.timeOf?.(overlay.id, index, timestamp) ?? timestamp));
  const time = began && ended ? ` · ${spanText(ended - began)}` : "";
  const middle = (from.x + to.x) / 2;
  // Past the end the viewer dragged to, or inside it where the plot ends.
  const above = to.y <= from.y ? to.y >= LABEL_HEIGHT : to.y > bounding.height - LABEL_HEIGHT;
  const corners = [from, { x: to.x, y: from.y }, to, { x: from.x, y: to.y }];
  return figuresOf(overlay, [
    // Taken hold of at its edges and its label. A press inside moves the chart, which a large box would cover.
    { type: FILL, attrs: { x: left, y: Math.min(from.y, to.y), width: right - left, height: Math.abs(to.y - from.y) }, styles: { style: "fill", color: change >= 0 ? paint.upFill : paint.downFill } },
    ...corners.map((corner, index) => grip(corner, corners[(index + 1) % 4]!)),
    { type: FILL, attrs: { x: middle - .75, y: Math.min(from.y, to.y), width: 1.5, height: Math.abs(to.y - from.y) }, styles: { style: "fill", color } },
    { type: "text", attrs: { x: Math.max(LABEL_HALF, Math.min(bounding.width - LABEL_HALF, middle)), y: to.y + (above ? -6 : 6), text: `${formatPercentChange(change)}${time}`, align: "center", baseline: above ? "bottom" : "top" },
      styles: chip(paint, color, family) },
  ]);
}

function registerOverlays() {
  registerFigure<Readonly<{ x: number; y: number; width: number; height: number }>, Readonly<{ color: string }>>({
    name: FILL, checkEventOn: () => false,
    draw: (ctx, { x, y, width, height }, { color }) => { ctx.fillStyle = color; ctx.fillRect(x, y, width, height); },
  });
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
      return figuresOf(overlay, [grip(from, to), { type: "line", attrs: { coordinates: [from, to] }, styles: stroke(overlay.extendData.ink) }]);
    },
  });
  registerOverlay<DrawingPaint>({
    ...own, name: DRAWING_STUDIES.trend, totalStep: 3,
    createPointFigures: ({ overlay, coordinates: [from, to] }) => {
      if (!from || !to || !overlay.extendData) return [];
      return figuresOf(overlay, [grip(from, to), { type: "line", attrs: { coordinates: [from, to] }, styles: stroke(overlay.extendData.ink) }]);
    },
  });
  registerOverlay<DrawingData>({
    ...own, name: DRAWING_STUDIES.measure, totalStep: 3,
    createPointFigures: ({ chart, overlay, coordinates, bounding }) => measureFigures(overlay, coordinates, bounding, chart.getStyles().yAxis.tickText.family),
  });
}

type Vwap = Readonly<{ vwap?: number; ends?: boolean }>;

/**
 * Each day's average price weighted by volume, from 00:00 UTC. What a bar's trades paid is its turnover in the shown
 * unit (its volume, in the quote coin). The coins they bought are `bought`, or that over its price where the read did not say. `firstDay` is the first UTC day whose candles are all here: an average from part of a
 * day is another number, so an earlier day draws none. `ends`: the day's last candle, where the
 * line breaks instead of dropping to the next day's start.
 */
export function dailyVwap(bars: readonly (KLineData & Readonly<{ bought?: number }>)[], firstDay: number): Vwap[] {
  let day = -1, paid = 0, coins = 0;
  return bars.map((bar, index) => {
    const now = Math.floor(bar.timestamp / DAY_MS);
    if (now !== day) { day = now; paid = 0; coins = 0; }
    const typical = (bar.high + bar.low + bar.close) / 3;
    if (now < firstDay) return {};
    const spent = bar.turnover ?? bar.volume ?? 0;
    if (typical > 0) { paid += spent; coins += bar.bought ?? spent / typical; }
    if (!(coins > 0)) return {};
    const next = bars[index + 1];
    return { vwap: paid / coins, ...(next && Math.floor(next.timestamp / DAY_MS) !== now && { ends: true }) };
  });
}

/** The line's runs of candles from `from` to `to`, one for each day in view. */
export function vwapRuns(averages: readonly Vwap[], from: number, to: number): Readonly<{ index: number; value: number }>[][] {
  const runs: { index: number; value: number }[][] = [];
  let open = false;
  for (let index = Math.max(0, from); index < Math.min(averages.length, to); index++) {
    const { vwap, ends = false } = averages[index]!;
    if (vwap === undefined) { open = false; continue; }
    if (!open) runs.push([]);
    runs.at(-1)!.push({ index, value: vwap });
    open = !ends;
  }
  return runs;
}

/** Draws every day in view. The library draws no line from one candle, so a day with one, or one in view, gets a mark as wide as it. */
const drawVwap: IndicatorDrawCallback<Vwap, unknown, unknown> = ({ ctx, chart, indicator, xAxis, yAxis }) => {
  const line = indicator.styles?.lines?.[0];
  const { realFrom, realTo } = chart.getVisibleRange();
  ctx.strokeStyle = line?.color ?? "";
  ctx.lineWidth = line?.size ?? 1;
  ctx.lineJoin = "round";
  // One candle past each side, so the line runs on to the plot's edges.
  for (const run of vwapRuns(indicator.result, realFrom - 1, realTo + 1)) {
    const points = run.map(({ index, value }) => ({ x: xAxis.convertToPixel(index), y: yAxis.convertToPixel(value) }));
    const half = points.length === 1 ? Math.max(2, chart.getBarSpace().halfGapBar) : 0;
    ctx.beginPath();
    ctx.moveTo(points[0]!.x - half, points[0]!.y);
    for (const { x, y } of points) ctx.lineTo(x + half, y);
    ctx.stroke();
  }
  return true;
};

let registered = false;
/** The Draw menu's overlays and the VWAP indicator, once per page. */
export function registerDrawings() {
  if (registered) return;
  registered = true;
  registerOverlays();
  registerIndicator<Vwap>({
    name: BLAST_VWAP, shortName: "VWAP", series: "price", figures: [{ key: "vwap", title: "VWAP", type: "line" }],
    calc: (bars, { calcParams }) => dailyVwap(bars, Number(calcParams[0] ?? 0)),
    draw: drawVwap,
  });
}

import type { CandleInterval } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import { paintMarks, traderMarks } from "./trader-marks.ts";
import { registerIndicator } from "klinecharts";
import type { TradeLevel } from "./trade-levels.ts";

export const BLAST_LEVELS = "blastLargeTrades";
export type LevelStudy = Readonly<{
  levels: readonly TradeLevel[];
  interval: CandleInterval;
  floor: number;
  colors: Readonly<{ up: string; down: string; card: string; ink: string; family: string }>;
}>;

/** Separate the labels without moving the actual prices. Merge only identical cohort levels. */
export function levelLabels(levels: readonly TradeLevel[], pixel: (price: number) => number, bottom: number) {
  const visible = levels.map(level => ({ ...level, y: pixel(level.value), both: false, center: 0 }))
    .filter(({ y }) => y >= 0 && y <= bottom).sort((a, b) => a.y - b.y);
  const placed: typeof visible = [];
  for (const level of visible) {
    const shared = level.group && placed.find(other => other.group && other.value === level.value && other.side === level.side);
    if (shared) shared.both = true;
    else placed.push(level);
  }
  // Work up from the bottom after the forward pass, so a cluster at either edge fits.
  const capacity = Math.max(0, Math.floor((bottom - 31) / 23));
  const labeled = placed.slice(0, capacity);
  let next = 43;
  for (const level of labeled) {
    level.center = Math.max(next, level.y);
    next = level.center + 23;
  }
  next = bottom - 11;
  for (let i = labeled.length - 1; i >= 0; i--) {
    placed[i].center = Math.min(next, placed[i].center);
    next = placed[i].center - 23;
  }
  return placed;
}

/** First free stretch, keeping the right edge clear for the open candle. */
export function labelStart(width: number, labelWidth: number, bars: readonly number[], padding: number) {
  const last = width - 32 - labelWidth;
  let best = 4;
  let fewest = Infinity;
  let end = 0;
  for (let i = 0; i <= bars.length; i++) {
    const left = i === 0 ? 4 : Math.max(4, bars[i - 1] + padding);
    if (left > last) break;
    while (end < bars.length && bars[end] < left + labelWidth + padding) end++;
    if (end === i) return left;
    if (end - i < fewest) {
      best = left;
      fewest = end - i;
    }
  }
  return best;
}

function paintLines(ctx: CanvasRenderingContext2D, labels: ReturnType<typeof levelLabels>, width: number, colors: LevelStudy["colors"]) {
  ctx.setLineDash([4, 4]);
  ctx.globalAlpha = .8;
  ctx.lineWidth = 1;
  for (const { side, y } of labels) {
    ctx.strokeStyle = side === "buy" ? colors.up : colors.down;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  ctx.globalAlpha = 1;
}

/** No price figures: the study can never squeeze the candles or expand a manual zoom. */
export function registerLevelStudy() {
  registerIndicator<unknown, unknown, LevelStudy>({
    name: BLAST_LEVELS,
    precision: 16,
    figures: [],
    calc: () => [],
    createTooltipDataSource: () => ({ name: "", calcParamsText: "", features: [], legends: [] }),
    draw: ({ chart, ctx, indicator, bounding, xAxis, yAxis }) => {
      const { levels, interval, floor, colors } = indicator.extendData;
      const bottom = bounding.height - floor;
      if (bottom <= 0) return true;
      const labels = levelLabels(levels, value => yAxis.convertToPixel(value), bottom);
      const bars = chart.getDataList();
      const { realFrom, realTo } = chart.getVisibleRange();
      const padding = chart.getBarSpace().halfGapBar + 4;
      const positions = new Map<number, number>();
      const visible = [];
      for (let i = Math.max(0, realFrom); i < Math.min(realTo, bars.length); i++) {
        const bar = bars[i];
        const x = xAxis.convertToPixel(i);
        if ((bar.volume ?? 0) > 0) positions.set(bar.timestamp, x);
        visible.push({ x, high: yAxis.convertToPixel(bar.high), low: yAxis.convertToPixel(bar.low) });
      }
      const marks = traderMarks(levels, interval, positions, price => yAxis.convertToPixel(price), bottom);
      ctx.save();
      paintLines(ctx, labels, bounding.width, colors);
      paintMarks(ctx, marks, colors);
      ctx.font = "600 11px " + colors.family;
      ctx.textBaseline = "middle";
      for (const { side, y, center, label, group, both } of labels) {
        if (!center) continue;
        const color = side === "buy" ? colors.up : colors.down;
        const prefix = both ? "Both" : group ?? (levels.some(l => l.group) ? "Large" : "Avg");
        const text = prefix + " " + side + "  " + label;
        const width = Math.ceil(ctx.measureText(text).width) + 14;
        const blocked = visible.filter(bar => bar.high <= center + 12 && bar.low >= center - 12)
          .map(bar => bar.x).concat(marks.filter(mark => Math.abs(mark.y - center) < 20).map(mark => mark.x))
          .sort((a, b) => a - b);
        const left = labelStart(bounding.width, width, blocked, padding);
        const end = left + width;
        ctx.strokeStyle = color;
        ctx.beginPath();
        ctx.moveTo(end + 10, y);
        ctx.lineTo(end, center);
        ctx.stroke();
        ctx.globalAlpha = 1;
        ctx.fillStyle = colors.card;
        ctx.fillRect(left, center - 10, width, 20);
        ctx.fillStyle = color;
        ctx.fillRect(left, center - 7, 2, 14);
        ctx.fillStyle = colors.ink;
        ctx.fillText(text, left + 7, center);
      }
      ctx.restore();
      return true;
    },
  });
}

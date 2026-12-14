import { registerIndicator } from "klinecharts";
import type { TradeLevel } from "./trade-levels.ts";

export const BLAST_LEVELS = "blastLargeTrades";
export type LevelStudy = Readonly<{
  levels: readonly TradeLevel[];
  floor: number;
  colors: Readonly<{ up: string; down: string; card: string; ink: string; family: string }>;
}>;

/** Keep the lines at their exact levels. Separate just the labels when the two fills nearly coincide. */
export function levelLabels(levels: readonly TradeLevel[], pixel: (price: number) => number, bottom: number) {
  const visible = levels.map(level => ({ ...level, y: pixel(level.value) }))
    .filter(({ y }) => y >= 0 && y <= bottom).sort((a, b) => a.y - b.y);
  const clamp = (y: number) => Math.min(bottom - 11, Math.max(43, y));
  const [first, second] = visible;
  if (first && second && clamp(second.y) - clamp(first.y) < 23) {
    const top = Math.min(bottom - 34, clamp((first.y + second.y - 23) / 2));
    return [{ ...first, center: top }, { ...second, center: top + 23 }];
  }
  return visible.map(level => ({ ...level, center: clamp(level.y) }));
}

/** First free stretch, keeping the right edge clear for the open candle. */
export function labelStart(width: number, labelWidth: number, bars: readonly number[], padding: number) {
  let left = 4;
  for (const x of bars) {
    if (x + padding < left) continue;
    if (x - padding >= left + labelWidth) return left;
    left = x + padding;
    if (left + labelWidth > width - 32) return 4;
  }
  return left;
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
      const { levels, floor, colors } = indicator.extendData;
      const bottom = bounding.height - floor;
      if (bottom < 80) return true;
      const labels = levelLabels(levels, value => yAxis.convertToPixel(value), bottom);
      const bars = chart.getDataList();
      const { realFrom, realTo } = chart.getVisibleRange();
      const padding = chart.getBarSpace().halfGapBar + 4;
      ctx.save();
      ctx.font = "600 11px " + colors.family;
      ctx.textBaseline = "middle";
      for (const { side, y, center, label } of labels) {
        const color = side === "buy" ? colors.up : colors.down;
        const text = "Avg " + side + "  " + label;
        const width = Math.ceil(ctx.measureText(text).width) + 14;
        const blocked: number[] = [];
        for (let i = Math.max(0, realFrom); i < Math.min(realTo, bars.length); i++) {
          const bar = bars[i];
          if (bar && yAxis.convertToPixel(bar.high) <= center + 12 && yAxis.convertToPixel(bar.low) >= center - 12) {
            blocked.push(xAxis.convertToPixel(i));
          }
        }
        const left = labelStart(bounding.width, width, blocked, padding);
        const end = left + width;
        ctx.strokeStyle = color;
        ctx.globalAlpha = .8;
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(Math.max(0, left - 6), y);
        ctx.moveTo(end + 10, y);
        ctx.lineTo(bounding.width, y);
        ctx.stroke();
        ctx.setLineDash([]);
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

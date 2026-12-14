import { candleBucketStart, type CandleInterval } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import type { TradeLevel } from "./trade-levels.ts";

type Mark = { x: number; y: number; side: TradeLevel["side"]; smart: boolean; top: boolean };

/** Only attach a fill to its own candle. A compressed gap must never shift a marker to the next trade. */
export function traderMarks(levels: readonly TradeLevel[], interval: CandleInterval, positions: Map<number, number>,
  pixel: (value: number) => number, bottom: number) {
  const marks = new Map<string, Mark>();
  for (const level of levels) {
    for (const fill of level.marks ?? []) {
      const x = positions.get(candleBucketStart(interval, fill.timestampMs));
      const y = pixel(fill.value);
      if (x === undefined || y < 36 || y > bottom - 6) continue;
      const key = [x, Math.round(y / 8), level.side].join(":");
      const mark = marks.get(key) ?? { x, y, side: level.side, smart: false, top: false };
      if (level.group === "Smart") mark.smart = true;
      if (level.group === "Top 10%") mark.top = true;
      marks.set(key, mark);
    }
  }
  // Separate opposite fills in the same candle without changing their prices.
  const result = [...marks.values()];
  return result.map(mark => {
    const paired = result.some(other => other.x === mark.x && other.side !== mark.side && Math.abs(other.y - mark.y) < 14);
    return paired ? { ...mark, x: mark.x + (mark.side === "buy" ? -8 : 8) } : mark;
  });
}

export function paintMarks(ctx: CanvasRenderingContext2D, marks: Mark[], colors: { up: string; down: string; card: string }) {
  ctx.save();
  for (const { x, y, side, top, smart } of marks) {
    ctx.fillStyle = side === "buy" ? colors.up : colors.down;
    ctx.strokeStyle = colors.card;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    if (top) {
      ctx.moveTo(x, y - 6);
      ctx.lineTo(x + 6, y);
      ctx.lineTo(x, y + 6);
      ctx.lineTo(x - 6, y);
      ctx.closePath();
    } else ctx.arc(x, y, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    const d = side === "buy" ? -1 : 1;
    ctx.moveTo(x - 2, y - d);
    ctx.lineTo(x, y + d);
    ctx.lineTo(x + 2, y - d);
    ctx.stroke();
    if (top && smart) {
      ctx.beginPath();
      ctx.arc(x, y, 8, 0, Math.PI * 2);
      ctx.strokeStyle = ctx.fillStyle;
      ctx.stroke();
    }
  }
  ctx.restore();
}

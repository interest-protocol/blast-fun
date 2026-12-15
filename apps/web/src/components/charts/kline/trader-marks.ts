import { candleBucketStart, type CandleInterval } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import type { TradeLevel } from "./trade-levels.ts";

type Mark = { x: number; y: number; side: TradeLevel["side"]; smart: boolean; top: boolean; large?: boolean; split?: boolean; dim?: boolean };

/** Only attach a fill to its own candle. A compressed gap must never shift a marker to the next trade. */
export function traderMarks(levels: readonly TradeLevel[], interval: CandleInterval, positions: Map<number, number>,
  pixel: (value: number) => number, bottom: number, width: number) {
  const marks = new Map<string, Mark>();
  for (const level of levels) {
    for (const fill of level.marks ?? []) {
      const x = positions.get(candleBucketStart(interval, fill.timestampMs));
      const y = pixel(fill.value);
      if (x === undefined || x <= 6 || x >= width - 8 || y < 36 || y > bottom - 6) continue;
      const key = [x, Math.round(y / 8), level.side].join(":");
      const mark = marks.get(key) ?? { x, y, side: level.side, smart: false, top: false };
      applyFocus(mark, level, marks.has(key));
      if (level.group === "Smart") mark.smart = true;
      if (level.group === "Top 10%") mark.top = true;
      if (!level.group) mark.large = true;
      marks.set(key, mark);
    }
  }
  return splitMarks(marks);
}

function splitMarks(marks: Map<string, Mark>) {
  // Split overlapping glyphs down the middle. Neither half can move to a neighboring candle.
  for (const mark of marks.values()) {
    const row = Math.round(mark.y / 8);
    const opposite = mark.side === "buy" ? "sell" : "buy";
    for (let i = row - 2; i <= row + 2; i++) {
      const match = marks.get([mark.x, i, opposite].join(":"));
      if (match && Math.abs(match.y - mark.y) < 14) mark.split = true;
    }
  }
  return [...marks.values()];
}

function overlaps(mark: Mark, other: Mark) {
  return Math.abs(other.x - mark.x) < 16 && Math.abs(other.y - mark.y) < 16
    && !(mark.split && other.split && mark.x === other.x && mark.side !== other.side);
}

// Try another real fill if the newest one blocks an entire group.
// Search at most three groups, stopping as soon as all are represented.
function groupRepresentatives(active: Mark[], limit: number) {
  const groups = (["smart", "top", "large"] as const)
    .map(key => ({ key, fills: active.filter(mark => mark[key]) }))
    .filter(group => group.fills.length)
    .sort((a, b) => a.fills.length - b.fills.length || b.fills[0].x - a.fills[0].x);
  const picked: Mark[] = [];
  let best: Mark[] = [];
  let covered = 0;
  function choose(index: number, count: number): boolean {
    if (count + groups.length - index <= covered) return false;
    const group = groups[index];
    if (!group) {
      best = picked.slice();
      covered = count;
      return count === groups.length;
    }
    if (picked.some(mark => mark[group.key])) return choose(index + 1, count + 1);
    if (picked.length < limit) {
      for (const mark of group.fills) {
        if (picked.some(other => overlaps(mark, other))) continue;
        picked.push(mark);
        if (choose(index + 1, count + 1)) return true;
        picked.pop();
      }
    }
    return choose(index + 1, count);
  }
  choose(0, 0);
  return best;
}

export function spacedMarks(marks: Mark[], limit: number) {
  const recent = marks.slice().sort((a, b) => Number(!!a.dim) - Number(!!b.dim) || b.x - a.x);
  // Hovering a group with no visible fills dims everything. Keep the same placements.
  const focused = recent.filter(mark => !mark.dim);
  const active = focused.length ? focused : recent;
  const result = groupRepresentatives(active, limit);
  const fits = (mark: Mark) => !result.some(other => overlaps(mark, other));
  for (const mark of recent) {
    if (result.length >= limit) break;
    if (fits(mark)) result.push(mark);
  }
  return result;
}

export function paintMarks(ctx: CanvasRenderingContext2D, marks: Mark[], colors: { up: string; down: string; card: string }) {
  for (const { x, y, side, top, smart, large, split, dim } of marks) {
    ctx.save();
    if (dim) ctx.globalAlpha = .25;
    if (split) clipHalf(ctx, x, y, side);
    ctx.fillStyle = side === "buy" ? colors.up : colors.down;
    ctx.strokeStyle = colors.card;
    ctx.lineWidth = 1.5;
    shape(ctx, x, y, top, smart);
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
    if (large && (smart || top)) {
      ctx.strokeStyle = ctx.fillStyle;
      ctx.strokeRect(x - 7, y - 7, 14, 14);
    }
    ctx.restore();
  }
}

function clipHalf(ctx: CanvasRenderingContext2D, x: number, y: number, side: Mark["side"]) {
  ctx.beginPath();
  ctx.rect(side === "buy" ? x - 10 : x, y - 10, 10, 20);
  ctx.clip();
}

function shape(ctx: CanvasRenderingContext2D, x: number, y: number, top: boolean, smart: boolean) {
  ctx.beginPath();
  if (top) {
    ctx.moveTo(x, y - 6);
    ctx.lineTo(x + 6, y);
    ctx.lineTo(x, y + 6);
    ctx.lineTo(x - 6, y);
    ctx.closePath();
  } else if (smart) ctx.arc(x, y, 4.5, 0, Math.PI * 2);
  else ctx.rect(x - 4.5, y - 4.5, 9, 9);
}

function applyFocus(mark: Mark, level: TradeLevel, merged: boolean) {
  if (level.dim && !merged) mark.dim = true;
  if (!level.dim) delete mark.dim;
}

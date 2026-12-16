import { candleBucketStart, type CandleInterval } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import type { TradeLevel } from "./trade-levels.ts";

import type { SignalFill as Fill } from "#web/components/blast-ui/blocks/coin/TraderSignals.tsx";
type Mark = { x: number; y: number; side: TradeLevel["side"]; smart: boolean; top: boolean; large?: boolean; dim?: boolean };

export type SignalMark = Mark & { fills: Fill[]; bucket: number; focused?: boolean };

/** Only attach a fill to its own candle. A compressed gap must never shift a marker to the next trade. */
export function traderMarks(levels: readonly TradeLevel[], interval: CandleInterval, positions: Map<number, number>,
  pixel: (value: number) => number, bottom: number, width: number) {
  const marks = new Map<string, SignalMark>();
  for (const level of levels) {
    for (const fill of level.marks ?? []) {
      const bucket = candleBucketStart(interval, fill.timestampMs);
      const x = positions.get(bucket);
      const y = pixel(fill.value);
      if (x === undefined || x <= 6 || x >= width - 8 || y < 36 || y > bottom - 6) continue;
      const key = [bucket, level.side].join(":");
      const mark: SignalMark = marks.get(key) ?? { x, y, bucket, fills: [], side: level.side, smart: false, top: false };
      addSignal(mark, level, fill);
      marks.set(key, mark);
    }
  }
  return [...marks.values()];
}

function addSignal(mark: SignalMark, level: TradeLevel, fill: NonNullable<TradeLevel["marks"]>[number]) {
  const group = level.group === "Smart" ? "Smart Money" : level.group ? "Top Traders" : "Large trades";
  const entry: Fill = { group, timestampMs: fill.timestampMs, trader: fill.trader };
  if (level.dim) mark.fills.push(entry);
  else mark.fills.unshift(entry);
  if (mark.fills.length > 1 && !!level.dim !== !!mark.dim) mark.focused = true;
  applyFocus(mark, level, mark.fills.length > 1);
  if (level.group === "Smart") mark.smart = true;
  if (level.group === "Top 10%") mark.top = true;
  if (!level.group) mark.large = true;
}

function overlaps(mark: Mark, other: Mark) {
  return Math.abs(other.x - mark.x) < 25 && Math.abs(other.y - mark.y) < 25;
}

// Use the same time coordinate as the trade, with separate lanes for each side.
// Keep the full glyph clear of the wick and reserve room for the chart readout.
export function positionSignals(marks: SignalMark[], bars: readonly { x: number; high: number; low: number }[], top: number, bottom: number, width: number) {
  const edges = new Map(bars.map(bar => [bar.x, bar]));
  const candidates: SignalMark[] = [];
  for (const mark of marks) {
    const bar = edges.get(mark.x);
    if (!bar || width < 24) continue;
    const above = Math.round(bar.high) - 16;
    const below = Math.round(bar.low) + 16;
    const slots = mark.side === "buy" ? [below, above] : [above, below];
    const y = slots.find(center => center >= top + 12 && center <= bottom - 12);
    if (y !== undefined) candidates.push({ ...mark, y, fills: mark.fills.slice() });
  }
  const placed = spacedMarks(candidates, width < 460 ? 14 : 24);
  // A single group should not hide every other symbol on shared candles.
  if (!marks.some(mark => mark.dim || mark.focused)) balanceGroups(placed);
  return placed;
}

function balanceGroups(placed: SignalMark[]) {
  const count = new Map<Fill["group"], number>();
  const shown = (fill: Fill) => count.get(fill.group) ?? 0;
  // Account for single-group candles before choosing what to put on shared ones.
  for (const mark of placed.slice().sort((a, b) => a.fills.length - b.fills.length)) {
    mark.fills.sort((a, b) => shown(a) - shown(b) || b.timestampMs - a.timestampMs);
    const first = mark.fills[0];
    count.set(first.group, shown(first) + 1);
  }
}

// Try another real fill if the newest one blocks an entire group.
// Search at most three groups, stopping as soon as all are represented.
function groupRepresentatives<T extends Mark>(active: T[], limit: number) {
  const groups = (["smart", "top", "large"] as const)
    .map(key => ({ key, fills: active.filter(mark => mark[key]) }))
    .filter(group => group.fills.length)
    .sort((a, b) => a.fills.length - b.fills.length || b.fills[0].x - a.fills[0].x);
  const picked: T[] = [];
  let best: T[] = [];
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

export function spacedMarks<T extends Mark>(marks: T[], limit: number) {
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

function applyFocus(mark: Mark, level: TradeLevel, merged: boolean) {
  if (level.dim && !merged) mark.dim = true;
  if (!level.dim) delete mark.dim;
}

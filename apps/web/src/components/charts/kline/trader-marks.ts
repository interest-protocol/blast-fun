import { candleBucketStart, type CandleInterval } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import type { SignalFill as Fill } from "#web/components/blast-ui/blocks/coin/TraderSignals.tsx";
import type { TradeLevel } from "./trade-levels.ts";

type Mark = { hit?: number; x: number; y: number; side: TradeLevel["side"]; smart: boolean; top: boolean; large?: boolean; dim?: boolean };

export type SignalMark = Mark & { fills: Fill[]; bucket: number; stem?: number; anchorX?: number; focused?: boolean };

/** Only attach a fill to its own candle. A compressed gap must never shift a marker to the next trade. */
export function traderMarks(levels: readonly TradeLevel[], interval: CandleInterval, positions: Map<number, number>,
  pixel: (value: number) => number, bottom: number, width: number) {
  const marks = new Map<string, SignalMark>();
  for (const level of levels) {
    for (const fill of level.marks ?? []) {
      const bucket = candleBucketStart(interval, fill.timestampMs);
      const x = positions.get(bucket);
      const y = pixel(fill.value);
      if (x === undefined || x < 0 || x > width || y < 36 || y > bottom - 6) continue;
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
  const entry: Fill = { group, side: level.side, timestampMs: fill.timestampMs, trader: fill.trader, ...(fill.detail && { detail: fill.detail }) };
  if (level.dim) mark.fills.push(entry);
  else mark.fills.unshift(entry);
  if (mark.fills.length > 1 && !!level.dim !== !!mark.dim) mark.focused = true;
  applyFocus(mark, level, mark.fills.length > 1);
  if (level.group === "Smart") mark.smart = true;
  if (level.group === "Top 10%") mark.top = true;
  if (!level.group) mark.large = true;
}

function overlaps(mark: Mark, other: Mark) {
  const distance = mark.hit ?? 28;
  return Math.abs(other.x - mark.x) < distance && Math.abs(other.y - mark.y) < distance;
}

type Wick = { x: number; high: number; low: number };

function pinCenter(side: Mark["side"], bar: Wick, top: number, bottom: number) {
  const above = Math.round(bar.high) - 18;
  const below = Math.round(bar.low) + 18;
  const slots = side === "buy" ? [below, above] : [above, below];
  // A full-height candle can use the nearest edge of the price pane.
  return slots.find(y => y >= top && y <= bottom) ?? (side === "buy" ? bottom : top);
}

function combineSides(pin: SignalMark, other: SignalMark) {
  if (pin.dim && !other.dim) pin.fills.unshift(...other.fills);
  else pin.fills.push(...other.fills);
  pin.smart ||= other.smart;
  pin.top ||= other.top;
  pin.large ||= other.large;
  pin.focused ||= other.focused || !!pin.dim !== !!other.dim;
  if (!other.dim) delete pin.dim;
}

export const signalHitSize = (touch: boolean) => touch ? 44 : 28;

function insetPin(mark: SignalMark, bar: Wick, y: number, hit: number, width: number) {
  const x = Math.max(hit / 2, Math.min(mark.x, width - hit / 2));
  const pin: SignalMark = { ...mark, x, y, hit, fills: mark.fills.slice() };
  if (x !== mark.x) {
    pin.anchorX = mark.x;
    pin.stem = y < bar.high ? bar.high : bar.low;
  }
  return pin;
}

// Pin to the source candle. Opposite sides share one inspector if both targets
// cannot fit between the readout and the volume pane.
export function positionSignals(marks: SignalMark[], bars: readonly Wick[], top: number, bottom: number, width: number, touch = false) {
  const hit = signalHitSize(touch);
  if (bottom - top < hit || width < hit) return [];
  const edges = new Map(bars.map(bar => [bar.x, bar]));
  const candidates: SignalMark[] = [];
  const byTime = new Map<number, SignalMark>();
  for (const mark of marks) {
    const bar = edges.get(mark.x);
    if (!bar) continue;
    const y = pinCenter(mark.side, bar, top + hit / 2, bottom - hit / 2);
    const pin = insetPin(mark, bar, y, hit, width);
    const previous = byTime.get(mark.bucket);
    if (previous && overlaps(pin, previous)) combineSides(previous, pin);
    else {
      byTime.set(mark.bucket, pin);
      candidates.push(pin);
    }
  }
  const limit = width < 460 ? 14 : 24;
  const placed = spacedMarks(candidates, limit, (selected, active) =>
    reserveMissingSides(selected, active, edges, top + hit / 2, bottom - hit / 2, limit));
  if (!marks.some(mark => mark.dim || mark.focused)) balanceGroups(placed);
  return placed;
}

// A buy cannot stand in for the same group's sell. Try another lane on the
// source wick for a missing direction before dropping it in a crowded plot.
function reserveMissingSides(placed: SignalMark[], candidates: SignalMark[], bars: Map<number, Wick>, min: number, max: number, limit: number) {
  const identity = (fill: Fill) => fill.group + fill.side;
  const shown = new Set(placed.flatMap(mark => mark.fills.map(identity)));
  for (const mark of candidates) {
    if (placed.length >= limit) break;
    if (mark.fills.every(fill => shown.has(identity(fill)))) continue;
    const pin = placed.some(other => overlaps(mark, other))
      ? staggeredPin(mark, bars.get(mark.anchorX ?? mark.x)!, placed, min, max)
      : mark;
    if (!pin) continue;
    placed.push(pin);
    for (const fill of pin.fills) shown.add(identity(fill));
  }
}

function staggeredPin(mark: SignalMark, bar: Wick, placed: SignalMark[], min: number, max: number) {
  const gap = (mark.hit ?? 28) + 4;
  const slots = [1, 2].flatMap(lane => {
    const above = { stem: bar.high, y: Math.round(bar.high) - 18 - lane * gap };
    const below = { stem: bar.low, y: Math.round(bar.low) + 18 + lane * gap };
    return mark.side === "buy" ? [below, above] : [above, below];
  });
  for (const slot of slots) {
    const pin = { ...mark, ...slot };
    if (pin.y < min || pin.y > max || placed.some(other => overlaps(pin, other))) continue;
    return pin;
  }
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

export function spacedMarks<T extends Mark>(marks: T[], limit: number, reserve?: (placed: T[], active: T[]) => void) {
  const recent = marks.slice().sort((a, b) => Number(!!a.dim) - Number(!!b.dim) || b.x - a.x);
  // Hovering a group with no visible fills dims everything. Keep the same placements.
  const focused = recent.filter(mark => !mark.dim);
  const active = focused.length ? focused : recent;
  const result = groupRepresentatives(active, limit);
  // Reserve scarce directions before recent repeats consume the display limit.
  reserve?.(result, active);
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

import { candleBucketStart, type CandleInterval } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import type { SignalFill as Fill } from "#web/components/blast-ui/blocks/coin/TraderSignals.tsx";
import type { TradeLevel } from "./trade-levels.ts";

type Mark = { hit?: number; x: number; y: number; side: TradeLevel["side"]; smart: boolean; whale: boolean; dim?: boolean };

export type SignalMark = Mark & { fills: Fill[]; bucket: number; stem?: number; anchorX?: number; focused?: boolean };

/**
 * Only attach a fill to its own candle. A compressed gap must never shift a marker to the next trade. A fill at the very
 * top still counts: `positionSignals` moves its pin clear of the readout.
 */
export function traderMarks(levels: readonly TradeLevel[], interval: CandleInterval, positions: Map<number, number>,
  pixel: (value: number) => number, bottom: number, width: number) {
  const marks = new Map<string, SignalMark>();
  for (const level of levels) {
    for (const fill of level.marks ?? []) {
      const bucket = candleBucketStart(interval, fill.timestampMs);
      const x = positions.get(bucket);
      const y = pixel(fill.value);
      if (x === undefined || x < 0 || x > width || y < 0 || y > bottom - 6) continue;
      const key = [bucket, level.side].join(":");
      const mark: SignalMark = marks.get(key) ?? { x, y, bucket, fills: [], side: level.side, smart: false, whale: false };
      addSignal(mark, level, fill);
      marks.set(key, mark);
    }
  }
  return [...marks.values()];
}

function addSignal(mark: SignalMark, level: TradeLevel, fill: NonNullable<TradeLevel["marks"]>[number]) {
  const group = level.group ?? "Whale";
  const entry: Fill = { group, side: level.side, timestampMs: fill.timestampMs, trader: fill.trader, ...(fill.detail && { detail: fill.detail }) };
  if (level.dim) mark.fills.push(entry);
  else mark.fills.unshift(entry);
  if (mark.fills.length > 1 && !!level.dim !== !!mark.dim) mark.focused = true;
  applyFocus(mark, level, mark.fills.length > 1);
  if (group === "Smart Money") mark.smart = true;
  else mark.whale = true;
}

function overlaps(mark: Mark, other: Mark) {
  const distance = mark.hit ?? 28;
  return Math.abs(other.x - mark.x) < distance && Math.abs(other.y - mark.y) < distance;
}

type Wick = { x: number; high: number; low: number };

/** The box a key level's name covers at the plot's right edge. */
export type NameBox = Readonly<{ top: number; bottom: number; left: number; right: number }>;

/** The space a mark takes, with a little air: its sides on the plot, and its reach from its centre toward the candle (`near`) and away from it (`far`). */
type MarkSpace = Readonly<{ left: number; right: number; near: number; far: number }>;

/** Whether a mark centred at `y` covers a name; `step` is the way from its candle: 1 down, -1 up. */
function covers(y: number, step: 1 | -1, { left, right, near, far }: MarkSpace, box: NameBox): boolean {
  const [above, below] = step > 0 ? [near, far] : [far, near];
  return right > box.left && left < box.right && y + below > box.top && y - above < box.bottom;
}

/** Slide a mark outward past the names it would cover: "Your entry" sits on the very candle of the trader's own buy. */
export function pastNames(from: number, step: 1 | -1, space: MarkSpace, names: readonly NameBox[]): number {
  let y = from;
  for (const box of names.slice().sort((a, b) => step * (a.top - b.top))) {
    if (covers(y, step, space, box)) y = Math.round(step > 0 ? box.bottom + space.near : box.top - space.near);
  }
  return y;
}

/** Half a drawn pin and a little air. */
const PIN_CLEAR = 16;
const pinSpace = (x: number): MarkSpace => ({ left: x - PIN_CLEAR, right: x + PIN_CLEAR, near: PIN_CLEAR, far: PIN_CLEAR });

/** Px a mark may step sideways past a word: a long line's name. */
export const SIDESTEP = 132;

type PinRoom = Readonly<{ top: number; bottom: number; width: number; names: readonly NameBox[]; bars: readonly Wick[]; halfBar: number; /** Px a pin keeps to the plot's sides: half its touch target. */ edge: number }>;

/** Over or under its candle past the words there, else beside a word that leaves no room past it; the edge of the pane when even that is full. */
function pinCenter(side: Mark["side"], bar: Wick, x: number, room: PinRoom): Readonly<{ x: number; y: number }> {
  const { top, bottom, width, names, bars, halfBar, edge } = room;
  const beside = names.filter((box) => x + PIN_CLEAR > box.left && x - PIN_CLEAR < box.right)
    .flatMap((box) => [box.left - PIN_CLEAR, box.right + PIN_CLEAR])
    .filter((at) => at >= edge && at <= width - edge && Math.abs(at - x) <= SIDESTEP)
    .sort((a, b) => Math.abs(a - x) - Math.abs(b - x));
  for (const at of [x, ...beside]) {
    // Stepped aside, it stands over the candles there.
    const met = at === x ? [bar] : [bar, ...bars.filter((other) => Math.abs(other.x - at) < PIN_CLEAR + halfBar)];
    const above = pastNames(Math.round(Math.min(...met.map(({ high }) => high))) - 18, -1, pinSpace(at), names);
    const below = pastNames(Math.round(Math.max(...met.map(({ low }) => low))) + 18, 1, pinSpace(at), names);
    const y = (side === "buy" ? [below, above] : [above, below]).find((slot) => slot >= top && slot <= bottom);
    if (y !== undefined) return { x: at, y };
  }
  // A full-height candle can use the nearest edge of the price pane.
  return { x, y: side === "buy" ? bottom : top };
}

function combineSides(pin: SignalMark, other: SignalMark) {
  if (pin.dim && !other.dim) pin.fills.unshift(...other.fills);
  else pin.fills.push(...other.fills);
  pin.smart ||= other.smart;
  pin.whale ||= other.whale;
  pin.focused ||= other.focused || !!pin.dim !== !!other.dim;
  if (!other.dim) delete pin.dim;
}

export const signalHitSize = (touch: boolean) => touch ? 44 : 28;

/** A pin away from its wick, sideways or past a name, keeps a stem to it. */
function insetPin(mark: SignalMark, bar: Wick, x: number, y: number, hit: number) {
  const pin: SignalMark = { ...mark, x, y, hit, fills: mark.fills.slice() };
  if (x !== mark.x) pin.anchorX = mark.x;
  if (x !== mark.x || y < bar.high - 19 || y > bar.low + 19) pin.stem = y < bar.high ? bar.high : bar.low;
  return pin;
}

// Pin to the source candle. Opposite sides share one inspector if both targets
// cannot fit between the readout and the volume pane.
export function positionSignals(marks: SignalMark[], bars: readonly Wick[], top: number, bottom: number, width: number, touch = false, names: readonly NameBox[] = [], halfBar = 0) {
  const hit = signalHitSize(touch), limit = width < 460 ? 14 : 24;
  if (bottom - top < hit || width < hit) return [];
  const place = (words: readonly NameBox[]) => placeSignals(marks, bars, { top, bottom, width, names: words, bars, halfBar, edge: hit / 2 }, hit, limit);
  const placed = names.length ? keepAll(place(names), place([]), limit) : place(names);
  if (!marks.some(mark => mark.dim || mark.focused)) balanceGroups(placed);
  return placed;
}

const sameFill = (pin: SignalMark, other: SignalMark) => {
  const fills = new Set(pin.fills);
  return other.fills.some(fill => fills.has(fill));
};

/** Making room for the words can push one pin onto another. The one lost for it, and those in its way, stand where they do without the words (`bare`). */
function keepAll(clear: SignalMark[], bare: readonly SignalMark[], limit: number): SignalMark[] {
  let placed = clear;
  for (const pin of bare) {
    if (placed.length >= limit || placed.some(other => sameFill(pin, other))) continue;
    const blocked = placed.filter(other => overlaps(pin, other));
    // A single bare pin can contain both blocked sides, or a side still standing elsewhere.
    const back = bare.filter(before => blocked.some(other => sameFill(before, other)));
    const restored = new Set(back.flatMap(before => before.fills));
    const replaces = (other: SignalMark) => other.fills.some(fill => restored.has(fill));
    if (!blocked.every(replaces)) continue;
    // A pin combined beside a name may have only one side in the bare layout.
    if (placed.some(other => replaces(other) && other.fills.some(fill => !restored.has(fill)))) continue;
    const rest = placed.filter(other => !replaces(other));
    if (rest.length + back.length < limit && !back.some(before => rest.some(other => overlaps(before, other)))) {
      placed = [...rest, ...back, pin];
    }
  }
  return placed;
}

function placeSignals(marks: readonly SignalMark[], bars: readonly Wick[], { top, bottom, ...room }: PinRoom, hit: number, limit: number) {
  const edges = new Map(bars.map(bar => [bar.x, bar]));
  const candidates: SignalMark[] = [];
  const byTime = new Map<number, SignalMark>();
  for (const mark of marks) {
    const bar = edges.get(mark.x);
    if (!bar) continue;
    const x = Math.max(hit / 2, Math.min(mark.x, room.width - hit / 2));
    const spot = pinCenter(mark.side, bar, x, { ...room, top: top + hit / 2, bottom: bottom - hit / 2 });
    const pin = insetPin(mark, bar, spot.x, spot.y, hit);
    const previous = byTime.get(mark.bucket);
    if (previous && overlaps(pin, previous)) combineSides(previous, pin);
    else {
      byTime.set(mark.bucket, pin);
      candidates.push(pin);
    }
  }
  return spacedMarks(candidates, limit, (selected, active) =>
    reserveMissingSides(selected, active, edges, top + hit / 2, bottom - hit / 2, limit, room.names));
}

// A buy cannot stand in for the same group's sell. Try another lane on the
// source wick for a missing direction before dropping it in a crowded plot.
function reserveMissingSides(placed: SignalMark[], candidates: SignalMark[], bars: Map<number, Wick>, min: number, max: number, limit: number, names: readonly NameBox[]) {
  const identity = (fill: Fill) => fill.group + fill.side;
  const shown = new Set(placed.flatMap(mark => mark.fills.map(identity)));
  for (const mark of candidates) {
    if (placed.length >= limit) break;
    if (mark.fills.every(fill => shown.has(identity(fill)))) continue;
    const pin = placed.some(other => overlaps(mark, other))
      ? staggeredPin(mark, bars.get(mark.anchorX ?? mark.x)!, placed, min, max, names)
      : mark;
    if (!pin) continue;
    placed.push(pin);
    for (const fill of pin.fills) shown.add(identity(fill));
  }
}

function staggeredPin(mark: SignalMark, bar: Wick, placed: SignalMark[], min: number, max: number, names: readonly NameBox[]) {
  const gap = (mark.hit ?? 28) + 4;
  const slots = [1, 2].flatMap(lane => {
    const above = { stem: bar.high, y: Math.round(bar.high) - 18 - lane * gap };
    const below = { stem: bar.low, y: Math.round(bar.low) + 18 + lane * gap };
    return mark.side === "buy" ? [below, above] : [above, below];
  });
  for (const slot of slots) {
    const pin = { ...mark, ...slot };
    pin.y = pastNames(pin.y, pin.y < bar.high ? -1 : 1, pinSpace(pin.x), names);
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
// Search at most two groups, stopping as soon as all are represented.
function groupRepresentatives<T extends Mark>(active: T[], limit: number) {
  const groups = (["smart", "whale"] as const)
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

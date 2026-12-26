import { packEnclose, packSiblings } from "d3-hierarchy";

/**
 * Where every bubble on a wallet map sits. A bubble's area is its balance. The bubbles together cover a
 * fixed part of the frame, so a coin with few holders and one with two hundred both fill it. The wallets of
 * a group stay side by side and the group settles near the middle.
 *
 * It runs once per answer, in a few milliseconds and with no running simulation. The same answer always gives
 * the same map, and a later one starts from where each wallet already was.
 */

/** The frame shapes a map can take, as width over height. A few fixed ones, so a small resize moves nothing. */
export const SHAPES = [.8, 1, 1.15, 1.3, 1.5, 1.75] as const;
export type Shape = (typeof SHAPES)[number];

/** The frame's units. The height is always `HEIGHT`, so a radius means the same on every screen. */
export const HEIGHT = 100;
export type Frame = Readonly<{ width: number; height: number }>;

export type BubbleInput = Readonly<{
  id: string;
  /** What the bubble's area stands for. */
  size: number;
  /** The wallets it is drawn with, by one key. */
  group?: string;
  /** Always large enough to find: a payment ends at it. */
  tied?: boolean;
}>;
export type Bubble = Readonly<{ id: string; x: number; y: number; r: number }>;
export type BubbleLayout = Readonly<{
  bubbles: ReadonlyMap<string, Bubble>; frame: Frame; groups: ReadonlyMap<string, string>;
  /** Radius over the root of a size: as drawn, and as `fittingScale` first gave it, which a refresh is held against. */
  scale: number; fitting: number;
  /** Counts the layouts that moved a bubble, so what is drawn between bubbles knows to come in again. */
  turn: number;
}>;

/** The part of the frame the bubbles cover, with the room around them. */
const COVER = .7;
/** One holder of most of the supply still leaves the others room. */
const LARGEST = .34;
const LEAST = .55;
const LEAST_TIED = 1.35;
/** Between two bubbles, between two wallets of a group (the line and its arrow need it), and around a group. */
const GAP = .7;
const LINE = 3.4;
const MARGIN = 1.6;
/** Clear space inside the frame, so no bubble leans on its edge. */
const EDGE = 2;
const TICKS = 30;
/** Then, for as long as any two bubbles touch, only pushing them apart. */
const REST = 48;
const TOUCHING = .05;
/** A frame too tight for them all is tried again with every bubble this much smaller, a few times at most. */
const TIGHTER = .96;
const TRIES = 8;
/** A refresh that would resize every bubble by less than this keeps the scale it had. */
const STEADY = .08;

/** The zoom buttons' corner, as discs nothing settles on: how far in from the right and from the foot, and how large. */
const BUTTONS = [[5, 5, 6], [14, 5, 6], [20, 4, 4.5]] as const;
/** The same buttons at the same size take more of a phone's narrower frame. */
const BUTTONS_NARROW = [[6, 6, 8], [17, 6, 8], [25, 5, 6.5]] as const;

/** What they take of the frame. */
const CORNER = { wide: 260, narrow: 440 };
const narrow = (frame: Frame) => frame.width < frame.height;

type Body = { x: number; y: number; r: number; members: { id: string; r: number; dx: number; dy: number }[] };

export const frameOf = (shape: Shape): Frame => ({ width: HEIGHT * shape, height: HEIGHT });

/** What the page keeps above and below a map that is read in one look, and the least and most a map is tall. */
const AROUND = 250;
const SHORTEST = 340;
const TALLEST = 640;
/** Narrower than this the map is a phone's: taller than wide, so the bubbles get the room. */
const NARROW = 480;

/** The shape that shows the whole map at once in this width and window. */
export function shapeFor(width: number, viewport: number): Shape {
  if (width < NARROW) return SHAPES[0];
  const height = clamp(viewport - AROUND, SHORTEST, TALLEST);
  return SHAPES.reduce((best, shape) => Math.abs(width / shape - height) < Math.abs(width / best - height) ? shape : best);
}

const clamp = (value: number, low: number, high: number) => low > high ? (low + high) / 2 : Math.max(low, Math.min(high, value));

function bodies(items: readonly BubbleInput[], scale: number, frame: Frame): Body[] {
  const most = LARGEST * Math.min(frame.width, frame.height);
  const radius = ({ size, tied }: BubbleInput) => Math.min(most, Math.max(tied ? LEAST_TIED : LEAST, scale * Math.sqrt(Math.max(size, 0))));
  const grouped = new Map<string, BubbleInput[]>();
  const loose: Body[] = [];
  for (const item of items) {
    if (item.group) grouped.set(item.group, [...grouped.get(item.group) ?? [], item]);
    else loose.push({ x: 0, y: 0, r: radius(item) + GAP / 2, members: [{ id: item.id, r: radius(item), dx: 0, dy: 0 }] });
  }
  const together = [...grouped.values()].map((members): Body => {
    const circles = [...members].sort((a, b) => b.size - a.size).map((item) => ({ id: item.id, x: 0, y: 0, size: radius(item), r: radius(item) + LINE / 2 }));
    packSiblings(circles);
    const around = packEnclose(circles);
    return { x: 0, y: 0, r: around.r - LINE / 2 + MARGIN, members: circles.map(({ id, x, y, size }) => ({ id, r: size, dx: x - around.x, dy: y - around.y })) };
  });
  return [...together, ...loose];
}

const area = (rows: readonly Body[]) => rows.reduce((sum, { r }) => sum + Math.PI * r * r, 0);

/** The scale at which the bubbles, their gaps and their groups cover `COVER` of the frame. */
function fittingScale(items: readonly BubbleInput[], frame: Frame): number {
  const total = items.reduce((sum, { size }) => sum + Math.max(size, 0), 0);
  if (total === 0) return 0;
  const room = COVER * ((frame.width - 2 * EDGE) * (frame.height - 2 * EDGE) - CORNER[narrow(frame) ? "narrow" : "wide"]);
  let low = 0;
  let high = Math.sqrt(room / (Math.PI * total));
  for (let step = 0; step < 10; step += 1) {
    const middle = (low + high) / 2;
    if (area(bodies(items, middle, frame)) > room) high = middle;
    else low = middle;
  }
  return low;
}

/** A group first, then the largest: from the middle outwards, as wide as the frame is. */
function seed(rows: Body[], frame: Frame, previous: BubbleLayout | null) {
  const wide = frame.width / frame.height;
  let covered = 0;
  for (const [index, row] of rows.sort((a, b) => Number(b.members.length > 1) - Number(a.members.length > 1) || b.r - a.r).entries()) {
    const before = previous && row.members.flatMap(({ id }) => previous.bubbles.get(id) ?? []);
    if (before?.length === row.members.length) {
      row.x = before.reduce((sum, { x }) => sum + x, 0) / before.length - row.members.reduce((sum, { dx }) => sum + dx, 0) / before.length;
      row.y = before.reduce((sum, { y }) => sum + y, 0) / before.length - row.members.reduce((sum, { dy }) => sum + dy, 0) / before.length;
      continue;
    }
    // Each starts on the ring that the ones before it already fill.
    const out = Math.sqrt(covered / (Math.PI * COVER * wide));
    covered += Math.PI * row.r * row.r;
    row.x = frame.width / 2 + out * wide * Math.cos(index * 2.4);
    row.y = frame.height / 2 + out * Math.sin(index * 2.4);
  }
  return rows;
}

/** Where the discs are and how fast they move, as plain numbers: the first `free` are bubbles, the rest are fixed. */
type Discs = Readonly<{ x: Float64Array; y: Float64Array; vx: Float64Array; vy: Float64Array; r: Float64Array; free: number }>;

export function discs(rows: readonly Readonly<{ x: number; y: number; r: number }>[], buttons: readonly (readonly [x: number, y: number, r: number])[] = []): Discs {
  return {
    x: Float64Array.from([...rows.map(({ x }) => x), ...buttons.map(([x]) => x)]), y: Float64Array.from([...rows.map(({ y }) => y), ...buttons.map(([, y]) => y)]),
    r: Float64Array.from([...rows.map(({ r }) => r), ...buttons.map(([, , r]) => r)]),
    vx: new Float64Array(rows.length + buttons.length), vy: new Float64Array(rows.length + buttons.length), free: rows.length,
  };
}

/**
 * Turns every two discs that will overlap away from each other, the larger one less. It is d3's `forceCollide` over
 * every pair: a few hundred discs are compared several times faster than d3 builds and walks its tree of them, and
 * that tree was most of the wait for a map. With thousands of discs on one map, d3's would win again.
 */
export function part({ x, y, vx, vy, r }: Discs) {
  const count = x.length;
  for (let i = 0; i < count; i += 1) {
    const [xi, yi, ri] = [x[i]! + vx[i]!, y[i]! + vy[i]!, r[i]!];
    for (let j = i + 1; j < count; j += 1) {
      const reach = ri + r[j]!;
      let dx = xi - x[j]! - vx[j]!;
      if (dx >= reach || dx <= -reach) continue;
      let dy = yi - y[j]! - vy[j]!;
      // Two on the very same spot have no way to go, so each pair is given one.
      if (dx === 0 && dy === 0) [dx, dy] = [Math.cos(j) * 1e-6, Math.sin(j) * 1e-6];
      const apart = dx * dx + dy * dy;
      if (apart >= reach * reach) continue;
      const push = reach / Math.sqrt(apart) - 1;
      const give = r[j]! * r[j]! / (ri * ri + r[j]! * r[j]!);
      vx[i]! += dx * push * give;
      vy[i]! += dy * push * give;
      vx[j]! -= dx * push * (1 - give);
      vy[j]! -= dy * push * (1 - give);
    }
  }
}

function touching({ x, y, r, free }: Discs) {
  for (let i = 0; i < free; i += 1) for (let j = i + 1; j < x.length; j += 1) {
    if (Math.hypot(x[i]! - x[j]!, y[i]! - y[j]!) < r[i]! + r[j]! - GAP - TOUCHING) return true;
  }
  return false;
}

/** One step: what pulls, what pushes, then every bubble moves and stays inside the frame. */
function step(all: Discs, frame: Frame, pull: ((i: number) => readonly [x: number, y: number]) | null, pushes: number) {
  const { x, y, vx, vy, r, free } = all;
  if (pull) for (let i = 0; i < free; i += 1) {
    const [px, py] = pull(i);
    vx[i]! += (frame.width / 2 - x[i]!) * px;
    vy[i]! += (frame.height / 2 - y[i]!) * py;
  }
  for (let push = 0; push < pushes; push += 1) part(all);
  for (let i = 0; i < free; i += 1) {
    vx[i]! *= SLOWING;
    vy[i]! *= SLOWING;
    x[i] = clamp(x[i]! + vx[i]!, r[i]! + EDGE, frame.width - r[i]! - EDGE);
    y[i] = clamp(y[i]! + vy[i]!, r[i]! + EDGE, frame.height - r[i]! - EDGE);
  }
  // The buttons never move.
  vx.fill(0, free);
  vy.fill(0, free);
}

/** The speed a bubble keeps from one step to the next. */
const SLOWING = .55;

/** Whether every bubble found room of its own. */
function settle(rows: Body[], frame: Frame): boolean {
  const wide = frame.width / frame.height;
  const all = discs(rows, (narrow(frame) ? BUTTONS_NARROW : BUTTONS).map(([right, foot, r]) => [frame.width - right, frame.height - foot, r] as const));
  let clear = false;
  for (let tick = 0; tick < TICKS + REST && !clear; tick += 1) {
    // The pull to the middle fades out over the first steps.
    const heat = .02 ** ((tick + 1) / TICKS);
    if (tick < TICKS) step(all, frame, i => rows[i]!.members.length > 1 ? [.12 * heat / wide ** 2, .12 * heat] : [.035 * heat / wide ** 2, .035 * heat], 1);
    else step(all, frame, null, 2);
    clear = tick >= TICKS - 1 && (tick + 1) % 4 === TICKS % 4 && !touching(all);
  }
  rows.forEach((row, i) => { [row.x, row.y] = [all.x[i]!, all.y[i]!]; });
  return clear || !touching(all);
}

const sameWallets = (items: readonly BubbleInput[], previous: BubbleLayout) =>
  items.length === previous.bubbles.size && items.every(({ id, group }) => previous.groups.get(id) === (group ?? ""));

export function layoutBubbles(items: readonly BubbleInput[], frame: Frame, previous: BubbleLayout | null = null): BubbleLayout {
  const groups = new Map(items.map(({ id, group }) => [id, group ?? ""]));
  const from = previous && previous.frame.width === frame.width && previous.frame.height === frame.height ? previous : null;
  const fitting = fittingScale(items, frame);
  const steady = from !== null && Math.abs(fitting / from.fitting - 1) < STEADY;
  let scale = steady ? from.scale : fitting;
  let rows = bodies(items, scale, frame);
  // The same wallets with nearly the same balances: they only grow or shrink where they are.
  if (steady && sameWallets(items, from) && rows.every(({ members }) => members.every(({ id, r }) => Math.abs(r - from.bubbles.get(id)!.r) < GAP / 2))) {
    return { frame, scale, fitting: from.fitting, groups, turn: from.turn, bubbles: new Map(rows.flatMap(({ members }) => members.map(({ id, r }) => [id, { ...from.bubbles.get(id)!, r }]))) };
  }
  for (let tries = 1; !settle(seed(rows, frame, from), frame) && tries < TRIES; tries += 1) {
    scale *= TIGHTER;
    rows = bodies(items, scale, frame);
  }
  return { frame, scale, fitting, groups, turn: (previous?.turn ?? 0) + 1, bubbles: new Map(rows.flatMap(({ x, y, members }) => members.map(({ id, r, dx, dy }) => [id, { id, r, x: x + dx, y: y + dy }]))) };
}

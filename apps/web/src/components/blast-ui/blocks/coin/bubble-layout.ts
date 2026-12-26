import { forceCollide, forceSimulation, forceX, forceY, type SimulationNodeDatum } from "d3-force";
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

type Body = SimulationNodeDatum & { r: number; members: { id: string; r: number; dx: number; dy: number }[] };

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
    else loose.push({ r: radius(item) + GAP / 2, members: [{ id: item.id, r: radius(item), dx: 0, dy: 0 }] });
  }
  const together = [...grouped.values()].map((members): Body => {
    const circles = [...members].sort((a, b) => b.size - a.size).map((item) => ({ id: item.id, x: 0, y: 0, size: radius(item), r: radius(item) + LINE / 2 }));
    packSiblings(circles);
    const around = packEnclose(circles);
    return { r: around.r - LINE / 2 + MARGIN, members: circles.map(({ id, x, y, size }) => ({ id, r: size, dx: x - around.x, dy: y - around.y })) };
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

const touching = (rows: readonly Body[], fixed: readonly Body[]) => rows.some((a, i) => [...rows.slice(0, i), ...fixed].some((b) =>
  Math.hypot(a.x! - b.x!, a.y! - b.y!) < a.r + b.r - GAP - TOUCHING));

/** Whether every bubble found room of its own. */
function settle(rows: Body[], frame: Frame): boolean {
  const walls = () => {
    for (const row of rows) {
      row.x = clamp(row.x!, row.r + EDGE, frame.width - row.r - EDGE);
      row.y = clamp(row.y!, row.r + EDGE, frame.height - row.r - EDGE);
    }
  };
  const wide = frame.width / frame.height;
  const buttons = (narrow(frame) ? BUTTONS_NARROW : BUTTONS).map(([right, foot, r]): Body => ({ r, members: [], fx: frame.width - right, fy: frame.height - foot }));
  const apart = forceCollide<Body>((row) => row.r);
  const simulation = forceSimulation([...rows, ...buttons]).alphaDecay(1 - .02 ** (1 / TICKS)).velocityDecay(.45)
    .force("x", forceX<Body>(frame.width / 2).strength((row) => (row.members.length > 1 ? .12 : .035) / wide ** 2))
    .force("y", forceY<Body>(frame.height / 2).strength((row) => row.members.length > 1 ? .12 : .035))
    .force("collide", apart)
    .stop();
  for (let tick = 0; tick < TICKS + REST; tick += 1) {
    if (tick === TICKS) {
      simulation.force("x", null).force("y", null);
      apart.iterations(2);
    }
    if (tick >= TICKS && tick % 4 === 0 && !touching(rows, buttons)) return true;
    simulation.tick();
    walls();
  }
  return !touching(rows, buttons);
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
  return { frame, scale, fitting, groups, turn: (previous?.turn ?? 0) + 1, bubbles: new Map(rows.flatMap(({ x = 0, y = 0, members }) => members.map(({ id, r, dx, dy }) => [id, { id, r, x: x + dx, y: y + dy }]))) };
}

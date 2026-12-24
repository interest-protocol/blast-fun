/*
 * Where every square of the board goes. The board is cut into one square per coin, the biggest first. Every square stays
 * big enough to read and to hit with a thumb, none gets long and thin, and a coin stays near its old place.
 */

/** Pixels, from the board's own top left corner. */
export type BoardPlace = Readonly<{ x: number; y: number; w: number; h: number }>;
export type BoardRoom = Readonly<{ w: number; h: number; phone: boolean }>;
export type BoardItem = Readonly<{ weight: number; was: BoardPlace | null }>;

type Scale = Readonly<{
  /** The smallest side of a square: what a thumb hits on a phone, and what still reads from further away on a computer. */
  least: number;
  gap: number;
  /** The most squares, however big the board. */
  most: number;
  /** The most of the board one coin takes. */
  biggest: number;
  /** A square needs no more room than this, so a few coins do not blow up. */
  enough: number;
}>;

const PHONE: Scale = { least: 72, gap: 5, most: 16, biggest: .2, enough: 190 * 200 };
const COMPUTER: Scale = { least: 96, gap: 8, most: 36, biggest: .14, enough: 290 * 300 };
const scaleOf = (phone: boolean): Scale => phone ? PHONE : COMPUTER;

/** On average a square is this many times the smallest one, so a big coin can still look big. */
const ROOMY = 2.5;
/** No square is longer than this many times its other side. */
const LONGEST = 2.55;
/** Fewer coins than this share a smaller room in the middle. */
const FEW = 6;
/** The best boards so far that a search keeps after every coin. */
const KEPT = 12;
/** Sizes are pulled together a little more each time a square would end up under the smallest side. */
const EVENER = [0, .2, .4, .6, .8, 1] as const;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);

/** How many coins get a square at once. */
export function boardSeats({ w, h, phone }: BoardRoom): number {
  const { least, gap, most } = scaleOf(phone);
  return clamp(Math.floor(w * h / (least + gap) ** 2 / ROOMY), 3, most);
}

/** The fewer the coins, the more alike their sizes: the smallest part of the average one gets. */
function smallestPart(count: number): number {
  if (count < 5) return .62;
  return count < 7 ? .5 : .42;
}

/** Every coin's part of the room, by its weight, between a smallest and a biggest size. */
function shares(weights: readonly number[], area: number, least: number, most: number): number[] {
  const average = area / weights.length;
  const top = Math.max(most, average * 1.3);
  const bottom = clamp(least, average * smallestPart(weights.length), average * .75);
  const sized = (scale: number) => weights.map((weight) => clamp(weight * scale, bottom, top));
  let low = 0;
  let high = area / Math.min(...weights);
  for (let round = 0; round < 40; round++) {
    const middle = (low + high) / 2;
    if (sum(sized(middle)) > area) high = middle;
    else low = middle;
  }
  const sizes = sized(low);
  const fill = area / sum(sizes);
  return sizes.map((size) => size * fill);
}

type Job = Readonly<{
  /** Sizes with the gap in them, in the order they are cut. */
  areas: readonly number[];
  was: readonly (BoardPlace | null)[];
  room: BoardPlace;
  gap: number;
  least: number;
  /** The board's own diagonal: how far "far" is. */
  far: number;
}>;
/** One way to cut the first coins: what is left of the room, and the strip cut last. */
type Cut = Readonly<{ left: BoardPlace; cost: number; strip: readonly BoardPlace[]; before: Cut | null }>;

/** What is wrong with a place: long and thin, close to the smallest side, or far from where the coin was. */
function flaw(place: BoardPlace, was: BoardPlace | null, { far, least }: Job): number {
  const shape = Math.log(place.w / place.h) + .06;
  const thin = Math.max(0, least - Math.min(place.w, place.h)) / 9;
  const moved = was ? Math.hypot(place.x + place.w / 2 - was.x - was.w / 2, place.y + place.h / 2 - was.y - was.h / 2) / far : 0;
  return shape ** 2 + thin ** 2 + .32 * moved;
}

/** A strip that is right, that only more coins can make right, or that no more coins can. */
function fits(thick: number, first: number, shortest: number, rest: number | null, { gap, least }: Job): "yes" | "more" | "never" {
  const side = thick - gap;
  const short = shortest / thick - gap;
  if (short < least - .01 || side / short > LONGEST || (rest !== null && rest - gap < least)) return "never";
  return side < least - .01 || (first / thick - gap) / side > LONGEST ? "more" : "yes";
}

function placesOf(job: Job, from: number, end: number, left: BoardPlace, thick: number, down: boolean): BoardPlace[] {
  let at = 0;
  return job.areas.slice(from, end).map((area) => {
    const long = area / thick;
    const place = down ? { x: left.x, y: left.y + at, w: thick - job.gap, h: long - job.gap } : { x: left.x + at, y: left.y, w: long - job.gap, h: thick - job.gap };
    at += long;
    return place;
  });
}

function afterStrip({ x, y, w, h }: BoardPlace, thick: number, down: boolean): BoardPlace {
  return down ? { x: x + thick, y, w: w - thick, h } : { x, y: y + thick, w, h: h - thick };
}

function keep(list: Cut[], cut: Cut): void {
  if (list.length === KEPT && cut.cost >= list.at(-1)!.cost) return;
  const at = list.findIndex(({ cost }) => cost > cut.cost);
  list.splice(at < 0 ? list.length : at, 0, cut);
  if (list.length > KEPT) list.pop();
}

/** Cuts every strip that may come next along one side of what `cut` left. */
function cutStrips(job: Job, best: readonly Cut[][], from: number, cut: Cut, down: boolean): void {
  const { areas, was, room, gap } = job;
  const average = (room.w + gap) * (room.h + gap) / areas.length;
  const [side, deep] = down ? [cut.left.h, cut.left.w] : [cut.left.w, cut.left.h];
  let filled = 0;
  for (let end = from + 1; end <= areas.length; end++) {
    filled += areas[end - 1]!;
    const thick = filled / side;
    if (thick > deep + 1) return;
    const shortest = Math.min(areas[end - 1]!, areas[Math.max(from, end - 2)]!);
    const fit = fits(thick, areas[from]!, shortest, end < areas.length ? deep - thick : null, job);
    if (fit === "never") return;
    if (fit === "more") continue;
    const strip = placesOf(job, from, end, cut.left, thick, down);
    const cost = strip.reduce((total, place, at) => total + flaw(place, was[from + at]!, job) * (.6 + .4 * Math.sqrt(areas[from + at]! / average)), cut.cost);
    keep(best[end]!, { left: afterStrip(cut.left, thick, down), cost, strip, before: cut });
  }
}

/** Cuts the room strip by strip, many ways at once. Null when no way keeps every square big enough. */
function cutRoom(job: Job): Readonly<{ cost: number; places: readonly BoardPlace[] }> | null {
  const { room, gap, areas } = job;
  const best: Cut[][] = Array.from({ length: areas.length + 1 }, () => []);
  best[0] = [{ left: { ...room, w: room.w + gap, h: room.h + gap }, cost: 0, strip: [], before: null }];
  for (let from = 0; from < areas.length; from++) {
    for (const cut of best[from]!) {
      cutStrips(job, best, from, cut, true);
      cutStrips(job, best, from, cut, false);
    }
  }
  const winner = best[areas.length]![0];
  if (!winner) return null;
  const strips: (readonly BoardPlace[])[] = [];
  for (let cut: Cut | null = winner; cut; cut = cut.before) strips.unshift(cut.strip);
  return { cost: winner.cost, places: strips.flat() };
}

type Offer = Readonly<{ room: BoardPlace; extra: number }>;

/** The rooms to try. A few coins share a smaller one in the middle, in the shape that suits them best. */
function roomsFor({ w, h }: BoardRoom, enough: number, count: number): Offer[] {
  const full = w * h;
  const wanted = Math.min(full, count * enough);
  return (count < FEW ? [1, .8] : [1]).flatMap((part) => {
    const area = wanted * part;
    const extra = (1 - part) * 1.4;
    if (area >= full) return [{ extra, room: { x: 0, y: 0, w, h } }];
    const widths = new Set([-1, -.5, 0, .5, 1].map((power) => Math.round(clamp(Math.sqrt(area * count ** power), area / h, w))));
    return [...widths].map((width) => {
      const height = Math.min(h, area / width);
      return { extra, room: { x: (w - width) / 2, y: (h - height) / 2, w: width, h: height } };
    });
  });
}

/** The biggest coin first. With a few coins two neighbours may change places, when that makes better squares. */
function ordersOf(count: number): number[][] {
  const biggestFirst = Array.from({ length: count }, (_, at) => at);
  if (count >= FEW) return [biggestFirst];
  return [biggestFirst, ...biggestFirst.slice(1).map((at) => {
    const order = [...biggestFirst];
    [order[at - 1], order[at]] = [at, at - 1];
    return order;
  })];
}

function search(items: readonly BoardItem[], board: BoardRoom, scale: Scale, even: number, least: number): BoardPlace[] | null {
  const { gap, biggest, enough } = scale;
  let best: Readonly<{ cost: number; places: BoardPlace[] }> | null = null;
  for (const { room, extra } of roomsFor(board, enough, items.length)) {
    const area = (room.w + gap) * (room.h + gap);
    const sizes = shares(items.map(({ weight }) => weight), area, (scale.least + gap) ** 2 * 1.2, room.w * room.h * biggest)
      .map((size) => size + (area / items.length - size) * even);
    for (const [at, order] of ordersOf(items.length).entries()) {
      const cut = cutRoom({ areas: order.map((item) => sizes[item]!), was: order.map((item) => items[item]!.was), room, gap, least, far: Math.hypot(board.w, board.h) });
      const cost = (cut?.cost ?? Infinity) + extra + (at > 0 ? .04 : 0);
      if (!cut || (best && cost >= best.cost)) continue;
      const places: BoardPlace[] = [];
      order.forEach((item, place) => { places[item] = cut.places[place]!; });
      best = { cost, places };
    }
  }
  return best?.places ?? null;
}

/** One place for every item, in the same order. `items` has the biggest first; `was` is where a coin sat before. */
export function boardPlaces(items: readonly BoardItem[], board: BoardRoom): readonly BoardPlace[] {
  if (items.length === 0) return [];
  const scale = scaleOf(board.phone);
  for (const even of EVENER) {
    const places = search(items, board, scale, even, scale.least);
    if (places) return places;
  }
  // A board this small has no room for the smallest side: every square then gets what there is.
  return search(items, board, scale, 1, 0) ?? [];
}

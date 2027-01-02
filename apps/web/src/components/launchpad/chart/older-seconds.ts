import type { ChartCandle, ChartCandlePage } from "./chart-model.ts";

/**
 * One pool's one-second candles from before its live page. The live page holds the newest trades and rolls on;
 * what it leaves, and what is read from before it, stays here. None is missing between them.
 */
export type HeldSeconds = Readonly<{
  live: readonly ChartCandle[];
  older: readonly ChartCandle[];
  /** The second it began at. A page that starts after everything held begins it again. */
  began?: number;
  /** They reach the pool's first trade. */
  complete: boolean;
  /** How many of `older` it keeps, once some were read: those and what rolls on after them. */
  room?: number;
  /** How many times Live began inside a second, or past everything held. */
  losses?: number;
  /** What that was when it began. */
  start?: number;
  /** Which of those was the last one of each second still missing. */
  lost?: ReadonlyMap<number, number>;
}>;

/** How many seconds a chart keeps of those its live page rolled past, beside the ones it went back for. Then the oldest go. */
const ROLLED_SECONDS = 2_000;

/**
 * Both, once each. A live page cut inside its first second knows only that second's last price. `older` can hold it whole,
 * read once it was over, and then stands for it.
 */
function joined({ older, live }: Pick<HeldSeconds, "older" | "live">): readonly ChartCandle[] {
  if (!older.length) return live;
  return [...older, ...(older.at(-1)!.bucketStart === live[0]?.bucketStart ? live.slice(1) : live)];
}

/** Where what is held begins: everything before it can still be read. */
function heldFrom({ older, live }: HeldSeconds): number | undefined {
  const first = live[0];
  return older[0]?.bucketStart ?? (first?.unseen ? first.bucketStart + 1_000 : first?.bucketStart);
}

/** The seconds known by their last price alone, with others held before them: the connection was lost inside each. */
export function missingSeconds({ older, live, complete }: HeldSeconds): readonly number[] {
  const first = live[0];
  const lost = first?.unseen && (older.length > 0 || complete) && older.at(-1)?.bucketStart !== first.bucketStart;
  return [...older.filter(({ unseen }) => unseen), ...(lost ? [first] : [])].map(({ bucketStart }) => bucketStart);
}

/** `held` once the live page is `page`. The same object when nothing changed. */
export function followLive(held: HeldSeconds | undefined, page: Pick<ChartCandlePage, "candles" | "truncated">): HeldSeconds {
  const next = rolled(held, page);
  if (!held || next === held) return next;
  const [first] = next.live;
  const [before] = held.live;
  const { losses = 0, lost } = held;
  if (next.began !== held.began) return { ...next, losses: losses + 1, start: losses + 1, lost: first && new Map([[first.bucketStart, losses + 1]]) };
  if (!first?.unseen || (before?.unseen && before.bucketStart === first.bucketStart)) return { ...next, losses, lost };
  const missing = new Set(missingSeconds(next));
  return { ...next, losses: losses + 1, lost: new Map([...lost ?? []].filter(([second]) => missing.has(second))).set(first.bucketStart, losses + 1) };
}

function rolled(held: HeldSeconds | undefined, page: Pick<ChartCandlePage, "candles" | "truncated">): HeldSeconds {
  const live = page.candles;
  const whole = page.truncated === false;
  const first = live[0]?.bucketStart;
  if (!held || first === undefined) return held ?? { live, older: [], complete: whole, began: first };
  // It holds every trade there is, also where it corrects what was held.
  if (whole) return live === held.live && held.complete && !held.older.length ? held : { ...held, live, older: [], complete: true };
  if (first === held.live[0]?.bucketStart) {
    if (live === held.live) return held;
    // Once Live tells its first second whole, that is the newer word: what was read for it goes.
    const read = !live[0]!.unseen && held.older.at(-1)?.bucketStart === first;
    return { ...held, live, older: read ? held.older.slice(0, -1) : held.older };
  }
  const known = joined(held);
  const last = known.at(-1);
  // The page starts after everything held: trades between the two were never read.
  if (!last || last.bucketStart < first) return { live, older: [], complete: false, began: first };
  const older = known.filter(({ bucketStart }) => bucketStart < first);
  const room = held.room ?? ROLLED_SECONDS;
  if (older.length <= room) return { ...held, live, older };
  return { ...held, live, older: older.slice(ROLLED_SECONDS / 2 - room), complete: false };
}

export type SecondsRequest = Readonly<{ interval: "1s"; to: number; limit: number }>;

/** Rounded up to the minute, so viewers of one coin ask for the same page. */
const minuteEnd = (at: number) => Math.ceil(at / 60_000) * 60_000;

/** The read that carries `held` further back, for a plot showing `visible` candles. Null when nothing is older. */
export function olderRequest(held: HeldSeconds, visible: number): SecondsRequest | null {
  const from = heldFrom(held);
  if (held.complete || from === undefined) return null;
  return { interval: "1s", to: minuteEnd(from), limit: Math.min(2_000, Math.max(500, Math.ceil(visible) * 2)) };
}

/** The read of one second, with the rest of its minute. */
export const secondRequest = (second: number): SecondsRequest => ({ interval: "1s", to: minuteEnd(second + 1_000), limit: 60 });

/** A page of candles, and the chain time its read had reached. `asked`: the losses counted when it was asked for. */
export type OlderPage = Readonly<{ candles: readonly ChartCandle[]; through: number; asked?: number }>;

/** The page without the seconds lost again since it was asked for: Live can have corrected one before that. */
const current = ({ lost }: HeldSeconds, { candles, asked = Infinity }: OlderPage) =>
  candles.filter(({ bucketStart }) => (lost?.get(bucketStart) ?? 0) <= asked);

/**
 * `held` with the page `request` asked for. Null when the page cannot stand before it: read before the first held second
 * was over, or asked for before the chart started again from a later one. What the page repeats is left out.
 */
export function addOlder(held: HeldSeconds, request: Pick<SecondsRequest, "to" | "limit">, page: OlderPage): HeldSeconds | null {
  const from = heldFrom(held);
  if (from === undefined || request.to < from || page.through < from || (page.asked ?? Infinity) < (held.start ?? 0)) return null;
  const older = [...current(held, page).filter(({ bucketStart }) => bucketStart < from), ...held.older];
  return { ...held, older, complete: page.candles.length < request.limit, room: older.length + ROLLED_SECONDS };
}

/** `held` with every second that was over by the time `page` was read in the place of its last price alone. */
export function addSeconds(held: HeldSeconds, page: OlderPage): HeldSeconds {
  const read = new Map(current(held, page).filter(({ bucketStart }) => page.through >= bucketStart + 1_000).map((candle) => [candle.bucketStart, candle]));
  // Live can have told one whole while the page was on its way.
  const found = missingSeconds(held).flatMap((at) => read.get(at) ?? []);
  if (!found.length) return held;
  const kept = held.older.filter(({ unseen, bucketStart }) => !unseen || !read.has(bucketStart));
  return { ...held, older: [...kept, ...found].toSorted((a, b) => a.bucketStart - b.bucketStart) };
}

/** The live page with everything held before it. */
export function wholePage<Page extends ChartCandlePage>(page: Page, held: HeldSeconds): Page {
  return { ...page, candles: joined({ older: held.older, live: page.candles }), truncated: !held.complete };
}

/**
 * Where Live starts: at the oldest candle its last pool holds, and at an earlier pool's only once the later one is there
 * from its first trade. `from` while none has traded.
 */
export function liveStartOf(pages: readonly Pick<ChartCandlePage, "candles" | "truncated">[], from: number): number {
  let start: number | undefined;
  for (const { candles, truncated } of pages.toReversed()) {
    start = candles[0]?.bucketStart ?? start;
    if (candles.length && truncated) break;
  }
  return start ?? from;
}

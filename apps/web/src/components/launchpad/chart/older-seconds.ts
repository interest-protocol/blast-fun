import type { ChartCandle, ChartCandlePage } from "./chart-model.ts";

/**
 * One pool's one-second candles from before its live page. The live page holds the newest trades and rolls on;
 * what it leaves, and what is read from before it, stays here. None is missing between them.
 */
export type HeldSeconds = Readonly<{
  live: readonly ChartCandle[];
  older: readonly ChartCandle[];
  /** They reach the pool's first trade. */
  complete: boolean;
  /** How many of `older` it keeps, once some were read: those and what rolls on after them. */
  room?: number;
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

/** Whether the live page's first second is known by its last price alone, and no read has filled it in yet. */
export const missesSecond = ({ older, live }: Pick<HeldSeconds, "older" | "live">): boolean =>
  live[0]?.unseen === true && older.at(-1)?.bucketStart !== live[0].bucketStart;

/** Whether a read can add to what is held. */
export const unfinished = (held: HeldSeconds): boolean => !held.complete || missesSecond(held);

/** The end of what the next read is for: a second that is missing, or else everything before what is held. */
function heldFrom(held: HeldSeconds): number | undefined {
  const first = held.live[0]?.bucketStart;
  if (first !== undefined && missesSecond(held)) return first + 1_000;
  return held.older[0]?.bucketStart ?? first;
}

/** `held` once the live page is `page`. The same object when nothing changed. */
export function followLive(held: HeldSeconds | undefined, page: Pick<ChartCandlePage, "candles" | "truncated">): HeldSeconds {
  const live = page.candles;
  const whole = page.truncated === false;
  const first = live[0]?.bucketStart;
  if (!held || first === undefined) return held ?? { live, older: [], complete: whole };
  // It holds every trade there is, also where it corrects what was held.
  if (whole) return live === held.live && held.complete && !held.older.length ? held : { ...held, live, older: [], complete: true };
  if (first === held.live[0]?.bucketStart) return live === held.live ? held : { ...held, live };
  const known = joined(held);
  const last = known.at(-1);
  // The page starts after everything held: trades between the two were never read.
  if (!last || last.bucketStart < first) return { live, older: [], complete: false };
  const older = known.filter(({ bucketStart }) => bucketStart < first);
  const room = held.room ?? ROLLED_SECONDS;
  if (older.length <= room) return { ...held, live, older };
  return { ...held, live, older: older.slice(ROLLED_SECONDS / 2 - room), complete: false };
}

/** The read that carries `held` further back, for a plot showing `visible` candles. Null when nothing is older. */
export function olderRequest(held: HeldSeconds, visible: number): Readonly<{ interval: "1s"; to: number; limit: number }> | null {
  const from = heldFrom(held);
  if (!unfinished(held) || from === undefined) return null;
  // Rounded up to the minute, so viewers of one coin ask for the same page. What it repeats is dropped below.
  return { interval: "1s", to: Math.ceil(from / 60_000) * 60_000, limit: Math.min(2_000, Math.max(500, Math.ceil(visible) * 2)) };
}

/** A page of older candles, and the chain time its read had reached. */
export type OlderPage = Readonly<{ candles: readonly ChartCandle[]; through: number }>;

/**
 * `held` with the page `request` asked for. Null when the page cannot stand before it: read before the first held second
 * was over, or asked for before the chart started again from a later one.
 */
export function addOlder(held: HeldSeconds, request: Readonly<{ to: number; limit: number }>, page: OlderPage): HeldSeconds | null {
  const from = heldFrom(held);
  if (from === undefined || request.to < from || page.through < from) return null;
  // A page read for a missing second repeats some of what is held before it.
  const start = page.candles[0]?.bucketStart ?? from;
  const older = [
    ...held.older.filter(({ bucketStart }) => bucketStart < start),
    ...page.candles.filter(({ bucketStart }) => bucketStart < from),
    ...held.older.filter(({ bucketStart }) => bucketStart >= from),
  ];
  return { ...held, older, complete: held.complete || page.candles.length < request.limit, room: older.length + ROLLED_SECONDS };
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

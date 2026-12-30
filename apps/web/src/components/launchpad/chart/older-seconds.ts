import type { ChartCandle, ChartCandlePage } from "./chart-model.ts";

/**
 * One pool's one-second candles from before its live page. The live page holds the newest trades and rolls on;
 * what it leaves, and what is read from before it, stays here. No second is in both, and none is missing between them.
 */
export type HeldSeconds = Readonly<{
  live: readonly ChartCandle[];
  older: readonly ChartCandle[];
  /** They reach the pool's first trade. */
  complete: boolean;
  /** Some were read because the viewer went back to them: those are never let go. */
  read?: true;
}>;

/** What a chart left open keeps of the seconds its live page rolled past, before the oldest go. */
const ROLLED_SECONDS = 5_000;

const startOf = ({ older, live }: HeldSeconds) => (older[0] ?? live[0])?.bucketStart;

/** `held` once the live page is `page`. The same object when nothing changed. */
export function followLive(held: HeldSeconds | undefined, page: Pick<ChartCandlePage, "candles" | "truncated">): HeldSeconds {
  const live = page.candles;
  const whole = page.truncated === false;
  const first = live[0]?.bucketStart;
  if (!held || first === undefined) return held ?? { live, older: [], complete: whole };
  const complete = held.complete || whole;
  if (first === held.live[0]?.bucketStart) return live === held.live && complete === held.complete ? held : { ...held, live, complete };
  const known = [...held.older, ...held.live];
  const last = known.at(-1);
  // The page starts after everything held: trades between the two were never read.
  if (!whole && (!last || last.bucketStart < first)) return { live, older: [], complete: false };
  const older = whole ? [] : known.filter(({ bucketStart }) => bucketStart < first);
  if (held.read || older.length <= ROLLED_SECONDS) return { ...held, live, older, complete };
  return { live, older: older.slice(-ROLLED_SECONDS / 2), complete: false };
}

/** The read that carries `held` further back, for a plot showing `visible` candles. Null when nothing is older. */
export function olderRequest(held: HeldSeconds, visible: number): Readonly<{ interval: "1s"; to: number; limit: number }> | null {
  const first = startOf(held);
  if (held.complete || first === undefined) return null;
  // Rounded up to the minute, so viewers of one coin ask for the same page. What it repeats is dropped below.
  return { interval: "1s", to: Math.ceil(first / 60_000) * 60_000, limit: Math.min(2_000, Math.max(500, Math.ceil(visible) * 2)) };
}

/** A page of older candles, and the chain time its read had reached. */
export type OlderPage = Readonly<{ candles: readonly ChartCandle[]; through: number }>;

/**
 * `held` with the page `request` asked for. Null when the page cannot stand before it: read before the first held second
 * was over, or asked for before the chart started again from a later one.
 */
export function addOlder(held: HeldSeconds, request: Readonly<{ to: number; limit: number }>, page: OlderPage): HeldSeconds | null {
  const first = startOf(held);
  if (first === undefined || request.to < first || page.through < first) return null;
  const before = page.candles.filter(({ bucketStart }) => bucketStart < first);
  return { ...held, older: [...before, ...held.older], complete: page.candles.length < request.limit, read: true };
}

/** The live page with everything held before it. */
export function wholePage<Page extends ChartCandlePage>(page: Page, held: HeldSeconds): Page {
  return { ...page, candles: held.older.length ? [...held.older, ...page.candles] : page.candles, truncated: !held.complete };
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

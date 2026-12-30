import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";

import { PublicError } from "#web/lib/errors.ts";
import type { ChartCandlePage, ChartState, SourceState } from "./chart-model.ts";
import { addOlder, followLive, missesSecond, olderRequest, unfinished, wholePage, type HeldSeconds, type OlderPage } from "./older-seconds.ts";

export type ReadOlder = (poolKey: string, request: Readonly<{ interval: "1s"; to: number; limit: number }>, signal: AbortSignal) => Promise<OlderPage | null>;

/** Candles from before the ones on the plot. The chart asks when the viewer nears its oldest, and again after each try. `at`: the first candle in view. */
export type OlderCandles = Readonly<{ ask: (visible: number, at: number) => void; tries: number }>;

/** How long a page that did not come is left before it is asked for again: twice as long after each try, up to 80 seconds. */
const RETRY_MS = 5_000;
/** After this many in a row the chart stops asking by itself: a tab left open asks for nothing. Going further back asks again. */
const GIVE_UP = 5;

const pageOf = (section: SourceState | null): ChartCandlePage | null => section && "data" in section ? section.data : null;

function follow(held: ReadonlyMap<string, HeldSeconds>, pages: readonly ChartCandlePage[]): ReadonlyMap<string, HeldSeconds> {
  const next = new Map(pages.map((page) => [page.poolKey, followLive(held.get(page.poolKey), page)]));
  return next.size === held.size && [...next].every(([pool, seconds]) => held.get(pool) === seconds) ? held : next;
}

/** The pool to read further back: a graduated coin's own first, as the curve's trades are older than all of it. */
function unfinishedPool(sections: readonly (SourceState | null)[], held: ReadonlyMap<string, HeldSeconds>): string | null {
  for (const section of sections) {
    if (section === null || section.state === "empty") continue;
    const page = pageOf(section);
    // Nothing is asked for until this pool has answered.
    if (!page) return null;
    const seconds = held.get(page.poolKey);
    if (page.candles.length && (!seconds || unfinished(seconds))) return page.poolKey;
  }
  return null;
}

const withOlder = (section: SourceState | null, held: HeldSeconds | undefined): SourceState | null =>
  section && held && "data" in section ? { ...section, data: wholePage(section.data, held) } : section;

/** The live chart with the one-second candles from before its trades. `older` is null once they reach the first trade. */
export function useOlderSeconds(state: ChartState, live: boolean, read?: ReadOlder): Readonly<{ state: ChartState; older: OlderCandles | null }> {
  const on = live && read !== undefined;
  const { curve, venue } = state;
  const curvePage = on ? pageOf(curve) : null;
  const venuePage = on ? pageOf(venue) : null;
  const [kept, setKept] = useState<ReadonlyMap<string, HeldSeconds>>(() => new Map());
  // Leaving Live keeps what was read: coming back joins it again, or starts over where trades were missed.
  const held = on ? follow(kept, [curvePage, venuePage].filter((page) => page !== null)) : kept;
  if (held !== kept) setKept(held);
  const heldCurve = curvePage ? held.get(curvePage.poolKey) : undefined;
  const heldVenue = venuePage ? held.get(venuePage.poolKey) : undefined;

  const pool = on ? unfinishedPool([venue, curve], held) : null;

  const [tries, setTries] = useState(0);
  const busy = useRef<AbortController | null>(null);
  const missed = useRef(0);
  const lastAt = useRef(Infinity);
  const ask = async (visible: number, at: number) => {
    // While one try waits, going further back is still ahead of the next.
    if (busy.current) return;
    const further = at < lastAt.current;
    lastAt.current = at;
    if (missed.current >= GIVE_UP && !further) return;
    const seconds = pool === null ? undefined : held.get(pool);
    const request = seconds && olderRequest(seconds, visible);
    if (!request || !read || pool === null) return;
    const controller = busy.current = new AbortController();
    let waitMs = 0;
    const answer = await read(pool, request, controller.signal).catch((error: unknown) => {
      if (error instanceof PublicError) waitMs = (error.retryAfterSeconds ?? 0) * 1_000;
      return null;
    });
    if (controller.signal.aborted) return;
    setKept((now) => {
      const before = now.get(pool);
      const after = answer && before && addOlder(before, request, answer);
      return after ? new Map(now).set(pool, after) : now;
    });
    if (answer && addOlder(seconds, request, answer)) missed.current = 0;
    else await new Promise((resolve) => setTimeout(resolve, Math.max(waitMs, RETRY_MS * 2 ** Math.min(missed.current++, 4))));
    if (busy.current !== controller) return;
    busy.current = null;
    setTries((count) => count + 1);
  };
  useEffect(() => () => {
    busy.current?.abort();
    busy.current = null;
    missed.current = 0;
    lastAt.current = Infinity;
  }, [pool]);

  const seconds = pool === null ? undefined : held.get(pool);
  // A second the connection was lost in is read wherever the viewer is.
  const missing = seconds && missesSecond(seconds) ? seconds.live[0]!.bucketStart : null;
  const fill = useEffectEvent(() => void ask(0, lastAt.current));
  // react-doctor-disable-next-line react-doctor/no-pass-live-state-to-parent -- It starts a network read. No parent keeps any of this state.
  useEffect(() => { if (missing !== null) fill(); }, [missing, tries]);

  return {
    state: useMemo(() => on ? { ...state, curve: withOlder(curve, heldCurve)!, venue: withOlder(venue, heldVenue) } : state, [on, state, curve, venue, heldCurve, heldVenue]),
    older: pool === null || seconds?.complete ? null : { ask: (visible, at) => void ask(visible, at), tries },
  };
}

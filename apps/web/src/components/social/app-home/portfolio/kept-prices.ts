"use client";

import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";

import type { LivePrices } from "./portfolio-model";

/** Long enough for the stream to confirm every price again after the tab was away. */
const RETURN_MS = 10_000;

/** What to go by for a coin whose price is lost: its last one, unless it was given up. */
export type Kept = Readonly<{ last: ReadonlyMap<string, number>; gone: ReadonlySet<string> }>;
export const NOTHING_KEPT: Kept = { last: new Map(), gone: new Set() };

/** What is kept once these prices came. A coin the stream no longer speaks of is priced by the wallet's own read, and its price is forgotten. */
export function keep({ last, gone }: Kept, prices: LivePrices): Kept {
  const lastNow = new Map<string, number>();
  for (const [type, usd] of prices) {
    const known = usd ?? last.get(type);
    if (known !== undefined) lastNow.set(type, known);
  }
  const goneNow = [...gone].filter((type) => prices.get(type) === null);
  const same = lastNow.size === last.size && [...lastNow].every(([type, usd]) => last.get(type) === usd) && goneNow.length === gone.size;
  return same ? { last, gone } : { last: lastNow, gone: new Set(goneNow) };
}

/** These coins have no price from now on. */
export const giveUp = ({ last, gone }: Kept, types: readonly string[]): Kept => ({ last, gone: new Set([...gone, ...types]) });

type Filled = Readonly<{ prices: LivePrices; /** The coins whose price is lost and kept. */ lost: readonly string[]; /** Any other coin has its own. */ live: boolean }>;

/** The prices with the last ones in the gaps, or the wallet's own where the stream told none. */
export function fillPrices({ last, gone }: Kept, prices: LivePrices): Filled {
  const live = [...prices.values()].some((usd) => usd !== null);
  const lost = [...prices].flatMap(([type, usd]) => usd === null && !gone.has(type) ? [type] : []);
  if (!lost.length) return { prices, lost: NONE_LOST, live };
  const filled = new Map(prices);
  for (const type of lost) {
    const known = last.get(type);
    if (known === undefined) filled.delete(type);
    else filled.set(type, known);
  }
  return { prices: filled, lost, live };
}
const NONE_LOST: readonly string[] = [];
const NONE_OLD: ReadonlySet<string> = new Set();

/** When each lost price went, and since when the stream tells prices at all. */
export type Since = Readonly<{ lost: ReadonlyMap<string, number>; live: number | null }>;

/** Which lost prices are old by now, and which of them do not come back: the others have had theirs for as long. */
export function judge({ lost, live }: Since, now: number): Readonly<{ old: readonly string[]; gone: readonly string[] }> {
  const over = (at: number) => now - at >= RETURN_MS;
  const old = [...lost].flatMap(([type, at]) => over(at) ? [type] : []);
  return { old, gone: live !== null && over(live) ? old : [] };
}

/** The old ones that did not come back. */
function stillOld(old: ReadonlySet<string>, lost: readonly string[]): ReadonlySet<string> {
  return new Set(lost.filter((type) => old.has(type)));
}

/**
 * For a page that is all about what the wallet is worth. A tab that was away has lost its prices, and gets them back in
 * parts: until they are there the last ones stand, or the wallet would show as only what needs no price.
 * One that stays away is called old, each by its own time. It goes once the others have been back for as long.
 */
export function useKeptPrices(live: LivePrices, on: boolean): Readonly<{ prices: LivePrices; /** The coins whose price is an old one. */ old: ReadonlySet<string> }> {
  const [held, setHeld] = useState(NOTHING_KEPT);
  const [old, setOld] = useState(NONE_OLD);
  const since = useRef<Since>({ lost: new Map(), live: null });
  const kept = useMemo(() => {
    const next = keep(held, live);
    return next.last === held.last && next.gone === held.gone ? held : next;
  }, [held, live]);
  if (kept !== held) setHeld(kept);
  const filled = useMemo(() => on ? fillPrices(kept, live) : { prices: live, lost: NONE_LOST, live: true }, [kept, live, on]);
  // One that came back is no longer old, also when it is lost again.
  const still = stillOld(old, filled.lost);
  if (still.size < old.size) setOld(still);

  const check = useEffectEvent(() => {
    // Nobody sees them while the tab is away.
    if (document.visibilityState !== "visible") return;
    const now = judge(since.current, Date.now());
    if (now.gone.length) setHeld(giveUp(kept, now.gone));
    else if (now.old.some((type) => !old.has(type))) setOld(new Set(now.old));
  });
  /** The time of what went while the tab was away counts from the return. What was called old before stays so. */
  const shown = useEffectEvent(() => {
    if (document.visibilityState !== "visible") return;
    const now = Date.now(), { lost, live: told } = since.current;
    since.current = { lost: new Map([...lost].map(([type, at]) => [type, old.has(type) ? at : now])), live: told === null ? null : now };
  });
  const lostKey = filled.lost.join("|"), anyLive = filled.live;
  useEffect(() => {
    const now = Date.now(), before = since.current;
    since.current = { lost: new Map(lostKey ? lostKey.split("|").map((type) => [type, before.lost.get(type) ?? now]) : []), live: anyLive ? before.live ?? now : null };
    if (!lostKey) return;
    const timer = setInterval(() => check(), 1_000);
    const back = () => shown();
    document.addEventListener("visibilitychange", back);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", back); };
  }, [lostKey, anyLive]);
  return { prices: filled.prices, old };
}

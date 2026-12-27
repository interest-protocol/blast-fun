"use client";

import { useEffect, useEffectEvent, useMemo, useState } from "react";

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

/** The coins that came back without a price have none. */
export const giveUp = ({ last }: Kept, prices: LivePrices): Kept => ({ last, gone: new Set([...prices].flatMap(([type, usd]) => usd === null ? [type] : [])) });

/** The prices with the last ones in the gaps, or the wallet's own where the stream told none, and whether it lost none, some or all. */
export function fillPrices({ last, gone }: Kept, live: LivePrices): Readonly<{ prices: LivePrices; lost: "none" | "some" | "all" }> {
  const gaps = [...live].flatMap(([type, usd]) => usd === null && !gone.has(type) ? [type] : []);
  if (!gaps.length) return { prices: live, lost: "none" };
  const prices = new Map(live);
  for (const type of gaps) {
    const known = last.get(type);
    if (known === undefined) prices.delete(type);
    else prices.set(type, known);
  }
  return { prices, lost: [...live.values()].some((usd) => usd !== null) ? "some" : "all" };
}

/**
 * For a page that is all about what the wallet is worth. A tab that was away has lost its prices, and gets them back in
 * parts: until they are there the last ones stand, or the wallet would show as only what needs no price.
 * With the whole stream gone they stay, and are called old. One coin the others came back without has no price.
 */
export function useKeptPrices(live: LivePrices, on: boolean): Readonly<{ prices: LivePrices; old: boolean }> {
  const [held, setHeld] = useState(NOTHING_KEPT);
  const [old, setOld] = useState(false);
  const kept = useMemo(() => {
    const next = keep(held, live);
    return next.last === held.last && next.gone === held.gone ? held : next;
  }, [held, live]);
  if (kept !== held) setHeld(kept);
  const { prices, lost } = useMemo(() => on ? fillPrices(kept, live) : { prices: live, lost: "none" as const }, [kept, live, on]);
  if (old && lost !== "all") setOld(false);

  const settle = useEffectEvent(() => {
    if (lost === "all") setOld(true);
    else setHeld(giveUp(kept, live));
  });
  useEffect(() => {
    if (lost === "none") return;
    let timer = setTimeout(() => settle(), RETURN_MS);
    // Nobody saw them while the tab was away: the time counts from the return.
    const shown = () => {
      if (document.visibilityState !== "visible") return;
      clearTimeout(timer);
      setOld(false);
      timer = setTimeout(() => settle(), RETURN_MS);
    };
    document.addEventListener("visibilitychange", shown);
    return () => { clearTimeout(timer); document.removeEventListener("visibilitychange", shown); };
  }, [lost]);
  return { prices, old: old && lost === "all" };
}

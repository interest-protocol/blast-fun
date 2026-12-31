"use client";

import clsx from "clsx";
import { createContext, use, useMemo, useState, type ReactNode } from "react";

import { BoostedIcon } from "../../Icons.tsx";
import { KitPopover, KitPopoverNote, KitPopoverTrigger } from "../../kit/KitPopover.tsx";
import { useBoundaryClock } from "../../use-boundary-clock.ts";
import styles from "./PaidMark.module.css";

const SourceRanks = createContext<ReadonlyMap<string, number> | undefined>(undefined);
const PaidCoins = createContext<ReadonlySet<string>>(new Set());

/** The coins whose paid time runs. One expiry timer per list. */
export function usePaidKeys(until: ReadonlyMap<string, number>, nowMs: number): ReadonlySet<string> {
  const clock = useBoundaryClock((now) => {
    let next: number | undefined;
    for (const end of until.values()) if (end > now && (next === undefined || end < next)) next = end;
    return next;
  }, nowMs);
  return useMemo(() => new Set([...until].filter(([, end]) => end > clock).map(([key]) => key)), [until, clock]);
}

type Places = ReadonlySet<string> | ReadonlyMap<string, number> | undefined;

function samePlaces(before: Places, after: Places): boolean {
  if (!before || !after) return before === after;
  const places = [...after.entries()];
  return before.size === after.size && [...before.entries()].every(([key, place], index) => places[index]![0] === key && places[index]![1] === place);
}

/** The places as they were while a new read says the same: every coin of a list hears of a new object, and would be drawn again. */
function useKept<Kind extends Places>(places: Kind): Kind {
  const [kept, setKept] = useState(places);
  if (kept === places || samePlaces(kept, places)) return kept;
  setKept(places);
  return places;
}

/** Marks the coins that hold a paid place. The keys are the live ones, even while rank movement is held. */
export function PaidPlaces({ keys, sourceRanks, children }: Readonly<{
  keys: ReadonlySet<string>; sourceRanks?: ReadonlyMap<string, number>; children: ReactNode;
}>) {
  return <SourceRanks value={useKept(sourceRanks)}><PaidCoins value={useKept(keys)}>{children}</PaidCoins></SourceRanks>;
}

export function PaidTrending({ until, nowMs, ...places }: Readonly<{
  sourceRanks?: ReadonlyMap<string, number>;
  until: ReadonlyMap<string, number>; nowMs: number; children: ReactNode;
}>) {
  return <PaidPlaces keys={usePaidKeys(until, nowMs)} {...places} />;
}

/** Whether the coin stands on a paid place. Whoever holds first place earned it. */
export function usePaidCoin(key: string) {
  const first = use(SourceRanks)?.get(key) === 1;
  return use(PaidCoins).has(key) && !first;
}

/** `place`: the row's own in its list, none once it left it. Then it shows no rank either, whatever the unfiltered order still says. */
export function useTrendingPosition(key: string, place: number | undefined) {
  const source = use(SourceRanks)?.get(key);
  const rank = place === undefined ? undefined : source ?? place;
  const paid = usePaidCoin(key);
  return { rank, paid: paid && rank !== 1 };
}

const PAID_PLACE = "Someone paid for this place. A boost counts on Trending, Top 10 and Launches. First place is always earned.";

/**
 * The gold mark on a boosted coin, a sibling of the stretched link: the mouse over it, or a tap, says the place is
 * paid for without opening the coin. It comes and goes while people read and tap, so each host sets it on the edge
 * of the coin's picture: nothing moves, no figure gives up its room, and the middle of the picture still opens the coin.
 * `onOpenChange`: its note opened or closed. `tabIndex`: -1 on a second copy of the coin.
 */
export function PaidMark({ coin, className, onOpenChange, tabIndex }: Readonly<{ coin: string; className?: string; onOpenChange?: (open: boolean) => void; tabIndex?: -1 }>) {
  return <KitPopover onOpenChange={onOpenChange}>
    <KitPopoverTrigger openOnHover tabIndex={tabIndex} aria-label={`Boosted, ${coin}`} aria-description={PAID_PLACE} className={clsx(styles.mark, className)}>
      <BoostedIcon />
    </KitPopoverTrigger>
    <KitPopoverNote align="start" label={`Boosted. ${PAID_PLACE}`}><b className={styles.title}>Boosted</b>{PAID_PLACE}</KitPopoverNote>
  </KitPopover>;
}

"use client";

import { createContext, use, useState, type ReactNode } from "react";
import { KitButton } from "../../kit/KitButton.tsx";
import styles from "./RankingPause.module.css";

const Ranking = createContext({ paused: false, toggle: () => {} });

export function RankingProvider({ children }: Readonly<{ children: ReactNode }>) {
  const [paused, setPaused] = useState(false);
  return <Ranking value={{ paused, toggle: () => setPaused(value => !value) }}>{children}</Ranking>;
}

export function useRankingPaused() {
  return use(Ranking).paused;
}

/** Keep only the order for this result set. A changed filter or a new list starts a fresh snapshot. */
export function usePausedOrder<T>(rows: readonly T[] | null, group: string) {
  // Shared queries and wallet refreshes can temporarily give us null or an empty list.
  return usePausedSnapshot(rows?.length ? rows : null, group);
}

/** Keep the first known value for this group until Resume. Never save a trade callback. */
export function usePausedSnapshot<T>(value: T | null, group: string) {
  const paused = useRankingPaused();
  const [snapshot, setSnapshot] = useState<{ group: string; value: T } | null>(null);
  if (paused && snapshot?.group === group) return snapshot.value;
  if (!paused || value === null) {
    if (snapshot) setSnapshot(null);
    return null;
  }
  setSnapshot({ group, value });
  return value;
}

export function RankingPause() {
  const { paused, toggle } = use(Ranking);
  const label = paused ? "Resume" : "Pause";
  return <KitButton aria-label={label + " ranking"} aria-pressed={paused} className={styles.pause}
    onClick={toggle} title={label + " ranking"} variant="line">
    <svg aria-hidden="true" fill="none" height="16" stroke="currentColor" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24" width="16">
      <path d={paused ? "M6 4v16l13-8z" : "M5 4h4v16H5zM15 4h4v16h-4z"} />
    </svg>
    <span>{label}</span>
  </KitButton>;
}

"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { RangeSlider } from "#web/components/blast-ui/kit/RangeSlider.tsx";
import { dayLabel, type MapDays } from "./map-days.ts";
import styles from "./MapDay.module.css";

/** A drag passes many days; only the one it rests on is read. */
const REST_MS = 200;

/** Picks the day the map shows, from the coin's first day to now. */
export function MapDay({ first, last, day, choose, failed, retry, focused, onFocused }: Omit<MapDays, "links"> & Readonly<{
  /** Whether the slider had focus, kept by a screen that can swap the view it sits in. */
  focused?: boolean; onFocused?: (focused: boolean) => void;
}>) {
  const now = last + 1;
  const [held, hold] = useState<number | null>(null);
  const at = held ?? day ?? now;
  const label = dayLabel(at, now);
  const release = (next: number | null) => {
    hold(null);
    choose(next);
  };
  const settle = useEffectEvent((next: number) => release(next === now ? null : next));
  useEffect(() => {
    if (held === null) return;
    const timer = setTimeout(settle, REST_MS, held);
    return () => clearTimeout(timer);
  }, [held]);
  const row = useRef<HTMLDivElement>(null);
  const refocus = useEffectEvent(() => {
    if (focused) row.current?.querySelector("input")?.focus({ preventScroll: true });
  });
  useEffect(() => refocus(), []);
  return <div ref={row} className={styles.row}>
    {failed && held === null && <p role="alert" className={styles.failed}>{label} couldn’t load <KitButton size="sm" variant="line" onClick={retry}>Retry</KitButton></p>}
    <span className={styles.label} title={at === now ? undefined : `The end of ${label}, UTC`}>{at === now ? "Past days" : label}</span>
    <RangeSlider aria-label="Map date" aria-valuetext={at === now ? "Now" : label} min={first} max={now} step={1} value={at}
      onFocus={() => onFocused?.(true)} onBlur={() => onFocused?.(false)} onChange={event => hold(Number(event.target.value))} />
    <KitButton variant={at === now ? "text" : "line"} size="sm" aria-pressed={at === now} onClick={() => release(null)}>Now</KitButton>
  </div>;
}

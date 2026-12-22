"use client";

import { useEffect, useEffectEvent, useRef } from "react";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { RangeSlider } from "#web/components/blast-ui/kit/RangeSlider.tsx";
import { dayLabel, type MapDays } from "./map-days.ts";
import type { DayPick } from "./use-day-pick.ts";
import styles from "./MapDay.module.css";

/** Picks the day the map shows, from the coin's first day to now. */
export function MapDay({ first, last, day, failed, retry, pick }: Pick<MapDays, "first" | "last" | "day" | "failed" | "retry"> & Readonly<{ pick: DayPick }>) {
  const now = last + 1;
  const { held, focused, hold, press, focus, release } = pick;
  const at = (held ? held.day : day) ?? now;
  const label = dayLabel(at, now);
  const row = useRef<HTMLDivElement>(null);
  const focusSlider = () => row.current?.querySelector("input")?.focus({ preventScroll: true });
  // A view that took another's place while the slider had focus keeps the keyboard where it was.
  const refocus = useEffectEvent(() => {
    if (focused) focusSlider();
  });
  useEffect(() => refocus(), []);
  const again = () => {
    // The button leaves with the note, so focus goes on to the slider.
    focusSlider();
    retry();
  };
  return <div ref={row} className={styles.row}>
    {failed && held === null && <p role="alert" className={styles.failed}>{label} couldn’t load <KitButton size="sm" variant="line" onClick={again}>Retry</KitButton></p>}
    <span className={styles.label} title={at === now ? undefined : `The end of ${label}, UTC`}>{at === now ? "Past days" : label}</span>
    <RangeSlider aria-label="Map date" aria-valuetext={at === now ? "Now" : `End of ${label}, UTC`} min={first} max={now} step={1} value={at}
      onFocus={() => focus(true)} onBlur={() => focus(false)} onPointerDown={() => press(true)}
      onChange={event => {
        const next = Number(event.target.value);
        hold({ day: next === now ? null : next });
      }} />
    <KitButton variant={at === now ? "text" : "line"} size="sm" aria-pressed={at === now} onClick={() => release(null)}>Now</KitButton>
  </div>;
}

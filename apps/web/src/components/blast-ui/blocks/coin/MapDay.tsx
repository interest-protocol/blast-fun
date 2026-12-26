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
  const picked = held ? held.day : day;
  const live = picked === null;
  const at = picked ?? now;
  const date = dayLabel(at, now);
  const label = `${date} UTC`;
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
    {failed && held === null && <p role="alert" className={styles.failed}>{date} couldn’t load <KitButton size="sm" variant="line" onClick={again}>Try again</KitButton></p>}
    <span className={styles.label} title={live ? undefined : `The end of ${label}`}>{live ? "Past days" : label}</span>
    <RangeSlider aria-label="Map date" aria-valuetext={live ? "Now" : `End of ${label}`} min={first} max={now} step={1} value={at}
      onFocus={() => focus(true)} onBlur={() => focus(false)} onPointerDown={event => press(event.pointerId)}
      onChange={event => {
        const next = Number(event.target.value);
        hold({ day: next === now ? null : next });
      }} />
    <KitButton variant={live ? "text" : "line"} size="sm" aria-pressed={live} onClick={() => release(null)}>Now</KitButton>
  </div>;
}

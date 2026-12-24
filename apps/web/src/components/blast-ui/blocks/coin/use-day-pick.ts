"use client";

import { useEffect, useEffectEvent, useState } from "react";

/** Arrow keys pass many days; only the one they rest on is read. */
const REST_MS = 200;

export type DayPick = ReturnType<typeof useDayPick>;

/**
 * The day under the slider's thumb until it is chosen: when a drag lets go, or the keyboard rests. A screen holds it
 * above the views the slider sits in, so a day that swaps one view for another never drops a newer pick.
 */
export function useDayPick(choose: ((day: number | null) => void) | undefined) {
  /** Its day, null being now. */
  const [held, hold] = useState<Readonly<{ day: number | null }> | null>(null);
  /** The pointer that holds the thumb. */
  const [pressed, setPressed] = useState<number | null>(null);
  const [focused, focus] = useState(false);
  const release = (day: number | null) => {
    hold(null);
    choose?.(day);
  };
  // A second finger neither takes the thumb nor lets it go.
  const press = (pointer: number) => setPressed(first => first ?? pointer);
  const settle = useEffectEvent(release);
  useEffect(() => {
    if (pressed === null) return;
    const drop = () => setPressed(null);
    const up = (event: PointerEvent) => {
      if (event.pointerId === pressed) drop();
    };
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    window.addEventListener("blur", drop);
    return () => {
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      window.removeEventListener("blur", drop);
      // Out of sight, nobody hears the pointer let go.
      drop();
    };
  }, [pressed]);
  useEffect(() => {
    if (held === null || pressed !== null) return;
    const timer = setTimeout(settle, REST_MS, held.day);
    return () => clearTimeout(timer);
  }, [held, pressed]);
  return { held, busy: pressed !== null || held !== null, focused, hold, press, focus, release };
}

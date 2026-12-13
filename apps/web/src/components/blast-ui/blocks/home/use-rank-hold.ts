"use client";

import { useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type PointerEvent } from "react";

import { usePausedOrder } from "./RankingPause.tsx";

/** Hold the ranked slots under an active control and keep their current figures live. */
export function useRankHold<T>(rows: readonly T[], keyOf: (row: T) => string, group: string) {
  const [temporary, setHeld] = useState<readonly T[] | null>(null);
  const interaction = useRef({ focus: false, hover: false, press: false });
  const focusedControl = useRef<HTMLElement | null>(null);
  const releaseFrame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(releaseFrame.current), []);

  const update = (kind: keyof typeof interaction.current, active: boolean) => {
    interaction.current[kind] = active;
    const { focus, hover, press } = interaction.current;
    setHeld((previous) => focus || hover || press ? previous ?? rows : null);
  };
  useLayoutEffect(() => {
    const focused = focusedControl.current;
    if (focused && (!focused.isConnected || focused.closest("[inert]"))) {
      focusedControl.current = null;
      update("focus", false);
    }
  });
  const endPress = () => {
    cancelAnimationFrame(releaseFrame.current);
    // Let the click from this press reach its original coin before releasing the order.
    releaseFrame.current = requestAnimationFrame(() => update("press", false));
  };
  const held = usePausedOrder(rows, group) ?? temporary;
  const latest = held ? new Map(rows.map((row) => [keyOf(row), row])) : null;
  const inactive = new Set(latest && held ? held.map(keyOf).filter((key) => !latest.has(key)) : []);
  const controls = {
    onFocusCapture: (event: FocusEvent<HTMLElement>) => {
      focusedControl.current = event.target instanceof HTMLElement ? event.target : null;
      update("focus", true);
    },
    onBlurCapture: (event: FocusEvent<HTMLElement>) => {
      if (!event.currentTarget.contains(event.relatedTarget)) {
        focusedControl.current = null;
        update("focus", false);
      }
    },
    onPointerOver: (event: PointerEvent<HTMLElement>) => {
      if (event.pointerType === "mouse") update("hover", event.target instanceof Element && Boolean(event.target.closest("button")));
    },
    onPointerDownCapture: () => {
      cancelAnimationFrame(releaseFrame.current);
      update("press", true);
    },
    onPointerUpCapture: endPress,
    onPointerCancel: endPress,
    onPointerLeave: () => { update("hover", false); endPress(); },
  };
  return {
    rows: latest && held ? held.map((row) => latest.get(keyOf(row)) ?? row) : rows,
    inactive, controls, paused: held !== null,
  };
}

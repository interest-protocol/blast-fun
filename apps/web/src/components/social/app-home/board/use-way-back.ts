"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";

import { keepLists } from "#web/components/blast-ui/list-restoration.ts";

const onTop = () => Boolean((window.history.state as { board?: boolean } | null)?.board);

/**
 * The board lies on top of Home in the browser's history, so the phone's Back leaves it. Every other way out takes that
 * same step back, and Home is where it was: it stays on the page under the board, so nothing of it is restored.
 */
export function useWayBack(onCover: (covered: boolean) => void, onGone: () => void) {
  const [open, setOpen] = useState(true);
  const next = useRef<(() => void) | null>(null);
  const close = () => {
    setOpen(false);
    onCover(false);
  };
  const left = useEffectEvent(close);
  useEffect(() => {
    if (!open) return;
    const listening = new AbortController();
    const { signal } = listening;
    const step = () => { if (!onTop()) window.history.pushState({ ...window.history.state, board: true }, ""); };
    // Safari's Back passes over a step that no press made, and would leave the site. After a hold, the press is done when the finger lifts.
    if (navigator.userActivation?.isActive) step();
    else for (const press of ["pointerup", "keyup"]) window.addEventListener(press, step, { capture: true, once: true, signal });
    window.addEventListener("popstate", () => { if (!onTop()) left(); }, { signal });
    keepLists({ signal });
    return () => listening.abort();
  }, [open]);
  const leave = () => {
    if (!open) return;
    close();
    if (!onTop()) return;
    keepLists({ once: true });
    window.history.back();
  };
  return {
    open, leave,
    /** Leaves, and goes on to something else once the board is gone. */
    leaveTo: (then: () => void) => { next.current = then; leave(); },
    shown: () => { if (open) onCover(true); },
    gone: () => { onGone(); next.current?.(); },
  };
}

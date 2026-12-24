"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";

import { layBoard, liftBoard } from "./board-step.ts";

/** The ways out of the board: the phone's Back, Exit and what comes after it. */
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
    layBoard(listening.signal, () => left());
    return () => listening.abort();
  }, [open]);
  const leave = () => {
    if (!open) return;
    close();
    liftBoard();
  };
  return {
    open, leave,
    /** Leaves, and goes on to something else once the board is gone. */
    leaveTo: (then: () => void) => { next.current = then; leave(); },
    shown: () => { if (open) onCover(true); },
    gone: () => { onGone(); next.current?.(); },
  };
}

"use client";

import { useEffect } from "react";

/** Tells a page about a press that is not over, and that it is once this form is gone. */
export function useHold(held: boolean, onHeld: ((held: boolean) => void) | undefined) {
  useEffect(() => {
    if (!held || !onHeld) return;
    onHeld(true);
    return () => onHeld(false);
  }, [held, onHeld]);
}

export function Hold({ held, onHeld }: Readonly<{ held: boolean; onHeld: ((held: boolean) => void) | undefined }>) {
  useHold(held, onHeld);
  return null;
}

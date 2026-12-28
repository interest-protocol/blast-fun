"use client";

import { useRef, type MouseEvent } from "react";

/** For a button whose subject changes by itself: what a finger or the mouse went down on is what opens, also when the button is about another coin by the time it comes up. */
export function usePressed(act: () => void) {
  const down = useRef<(() => void) | null>(null);
  return {
    onPointerDown: () => { down.current = act; },
    onClick: ({ detail }: MouseEvent) => {
      const pressed = down.current;
      down.current = null;
      // A press of a key has no pointer that went down for it.
      (detail && pressed ? pressed : act)();
    },
  };
}

"use client";

import { useSyncExternalStore } from "react";

const apple = () => /Mac|iP/.test(navigator.platform || navigator.userAgent);

/** A Mac, where Control and a click is the right click. An iPad can call itself one, and has a touch screen. */
export function isMac(): boolean {
  return apple() && !navigator.maxTouchPoints;
}

const never = () => () => {};

/** False on the server and in the first frame. */
export function useIsMac(): boolean {
  return useSyncExternalStore(never, isMac, () => false);
}

/** The keyboard has Command, on an iPad too. False on the server and in the first frame. */
export function useHasCommandKey(): boolean {
  return useSyncExternalStore(never, apple, () => false);
}

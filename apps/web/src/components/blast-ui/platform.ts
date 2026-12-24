"use client";

import { useSyncExternalStore } from "react";

/** A Mac, or an iPad with a mouse: its right click is Control and one button, or two fingers. */
export function isMac(): boolean {
  return /Mac|iP/.test(navigator.platform || navigator.userAgent);
}

const never = () => () => {};

/** False on the server and in the first frame. */
export function useIsMac(): boolean {
  return useSyncExternalStore(never, isMac, () => false);
}

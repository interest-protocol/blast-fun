import { useSyncExternalStore } from "react";

/*
 * A phone's coin page has no row of recent coins: they are in its Menu, which the shell draws. The page knows which
 * coin is open and saved the visit, so it draws the row and puts it in the place the open Menu holds out here.
 */
let place: HTMLElement | null = null;
const listeners = new Set<() => void>();

/** The Menu's `ref`: the place while it is open, null once it closes. */
export function placeRecents(node: HTMLElement | null): void {
  place = node;
  for (const changed of listeners) changed();
}

function subscribe(changed: () => void) {
  listeners.add(changed);
  return () => { listeners.delete(changed); };
}

export function useRecentsPlace(): HTMLElement | null {
  return useSyncExternalStore(subscribe, () => place, () => null);
}

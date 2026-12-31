import { useSyncExternalStore } from "react";

/** A phone held sideways. Its width says so too: a keyboard over an upright phone also leaves a page wider than it is tall. */
export const TURNED_PHONE_QUERY = "(orientation: landscape) and (min-width: 540px) and (max-height: 500px) and (pointer: coarse)";

const listeners = new Set<() => void>();
const tellAll = () => { for (const listener of [...listeners]) listener(); };
let query: MediaQueryList | undefined;

/** One watch of the phone for everything on the page that turns with it. */
function subscribe(onChange: () => void) {
  if (!listeners.size) {
    query = window.matchMedia?.(TURNED_PHONE_QUERY);
    query?.addEventListener("change", tellAll);
  }
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
    if (!listeners.size) query?.removeEventListener("change", tellAll);
  };
}

/** A tablet with its keyboard out leaves as little height, so the screen itself has to be a phone's. */
const PHONE_SCREEN = 500;
const turned = () => Math.min(window.screen.width, window.screen.height) <= PHONE_SCREEN && (window.matchMedia?.(TURNED_PHONE_QUERY).matches ?? false);

export function useTurnedPhone(): boolean {
  return useSyncExternalStore(subscribe, turned, () => false);
}

/** Tells each turn of the phone, not how it was held when the page opened. */
export function onPhoneTurn(tell: (turned: boolean) => void): () => void {
  return subscribe(() => tell(turned()));
}

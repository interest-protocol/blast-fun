import { useSyncExternalStore } from "react";

/** A phone held sideways. Its width says so too: a keyboard over an upright phone also leaves a page wider than it is tall. */
export const TURNED_PHONE_QUERY = "(orientation: landscape) and (min-width: 540px) and (max-height: 500px) and (pointer: coarse)";

function subscribe(onChange: () => void) {
  const query = window.matchMedia?.(TURNED_PHONE_QUERY);
  query?.addEventListener("change", onChange);
  return () => query?.removeEventListener("change", onChange);
}

const turned = () => window.matchMedia?.(TURNED_PHONE_QUERY).matches ?? false;

export function useTurnedPhone(): boolean {
  return useSyncExternalStore(subscribe, turned, () => false);
}

/** Tells each turn of the phone, not how it was held when the page opened. */
export function onPhoneTurn(tell: (turned: boolean) => void): () => void {
  return subscribe(() => tell(turned()));
}

import { useEffect, useEffectEvent } from "react";

import { takeEarlySearch } from "#web/components/blast-ui/early-search.ts";

/** Home's own Search while it is on the screen. Every press on Search opens that one there, never a second window. */
const homeSearch = () => [...document.querySelectorAll<HTMLButtonElement>("[data-home-search-trigger]")].find((button) => button.getClientRects().length);

/** Opens Home's own Search. False where the page has none. */
export function openHomeSearch(): boolean {
  const button = homeSearch();
  if (button?.ariaExpanded !== "true") button?.click();
  return !!button;
}

/**
 * Opens Search for a press that came before its code, by whichever Search the page has. A moment later on purpose: the
 * press that made React catch up is still being heard here, and may open Search by itself.
 */
export function useEarlySearch(place: "home" | "elsewhere", open: () => void): void {
  const replay = useEffectEvent(() => { if (!!homeSearch() === (place === "home") && takeEarlySearch()) open(); });
  useEffect(() => {
    const soon = setTimeout(() => replay());
    return () => clearTimeout(soon);
  }, []);
}

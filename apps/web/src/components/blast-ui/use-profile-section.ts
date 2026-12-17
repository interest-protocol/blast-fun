import { useSyncExternalStore } from "react";

import { currentProfileTool } from "./nav.ts";

function subscribe(change: () => void) {
  window.addEventListener("hashchange", change);
  window.addEventListener("popstate", change);
  return () => {
    window.removeEventListener("hashchange", change);
    window.removeEventListener("popstate", change);
  };
}

/** The profile tool the URL names (`#settings`), or null. `showProfileSection` announces each change. */
export function useProfileSection() {
  return useSyncExternalStore(subscribe, currentProfileTool, () => null);
}

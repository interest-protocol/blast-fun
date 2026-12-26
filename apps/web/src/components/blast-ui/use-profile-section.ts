import { usePublicPathname } from "#web/components/ui-libraries/use-public-pathname.ts";
import { useCallback, useSyncExternalStore } from "react";

import { currentProfileTool } from "./nav.ts";

/**
 * The profile tool the URL names (`#settings`), or null. `showProfileSection` announces each
 * change with `hashchange`. A Next navigation writes its URL after rendering and fires no event,
 * so each new pathname subscribes again and re-reads the fragment once that URL is in place:
 * without it the rail, which stays mounted, kept Home's empty fragment after opening Settings.
 */
export function useProfileSection() {
  const pathname = usePublicPathname();
  const subscribe = useCallback((change: () => void) => {
    window.addEventListener("hashchange", change);
    window.addEventListener("popstate", change);
    change();
    return () => {
      window.removeEventListener("hashchange", change);
      window.removeEventListener("popstate", change);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new pathname is the reason to re-read.
  }, [pathname]);
  return useSyncExternalStore(subscribe, currentProfileTool, () => null);
}

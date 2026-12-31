"use client";

import { useEffect, useEffectEvent } from "react";

import { idleCode } from "#web/components/blast-ui/idle-code.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { LAUNCHES_WINDOW, type AppHomePrefs } from "./app-home-model";
import { readTrendingAhead } from "./home-seeds";
import { phoneNow } from "./use-home-board";

/** Open, Trending reads for itself. With Positions or Following on, it opens on another list. */
const pressShowsList = (prefs: AppHomePrefs) => prefs.tab !== "trending" && !prefs.following && !prefs.positions;

/**
 * Trending's first page, read before the trader presses the tab: once Home has its own rows and the browser is
 * idle. `idleCode` leaves it out in a hidden tab and with data saving on.
 */
export function useTrendingAhead(prefs: AppHomePrefs | null, widthKnown: boolean): void {
  const client = useAppQueryClient();
  const read = useEffectEvent(() => {
    if (prefs) readTrendingAhead(client, prefs, phoneNow() ? "phone" : "desktop");
  });
  const wanted = widthKnown && prefs !== null && pressShowsList(prefs);
  useEffect(() => {
    if (!wanted) return;
    let cancel: ReturnType<typeof idleCode>;
    // Watches the cache and never starts the query: the board brings the server's rows, or reads them itself.
    const stop = client.getQueryCache().subscribe(waitForRows);
    function waitForRows() {
      if (client.getQueryData(queryKeys.appHome(LAUNCHES_WINDOW)) === undefined) return;
      stop();
      cancel = idleCode(() => read());
    }
    waitForRows();
    return () => {
      stop();
      cancel?.();
    };
  }, [client, wanted]);
}

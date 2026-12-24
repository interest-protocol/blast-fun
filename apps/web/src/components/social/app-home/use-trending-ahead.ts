"use client";

import { useEffect, useEffectEvent } from "react";

import { idleCode } from "#web/components/blast-ui/idle-code.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { appHomeQuery } from "./app-home-client";
import { LAUNCHES_WINDOW, type AppHomePrefs } from "./app-home-model";
import { readTrendingAhead } from "./home-seeds";
import { phoneNow } from "./use-home-board";

/** Open, Trending reads for itself. With Following or My coins on, it opens on another list. */
const pressShowsList = (prefs: AppHomePrefs) => prefs.tab !== "trending" && !prefs.following && !prefs.myCoins;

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
    let left = false;
    let cancel: ReturnType<typeof idleCode>;
    // The board's own read: rows it already has answer at once, and a read on its way is joined.
    void client.ensureQueryData(appHomeQuery(LAUNCHES_WINDOW)).then(() => {
      if (!left) cancel = idleCode(() => read());
    }, () => undefined);
    return () => {
      left = true;
      cancel?.();
    };
  }, [client, wanted]);
}

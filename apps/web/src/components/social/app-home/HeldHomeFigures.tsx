"use client";

import { notifyManager } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { queryKeys } from "#web/lib/query/keys.ts";
import { releaseHeldSeeds, SEED_HOLD_MAX_MS } from "#web/lib/shared-copy.ts";

import { LAUNCHES_WINDOW } from "./app-home-model";
import { useHomeFreshness } from "./use-home-freshness.ts";

/**
 * Ends an old shared copy's hold on Home's figures (`shared-copy.ts`) with the first live Launches read, whichever
 * tab is open. The socket cannot end it: a phone follows some lanes. A read still out when the hold runs out says so.
 */
export function HeldHomeFigures({ builtAt }: Readonly<{ builtAt: number }>) {
  const client = useAppQueryClient();
  const [late, setLate] = useState(false);
  useEffect(() => {
    // Watches the cache and never starts the query: the board gives it the stored rows first.
    const unsubscribe = client.getQueryCache().subscribe(showOnceLive);
    const timer = setTimeout(() => setLate(true), SEED_HOLD_MAX_MS);
    function stop() {
      unsubscribe();
      clearTimeout(timer);
    }
    function showOnceLive() {
      const readAt = client.getQueryState(queryKeys.appHome(LAUNCHES_WINDOW))?.dataUpdatedAt ?? 0;
      if (readAt <= builtAt) return;
      stop();
      setLate(false);
      // With the board's own update, so the stored figures never show for a frame.
      notifyManager.schedule(releaseHeldSeeds);
    }
    showOnceLive();
    return stop;
  }, [builtAt, client]);
  useHomeFreshness("Launches", null, late);
  return null;
}

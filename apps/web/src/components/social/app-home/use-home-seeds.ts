"use client";

import type { DehydratedState } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import type { AppHomePrefs } from "./app-home-model";
import { fillSeeds, followSeeds, prepareSeedPages, reopenedListKey } from "./home-seeds";
import { phoneNow } from "./use-home-board";
import { useTrendingAhead } from "./use-trending-ahead";

/**
 * The server's first pages (`homeSeedState`) in the browser's query cache: lists the cache does not
 * hold take them before the first render, so the server and the browser paint the same rows, and
 * after mount, reconcile existing cache entries before enabling Trending reads. Once the width
 * and queries are ready, refresh the list Home opened on and drop the stale hidden Trending key.
 * HydrationBoundary would replace loaded Posts pages and skip Trending's own merge.
 * Opened on another tab, Trending has no seed: its first page is read ahead (`useTrendingAhead`).
 */
export function useHomeSeeds(state: DehydratedState | null, renderedAt: number, opened: AppHomePrefs | null, widthKnown: boolean): boolean {
  const client = useAppQueryClient();
  useState(() => {
    if (state) fillSeeds(client, state, "render");
    return null;
  });
  const [reopened] = useState(() => opened);
  const [prepared, setPrepared] = useState<DehydratedState | null>(null);
  const ready = state === null || prepared === state;
  // react-doctor-disable-next-line react-doctor/no-derived-state-effect -- Prepare the external query cache before enabling its observers.
  useEffect(() => {
    if (!widthKnown) return;
    const now = Date.now();
    if (state && !ready) {
      prepareSeedPages(client, state, renderedAt, now);
      // react-doctor-disable-next-line react-doctor/no-derived-state -- This records completion of the external cache write.
      setPrepared(state); // eslint-disable-line react-hooks/set-state-in-effect -- Enable reads after synchronizing the TanStack cache.
      return;
    }
    const phone = phoneNow();
    followSeeds(client, state, renderedAt, now, reopened ? {
      shown: reopenedListKey(reopened, phone ? "phone" : "desktop"),
      hidden: reopenedListKey(reopened, phone ? "desktop" : "phone"),
    } : undefined);
  }, [client, state, renderedAt, reopened, widthKnown, ready]);
  useTrendingAhead(opened, widthKnown);
  return ready;
}

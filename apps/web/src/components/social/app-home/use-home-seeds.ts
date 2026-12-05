"use client";

import type { DehydratedState } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import type { AppHomePrefs } from "./app-home-model";
import { fillSeeds, followSeeds, reopenedListKey } from "./home-seeds";
import { phoneNow } from "./use-home-board";

/**
 * The server's first pages (`homeSeedState`) in the browser's query cache: lists the cache does not
 * hold take them before the first render, so the server and the browser paint the same rows, and
 * after mount the rest follow `followSeeds`, which also reads the reopened list (`opened`, the prefs
 * Home mounted with) again when its rows are old, seed or not. Once per Home mount: a tab switch inside
 * Home reads nothing. Not `HydrationBoundary`: it lays a newer seed over any list, which would
 * collapse a reader's loaded Posts pages and skip Trending's own merge.
 */
export function useHomeSeeds(state: DehydratedState | null, renderedAt: number, opened: AppHomePrefs): void {
  const client = useAppQueryClient();
  useState(() => {
    if (state) fillSeeds(client, state, "render");
    return null;
  });
  const [reopened] = useState(() => opened);
  useEffect(() => {
    const phone = phoneNow();
    followSeeds(client, state, renderedAt, Date.now(), {
      shown: reopenedListKey(reopened, phone ? "phone" : "desktop"),
      hidden: reopenedListKey(reopened, phone ? "desktop" : "phone"),
    });
  }, [client, state, renderedAt, reopened]);
}

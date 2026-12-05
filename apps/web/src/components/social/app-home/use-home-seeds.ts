"use client";

import type { DehydratedState } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { fillSeeds, followSeeds } from "./home-seeds";

/**
 * The server's first pages (`homeSeedState`) in the browser's query cache: lists the cache does not
 * hold take them before the first render, so the server and the browser paint the same rows, and
 * after mount the rest follow `followSeeds`. Not `HydrationBoundary`: it lays a newer seed over any
 * list, which would collapse a reader's loaded Posts pages and skip Trending's own merge.
 */
export function useHomeSeeds(state: DehydratedState | null, renderedAt: number): void {
  const client = useAppQueryClient();
  useState(() => {
    if (state) fillSeeds(client, state, "render");
    return null;
  });
  useEffect(() => {
    if (state) followSeeds(client, state, renderedAt, Date.now());
  }, [client, state, renderedAt]);
}

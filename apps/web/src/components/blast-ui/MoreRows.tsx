"use client";

import type { UseInfiniteQueryResult } from "@tanstack/react-query";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { useEndReached } from "#web/lib/use-end-reached.ts";

type Paged = Pick<UseInfiniteQueryResult, "isFetching" | "isFetchingNextPage" | "isFetchNextPageError"> & Readonly<{
  data?: Readonly<{ pages: readonly unknown[] }>;
  fetchNextPage: (options: { cancelRefetch: false }) => Promise<unknown>;
}>;

/**
 * Older pages are still unread, so nothing found is not nothing there: a list with no row yet keeps its pending rows
 * while its end reads on. A page that failed stops that, and the end offers it again.
 */
export function readsOn({ hasNextPage, isFetchNextPageError }: Readonly<{ hasNextPage: boolean; isFetchNextPageError: boolean }>) {
  return hasNextPage && !isFetchNextPageError;
}

/** The rows after a list: read as its end comes near, or on a press when a search leaves nothing to scroll. */
export function MoreRows({ query, onGrow }: Readonly<{ query: Paged; onGrow?: () => void }>) {
  const { isFetching, isFetchingNextPage, isFetchNextPageError: failed } = query;
  const grow = () => {
    onGrow?.();
    void query.fetchNextPage({ cancelRefetch: false });
  };
  const marker = useEndReached(isFetching || failed ? null : grow, query.data?.pages.length ?? 0, 480, undefined, true);
  return <div ref={marker}>
    <KitButton size="sm" variant="line" loading={isFetchingNextPage} loadingLabel="Loading more" disabled={isFetching} onClick={grow}>{failed ? "Try again" : "Show more"}</KitButton>
  </div>;
}

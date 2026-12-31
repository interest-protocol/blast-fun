import { infiniteQueryOptions } from "@tanstack/react-query";
import { queryKeys } from "#web/lib/query/keys.ts";
import { readLaunchTheses } from "./theses-client.ts";

/** The theses written on a launch before the shared list, a page at a time. */
export const launchThesesQuery = (launchId: string) => infiniteQueryOptions({
  queryKey: queryKeys.home.launchTheses(launchId),
  queryFn: ({ pageParam, signal }) => readLaunchTheses(launchId, pageParam, { signal }),
  initialPageParam: null as string | null,
  getNextPageParam: ({ nextCursor }, _pages, cursor) => (nextCursor === cursor ? null : nextCursor),
  staleTime: 30_000,
});

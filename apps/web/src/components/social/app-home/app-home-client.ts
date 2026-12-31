import { keepPreviousData, queryOptions } from "@tanstack/react-query";

import { APP_HOME_LAUNCHES_WINDOW, appHomeReadPaths, appHomeSchema, type AppHome } from "@blast/core/modules/social/contracts/app-home.ts";
import type { HomeWindow } from "@blast/core/modules/social/contracts/home.ts";
import { cleanLaunches } from "#web/lib/clean-coins.ts";
import { PublicError } from "#web/lib/errors.ts";
import { PUBLIC_STALE_MS, QueryTransientError } from "#web/lib/query/client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";

import { publicJson, withinReadTime } from "../public-json.ts";
import type { SocialResponseBody } from "../social-api.ts";

const contract = appHomeSchema as unknown as SocialResponseBody<AppHome>;

/**
 * The app Home's public read (CDN-cached for 10 s, the same for everyone). It reads when
 * the page opens, when the window changes and when the tab comes back after the read went
 * stale. The board's own use of it also polls while the tab is visible
 * (`use-home-board.ts`, `BOARD_REFRESH_MS`), because the row's server-decided fields do not
 * stream. The previous window's columns stay while the next one loads.
 */
export function appHomeQuery(window: HomeWindow) {
  return queryOptions({
    queryKey: queryKeys.appHome(window),
    queryFn: ({ signal: left }) => withinReadTime(left, async (signal) => {
      const options = {
        signal,
        networkError: () => new QueryTransientError("Home did not answer. Check your connection and try again."),
      };
      const { preferred, fallbacks, legacy } = appHomeReadPaths(window);
      for (const path of [preferred, ...fallbacks]) {
        try {
          return cleanLaunches(await publicJson(path, "Home", contract, options));
        } catch (error) {
          if (!(error instanceof PublicError) || error.httpStatus !== 400) throw error;
        }
      }
      return cleanLaunches(await publicJson(legacy, "Home", contract, options));
    }),
    staleTime: PUBLIC_STALE_MS,
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: true,
  });
}

/** The API owns the filter and ranking. Each normalized URL gets its own cached answer. */
export function filteredLaunchesQuery(path: string) {
  return queryOptions({
    queryKey: [...queryKeys.appHome(APP_HOME_LAUNCHES_WINDOW), path] as const,
    queryFn: async ({ signal }) => cleanLaunches(await withinReadTime(signal, (deadline) => publicJson(path, "Launches", contract, {
      signal: deadline,
      networkError: () => new QueryTransientError("Filters did not load. Check your connection and try again."),
    }))),
    staleTime: PUBLIC_STALE_MS,
    refetchInterval: 30_000,
  });
}

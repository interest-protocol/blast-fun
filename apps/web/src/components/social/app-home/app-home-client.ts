import { keepPreviousData, queryOptions } from "@tanstack/react-query";

import { appHomePath, appHomeSchema, type AppHome } from "@blast/core/modules/social/contracts/app-home.ts";
import type { HomeWindow } from "@blast/core/modules/social/contracts/home.ts";
import { PUBLIC_STALE_MS, QueryTransientError } from "#web/lib/query/client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";

import { publicJson, publicReadSignal } from "../public-json.ts";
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
    queryFn: ({ signal }) => publicJson(appHomePath(window), "Home", contract, {
      signal: publicReadSignal(signal),
      networkError: () => new QueryTransientError("Home did not answer. Check your connection and try again."),
    }),
    staleTime: PUBLIC_STALE_MS,
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: true,
  });
}

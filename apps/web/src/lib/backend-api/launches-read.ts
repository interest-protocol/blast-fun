import "server-only";
import type { HomeWindow } from "@blast/core/modules/social/contracts/home.ts";
import { APP_HOME_LAUNCHES_WINDOW, appHomeReadPaths, appHomeSchema, type AppHome } from "@blast/core/modules/social/contracts/app-home.ts";
import { parseSocialResponse, type SocialResponseBody } from "#web/components/social/social-api.ts";
import { webConfig } from "#web/lib/server-config.ts";
import { readsLegacyDevBoard } from "./dev-launch-filters.ts";
import { readPrivateBackendPage, type BackendPageReadDependencies } from "./private-page-read.ts";

/** The app Home's columns, checked against the contract; null when the backend has none or answers otherwise. */
export async function readAppHomeFromBackend(window: HomeWindow, signal?: AbortSignal, source?: BackendPageReadDependencies): Promise<AppHome | null> {
  const { preferred, fallbacks, legacy } = appHomeReadPaths(window);
  const config = webConfig();
  const canonicalDevBoard = window === APP_HOME_LAUNCHES_WINDOW && config.legacyDevHomeBoard;
  const primary = canonicalDevBoard && readsLegacyDevBoard(config) ? legacy : preferred;
  // On canonical Dev, the relay owns the publisher's single shared-API fallback.
  const retries = canonicalDevBoard ? [] : [...fallbacks, legacy];
  let response = await readPrivateBackendPage(primary, source, signal);
  for (const path of retries) {
    if (response.status !== 400) break;
    response = await readPrivateBackendPage(path, source, signal);
  }
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("Social backend read unavailable.");
  // The browser's own reader: a field added on the server must not cost the first render its board.
  return parseSocialResponse(appHomeSchema as unknown as SocialResponseBody<AppHome>, await response.json())?.data ?? null;
}

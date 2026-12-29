import "server-only";
import type { HomeWindow } from "@blast/core/modules/social/contracts/home.ts";
import { appHomeReadPaths, appHomeSchema, type AppHome } from "@blast/core/modules/social/contracts/app-home.ts";
import { parseSocialResponse, shownAnswer, type SocialResponseBody } from "#web/components/social/social-api.ts";
import { cleanLaunches } from "../clean-coins.ts";
import { readPrivateBackendPage, type BackendPageReadDependencies } from "./private-page-read.ts";

/** The app Home's columns, checked against the contract; null when the backend has none or answers otherwise. */
export async function readAppHomeFromBackend(window: HomeWindow, signal?: AbortSignal, source?: BackendPageReadDependencies): Promise<AppHome | null> {
  const { preferred, fallbacks, legacy } = appHomeReadPaths(window);
  let response = await readPrivateBackendPage(preferred, source, signal);
  for (const path of [...fallbacks, legacy]) {
    if (response.status !== 400) break;
    response = await readPrivateBackendPage(path, source, signal);
  }
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("Social backend read unavailable.");
  // The browser's own reader: a field added on the server must not cost the first render its board.
  const home = parseSocialResponse(shownAnswer(appHomeSchema as unknown as SocialResponseBody<AppHome>), await response.json())?.data;
  return home ? cleanLaunches(home) : null;
}

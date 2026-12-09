import "server-only";
import type { SocialItemResponse } from "@blast/core/modules/social/contracts/item-routes.ts";
import type { SocialProfileCalls } from "@blast/core/modules/social/contracts/profile-page.ts";
import { socialProfilePath, withProfileBio, type SocialProfile } from "@blast/core/modules/social/contracts/profiles.ts";
import { APP_HOME_LAUNCHES_WINDOW, appHomeReadPaths, appHomeSchema, type AppHome } from "@blast/core/modules/social/contracts/app-home.ts";
import { socialHomePath, withHomeDiscoverDetails, type HomeCoinsPage, type HomeQuery, type HomeWindow } from "@blast/core/modules/social/contracts/home.ts";
import { homeCoinsPageReadSchema } from "@blast/core/web/contracts/home-read-schemas.ts";
import { socialFeedPageSchema, type SocialFeedPage } from "@blast/core/web/contracts/feed.ts";
import { HOME_FEED_ENDPOINT } from "#web/components/social/feed-client.ts";
import { webConfig } from "#web/lib/server-config.ts";
import { withoutTestPosts } from "#web/lib/test-launches.ts";
import { readsLegacyDevBoard } from "./dev-launch-filters.ts";
import { readPrivateBackendPage } from "./private-page-read.ts";

/** Only HTTP adaptation lives here; Bun owns visibility, clocks, account materialization and SQL. */
async function socialRead<Result>(path: string, signal?: AbortSignal): Promise<Result | null> {
  const response = await readPrivateBackendPage(path, undefined, signal);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("Social backend read unavailable.");
  return await response.json() as Result;
}

export function readPostFromBackend(entryId: string): Promise<SocialItemResponse | null> {
  return socialRead(`/api/social/items/${encodeURIComponent(entryId)}`);
}

export function readProfileFromBackend(callsign: string): Promise<SocialProfile | null> {
  return socialRead(withProfileBio(socialProfilePath(callsign)));
}

export function readProfileCallsFromBackend(callsign: string): Promise<SocialProfileCalls | null> {
  return socialRead(`/api/social/profiles/${encodeURIComponent(callsign)}/calls`);
}

/** The app Home's columns, checked against the contract; null when the backend has none or answers otherwise. */
export async function readAppHomeFromBackend(window: HomeWindow, signal?: AbortSignal): Promise<AppHome | null> {
  const { preferred, fallbacks, legacy } = appHomeReadPaths(window);
  const config = webConfig();
  const canonicalDevBoard = window === APP_HOME_LAUNCHES_WINDOW && config.legacyDevHomeBoard;
  const primary = canonicalDevBoard && readsLegacyDevBoard(config) ? legacy : preferred;
  // On canonical Dev, the relay owns the publisher's single shared-API fallback.
  const retries = canonicalDevBoard ? [] : [...fallbacks, legacy];
  let response = await readPrivateBackendPage(primary, undefined, signal);
  for (const path of retries) {
    if (response.status !== 400) break;
    response = await readPrivateBackendPage(path, undefined, signal);
  }
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("Social backend read unavailable.");
  const parsed = appHomeSchema.safeParse(await response.json());
  return parsed.success ? parsed.data as AppHome : null;
}

/**
 * One Trending page as the backend answers the browser's `discoverQuery`, checked against the same
 * contract; test coins are still in, because each tree's first page drops them from its own rows
 * (`homeSeedState`). Null when the backend answers otherwise.
 */
export async function readTrendingFromBackend(query: HomeQuery, signal?: AbortSignal): Promise<HomeCoinsPage | null> {
  const parsed = homeCoinsPageReadSchema.safeParse(await socialRead<unknown>(withHomeDiscoverDetails(socialHomePath(query)), signal));
  return parsed.success ? parsed.data as HomeCoinsPage : null;
}

/** The first page of Home's Posts (the main feed), filtered as the browser's `fetchFeedPage` filters it. */
export async function readHomePostsFromBackend(signal?: AbortSignal): Promise<SocialFeedPage | null> {
  const parsed = socialFeedPageSchema.safeParse(await socialRead<unknown>(HOME_FEED_ENDPOINT, signal));
  return parsed.success ? withoutTestPosts(parsed.data) : null;
}

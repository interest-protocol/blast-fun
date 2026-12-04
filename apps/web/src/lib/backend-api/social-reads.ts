import "server-only";
import type { SocialItemResponse } from "@blast/core/modules/social/contracts/item-routes.ts";
import type { SocialProfileCalls } from "@blast/core/modules/social/contracts/profile-page.ts";
import { socialProfilePath, withProfileBio, type SocialProfile } from "@blast/core/modules/social/contracts/profiles.ts";
import { appHomePath, appHomeSchema, type AppHome } from "@blast/core/modules/social/contracts/app-home.ts";
import { socialHomePath, withHomeDiscoverDetails, type HomeCoinsPage, type HomeQuery, type HomeWindow } from "@blast/core/modules/social/contracts/home.ts";
import { homeCoinsPageReadSchema } from "@blast/core/web/contracts/home-read-schemas.ts";
import { socialFeedPageSchema, type SocialFeedPage } from "@blast/core/web/contracts/feed.ts";
import { HOME_FEED_ENDPOINT } from "#web/components/social/feed-client.ts";
import { withoutTestCoins, withoutTestPosts } from "#web/lib/test-launches.ts";
import { readPrivateBackendPage } from "./private-page-read.ts";

/** Only HTTP adaptation lives here; Bun owns visibility, clocks, account materialization and SQL. */
async function socialRead<Result>(path: string): Promise<Result | null> {
  const response = await readPrivateBackendPage(path);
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
export async function readAppHomeFromBackend(window: HomeWindow): Promise<AppHome | null> {
  const parsed = appHomeSchema.safeParse(await socialRead<unknown>(appHomePath(window)));
  return parsed.success ? parsed.data as AppHome : null;
}

/** One Trending page, read and filtered as the browser's `discoverQuery` reads it; null when the backend answers otherwise. */
export async function readTrendingFromBackend(query: HomeQuery): Promise<HomeCoinsPage | null> {
  const parsed = homeCoinsPageReadSchema.safeParse(await socialRead<unknown>(withHomeDiscoverDetails(socialHomePath(query))));
  return parsed.success ? withoutTestCoins(parsed.data as HomeCoinsPage) : null;
}

/** The first page of Home's Posts (the main feed), filtered as the browser's `fetchFeedPage` filters it. */
export async function readHomePostsFromBackend(): Promise<SocialFeedPage | null> {
  const parsed = socialFeedPageSchema.safeParse(await socialRead<unknown>(HOME_FEED_ENDPOINT));
  return parsed.success ? withoutTestPosts(parsed.data) : null;
}

import "server-only";
import type { SocialFeedPage } from "@blast/core/modules/social/contracts/feed.ts";
import type { SocialItemResponse } from "@blast/core/modules/social/contracts/item-routes.ts";
import type { SocialProfileCalls } from "@blast/core/modules/social/contracts/profile-page.ts";
import { socialProfilePath, withProfileBio, type SocialProfile } from "@blast/core/modules/social/contracts/profiles.ts";
import { socialHomePath, socialHomeTradersPath, withHomeDiscoverDetails, type HomeQuery, type HomeV1Window, type HomeCoinsPage, type HomeTradersPage } from "@blast/core/modules/social/contracts/home.ts";
import { appHomePath, appHomeSchema, type AppHome } from "@blast/core/modules/social/contracts/app-home.ts";
import type { HomeWindow } from "@blast/core/modules/social/contracts/home.ts";
import { readPrivateBackendPage } from "./private-page-read.ts";
import { withoutTestCoins, withoutTestPosts } from "#web/lib/test-launches.ts";

/** Only HTTP adaptation lives here; Bun owns visibility, clocks, account materialization and SQL. */
async function socialRead<Result>(path: string): Promise<Result | null> {
  const response = await readPrivateBackendPage(path);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("Social backend read unavailable.");
  return await response.json() as Result;
}

export async function readFeedPageFromBackend(): Promise<SocialFeedPage> {
  const page = await socialRead<SocialFeedPage>("/api/social/feed");
  if (!page) throw new Error("Social feed unavailable.");
  return withoutTestPosts(page);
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

export function readHomeFromBackend(query: Partial<HomeQuery> = {}): Promise<HomeCoinsPage | null> {
  return socialRead<HomeCoinsPage>(withHomeDiscoverDetails(socialHomePath(query))).then((page) => page && withoutTestCoins(page));
}

/** The app Home's columns, checked against the contract; null when the backend has none or answers otherwise. */
export async function readAppHomeFromBackend(window: HomeWindow): Promise<AppHome | null> {
  const parsed = appHomeSchema.safeParse(await socialRead<unknown>(appHomePath(window)));
  return parsed.success ? parsed.data as AppHome : null;
}

export function readHomeTradersFromBackend(window: HomeV1Window): Promise<HomeTradersPage | null> {
  return socialRead(socialHomeTradersPath(window));
}

import "server-only";
import type { SocialFeedPage } from "@blast/core/modules/social/contracts/feed.ts";
import type { SocialItemResponse } from "@blast/core/modules/social/contracts/item-routes.ts";
import type { SocialProfileCalls } from "@blast/core/modules/social/contracts/profile-page.ts";
import { socialProfilePath, withProfileBio, type SocialProfile } from "@blast/core/modules/social/contracts/profiles.ts";
import { socialHomePath, socialHomeTradersPath, withHomeDiscoverDetails, type HomeQuery, type HomeV1Window, type HomeCoinsPage, type HomeTradersPage } from "@blast/core/modules/social/contracts/home.ts";
import { backendSharedPageServerRead } from "@blast/server/private/relay.ts";
import { SITE_ORIGIN } from "#web/lib/site.ts";
import { readPrivateBackendPage, type BackendPageReadDependencies } from "./private-page-read.ts";
import { withoutTestCoins, withoutTestPosts } from "#web/lib/test-launches.ts";

/** Only HTTP adaptation lives here; Bun owns visibility, clocks, account materialization and SQL. */
async function socialRead<Result>(path: string, dependencies?: BackendPageReadDependencies): Promise<Result | null> {
  const response = await readPrivateBackendPage(path, dependencies);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("Social backend read unavailable.");
  return await response.json() as Result;
}

/** Reads for a shared page copy's render: no visitor, so no request headers (apps/web/src/lib/web-security/page-cache.ts). */
export const SHARED_PAGE_READ: BackendPageReadDependencies = {
  origin: SITE_ORIGIN,
  headers: async () => new Headers(),
  relay: backendSharedPageServerRead,
};

export async function readFeedPageFromBackend(dependencies?: BackendPageReadDependencies): Promise<SocialFeedPage> {
  const page = await socialRead<SocialFeedPage>("/api/social/feed", dependencies);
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

export function readHomeFromBackend(query: Partial<HomeQuery> = {}, dependencies?: BackendPageReadDependencies): Promise<HomeCoinsPage | null> {
  return socialRead<HomeCoinsPage>(withHomeDiscoverDetails(socialHomePath(query)), dependencies).then((page) => page && withoutTestCoins(page));
}

export function readHomeTradersFromBackend(window: HomeV1Window, dependencies?: BackendPageReadDependencies): Promise<HomeTradersPage | null> {
  return socialRead(socialHomeTradersPath(window), dependencies);
}

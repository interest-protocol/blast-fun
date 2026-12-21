import "server-only";
import { RECENT_BUYS_PATH, readRecentBuys } from "#web/components/social/app-home/recent-buys.ts";
import type { SocialItemResponse } from "@blast/core/modules/social/contracts/item-routes.ts";
import type { SocialProfileCalls } from "@blast/core/modules/social/contracts/profile-page.ts";
import { socialProfilePath, withProfileDetails, type SocialProfile } from "@blast/core/modules/social/contracts/profiles.ts";
import { socialHomePath, withHomeDiscoverDetails, type HomeCoinsPage, type HomeQuery } from "@blast/core/modules/social/contracts/home.ts";
import { homeCoinsPageReadSchema } from "@blast/core/web/contracts/home-read-schemas.ts";
import { socialFeedPageSchema, type SocialFeedPage } from "@blast/core/web/contracts/feed.ts";
import { HOME_FEED_ENDPOINT } from "#web/components/social/feed-client.ts";
import { withoutTestPosts } from "#web/lib/test-launches.ts";
import { socialWalletPagePath, socialWalletPageSchema } from "@blast/core/web/contracts/wallet-page.ts";
import { parseWalletSnapshot } from "#web/components/social/profile/wallet-snapshot.ts";
import type { WalletPageAnswer } from "#web/components/social/profile/wallet-page-client.ts";
import { readPrivateBackendPage } from "./private-page-read.ts";

/** Only HTTP adaptation lives here; Bun owns visibility, clocks, account materialization and SQL. */
async function socialRead<Result>(path: string, signal?: AbortSignal): Promise<Result | null> {
  const response = await readPrivateBackendPage(path, undefined, signal);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("Social backend read unavailable.");
  return await response.json() as Result;
}

export async function readRecentBuysFromBackend(signal: AbortSignal) {
  return readRecentBuys(await socialRead<unknown>(RECENT_BUYS_PATH, signal));
}

export function readPostFromBackend(entryId: string): Promise<SocialItemResponse | null> {
  return socialRead(`/api/social/items/${encodeURIComponent(entryId)}`);
}

export function readProfileFromBackend(callsign: string): Promise<SocialProfile | null> {
  return socialRead(withProfileDetails(socialProfilePath(callsign)));
}

/** A wallet's profile answer, checked against the contract; null when the backend answers otherwise. */
export async function readWalletPageFromBackend(address: string, signal?: AbortSignal): Promise<WalletPageAnswer | null> {
  const parsed = socialWalletPageSchema.safeParse(await socialRead<unknown>(socialWalletPagePath(address) + "?research=page", signal));
  return parsed.success && parsed.data.address === address ? parsed.data : null;
}

export async function readWalletSnapshotFromBackend(address: string, signal: AbortSignal) {
  const raw = await socialRead<unknown>(socialWalletPagePath(address) + "?research=snapshot", signal);
  const snapshot = parseWalletSnapshot(raw, address, Date.now());
  if (!snapshot) return;
  // Flight transports one JSON string instead of thousands of nested references.
  return { month: snapshot.month, readAt: snapshot.readAt, receipts: JSON.stringify(snapshot.receipts) };
}

export function readProfileCallsFromBackend(callsign: string): Promise<SocialProfileCalls | null> {
  return socialRead(`/api/social/profiles/${encodeURIComponent(callsign)}/calls`);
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

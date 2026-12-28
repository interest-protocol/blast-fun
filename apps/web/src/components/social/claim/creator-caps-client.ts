import {
  CREATOR_CAPS_PATH,
  creatorCapsClaimSchema,
  creatorCapsEligibilitySchema,
  creatorInboxSchema,
  creatorPeekSchema,
  type CreatorPeek,
  type CreatorInbox,
  creatorCommitmentSchema,
  CREATOR_COMMITMENT_PATH,
  type CreatorCapsClaim,
  type CreatorCapsEligibility,
  type CreatorCommitment,
} from "@blast/core/web/contracts/creator-claims.ts";

import { callSocialApi, type ApiResult, type SocialApiOptions } from "#web/components/social/social-api.ts";

/**
 * Creator authority routes, through the shared session helper (`callSocialApi`):
 *
 * - `GET /api/social/me/creator-commitment`: the signed-in account's commitment, the recipient a
 *   launch names to make this account its creator (minted on the first read, never changed);
 * - `GET /api/social/me/creator-caps?launch_id=…`: whether the current viewer can claim;
 * - `POST /api/social/me/creator-caps {launch_id}`: the claim of a launch's creator caps, built
 *   by the server for the caller's Blast wallet after it checked the recipient on chain, with an
 *   account claim's expiring attestation inside, and sponsored for a Privy embedded wallet.
 *
 * Each answer is checked before anything reads it, so nothing is signed that is not this shape.
 */

export function isCreatorCommitment(value: unknown): value is CreatorCommitment {
  return creatorCommitmentSchema.safeParse(value).success;
}

export function isCreatorCapsClaim(value: unknown): value is CreatorCapsClaim {
  return creatorCapsClaimSchema.safeParse(value).success;
}

export function fetchCreatorCommitment(options: SocialApiOptions): Promise<ApiResult<CreatorCommitment>> {
  return callSocialApi(options, CREATOR_COMMITMENT_PATH, { method: "GET" }, creatorCommitmentSchema);
}

export function fetchCreatorCapsEligibility(options: SocialApiOptions, launchId: string): Promise<ApiResult<CreatorCapsEligibility>> {
  const search = new URLSearchParams({ launch_id: launchId });
  return callSocialApi(options, `${CREATOR_CAPS_PATH}?${search}`, { method: "GET" }, creatorCapsEligibilitySchema);
}

/** The rights, and in the same transaction the fees that wait: the receipt says both. */
export function requestCreatorCaps(options: SocialApiOptions, launchId: string): Promise<ApiResult<CreatorCapsClaim>> {
  return callSocialApi(options, `${CREATOR_CAPS_PATH}?fees=1`, { method: "POST", body: { launch_id: launchId } }, creatorCapsClaimSchema);
}

export function fetchCreatorInbox(options: SocialApiOptions, before: string | null): Promise<ApiResult<CreatorInbox>> {
  const search = new URLSearchParams({ inbox: "1" });
  if (before) search.set("before", before);
  return callSocialApi(options, `${CREATOR_CAPS_PATH}?${search}`, { method: "GET" }, creatorInboxSchema);
}

export function peekCreatorCommitment(options: SocialApiOptions): Promise<ApiResult<CreatorPeek>> {
  return callSocialApi(options, CREATOR_COMMITMENT_PATH + "?peek=1", { method: "GET" }, creatorPeekSchema);
}

import { socialMePresalesSchema } from "@blast/core/web/contracts/me-presales.ts";
import {
  SOCIAL_ME_PRESALES_PATH,
  SOCIAL_PROFILE_EDIT_PATH,
  SOCIAL_PROFILE_COVER_PATH,
  SOCIAL_PROFILE_PICTURE_PATH,
  socialProfileCallsSchema,
  socialProfileEditSchema,
  socialProfileMutualsSchema,
  socialProfileCallsPath,
  socialProfileMutualsPath,
  type SocialMePresales,
  type SocialProfileCalls,
  type SocialProfileEdit,
  type SocialProfileEditRequest,
  type SocialProfileMutuals,
} from "@blast/core/web/contracts/profile-page.ts";
import { PORTFOLIO_BASIS_EXACT_PARAM, PORTFOLIO_RECEIVED_PARAM, socialPortfolioSchema, socialPublicPortfolioPath, type SocialPortfolio } from "@blast/core/web/contracts/portfolio.ts";
import { socialProfilePath, socialProfileSchema, type SocialProfile, withProfileDetails } from "@blast/core/web/contracts/profiles.ts";

import { callSocialApi, shownAnswer, type ApiResult, type SocialApiOptions, type SocialResponseBody } from "#web/components/social/social-api.ts";

/**
 * The profile page's reads and the edit sheet's writes. Public reads (calls,
 * someone's public portfolio) go without an access token; viewer reads and writes
 * go through the shared social API helper with the viewer's credentials.
 * Every answer is checked before it is shown: anything malformed is an error,
 * never half-rendered.
 */

export function isProfileCalls(value: unknown): value is SocialProfileCalls {
  return socialProfileCallsSchema.safeParse(value).success;
}

export type PublicReadResult<Body> = Readonly<{ status: "ok"; body: Body }> | Readonly<{ status: "refused"; code: string; httpStatus?: number; retryAfterSeconds?: number | null; requestId?: string }> | Readonly<{ status: "error"; code?: string; httpStatus?: number; requestId?: string }>;

async function publicRead<Body>(path: string, accept: SocialResponseBody<Body>, signal?: AbortSignal): Promise<PublicReadResult<Body>> {
  return callSocialApi({ getAccessToken: async () => null, signal }, path, { method: "GET" }, shownAnswer(accept));
}

/** Refresh public visibility on entry, including after a privacy settings change. */
export function fetchPreviewProfile(callsign: string, signal: AbortSignal): Promise<PublicReadResult<SocialProfile>> {
  return publicRead(withProfileDetails(socialProfilePath(callsign)), socialProfileSchema, signal);
}

/** `GET /api/social/profiles/{callsign}/calls` (public). */
export function fetchProfileCalls(callsign: string, signal?: AbortSignal): Promise<PublicReadResult<SocialProfileCalls>> {
  return publicRead(socialProfileCallsPath(callsign), socialProfileCallsSchema, signal);
}

/** `GET /api/social/profiles/{callsign}/portfolio` (public, only while its owner opened it). */
export function fetchPublicPortfolio(callsign: string, signal?: AbortSignal): Promise<PublicReadResult<SocialPortfolio>> {
  return publicRead(`${socialPublicPortfolioPath(callsign)}?${PORTFOLIO_BASIS_EXACT_PARAM}=1&${PORTFOLIO_RECEIVED_PARAM}=1`, socialPortfolioSchema, signal);
}

/** `GET /api/social/profiles/{callsign}/mutuals` (viewer). */
export function fetchMutuals(options: SocialApiOptions, callsign: string): Promise<ApiResult<SocialProfileMutuals>> {
  return callSocialApi(options, socialProfileMutualsPath(callsign), { method: "GET" }, shownAnswer(socialProfileMutualsSchema));
}

/** `GET /api/social/me/presales` (viewer). */
export function fetchMePresales(options: SocialApiOptions, positionsOnly = false, wallet?: string): Promise<ApiResult<SocialMePresales>> {
  if (wallet) {
    const path = SOCIAL_ME_PRESALES_PATH + "?" + new URLSearchParams({ view: "positions", wallet });
    return callSocialApi(options, path, { method: "GET" }, socialMePresalesSchema.refine(body => body.wallet === wallet));
  }
  return callSocialApi(options, positionsOnly ? `${SOCIAL_ME_PRESALES_PATH}?view=positions` : SOCIAL_ME_PRESALES_PATH, { method: "GET" }, socialMePresalesSchema);
}

/** `GET /api/social/me/profile`: what the edit sheet shows. */
export function fetchProfileEdit(options: SocialApiOptions): Promise<ApiResult<SocialProfileEdit>> {
  return callSocialApi(options, withProfileDetails(SOCIAL_PROFILE_EDIT_PATH), { method: "GET" }, socialProfileEditSchema);
}

function editPath(path: string, owner?: string) {
  return withProfileDetails(path) + (owner ? "&owner=" + encodeURIComponent(owner) : "");
}

/** `PUT /api/social/me/profile`. */
export function saveProfileEdit(options: SocialApiOptions, change: SocialProfileEditRequest, owner?: string): Promise<ApiResult<SocialProfileEdit>> {
  return callSocialApi(options, editPath(SOCIAL_PROFILE_EDIT_PATH, owner), { method: "PUT", body: change }, socialProfileEditSchema);
}

/** `PUT /api/social/me/profile/picture` with the prepared image. */
export function uploadProfilePicture(options: SocialApiOptions, image: Blob, owner?: string): Promise<ApiResult<SocialProfileEdit>> {
  return callSocialApi(options, editPath(SOCIAL_PROFILE_PICTURE_PATH, owner), { method: "PUT", raw: image }, socialProfileEditSchema);
}

export function uploadProfileCover(options: SocialApiOptions, image: Blob, owner: string): Promise<ApiResult<SocialProfileEdit>> {
  return callSocialApi(options, editPath(SOCIAL_PROFILE_COVER_PATH, owner), { method: "PUT", raw: image }, socialProfileEditSchema);
}

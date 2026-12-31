import {
  SOCIAL_COIN_THESIS_CREATE_PATH,
  SOCIAL_COIN_THESIS_ELIGIBILITY_PATH,
  THESIS_HOLDINGS_MAX,
  coinThesisEligibilitySchema,
  socialCoinThesisEligibilityPath,
  socialThesesFollowingPath,
  socialThesisFeedPath,
  socialThesisHoldingsPath,
  socialThesisPath,
  socialThesisReportsPath,
  thesisFeedSchema,
  thesisHoldingsSchema,
  thesisPostedSchema,
  thesisReportedSchema,
  thesisTurnSchema,
  type CoinThesisEligibility,
  type ThesisFeed,
  type ThesisFeedOrder,
  type ThesisHoldings,
  type ThesisPosted,
  type ThesisTurn,
} from "@blast/core/web/contracts/coin-theses.ts";
import { z } from "@blast/core/lib/zod.ts";
import { publicJson, publicReadSignal } from "#web/components/social/public-json.ts";
import { callSocialApi, type ApiResult, type SocialApiOptions } from "#web/components/social/social-api.ts";
import type { AccessTokenSource } from "#web/components/social/social-fetch.ts";
import { refusesRoute } from "#web/lib/unknown-route.ts";
import { unwrapApiResult } from "#web/lib/query/client.ts";

/** A page of theses over every coin, or over one. */
export function fetchThesisFeed(order: ThesisFeedOrder, options: Readonly<{ coin?: string; author?: string; before?: string }>, signal: AbortSignal): Promise<ThesisFeed> {
  return publicJson<ThesisFeed>(socialThesisFeedPath(order, options), "The theses", thesisFeedSchema, { signal: publicReadSignal(signal) });
}

/** A page of the theses by the people the signed-in viewer follows, over every coin or on one. */
export async function fetchThesesFollowing(getAccessToken: AccessTokenSource, options: Readonly<{ coin?: string; before?: string }>, signal: AbortSignal): Promise<ThesisFeed> {
  return unwrapApiResult(await callSocialApi<ThesisFeed>({ getAccessToken, signal }, socialThesesFollowingPath(options), { method: "GET" }, thesisFeedSchema));
}

/** What these theses' authors did since and, with `bags`, have in the coin and made on it, as far as they share it with this viewer, signed in or not. Null from a server without the route, which every part of the question has to say: one that answered knows more than the list. */
export async function fetchThesisHoldings(getAccessToken: AccessTokenSource, thesisIds: readonly string[], bags: boolean, signal: AbortSignal): Promise<ThesisHoldings | null> {
  const asked = Array.from({ length: Math.ceil(thesisIds.length / THESIS_HOLDINGS_MAX) }, (_, n) => thesisIds.slice(n * THESIS_HOLDINGS_MAX, (n + 1) * THESIS_HOLDINGS_MAX));
  const results = await Promise.all(asked.map((ids) => callSocialApi<ThesisHoldings>({ getAccessToken, signal }, socialThesisHoldingsPath(ids, bags ? undefined : "positions"), { method: "GET" }, thesisHoldingsSchema)));
  // A session that ended is the one refusal that takes away what was told, so no other part may speak before it.
  const ended = results.find((result) => result.status !== "ok" && result.httpStatus === 401);
  if (ended) unwrapApiResult(ended);
  if (results.every((result) => result.status === "refused" && refusesRoute(result.code))) return null;
  const answers = results.map((result) => unwrapApiResult(result));
  return { positions: Object.assign({}, ...answers.map(({ positions }) => positions)), holdings: Object.assign({}, ...answers.map(({ holdings }) => holdings)) };
}

/** When the signed-in viewer may post their next thesis. */
export async function fetchThesisTurn(getAccessToken: AccessTokenSource, signal: AbortSignal): Promise<ThesisTurn> {
  return unwrapApiResult(await callSocialApi<ThesisTurn>({ getAccessToken, signal }, SOCIAL_COIN_THESIS_ELIGIBILITY_PATH, { method: "GET" }, thesisTurnSchema));
}

/** Whether the signed-in viewer may post a thesis on the coin, and the position it would carry. */
export async function fetchThesisEligibility(getAccessToken: AccessTokenSource, coinType: string, signal: AbortSignal): Promise<CoinThesisEligibility> {
  return unwrapApiResult(await callSocialApi<CoinThesisEligibility>({ getAccessToken, signal }, socialCoinThesisEligibilityPath(coinType), { method: "GET" }, coinThesisEligibilitySchema));
}

/** Posts a thesis; the answer is its card and when the next one may follow. */
export function postThesis(options: SocialApiOptions, coinType: string, text: string): Promise<ApiResult<ThesisPosted>> {
  return callSocialApi(options, SOCIAL_COIN_THESIS_CREATE_PATH, { method: "POST", body: { coin_type: coinType, text, card: true } }, thesisPostedSchema);
}

/** The server knows nothing of theirs on the coin. Right after a buy it may only be a moment behind. */
export const positionUnseen = (result: ApiResult<unknown>) => result.status === "refused" && (result.code === "not_eligible" || result.code === "position_syncing");

/** So it is asked again a few times before that is the answer. */
const ASK_AGAIN_MS = [1_500, 3_000, 6_000] as const;

/** Posts a thesis on a coin bought a moment ago. */
export async function postBoughtThesis(options: SocialApiOptions, coinType: string, text: string): Promise<ApiResult<ThesisPosted>> {
  for (const wait of ASK_AGAIN_MS) {
    const result = await postThesis(options, coinType, text);
    if (!positionUnseen(result)) return result;
    await new Promise((resolve) => { setTimeout(resolve, wait); });
  }
  return postThesis(options, coinType, text);
}

/** Takes the viewer's own words down (204); the result stays on their record. */
export function deleteThesis(options: SocialApiOptions, thesisId: string): Promise<ApiResult<null>> {
  return callSocialApi(options, socialThesisPath(thesisId), { method: "DELETE" }, z.null());
}

/** Reports somebody else's thesis; once per account, and a second report reads the same. */
export function reportThesis(options: SocialApiOptions, thesisId: string): Promise<ApiResult<z.infer<typeof thesisReportedSchema>>> {
  return callSocialApi(options, socialThesisReportsPath(thesisId), { method: "POST", body: {} }, thesisReportedSchema);
}

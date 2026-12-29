import { z } from "@blast/core/lib/zod.ts";
import { periodPnlEstimateSchema, periodPnlSchema, pnlReplaySchema, SOCIAL_PNL_PATH, socialPublicPnlPath, socialPnlSchema, portfolioPnlSchema, walletPnlSchema, type SocialPnl } from "@blast/core/web/contracts/pnl.ts";
import { callSocialApi, parseSocialResponse, shownAnswer, type ApiResult, type SocialApiOptions, type SocialResponseBody } from "#web/components/social/social-api.ts";
import { socialWalletPagePath } from "@blast/core/web/contracts/wallet-page.ts";
import type { ReplayScope } from "#web/components/blast-ui/blocks/profile/card-replay.ts";

/** An answer for one wallet or one card says so by name, and is never taken for a read that did not ask for it. */
export const OTHER_SCOPES = { wallet: z.never().optional(), card: z.never().optional() };
export const unscopedPnlSchema = socialPnlSchema.extend(OTHER_SCOPES);

const livePnlPath = SOCIAL_PNL_PATH + "?markets=live";

export function isSocialPnl(value: unknown): value is SocialPnl {
  return socialPnlSchema.safeParse(value).success;
}

// A server that ignores the scope answers with its ordinary lifetime account record.
// Discard that record without retrying it. Malformed or mismatched scoped answers still fail.
export const PNL_SCOPE_UNAVAILABLE = "pnl_scope_unavailable";

async function scopedPnl<T>(options: SocialApiOptions, path: string, schema: SocialResponseBody<T>): Promise<ApiResult<T>> {
  const result = await callSocialApi<T | null>(options, path, { method: "GET" }, {
    safeParse(value) {
      const match = parseSocialResponse(shownAnswer(schema), value);
      if (match) return { success: true, data: match.data };
      return isSocialPnl(value) ? { success: true, data: null } : { success: false };
    },
  });
  if (result.status !== "ok") return result;
  if (result.body === null) return { status: "refused", code: PNL_SCOPE_UNAVAILABLE, retryAfterSeconds: null };
  return { ...result, body: result.body };
}

export function fetchPortfolioPnl(options: SocialApiOptions) {
  return scopedPnl(options, livePnlPath + "&card=portfolio", portfolioPnlSchema);
}

// An API without the estimate answers without the field; the card then reads the exact total only.
// A malformed estimate drops to the exact figures instead of failing the whole read.
const periodWithEstimateSchema = periodPnlSchema.extend({
  estimate: z.unknown().transform((value) => parseSocialResponse(shownAnswer(periodPnlEstimateSchema), value)?.data).optional(),
});

export function fetchPeriodPnl(options: SocialApiOptions, period: "1w" | "1m") {
  return scopedPnl(options, livePnlPath + "&period=" + period + "&estimate=1", periodWithEstimateSchema.refine(p => p.period === period));
}

function replayQuery(scope: ReplayScope) {
  return new URLSearchParams("range" in scope ? { replay: scope.range } : { replay: "coin", coin: scope.coin, trade: scope.trade });
}

/** What your own PnL card replays: the portfolio over a range, or one position of a coin. */
export function fetchPnlReplay(options: SocialApiOptions, scope: ReplayScope) {
  const query = replayQuery(scope);
  if (scope.wallet) query.set("wallet", scope.wallet);
  return callSocialApi(options, livePnlPath + "&" + query, { method: "GET" }, shownAnswer(pnlReplaySchema));
}

/** The same for a card on somebody's page: every wallet they show, or the one chosen. It never says who asks. */
export function fetchPublicPnlReplay(callsign: string, scope: ReplayScope, signal: AbortSignal) {
  const path = scope.wallet ? socialWalletPagePath(scope.wallet) : socialPublicPnlPath(callsign);
  return callSocialApi({ getAccessToken: async () => null, signal }, path + "?" + replayQuery(scope), { method: "GET" }, shownAnswer(pnlReplaySchema));
}

export function fetchWalletPnl(options: SocialApiOptions, address: string) {
  const path = livePnlPath + "&" + new URLSearchParams({ wallet: address });
  return scopedPnl(options, path, walletPnlSchema.refine((pnl) => pnl.wallet === address));
}

export function fetchPnl(options: SocialApiOptions) {
  return callSocialApi(options, livePnlPath, { method: "GET" }, shownAnswer(unscopedPnlSchema));
}

export function fetchPublicPnl(callsign: string, signal?: AbortSignal) {
  return callSocialApi({ getAccessToken: async () => null, signal }, socialPublicPnlPath(callsign) + "?markets=live", { method: "GET" }, shownAnswer(unscopedPnlSchema));
}

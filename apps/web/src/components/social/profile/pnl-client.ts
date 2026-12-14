import { periodPnlSchema, SOCIAL_PNL_PATH, socialPublicPnlPath, socialPnlSchema, portfolioPnlSchema, walletPnlSchema, type SocialPnl } from "@blast/core/web/contracts/pnl.ts";
import { callSocialApi, type SocialApiOptions } from "#web/components/social/social-api.ts";

export function isSocialPnl(value: unknown): value is SocialPnl {
  return socialPnlSchema.safeParse(value).success;
}

export function fetchPortfolioPnl(options: SocialApiOptions) {
  return callSocialApi(options, SOCIAL_PNL_PATH + "?card=portfolio", { method: "GET" }, portfolioPnlSchema);
}

export function fetchPeriodPnl(options: SocialApiOptions, period: "1w" | "1m") {
  return callSocialApi(options, SOCIAL_PNL_PATH + "?period=" + period, { method: "GET" }, periodPnlSchema.refine(p => p.period === period));
}

export function fetchWalletPnl(options: SocialApiOptions, address: string) {
  const path = SOCIAL_PNL_PATH + "?" + new URLSearchParams({ wallet: address });
  return callSocialApi(options, path, { method: "GET" }, walletPnlSchema.refine((pnl) => pnl.wallet === address));
}

export function fetchPnl(options: SocialApiOptions) {
  return callSocialApi(options, SOCIAL_PNL_PATH, { method: "GET" }, socialPnlSchema);
}

export function fetchPublicPnl(callsign: string, signal?: AbortSignal) {
  return callSocialApi({ getAccessToken: async () => null, signal }, socialPublicPnlPath(callsign), { method: "GET" }, socialPnlSchema);
}

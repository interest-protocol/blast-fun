import { PrivyAdapterError } from "@blast/core/lib/privy-adapter/errors.ts";
import type { SocialAccount } from "@blast/core/modules/social/contracts/me.ts";
import { MemoryRateLimiter } from "@blast/core/modules/web-security/route-limits.ts";
import { createSocialRouteKit } from "@blast/server/modules/social/route-kit/route.ts";

export const APP_ORIGIN = "https://www.blast.fun";
export const APP_DID = "did:privy:person";
export const APP_ACCOUNT_ID = "00000000-0000-4000-8000-000000000001";

/** The real social kit: "Bearer good" is `APP_DID`, any wallet cookie is a live website session. */
export function appKit(options: Readonly<{ account?: boolean; walletAddress: string }>) {
  const account = { account_id: APP_ACCOUNT_ID } as SocialAccount;
  return createSocialRouteKit({
    expectedOrigin: APP_ORIGIN, metricSampleRate: 0, tradingVisible: () => true, limiter: new MemoryRateLimiter(),
    verifyAccessToken: async (token) => {
      if (token !== "good") throw new PrivyAdapterError("INVALID_ACCESS_TOKEN");
      return { appId: "app", userId: APP_DID, issuer: "privy.io", issuedAt: 1, expiration: 2, sessionId: "s" };
    },
    accounts: { resolve: async () => (options.account === false ? null : account), resolveWallet: async () => account },
    walletSessions: { live: async () => ({ address: options.walletAddress }) },
    primary: () => { throw new Error("no database"); },
  });
}

export function appRequest(method: string, path: string, body?: unknown, headers: Record<string, string> = { authorization: "Bearer good" }): Request {
  return new Request(APP_ORIGIN + "/api/social/me/" + path, {
    method, headers: body === undefined ? headers : { ...headers, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

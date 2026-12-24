import {
  socialWalletSchema,
  socialWalletBalanceSchema,
  socialTransferSchema,
  SOCIAL_WALLET_PATH,
  socialTransferPath,
  type SocialTransfer,
  type SocialTransferRequest,
  type SocialWallet,
  type SocialWalletBalance,
} from "@blast/core/web/contracts/coins.ts";

import { callSocialApi, type ApiResult, type SocialApiOptions } from "#web/components/social/social-api.ts";

/**
 * The coins sheet's calls, all through the shared session helper
 * (`callSocialApi`: the Privy token, or the wallet session cookie):
 *
 * - `GET /api/social/me/wallet` (the Blast wallet and its coins);
 * - `PUT /api/social/me/transfers/{request_id}` (record, then settle, a withdrawal).
 *
 * The sponsor's `withdraw` intent goes through the shared pipeline
 * (`sponsored-transaction.ts`).
 */

/**
 * `fresh` skips the server's few-second balance cache: the read follows the owner's own trade or a wallet hint.
 * `marks` asks which coins wear a check: pages from before the answer carried it refuse one they did not ask for.
 * Only this list read takes it; beside `identity` or `balance_coin` the route answers 400.
 */
export function fetchWallet(options: SocialApiOptions, listing?: Readonly<{ page: number; q?: string; hide_small?: boolean; hide_test_markets?: boolean; mode?: string; key?: string; keys?: string }>, fresh = false): Promise<ApiResult<SocialWallet>> {
  const params = new URLSearchParams([["marks", "1"], ...Object.entries(listing ?? {}).map(([key, value]) => [key, String(value)])]);
  if (fresh) params.set("fresh", "1");
  return callSocialApi(options, `${SOCIAL_WALLET_PATH}?${params}`, { method: "GET" }, socialWalletSchema);
}

export function fetchWalletIdentity(options: SocialApiOptions): Promise<ApiResult<SocialWallet>> {
  return callSocialApi(options, `${SOCIAL_WALLET_PATH}?identity=1`, { method: "GET" }, socialWalletSchema);
}

export function fetchWalletBalance(options: SocialApiOptions, coinType: string): Promise<ApiResult<SocialWalletBalance>> {
  const params = new URLSearchParams({ balance_coin: coinType });
  return callSocialApi(options, `${SOCIAL_WALLET_PATH}?${params}`, { method: "GET" }, socialWalletBalanceSchema);
}

export function putTransfer(options: SocialApiOptions, requestId: string, body: SocialTransferRequest): Promise<ApiResult<SocialTransfer>> {
  return callSocialApi(options, socialTransferPath(requestId), { method: "PUT", body }, socialTransferSchema);
}

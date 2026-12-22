import {
  COIN_NAMES_PATH,
  coinNameOrderResponse,
  coinNameRead,
  coinNameSettleResponse,
  type CoinNameRefusal,
} from "@blast/core/modules/social/contracts/coin-names.ts";

import { coinNameIssueText } from "#web/components/blast-ui/blocks/coin/coin-name-text.ts";

import { callSocialApi, type SocialApiOptions } from "../social-api.ts";

export { coinNameIssueText };

/** The public read for a coin key or a name: its live name and today's offer. Shared at the edge, so no token. */
export function readCoinName(key: string, signal?: AbortSignal) {
  return callSocialApi(
    { getAccessToken: async () => null, signal },
    `/api/launchpad/coin-names/${encodeURIComponent(key)}`,
    { method: "GET" },
    coinNameRead,
  );
}

export function orderCoinName(api: SocialApiOptions, coinKey: string, name: string) {
  return callSocialApi(api, COIN_NAMES_PATH, { method: "POST", body: { coin_key: coinKey, name } }, coinNameOrderResponse);
}

export function settleCoinName(api: SocialApiOptions, orderId: string) {
  return callSocialApi(api, `${COIN_NAMES_PATH}/${encodeURIComponent(orderId)}/settle`, { method: "POST" }, coinNameSettleResponse);
}

/** A refusal from the buying route, in the buyer's words. */
export function coinNameRefusalText(reason: CoinNameRefusal, ticker: string): string {
  switch (reason) {
    case "name_taken": return "This name is taken.";
    case "too_many_holds": return "Too many unfinished tries. Wait 10 minutes.";
    case "unknown_coin": return "This coin can’t have a name yet.";
    case "closed": return "Names aren’t on sale right now.";
    case "cannot_pay": return "Not enough USDC in your Blast wallet.";
    case "coin_busy": return "Too many unpaid tries on this coin. Try again in an hour.";
    case "payment_pending": return "Your last payment is still confirming. Try again in a minute; you won’t pay twice.";
    case "paid_name_taken": return "You paid, but someone took the name first. We’ll refund you.";
    default: return coinNameIssueText(reason, ticker);
  }
}

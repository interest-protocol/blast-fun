import {
  COIN_NAMES_PATH,
  coinNameOrderResponse,
  coinNameRead,
  coinNameSettleResponse,
  type CoinNameRefusal,
} from "@blast/core/modules/social/contracts/coin-names.ts";

import { coinNameProblem, NAME_TAKEN, type CoinNameProblem } from "#web/components/blast-ui/blocks/coin/coin-name-text.ts";

import type { Refusal } from "../purchase-failure.ts";
import { callSocialApi, type SocialApiOptions } from "../social-api.ts";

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

const toRename = ({ reason, todo }: CoinNameProblem): Refusal => ({ text: todo, next: { reason, about: "name" } });

/** Why no name can be bought, on the button. */
export const NAMES_CLOSED = "Names aren’t on sale";

/** A refusal from the buying route, in the buyer's words. */
export function coinNameRefusal(reason: CoinNameRefusal, name: string, ticker: string): Refusal {
  switch (reason) {
    case "name_taken": return toRename(NAME_TAKEN);
    case "too_many_holds": return { text: "Too many unfinished tries. Wait 10 minutes.", next: "retry" };
    case "unknown_coin": return { text: "This coin can’t have a name yet.", next: "retry" };
    case "closed": return { text: "Check back later.", next: { reason: NAMES_CLOSED, about: "sale" } };
    case "cannot_pay": return { text: "Add USDC to your Blast wallet.", next: { reason: "Not enough USDC", about: "balance" } };
    case "coin_busy": return { text: "Too many unpaid tries on this coin. Wait an hour.", next: "retry" };
    case "payment_pending": return { text: "Your last payment is still confirming. Wait a minute. You won’t pay twice.", next: "retry" };
    case "paid_name_taken": return { text: "You paid, but someone took the name first. We’ll refund you.", next: { reason: NAME_TAKEN.reason, about: "name" } };
    default: return toRename(coinNameProblem(reason, name, ticker));
  }
}

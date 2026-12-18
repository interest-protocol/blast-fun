import { bcs } from "@mysten/sui/bcs";
import { TransactionDataBuilder } from "@mysten/sui/transactions";
import { fromBase64 } from "@mysten/sui/utils";

import {
  COIN_NAMES_PATH,
  coinNameOrderResponse,
  coinNameRead,
  coinNameSettleResponse,
  type CoinNameRefusal,
} from "@blast/core/modules/social/contracts/coin-names.ts";
import type { SponsoredTransaction } from "@blast/core/modules/presale/contracts/transaction-responses.ts";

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

/**
 * The server's payment bytes, checked before anything is signed: a programmable
 * transaction from this buyer, with gas the sponsor pays. The server built the
 * USDC transfer itself; this only refuses bytes that are not a sponsored
 * payment from this wallet.
 */
export function coinNameBytes(sponsorship: SponsoredTransaction, sender: string) {
  try {
    const bytes = fromBase64(sponsorship.transaction_bytes);
    const { V1: data } = bcs.TransactionData.parse(bytes);
    if (!data || data.sender !== sender || !data.kind.ProgrammableTransaction || data.gasData.owner === sender) return null;
    return { bytes, digest: TransactionDataBuilder.getDigestFromBytes(bytes) };
  } catch {
    return null;
  }
}

/** A refusal from the buying route, in the buyer's words. */
export function coinNameRefusalText(reason: CoinNameRefusal, ticker: string): string {
  switch (reason) {
    case "name_taken": return "Someone else has this name.";
    case "coin_named": return "This coin already has a name.";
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

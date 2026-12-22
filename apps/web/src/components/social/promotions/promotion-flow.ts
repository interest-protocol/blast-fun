import { z } from "zod";

import {
  PROMOTIONS_PATH,
  PROMOTION_READ_PATH,
  PROMOTION_SETTLE_PATH,
  promotionOrderResponse,
  promotionRead,
  promotionRecord,
  promotionsList,
  type PromotionOffer,
  type PromotionRecord,
  type PromotionRefusal,
} from "@blast/core/modules/social/contracts/promotions.ts";
import { atomsText } from "@blast/core/web/format.ts";
import { diagnosticMessage } from "#web/lib/errors.ts";

import { payServerOrder } from "../server-payment.ts";
import { callSocialApi, type SocialApiOptions } from "../social-api.ts";
import { pollSettlement, type SponsoredSigner } from "../sponsored-transaction.ts";

/** An earlier payment for this coin answers its own order instead of a new charge. */
const buyResponse = z.union([promotionOrderResponse, promotionRecord]);

/** The public read for a coin: until when it is boosted, and today's offer. Shared at the edge, so no token. */
export function readPromotion(coinKey: string, signal?: AbortSignal) {
  return callSocialApi({ getAccessToken: async () => null, signal }, PROMOTION_READ_PATH.replace(":key", encodeURIComponent(coinKey)), { method: "GET" }, promotionRead);
}

/** The buyer's own promotions, and today's offer: null while nothing is for sale to them. */
export function readMyPromotions(api: SocialApiOptions) {
  return callSocialApi(api, PROMOTIONS_PATH, { method: "GET" }, promotionsList);
}

export function settlePromotion(api: SocialApiOptions, id: string) {
  return callSocialApi(api, PROMOTION_SETTLE_PATH.replace(":promotion_id", encodeURIComponent(id)), { method: "POST" }, promotionRecord);
}

/** "#2 to #5": the places a boost can hold. The first is never sold. */
export const promotionPlaces = ({ spots }: Pick<PromotionOffer, "spots">) => spots === 1 ? "#2" : `#2 to #${spots + 1}`;

/** "25 SUI". */
export const promotionPrice = (offer: Pick<PromotionOffer, "price_mist">) => `${atomsText(offer.price_mist, 9)} SUI`;

/** "17:20" today, "23 Dec, 17:20" on any other day, in the reader's own clock. */
export function promotionTime(ms: number, nowMs: number): string {
  const time = { hour: "numeric", minute: "2-digit" } as const;
  const today = new Date(ms).toDateString() === new Date(nowMs).toDateString();
  return new Date(ms).toLocaleString(undefined, today ? time : { day: "numeric", month: "short", ...time });
}

/** A refusal from the buying route, in the buyer's words. */
export function promotionRefusalText(reason: PromotionRefusal, opens?: string): string {
  switch (reason) {
    case "no_spot": return opens ? `All spots are taken. Next one opens ${opens}.` : "No free spot right now. Try again in a few minutes.";
    case "changed": return "This coin was just boosted. Press Pay again to add your time after it. Nothing was sent.";
    case "already_promoted": return "This coin is boosted for the next day already, or someone is paying now. Try again later.";
    case "unknown_coin": return "This coin can’t be boosted yet.";
    case "coin_not_eligible": return "This coin can’t be boosted. It needs a $1,000 market cap and a clean name.";
    case "closed": return "Boosts aren’t on sale right now.";
    case "cannot_pay": return "Not enough SUI in your Blast wallet.";
  }
}

/**
 * Where a purchase ended: the day bought, or one sentence (with its code) on why
 * not. `unconfirmed`: the order whose payment may still land; until its outcome
 * is known the buyer can only check it, never pay for another. `endsAtMs`: the
 * coin was boosted since the screen read it, until then.
 */
export type PromotionOutcome = Readonly<{ paid: PromotionRecord } | { error: string; unconfirmed?: string; endsAtMs?: number }>;

const failed = (message: string, diagnostic: Parameters<typeof diagnosticMessage>[1]): PromotionOutcome =>
  ({ error: diagnosticMessage(message, diagnostic) });

const unconfirmed = (id: string, code: string): PromotionOutcome => ({ ...failed("Still confirming your payment. You won’t pay twice.", { code }), unconfirmed: id });

/** Asks the server about an order already paid for. Only `paid` is a day. An order whose hold ran out may be tried again: a new one first looks for the old payment. */
export async function confirmPromotion(api: SocialApiOptions, id: string): Promise<PromotionOutcome> {
  const record = await pollSettlement(() => settlePromotion(api, id), ({ state }) => state === "held");
  if (!record) return unconfirmed(id, "promotion_settle_unavailable");
  if (record.state === "paid") return { paid: record };
  if (record.state === "held") return unconfirmed(id, "promotion_pending");
  return failed("No payment arrived. Try again; you won’t pay twice.", { code: "promotion_not_paid" });
}

/**
 * Buys a coin's day on Trending: the server writes the order and builds the SUI
 * payment, the Blast wallet signs exactly those bytes, the sponsor executes them
 * and the server settles from the chain. The browser never reports that it paid.
 */
export async function buyPromotion({ api, address, signer, coinKey, offer, shownEndMs, onStep }: Readonly<{
  api: SocialApiOptions;
  address: string;
  signer: SponsoredSigner;
  coinKey: string;
  /** What the buyer was shown: the order must charge and last exactly this. */
  offer: Pick<PromotionOffer, "price_mist" | "hours">;
  /** When the coin's paid time ends as the buyer was shown it; null for a coin shown without a boost. */
  shownEndMs: number | null;
  onStep: (step: string) => void;
}>): Promise<PromotionOutcome> {
  const order = await callSocialApi(api, PROMOTIONS_PATH, { method: "POST", body: { coin_key: coinKey, ends_at_ms: shownEndMs } }, buyResponse);
  if (order.status !== "ok") return failed("Couldn’t start the payment. Try again.", order);
  const answer = order.body;
  // An earlier payment of this buyer's: the day it bought, or an order that may still be paid.
  if (!("status" in answer)) return answer.state === "paid" ? { paid: answer } : unconfirmed(answer.promotion_id, "promotion_pending");
  if (answer.status === "refused") {
    const opens = answer.free_at_ms === undefined ? undefined : promotionTime(answer.free_at_ms, Date.now());
    return { ...failed(promotionRefusalText(answer.reason, opens), { code: `promotion_${answer.reason}` }), ...(answer.ends_at_ms && { endsAtMs: answer.ends_at_ms }) };
  }
  if (answer.price_mist !== offer.price_mist || answer.hours !== offer.hours) {
    return failed("The price changed. Check it and press Pay again. Nothing was sent.", { code: "promotion_price_changed" });
  }
  const unpaid = await payServerOrder({ api, address, signer, sponsorship: answer.sponsorship, onStep });
  return unpaid === null ? confirmPromotion(api, answer.promotion_id) : { error: unpaid };
}

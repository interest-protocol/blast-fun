import { z } from "@blast/core/lib/zod.ts";

import {
  PROMOTIONS_PATH,
  PROMOTION_READ_PATH,
  PROMOTION_SETTLE_PATH,
  PROMOTION_SPOTS,
  promotionOrderResponse,
  promotionRead,
  promotionRecord,
  promotionsList,
  type PromotionOffer,
  type PromotionRecord,
  type PromotionRefusal,
} from "@blast/core/modules/social/contracts/promotions.ts";
import { atomsText } from "@blast/core/web/format.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import type { CoinPriceValue } from "#web/components/blast-ui/blocks/coin/CoinPrice.tsx";
import { PublicError } from "#web/lib/errors.ts";

import { purchaseFailure, type PurchaseFailure, type Refusal } from "../purchase-failure.ts";
import { loadServerPayment } from "../load-server-payment.ts";
import { pollSettlement } from "../poll-settlement.ts";
import { callSocialApi, type SocialApiOptions } from "../social-api.ts";
import type { SponsoredSigner } from "../sponsored-transaction.ts";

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
export const PROMOTION_PLACES = `#${PROMOTION_SPOTS[0]} to #${PROMOTION_SPOTS.at(-1)}`;

/** What a boost or a name costs: both are paid in SUI. */
export const promotionPrice = (offer: Pick<PromotionOffer, "price_mist">): CoinPriceValue =>
  ({ amount: atomsText(offer.price_mist, 9), unit: { id: SUI_COIN_TYPE, symbol: "SUI", coinType: SUI_COIN_TYPE } });

/** "17:20" today, "23 Dec, 17:20" on any other day, in the reader's own clock. */
export function promotionTime(ms: number, nowMs: number): string {
  const time = { hour: "numeric", minute: "2-digit" } as const;
  const today = new Date(ms).toDateString() === new Date(nowMs).toDateString();
  return new Date(ms).toLocaleString(undefined, today ? time : { day: "numeric", month: "short", ...time });
}

/** Why a boost can't be bought, on the button. */
export const SPOTS_TAKEN = "All spots are taken";
export const BOOSTS_CLOSED = "Boosts aren’t on sale";

/** A refusal from the buying route, in the buyer's words. */
export function promotionRefusal(reason: PromotionRefusal, opens?: string): Refusal {
  switch (reason) {
    case "no_spot": return { text: opens ? `Next spot opens ${opens}.` : "A spot can open in a few minutes.", next: { reason: SPOTS_TAKEN, about: "sale" } };
    case "changed": return { text: "This coin was just boosted. Press Pay again to add your time after it. Nothing was sent.", next: "pay" };
    case "already_promoted": return { text: "This coin’s next day is paid for already, or someone is paying now.", next: "retry" };
    case "unknown_coin": return { text: "This coin can’t be boosted yet.", next: "retry" };
    case "coin_not_eligible": return { text: "A boost needs a $1,000 market cap and a clean name.", next: { reason: "This coin can’t be boosted", about: "sale" } };
    case "closed": return { text: "Check back later.", next: { reason: BOOSTS_CLOSED, about: "sale" } };
    case "cannot_pay": return { text: "Add SUI to your Blast wallet.", next: { reason: "Not enough SUI", about: "balance" } };
  }
}

/**
 * Asks the server what became of a boost that was paid for. A held order's
 * payment may still land, so it is asked a few times; it throws while the
 * server gives no answer.
 */
export async function settledPromotion(api: SocialApiOptions, id: string): Promise<PromotionRecord> {
  const record = await pollSettlement(() => settlePromotion(api, id), ({ state }) => state === "held");
  if (!record) throw new PublicError("Couldn’t check the payment.", { code: "promotion_settle_unavailable" });
  return record;
}

/** `sent`: the order whose payment may be on Sui, for the server to settle. `endsAtMs`: the coin was boosted since the screen read it, until then. */
export type PromotionOutcome = Readonly<{ sent: string } | (PurchaseFailure & { endsAtMs?: number })>;

/**
 * Buys a coin's day on Home: the server writes the order and builds the SUI
 * payment, the Blast wallet signs exactly those bytes and the sponsor executes
 * them. `settledPromotion` then asks what the chain says: the browser never
 * reports that it paid.
 */
export async function buyPromotion({ api, address, signer, coinKey, offer, shownEndMs, onStep, onSend }: Readonly<{
  api: SocialApiOptions;
  address: string;
  signer: SponsoredSigner;
  coinKey: string;
  /** What the buyer was shown: the order must charge and last exactly this. */
  offer: Pick<PromotionOffer, "price_mist" | "hours">;
  /** When the coin's paid time ends as the buyer was shown it; null for a coin shown without a boost. */
  shownEndMs: number | null;
  onStep: (step: string) => void;
  /** Runs right before the payment goes out, with its order. */
  onSend: (order: Pick<PromotionRecord, "promotion_id" | "price_mist" | "hours">) => void;
}>): Promise<PromotionOutcome> {
  // Before the order: one written for a payment this page cannot make would hold the coin for nothing.
  const payment = await loadServerPayment().catch(() => null);
  if (!payment) return purchaseFailure("Couldn’t start the payment.", { code: "promotion_code_unavailable" });
  const order = await callSocialApi(api, PROMOTIONS_PATH, { method: "POST", body: { coin_key: coinKey, ends_at_ms: shownEndMs } }, buyResponse);
  if (order.status !== "ok") return purchaseFailure("Couldn’t start the payment.", order);
  const answer = order.body;
  // An earlier payment of this buyer's answers instead of a new charge.
  if (!("status" in answer)) {
    onSend(answer);
    return { sent: answer.promotion_id };
  }
  if (answer.status === "refused") {
    const opens = answer.free_at_ms === undefined ? undefined : promotionTime(answer.free_at_ms, Date.now());
    const { text, next } = promotionRefusal(answer.reason, opens);
    return { ...purchaseFailure(text, { code: `promotion_${answer.reason}` }, next), ...(answer.ends_at_ms && { endsAtMs: answer.ends_at_ms }) };
  }
  if (answer.price_mist !== offer.price_mist || answer.hours !== offer.hours) {
    return purchaseFailure("The price changed. Check it and press Pay again. Nothing was sent.", { code: "promotion_price_changed" }, "pay");
  }
  const unpaid = await payment.payServerOrder({ api, address, signer, sponsorship: answer.sponsorship, onStep, onSend: () => onSend(answer) });
  return unpaid === null ? { sent: answer.promotion_id } : { error: unpaid, next: "retry" };
}

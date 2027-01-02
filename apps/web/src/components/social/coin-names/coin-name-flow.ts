import type { CoinNameRecord, CoinNameSale, CoinNameSettleResponse } from "@blast/core/modules/social/contracts/coin-names.ts";

import { purchaseFailure, type PurchaseFailure } from "../purchase-failure.ts";
import type { SocialApiOptions } from "../social-api.ts";
import { loadServerPayment } from "../load-server-payment.ts";
import { pollSettlement } from "../poll-settlement.ts";
import type { SponsoredSigner } from "../sponsored-transaction.ts";
import { coinNameRefusal, orderCoinName, settleCoinName } from "./coin-names-client.ts";

/**
 * Where a purchase ended: the name bought, or why not.
 * `unanswered`: the order whose payment was sent and has no answer yet, to ask about before anything else is paid.
 * `earlier`: a name an earlier payment of this buyer's turned out to have bought, while this one was not.
 */
export type CoinNameFailure = PurchaseFailure & Readonly<{ unanswered?: string; earlier?: CoinNameRecord }>;
export type CoinNameOutcome = Readonly<{ bought: CoinNameRecord }> | CoinNameFailure;

/** A settled order as an outcome: only `paid` is a name. */
export function coinNameOutcome(record: CoinNameSettleResponse, name: string, symbol: string): CoinNameOutcome {
  if ("status" in record) {
    const { text, next } = coinNameRefusal(record.reason, name, symbol);
    return purchaseFailure(text, { code: `coin_name_${record.reason}` }, next);
  }
  if (record.state === "paid") return { bought: record };
  if (record.state === "held") return stillConfirming(record.order_id);
  return purchaseFailure("The payment didn’t go through.", { code: "coin_name_not_paid" });
}

function stillConfirming(order: string): CoinNameFailure {
  return { ...purchaseFailure("Still confirming your payment. You won’t pay twice.", { code: "coin_name_pending" }, "check"), unanswered: order };
}

/** Asks what became of an order's payment, and pays nothing. */
export async function checkCoinName(api: SocialApiOptions, order: string, name: string, symbol: string): Promise<CoinNameOutcome> {
  const record = await pollSettlement(() => settleCoinName(api, order), (current) => !("status" in current) && current.state === "held");
  if (record === null) return { ...purchaseFailure("Couldn’t confirm the payment yet. You won’t pay twice.", { code: "coin_name_settle_unavailable" }, "check"), unanswered: order };
  return "status" in record && record.reason === "payment_pending" ? stillConfirming(order) : coinNameOutcome(record, name, symbol);
}

/**
 * Buys a coin's name: the server writes the order and builds the SUI payment,
 * the Blast wallet signs exactly those bytes, the sponsor executes them and the
 * server settles from the chain. The browser never reports that it paid.
 */
export async function buyCoinName(request: Readonly<{
  api: SocialApiOptions;
  address: string;
  signer: SponsoredSigner;
  coinKey: string;
  name: string;
  symbol: string;
  /** What the buyer was shown: the order must charge and last exactly this. */
  offer: Pick<CoinNameSale, "price_mist" | "days">;
  onStep: (step: string) => void;
}>): Promise<CoinNameOutcome> {
  const { api, address, signer, coinKey, name, symbol, offer, onStep } = request;
  // Before the order: one written for a payment this page cannot make would hold the coin for nothing.
  const payment = await loadServerPayment().catch(() => null);
  if (!payment) return purchaseFailure("Couldn’t start the payment.", { code: "coin_name_code_unavailable" });
  const order = await orderCoinName(api, coinKey, name);
  if (order.status !== "ok") return purchaseFailure("Couldn’t start the payment.", order);
  const answer = order.body;
  // An earlier payment of this buyer's settled instead of a new charge; say so when it was for another name.
  if (!("status" in answer) && answer.state === "paid" && (answer.coin_key !== coinKey || answer.name !== name)) {
    return { ...purchaseFailure(`Your earlier payment went through and bought ${answer.name}. Press Pay to buy this one.`, { code: "coin_name_earlier_paid" }, "pay"), earlier: answer };
  }
  if (!("status" in answer) || answer.status === "refused") return coinNameOutcome(answer, name, symbol);
  if (answer.price_mist !== offer.price_mist || answer.days !== offer.days) return purchaseFailure("The price changed. Check it and press Pay again. Nothing was sent.", { code: "coin_name_price_changed" }, "pay");
  const unpaid = await payment.payServerOrder({ api, address, signer, sponsorship: answer.sponsorship, onStep });
  return unpaid === null ? checkCoinName(api, answer.order_id, name, symbol) : { error: unpaid, next: "retry" };
}

import { normalizeSuiAddress } from "@mysten/sui/utils";

import type { CoinNameRecord, CoinNameSettleResponse } from "@blast/core/modules/social/contracts/coin-names.ts";
import { diagnosticMessage } from "#web/lib/errors.ts";

import type { SocialApiOptions } from "../social-api.ts";
import { pollSettlement, sendSponsored, signExactly, type SponsoredSigner } from "../sponsored-transaction.ts";
import { coinNameBytes, coinNameRefusalText, orderCoinName, settleCoinName } from "./coin-names-client.ts";

/** Where a purchase ended: the name bought, or one sentence (with its code) on why not. */
/** `earlier`: a name an earlier payment of this buyer's turned out to have bought, while this one was not. */
export type CoinNameOutcome = Readonly<{ bought: CoinNameRecord } | { error: string; earlier?: CoinNameRecord }>;

const failed = (message: string, diagnostic: Parameters<typeof diagnosticMessage>[1]): Readonly<{ error: string }> =>
  ({ error: diagnosticMessage(message, diagnostic) });

/** A settled order as an outcome: only `paid` is a name. Pressing Pay again re-settles the same order, never charges twice. */
export function coinNameOutcome(record: CoinNameSettleResponse, symbol = ""): CoinNameOutcome {
  if ("status" in record) return failed(coinNameRefusalText(record.reason, symbol), { code: `coin_name_${record.reason}` });
  if (record.state === "paid") return { bought: record };
  if (record.state === "held") return failed("Still confirming. Press Pay again to check; you won’t pay twice.", { code: "coin_name_pending" });
  return failed("The payment didn’t go through. Try again.", { code: "coin_name_not_paid" });
}

/**
 * Buys a coin's name: the server writes the order and builds the USDC payment,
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
  /** The price the buyer was shown, in USDC base units: the signed payment must be exactly this. */
  priceUnits: string;
  onStep: (step: string) => void;
}>): Promise<CoinNameOutcome> {
  const { api, address, signer, coinKey, name, symbol, priceUnits, onStep } = request;
  const order = await orderCoinName(api, coinKey, name);
  if (order.status !== "ok") return failed("Couldn’t start the payment. Try again.", order);
  const answer = order.body;
  // An earlier payment of this buyer's settled instead of a new charge; say so when it was for another name.
  if (!("status" in answer) && answer.state === "paid" && (answer.coin_key !== coinKey || answer.name !== name)) {
    return { ...failed(`Your earlier payment went through and bought ${answer.name}. Press Pay to buy this one.`, { code: "coin_name_earlier_paid" }), earlier: answer };
  }
  if (!("status" in answer) || answer.status === "refused") return coinNameOutcome(answer, symbol);
  if (answer.price_units !== priceUnits) return failed("The price changed. Check it and press Pay again. Nothing was sent.", { code: "coin_name_price_changed" });
  const bytes = coinNameBytes(answer.sponsorship, normalizeSuiAddress(address));
  if (!bytes) return failed("The payment didn’t match your wallet. Nothing was sent.", { code: "invalid_response" });
  onStep("Approve in your wallet");
  const signed = await signExactly(signer, bytes.bytes);
  if (signed.status !== "signed") {
    return signed.reason === "rejected" ? { error: "Payment cancelled. Nothing was sent." } : failed("Your wallet couldn’t sign. Nothing was sent.", { code: signed.reason });
  }
  onStep("Confirming");
  const sent = await sendSponsored(api, answer.sponsorship.reservation_id, signed.signature);
  if (sent.status === "refused") return failed("The payment didn’t go through. Nothing was sent.", sent.refusal);
  const record = await pollSettlement(() => settleCoinName(api, answer.order_id), (current) => !("status" in current) && current.state === "held");
  return record ? coinNameOutcome(record, symbol) : failed("Couldn’t confirm the payment yet. Press Pay again to check; you won’t pay twice.", { code: "coin_name_settle_unavailable" });
}

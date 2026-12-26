import { bcs } from "@mysten/sui/bcs";
import { fromBase64, normalizeSuiAddress } from "@mysten/sui/utils";

import type { SponsoredTransaction } from "@blast/core/modules/presale/contracts/transaction-responses.ts";
import { diagnosticMessage } from "#web/lib/errors.ts";

import type { SocialApiOptions } from "./social-api.ts";
import { sendSponsored, signExactly, type SponsoredSigner } from "./sponsored-transaction.ts";

/**
 * Pays an order whose transaction the server built (a coin's name, a paid spot):
 * the Blast wallet signs exactly those bytes and the sponsor executes them. Null
 * once the payment may be on Sui, and the caller settles the order; otherwise one
 * sentence on why nothing was paid. `onSend` runs right before the payment goes out.
 */
export async function payServerOrder({ api, address, signer, sponsorship, onStep, onSend }: Readonly<{
  api: SocialApiOptions;
  address: string;
  signer: SponsoredSigner;
  sponsorship: SponsoredTransaction;
  onStep: (step: string) => void;
  onSend?: () => void;
}>): Promise<string | null> {
  const bytes = serverPaymentBytes(sponsorship, normalizeSuiAddress(address));
  if (!bytes) return diagnosticMessage("The payment didn’t match your wallet. Nothing was sent.", { code: "invalid_response" });
  onStep("Approve in your wallet");
  const signed = await signExactly(signer, bytes, api.signal);
  if (signed.status !== "signed") {
    return signed.reason === "rejected" ? "Payment cancelled. Nothing was sent." : diagnosticMessage("Your wallet couldn’t sign. Nothing was sent.", { code: signed.reason });
  }
  onStep("Confirming");
  onSend?.();
  const sent = await sendSponsored(api, sponsorship.reservation_id, signed.signature);
  if (sent.status === "refused") return diagnosticMessage("The payment didn’t go through. Nothing was sent.", sent.refusal);
  return sent.executed === "failure" ? diagnosticMessage("The payment failed on Sui. You weren’t charged.", { code: "payment_failed" }) : null;
}

/**
 * The server's payment bytes, checked before anything is signed: a programmable
 * transaction from this buyer, with gas the sponsor pays. The server built the
 * transfer itself; this only refuses bytes that are not a sponsored payment
 * from this wallet.
 */
export function serverPaymentBytes(sponsorship: SponsoredTransaction, sender: string): Uint8Array | null {
  try {
    const bytes = fromBase64(sponsorship.transaction_bytes);
    const { V1: data } = bcs.TransactionData.parse(bytes);
    if (!data || data.sender !== sender || !data.kind.ProgrammableTransaction || data.gasData.owner === sender) return null;
    return bytes;
  } catch {
    return null;
  }
}

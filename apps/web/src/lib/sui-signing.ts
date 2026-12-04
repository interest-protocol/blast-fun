import { bcs } from "@mysten/sui/bcs";
import { fromBase64, normalizeSuiAddress, toBase64 } from "@mysten/sui/utils";

import type { TransactionSigner } from "#web/components/social/sponsored-transaction.ts";

/** Decode the sponsor's transaction only when it is exactly `kind` from `sender`. */
export function readSponsoredBytes(encoded: string, kind: Uint8Array, sender: string): Uint8Array | null {
  try {
    const bytes = fromBase64(encoded);
    const data = bcs.TransactionData.parse(bytes).V1;
    if (!data) return null;
    const signedKind = bcs.TransactionKind.serialize(data.kind).toBytes();
    return normalizeSuiAddress(data.sender) === normalizeSuiAddress(sender) && toBase64(signedKind) === toBase64(kind) ? bytes : null;
  } catch {
    return null;
  }
}

const REJECTION_WORDS = /reject|denied|declin|cancel|closed|dismiss/i;

function rejectionCode(value: unknown): boolean {
  return typeof value === "object" && value !== null && (value as { code?: unknown }).code === 4001;
}

/**
 * Whether the trader said no in their wallet (code 4001, or a rejected,
 * denied, declined, cancelled, closed or dismissed request), as opposed to a
 * failure. Wallets word refusals differently and some name them in camel case
 * (`UserRejectedRequestError`), so the words are matched anywhere in the name
 * and message.
 *
 * Scope: call it only on an error thrown by the wallet's own sign or connect
 * call. Sui and network errors carry the same words ("rejected as invalid by
 * validators", "Access denied", "connection closed"), so any wider error would
 * read a real failure as a cancel. The embedded signer's sign call is itself
 * a network call, so a dropped connection there can still read as a cancel;
 * that was so before this check was shared, and it leaves nothing sent.
 */
export function isWalletRejection(error: unknown): boolean {
  if (rejectionCode(error)) return true;
  if (typeof error === "object" && error !== null && rejectionCode((error as { cause?: unknown }).cause)) return true;
  const text = error instanceof Error ? `${error.name} ${error.message}` : String(error);
  return REJECTION_WORDS.test(text);
}

/** A wallet answered other bytes than the ones it was asked to sign: nothing it signed may go out. */
export class WalletChangedBytes extends Error {
  constructor() {
    super("The wallet signed a different transaction from the one Blast built.");
    this.name = "WalletChangedBytes";
  }
}

/**
 * A wallet session's signer on Blast's gas (owner ruling 2026-11-20): the
 * wallet signs exactly the sponsor's bytes. A wallet answers the bytes it
 * signed; when they differ (it rebuilt them, or put in its own gas) this
 * throws `WalletChangedBytes`, which `signExactly` reads as a mismatch, so
 * nothing is sent.
 */
export function sponsoredWalletSigner(
  wallet: Extract<TransactionSigner, { fee: "wallet" }>,
): Extract<TransactionSigner, { fee: "sponsored" }> {
  return {
    fee: "sponsored",
    address: wallet.address,
    async signTransaction(bytes) {
      const signed = await wallet.signTransaction(bytes);
      if (signed.bytes !== toBase64(bytes)) throw new WalletChangedBytes();
      return signed.signature;
    },
  };
}

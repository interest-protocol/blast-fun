import { bcs } from "@mysten/sui/bcs";
import { fromBase64, normalizeSuiAddress, toBase64 } from "@mysten/sui/utils";

// Kept apart from `sui-signing.ts`: the chain codec is large, and only code that is about to sign needs it.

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

import { Ed25519PublicKey } from "@mysten/sui/keypairs/ed25519";
import { z } from "zod";

import { PrivyAdapterError } from "@blast/core/lib/privy-adapter/errors.ts";

const id = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const address = z.string().regex(/^0x[a-f0-9]{64}$/);

export const linkedWallet = z.object({
  type: z.literal("wallet"),
  chain_type: z.literal("sui"),
  connector_type: z.literal("embedded"),
  wallet_client_type: z.literal("privy"),
  recovery_method: z.literal("privy-v2"),
  imported: z.literal(false),
  user_can_sign: z.literal(true),
  external_id: z.string().nullish(),
  delegated: z.boolean().optional(),
  id,
  address,
});

/** A registered wallet: Privy leaves the two ownership flags out of some older entries. */
export const registeredWallet = linkedWallet.extend({
  imported: linkedWallet.shape.imported.optional(),
  user_can_sign: linkedWallet.shape.user_can_sign.optional(),
});

export function publicKey(value: string) {
  // Privy returns either raw Ed25519 or Sui's zero-prefixed Ed25519 key.
  const bytes = /^(?:0x)?(?:00)?[a-fA-F0-9]{64}$/.test(value)
    ? Buffer.from(value.replace(/^0x/, ""), "hex")
    : /^[A-Za-z0-9+/]{43}[A-Za-z0-9+/=]?$/.test(value)
      ? Buffer.from(value, "base64")
      : null;
  if (!bytes) {
    throw new PrivyAdapterError("PROVIDER_RESPONSE_INVALID");
  }
  if (bytes.length === 33 && bytes[0] === 0) {
    return new Ed25519PublicKey(bytes.subarray(1));
  }
  if (bytes.length !== 32) {
    throw new PrivyAdapterError("PROVIDER_RESPONSE_INVALID");
  }
  return new Ed25519PublicKey(bytes);
}

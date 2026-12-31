import type { ClientWithCoreApi } from "@mysten/sui/client";
import { parseSerializedSignature } from "@mysten/sui/cryptography";
import { MultiSigPublicKey } from "@mysten/sui/multisig";
import {
  isValidPersonalMessageSignature,
  isValidTransactionSignature,
  publicKeyFromRawBytes,
} from "@mysten/sui/verify";

/**
 * Whether `signature` signs `bytes` for `address`. A wrong signature is
 * `false`; a node that cannot answer rejects, so the caller can answer
 * "try again" without calling the signature wrong.
 */
export type SuiSignatureVerifier = (
  bytes: Uint8Array,
  signature: string,
  address: string,
) => Promise<boolean>;

type ParsedSignature = ReturnType<typeof parseSerializedSignature>;

const CHECKS = {
  personalMessage: isValidPersonalMessageSignature,
  transaction: isValidTransactionSignature,
} as const;

/**
 * The one check of a user's Sui signature. Every server check of a wallet the
 * user holds goes through it (`scripts/sui-signature-guard.test.ts`): an
 * account can replace its key and keep its address (`0x2::address_alias`;
 * Slush's quantum-safe upgrade does this), so comparing a key with the address
 * refuses real owners.
 *
 * Only the chain knows which keys may sign for an address now, so
 * `client()`, a node of the network the account is on, is asked about:
 *
 * - Every personal message: it is what proves a wallet to Blast, and nothing
 *   after it would notice that the owner has replaced the key.
 * - A transaction signed by a key whose own address is not `address`. One
 *   signed by the address's own key is checked locally: Sui itself refuses to
 *   run it once that key was replaced.
 * - A zkLogin signature (Slush's Google or Apple accounts), whose proof only
 *   a node can check. The SDK throws for zkLogin offline.
 *
 * `onMalformed` hears of a signature the SDK could not read.
 */
export function createSuiSignatureVerifier(
  kind: keyof typeof CHECKS,
  client: () => ClientWithCoreApi,
  onMalformed?: (error: unknown, scheme: ParsedSignature["signatureScheme"]) => void,
): SuiSignatureVerifier {
  const isValid = CHECKS[kind];
  return async (bytes, signature, address) => {
    let parsed: ParsedSignature;
    try {
      parsed = parseSerializedSignature(signature);
    } catch {
      return false;
    }
    const checkAddressAliases = kind === "personalMessage" || !signsFor(parsed, address);
    if (needsNode(parsed)) {
      return isValid(bytes, signature, { address, client: client(), checkAddressAliases });
    }
    // No key signed these bytes: wrong without asking the node.
    try {
      if (!(await isValid(bytes, signature, { offline: true }))) return false;
    } catch (error) {
      // No node is asked here, so a throw is a malformed signature, never an outage.
      onMalformed?.(error, parsed.signatureScheme);
      return false;
    }
    return !checkAddressAliases || isValid(bytes, signature, { address, client: client(), checkAddressAliases });
  };
}

/** Whether a signature carries a zkLogin proof, alone or as a multisig member. */
function needsNode(parsed: ParsedSignature): boolean {
  return (
    parsed.signatureScheme === "ZkLogin" ||
    (parsed.signatureScheme === "MultiSig" &&
      parsed.multisig.sigs.some((partial) => "ZkLogin" in partial))
  );
}

function keyOf(parsed: ParsedSignature) {
  return parsed.signatureScheme === "MultiSig"
    ? new MultiSigPublicKey(parsed.multisig.multisigPk)
    : publicKeyFromRawBytes(parsed.signatureScheme, parsed.publicKey);
}

/** Whether the signature's own public key is `address` (for zkLogin, in its new or legacy form). */
function signsFor(parsed: ParsedSignature, address: string): boolean {
  try {
    return keyOf(parsed).verifyAddress(address);
  } catch {
    return false;
  }
}

/**
 * The address of the key behind a signature the verifier accepted for
 * `address`: `address` itself for its own key. Null for a zkLogin key of
 * another address: it has two forms, and the signature does not say which one
 * the chain accepts.
 */
export function signerAddress(signature: string, address: string): string | null {
  const parsed = parseSerializedSignature(signature);
  if (signsFor(parsed, address)) return address;
  return parsed.signatureScheme === "ZkLogin" ? null : keyOf(parsed).toSuiAddress();
}

import type { ClientWithCoreApi } from "@mysten/sui/client";
import { parseSerializedSignature, type PublicKey } from "@mysten/sui/cryptography";
import { MultiSigPublicKey } from "@mysten/sui/multisig";
import { isValidTransactionSignature, verifyTransactionSignature } from "@mysten/sui/verify";
import { ZkLoginPublicIdentifier } from "@mysten/sui/zklogin";

/**
 * Whether `signature` signs `txBytes` for `address`. A wrong signature is
 * `false`; a node that cannot answer rejects, so the caller can answer
 * "try again" without counting it as a wrong signature.
 */
export type SponsorSignatureVerifier = (
  txBytes: Uint8Array,
  signature: string,
  address: string,
) => Promise<boolean>;

/**
 * A plain key (embedded wallets, extension wallets, passkeys) whose own
 * address is `address` is checked locally. Two cases need `client()`, the node
 * of the network the reservation was built for:
 *
 * - A zkLogin signature (Slush's Google or Apple accounts) carries a proof
 *   only a node can check. The SDK throws for zkLogin offline.
 * - A valid signature from another key. A Sui account can replace its key and
 *   keep its address (`0x2::address_alias`; Slush's quantum-safe upgrade does
 *   this), and only the chain knows which keys may sign for it now.
 */
export function createSponsorSignatureVerifier(
  client: () => ClientWithCoreApi,
): SponsorSignatureVerifier {
  return async (txBytes, signature, address) => {
    let parsed: ReturnType<typeof parseSerializedSignature>;
    try {
      parsed = parseSerializedSignature(signature);
    } catch {
      return false;
    }
    const zkLogin =
      parsed.signatureScheme === "ZkLogin" ||
      (parsed.signatureScheme === "MultiSig" &&
        parsed.multisig.sigs.some((partial) => "ZkLogin" in partial));
    if (zkLogin) {
      return isValidTransactionSignature(txBytes, signature, {
        address,
        client: client(),
        checkAddressAliases: !signsFor(parsed, address),
      });
    }
    let signer: PublicKey;
    try {
      signer = await verifyTransactionSignature(txBytes, signature, { offline: true });
    } catch {
      // No key signed these bytes: wrong without asking the node.
      return false;
    }
    // The key an account began with needs no node. One its owner removed since
    // passes too, as it always has: the chain refuses it at execution.
    if (signer.verifyAddress(address)) return true;
    return isValidTransactionSignature(txBytes, signature, {
      address,
      client: client(),
      checkAddressAliases: true,
    });
  };
}

/** Whether a zkLogin or multisig signature's public key is `address` (new or legacy zkLogin form). */
function signsFor(parsed: ReturnType<typeof parseSerializedSignature>, address: string): boolean {
  try {
    if (parsed.signatureScheme === "ZkLogin")
      return new ZkLoginPublicIdentifier(parsed.publicKey).verifyAddress(address);
    if (parsed.signatureScheme === "MultiSig")
      return new MultiSigPublicKey(parsed.multisig.multisigPk).verifyAddress(address);
  } catch {
    return false;
  }
  return false;
}

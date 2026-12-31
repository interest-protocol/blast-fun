import type { ClientWithCoreApi } from "@mysten/sui/client";
import { parseSerializedSignature } from "@mysten/sui/cryptography";
import { publicKeyFromRawBytes } from "@mysten/sui/verify";

/**
 * A Sui node that knows which other keys may sign for an address
 * (`0x2::address_alias`), as `address → [the keys' own addresses]`. Callers
 * reach it only with a signature that already verified. It cannot check a
 * zkLogin proof: that call fails like an unreachable node.
 */
export function aliasNode(aliases: Readonly<Record<string, readonly string[]>> = {}): ClientWithCoreApi {
  return {
    core: {
      async verifySignature({ signature, address, checkAddressAliases }: { signature: string; address: string; checkAddressAliases?: boolean }) {
        const parsed = parseSerializedSignature(signature);
        if (parsed.signatureScheme === "ZkLogin" || parsed.signatureScheme === "MultiSig") throw new Error("node unreachable");
        const signer = publicKeyFromRawBytes(parsed.signatureScheme, parsed.publicKey).toSuiAddress();
        const valid = signer === address || (checkAddressAliases === true && (aliases[address] ?? []).includes(signer));
        return valid ? { valid } : { valid, reason: "signer is not authorized for the address" };
      },
    },
  } as unknown as ClientWithCoreApi;
}

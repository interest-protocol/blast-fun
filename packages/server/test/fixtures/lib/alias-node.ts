import type { ClientWithCoreApi } from "@mysten/sui/client";
import { parseSerializedSignature } from "@mysten/sui/cryptography";
import { publicKeyFromRawBytes } from "@mysten/sui/verify";

type Asked = Readonly<{
  signature: string;
  address: string;
  checkAddressAliases?: boolean;
  personalMessage?: Uint8Array;
  transaction?: Uint8Array;
}>;

/**
 * A Sui node that knows which other keys may sign for an address
 * (`0x2::address_alias`), as `address → [the keys' own addresses]`. An address
 * it does not list has its own key; a listed one has only the keys listed. It
 * checks the bytes it is sent. It cannot check a zkLogin proof or a multisig: that
 * call fails like an unreachable node.
 */
export function aliasNode(aliases: Readonly<Record<string, readonly string[]>> = {}): ClientWithCoreApi {
  return {
    core: {
      async getAddressAliases({ address }: Readonly<{ address: string }>) {
        return { addressAliases: { address, enabled: address in aliases, aliases: [...(aliases[address] ?? [address])] } };
      },
      async verifySignature({ signature, address, checkAddressAliases, personalMessage, transaction }: Asked) {
        const parsed = parseSerializedSignature(signature);
        if (parsed.signatureScheme === "ZkLogin" || parsed.signatureScheme === "MultiSig") throw new Error("node unreachable");
        const key = publicKeyFromRawBytes(parsed.signatureScheme, parsed.publicKey);
        const signer = key.toSuiAddress();
        const signed = personalMessage
          ? await key.verifyPersonalMessage(personalMessage, signature)
          : transaction !== undefined && await key.verifyTransaction(transaction, signature);
        const allowed = checkAddressAliases === true ? (aliases[address] ?? [address]).includes(signer) : signer === address;
        return signed && allowed ? { valid: true } : { valid: false, reason: "signer is not authorized for the address" };
      },
    },
  } as unknown as ClientWithCoreApi;
}

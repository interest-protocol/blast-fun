import type { ClientWithCoreApi } from "@mysten/sui/client";
import { parseSerializedSignature, SIGNATURE_SCHEME_TO_FLAG } from "@mysten/sui/cryptography";
import { MLDSA65PublicKey } from "@mysten/sui/keypairs/mldsa65";
import { fromBase64, normalizeSuiAddress, parseStructTag } from "@mysten/sui/utils";

/** How the chain says a coin was published. */
export type CoinPublisher =
  | Readonly<{ status: "quantum"; digest: string }>
  | Readonly<{ status: "ordinary" }>
  | Readonly<{ status: "unknown_coin" }>;

/** The address an ML-DSA-65 signature is from, or null for any other kind. */
function quantumSignerOf(signature: string): string | null {
  if (fromBase64(signature)[0] !== SIGNATURE_SCHEME_TO_FLAG.MLDSA65) return null;
  const parsed = parseSerializedSignature(signature);
  return parsed.signatureScheme === "MLDSA65" ? new MLDSA65PublicKey(parsed.publicKey).toSuiAddress() : null;
}

/**
 * Whether the sender signed with a quantum-safe key. A sponsored transaction
 * also carries the sponsor's signature, which says nothing about the sender, so
 * one of the quantum ones has to be from the sender's own address. When every
 * signature is quantum-safe the sender's is too, whatever address its key has
 * (Sui lets an address accept another key).
 */
export function isQuantumSigned(sender: string, signatures: readonly string[]): boolean {
  const signers = signatures.map(quantumSignerOf);
  if (signers.length === 0) return false;
  return signers.includes(normalizeSuiAddress(sender)) || signers.every((signer) => signer !== null);
}

/**
 * Reads the transaction that published a coin and how it was signed. A coin's
 * type names the package version that first defined it, and a package object never
 * changes, so its previous transaction is the one that created the coin's type: the
 * publish, or the upgrade that added the coin. The client has to be an archive: a
 * full node drops old transactions. Throws when the chain cannot be read.
 */
export async function readCoinPublisher(
  { core }: Pick<ClientWithCoreApi, "core">,
  coinType: string,
  signal: AbortSignal,
): Promise<CoinPublisher> {
  const [{ coinMetadata }, { objects: [published] }] = await Promise.all([
    core.getCoinMetadata({ coinType, signal }),
    core.getObjects({ objectIds: [parseStructTag(coinType).address], include: { previousTransaction: true }, signal }),
  ]);
  if (!coinMetadata) return { status: "unknown_coin" };
  if (!published || published instanceof Error || published.type !== "package" || !published.previousTransaction) {
    throw new Error("The coin's package could not be read");
  }
  const { Transaction: publish } = await core.getTransaction({ digest: published.previousTransaction, signal });
  if (!publish) throw new Error("The coin's publish transaction could not be read");
  return isQuantumSigned(publish.sender, publish.signatures) ? { status: "quantum", digest: publish.digest } : { status: "ordinary" };
}

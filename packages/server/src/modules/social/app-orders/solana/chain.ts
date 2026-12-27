import { ed25519 } from "@noble/curves/ed25519.js";
import { getAddressEncoder, getBase58Decoder, getBase58Encoder, address as solanaAddress } from "@solana/kit";
import { z } from "zod";

import type { BuiltTransaction, ChainPort, Outcome, SignedTransaction } from "../chains.ts";
import { neverRan, provenFrom } from "./absence.ts";
import { readHolding } from "./accounts.ts";
import type { SolanaSigner } from "./build.ts";
import { changesOf, effectsSchema } from "./effects.ts";
import { payerIsSafe, readMessage, readWire, wireTransaction } from "./message.ts";
import { mintOf, sameBytes } from "./programs.ts";
import type { SolanaRpc } from "./rpc.ts";

/** Blast's wallet that pays network fees: 64 bytes in base58, the secret and then the address, as wallets export it. */
export function readPayer(secret: string): SolanaSigner {
  const bytes = new Uint8Array(getBase58Encoder().encode(secret));
  const key = bytes.slice(0, 32);
  // The message never names the key itself.
  if (bytes.length !== 64 || !sameBytes(ed25519.getPublicKey(key), bytes.slice(32))) throw new Error("The Solana fee wallet's key is not valid.");
  return { address: getBase58Decoder().decode(bytes.slice(32)), sign: (message) => ed25519.sign(message, key) };
}

const payload = z.object({ type: z.literal("solana_transaction"), address: z.string(), bytes: z.base64() });
const facts = z.object({
  blockhash: z.string(), last_block_height: z.int().positive().transform(BigInt),
  /** What arrives on this chain, and for whom. A move has neither. */
  receive_mint: z.string().optional(), receiver: z.string().optional(),
});
const finished = z.object({ transaction: z.object({ signatures: z.array(z.string()).min(1), message: z.object({ accountKeys: z.array(z.string()) }) }), meta: effectsSchema }).nullable();

function isSignature(signature: Uint8Array, message: Uint8Array, signer: string): boolean {
  try {
    return ed25519.verify(signature, message, new Uint8Array(getAddressEncoder().encode(solanaAddress(signer))), { zip215: false });
  } catch {
    return false;
  }
}

export function createSolanaChain({ rpc, payer }: Readonly<{ rpc: SolanaRpc; payer: SolanaSigner }>): ChainPort {
  const sign: ChainPort["sign"] = async ({ built, approval, wallet }) => {
    const ours = payload.safeParse(built.payload).data;
    if (approval.type !== "solana_transaction" || !ours || ours.address !== wallet.address) return null;
    const mine = readWire(new Uint8Array(Buffer.from(ours.bytes, "base64")));
    const theirs = readWire(new Uint8Array(Buffer.from(approval.signed_transaction, "base64")));
    if (!mine || !theirs || !sameBytes(mine.message, theirs.message)) return null;
    const read = readMessage(mine.message);
    const person = read?.signers.indexOf(wallet.address) ?? -1;
    if (!read || read.signers[0] !== payer.address || person < 1 || !payerIsSafe(read)) return null;
    // Only the person's own signature comes from the phone. A one-time key signed while we built.
    if (!isSignature(theirs.signatures[person]!, mine.message, wallet.address)) return null;
    const signature = payer.sign(mine.message);
    const signatures = mine.signatures.map((one, place) => (place === 0 ? signature : place === person ? theirs.signatures[place]! : one));
    if (!signatures.every((one, place) => isSignature(one, mine.message, read.signers[place]!))) return null;
    return { reference: getBase58Decoder().decode(signature), sendable: wireTransaction(mine.message, signatures) };
  };

  /**
   * Without the node's own dry run first: we did one while building, and a swap that has become too expensive then fails
   * on the chain within a second. Dropped by the node, it would stay unknown until its last block is final.
   */
  async function send({ reference, sendable }: SignedTransaction): Promise<void> {
    const answer = await rpc("sendTransaction", [Buffer.from(sendable).toString("base64"), { encoding: "base64", skipPreflight: true }]);
    if (answer !== reference) throw new Error("Solana named another transaction.");
  }

  /** `confirmed` means that two thirds of the network voted for the block. It has never been undone on mainnet. */
  async function result({ reference }: SignedTransaction, built: BuiltTransaction, signal: AbortSignal): Promise<Outcome> {
    const about = facts.parse(built.facts);
    const found = finished.parse(await rpc("getTransaction", [
      reference, { commitment: "confirmed", encoding: "json", maxSupportedTransactionVersion: 0 },
    ], signal));
    if (found) {
      if (found.transaction.signatures[0] !== reference) return { status: "unknown" };
      if (found.meta.err !== null) return { status: "failed", transactionId: reference };
      const receivedAtoms = about.receive_mint && about.receiver
        ? changesOf(found.meta, found.transaction.message.accountKeys, about.receiver).get(about.receive_mint) ?? null
        : null;
      return { status: "landed", transactionId: reference, receivedAtoms };
    }
    const height = z.int().parse(await rpc("getBlockHeight", [{ commitment: "finalized" }], signal));
    if (BigInt(height) < provenFrom(about.last_block_height)) return { status: "unknown" };
    const isGone = await neverRan(rpc, { signature: reference, blockhash: about.blockhash, lastBlockHeight: about.last_block_height }, signal);
    return { status: isGone ? "never" : "unknown" };
  }

  return {
    chain: "solana",
    sign,
    send,
    // Whatever goes wrong while asking proves nothing.
    outcome: (signed, built, signal) => result(signed, built, signal).catch(() => ({ status: "unknown" })),
    async balance(address, assetId, signal) {
      const mint = mintOf(assetId);
      return mint ? (await readHolding(rpc, address, mint, signal))?.atoms ?? null : null;
    },
  };
}

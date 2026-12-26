import type { Connection } from "@solana/web3.js";

import { readBrowserStorage } from "#web/lib/browser-storage.ts";

import { dropSendRecord, saveSendRecord, withSendLock } from "./send-record.ts";
import type { SolanaExpiry, SolanaSubmissionState } from "./solana-expiry.ts";

const keyFor = (address: string) => `blast:solana-bridge-submission:${address}`;

export function readSolanaSubmission(address: string) {
  return readBrowserStorage("local", keyFor(address));
}

export function withSolanaSubmissionLock<T>(address: string, work: () => Promise<T>): Promise<T> {
  return withSendLock(keyFor(address), work);
}

export function solanaSubmissionSignature(saved: string | null): string | null {
  return saved?.split(":", 1)[0] || null;
}

export function rememberSolanaSubmission(address: string, signature: string, expiry: SolanaExpiry) {
  const { slot, blockhash, lastValidBlockHeight } = expiry;
  saveSendRecord(keyFor(address), `${signature}:${slot}:${blockhash}:${lastValidBlockHeight}`);
}

/** A missing signature can mean the RPC lost its history. Clear only after a finalized result or a complete expiry proof. */
export async function settleSolanaSubmission(
  connection: Pick<Connection, "getSignatureStatuses">,
  address: string,
  verifyExpiry: (expiry: SolanaExpiry, signature: string) => Promise<SolanaSubmissionState>,
): Promise<Readonly<{ signature: string; state: SolanaSubmissionState }> | null> {
  const saved = readSolanaSubmission(address);
  const signature = solanaSubmissionSignature(saved);
  if (!signature) return null;
  const { value: [status] } = await connection.getSignatureStatuses([signature], { searchTransactionHistory: true });
  let state: SolanaSubmissionState;
  if (status?.confirmationStatus === "finalized") {
    state = status.err ? "failed" : "confirmed";
  } else {
    const [, slot, blockhash, height] = saved!.split(":");
    const expiry = Number(slot) > 0 && blockhash && Number(height) > 0
      && Number.isSafeInteger(Number(slot)) && Number.isSafeInteger(Number(height))
      ? { slot: Number(slot), blockhash, lastValidBlockHeight: Number(height) } : null;
    state = expiry ? await verifyExpiry(expiry, signature) : "pending";
    if (state === "pending") return { signature, state };
  }

  dropSendRecord(keyFor(address));
  return { signature, state };
}

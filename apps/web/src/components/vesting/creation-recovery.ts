import type { VestingAttempt } from "@blast/core/modules/vesting/model.ts";

export type CreationReceipt = Pick<VestingAttempt, "request_id" | "digest">;
const key = (wallet: string) => "blast:vesting:pending:" + wallet;

/** Store only the lookup identity. Neither the review bytes nor signature belong in storage. */
export function pendingCreation(wallet: string): CreationReceipt | null {
  try {
    const raw = localStorage.getItem(key(wallet));
    if (!raw) return null;
    const value = JSON.parse(raw);
    if (/^[a-f0-9-]{36}$/i.test(value.request_id) && /^[a-zA-Z0-9]{32,64}$/.test(value.digest))
      return { request_id: value.request_id, digest: value.digest };
  } catch { /* Signing checks storage again before sending. */ }
  return null;
}

export function recordCreation(wallet: string, { request_id, digest }: CreationReceipt) {
  if (pendingCreation(wallet)) throw new Error("Check your previous creation before sending another one.");
  try {
    localStorage.setItem(key(wallet), JSON.stringify({ request_id, digest }));
  } catch {
    throw new Error("Enable browser storage so Blast can recover this transaction. Nothing was sent.");
  }
}

export function forgetCreation(wallet: string, receipt: CreationReceipt) {
  if (pendingCreation(wallet)?.request_id === receipt.request_id) localStorage.removeItem(key(wallet));
}

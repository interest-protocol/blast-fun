import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { isValidTransactionDigest } from "@mysten/sui/utils";

/** The gas reserved for one send. Blast's server starts that send before `sendByMs` (its own time), or never. */
export type SendReservation = Readonly<{ id: string; sendByMs: number }>;
type Receipt = Readonly<{ requestId: string; digest: string; reservation?: SendReservation }>;
const prefix = "blast:pending-withdrawal:";
const receipts = new Map<string, Receipt>();
const unsaved = new Set<string>();
let broadcasts = 0;
let pendingReload: (() => void) | null = null;

/** Never discard a broadcast's continuation or the only copy of a receipt. */
export function reloadAfterWithdrawal(reload: () => void): void {
  pendingReload = reload;
  flushPendingReload();
}

function flushPendingReload(): void {
  if (!pendingReload || broadcasts) return;
  if (unsaved.size && !persistReceipts()) return;
  unsaved.clear();
  const reload = pendingReload;
  pendingReload = null;
  reload();
}

// The page can reload while sessionStorage is disabled or full. A host-only
// session cookie keeps the receipt reachable, also after going back to the original wallet.
const recoveryPrefix = "__Host-blast_withdraw_";
function recoveryName(key: string): string {
  return recoveryPrefix + bytesToHex(sha256(utf8ToBytes(key)));
}

function recoveryValue(key: string): string | undefined {
  if (typeof document === "undefined" || !document.cookie.includes(recoveryPrefix)) return undefined;
  const name = recoveryName(key) + "=";
  return document.cookie.split("; ").find((cookie) => cookie.startsWith(name))?.slice(name.length);
}

function receiptText({ requestId, digest, reservation }: Receipt): string {
  return [requestId, digest, ...(reservation ? [reservation.sendByMs, reservation.id] : [])].join(":");
}

function persistReceipts(): boolean {
  try {
    for (const key of unsaved) {
      const value = receiptText(receipts.get(key)!);
      document.cookie = `${recoveryName(key)}=${value}; Path=/; Secure; SameSite=Strict`;
      if (recoveryValue(key) !== value) return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function duringWithdrawalBroadcast<T>(send: () => Promise<T>): Promise<T> {
  broadcasts += 1;
  try {
    return await send();
  } finally {
    broadcasts -= 1;
    flushPendingReload();
  }
}

export type WithdrawalSwitchBlock = "broadcasting" | "receipt";

export function withdrawalSwitchBlock(): WithdrawalSwitchBlock | null {
  if (broadcasts > 0) return "broadcasting";
  if (unsaved.size > 0) return "receipt";
  return null;
}

/** Keep the original request and digest for the same withdrawal after an account reload. */
export function saveWithdrawReceipt(key: string, receipt: Receipt): void {
  receipts.set(key, receipt);
  try {
    window.sessionStorage.setItem(prefix + key, receiptText(receipt));
    unsaved.delete(key);
  } catch {
    unsaved.add(key);
    // A refresh of the page must not lose it either.
    persistReceipts();
  }
  flushPendingReload();
}

export function readWithdrawReceipt(key: string): Receipt | null {
  const inMemory = receipts.get(key);
  if (inMemory) return inMemory;
  let saved: string | null = null;
  try {
    saved = window.sessionStorage.getItem(prefix + key);
  } catch {
    // A forced wallet change may have kept a recovery cookie instead.
  }
  try {
    saved = recoveryValue(key) ?? saved;
  } catch {
    // The usual session-storage path still works when cookies cannot be read.
  }
  const [requestId, digest, sendBy, id] = saved?.split(":") ?? [];
  if (!requestId || !digest || !isValidTransactionDigest(digest)) return null;
  const sendByMs = Number(sendBy);
  return id && sendByMs > 0 ? { requestId, digest, reservation: { id, sendByMs } } : { requestId, digest };
}

export type WithdrawAttempt = { key: string; requestId: string; digest: string | null; reservation?: SendReservation };

/**
 * The attempt this press continues. Until it has a digest, the saved receipt is read again:
 * an earlier send of the same withdrawal may have got its digest since, and must not be sent twice.
 */
export function withdrawAttempt(key: string, last: WithdrawAttempt | null): WithdrawAttempt {
  const current = last?.key === key ? last : null;
  if (current?.digest) return current;
  const receipt = readWithdrawReceipt(key);
  if (receipt) return { key, ...receipt };
  return current ?? { key, requestId: crypto.randomUUID(), digest: null };
}

export const STILL_SENDING = "Your earlier withdrawal is still being sent, so nothing new was sent. If this stays, reload the page.";
/** The withdrawals on their way from this tab without a digest yet, whichever window sent them. */
const sending = new Set<string>();

/**
 * Runs `send`, or answers null without running it while the same withdrawal is still on its way: a closed window forgets
 * that one, and it would go out twice. An attempt with a digest sends nothing new, so it always runs.
 */
export async function sendOnce<Result>({ key, digest }: WithdrawAttempt, send: () => Promise<Result>): Promise<Result | null> {
  if (digest !== null) return send();
  if (sending.has(key)) return null;
  sending.add(key);
  try {
    return await send();
  } finally {
    sending.delete(key);
  }
}

/** Keeps the digest this attempt is sending, or with `null` forgets it: nothing was sent. */
export function rememberWithdrawDigest(attempt: WithdrawAttempt, digest: string | null, reservation = attempt.reservation): void {
  // Known since before it was sent. A receipt that is gone by now went with its end, so it is not written again.
  if (digest !== null && digest === attempt.digest) return;
  attempt.digest = digest;
  attempt.reservation = reservation;
  if (digest === null) endWithdrawal(attempt);
  else saveWithdrawReceipt(attempt.key, { requestId: attempt.requestId, digest, reservation });
}

/** Lets go of a withdrawal that has ended. An equal one sent since keeps its own receipt. */
export function endWithdrawal({ key, requestId }: Pick<WithdrawAttempt, "key" | "requestId">): void {
  if (readWithdrawReceipt(key)?.requestId === requestId) clearWithdrawReceipt(key);
}

export function clearWithdrawReceipt(key: string): void {
  receipts.delete(key);
  unsaved.delete(key);
  try {
    window.sessionStorage.removeItem(prefix + key);
  } catch {
    // There may be no stored receipt.
  }
  try {
    if (recoveryValue(key)) document.cookie = `${recoveryName(key)}=; Max-Age=0; Path=/; Secure; SameSite=Strict`;
  } catch {
    // The usual session-storage path has no recovery cookie to clear.
  }
  flushPendingReload();
}

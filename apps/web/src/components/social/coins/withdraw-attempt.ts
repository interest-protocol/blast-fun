import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { isValidTransactionDigest } from "@mysten/sui/utils";

import { readBrowserStorage, removeBrowserStorage, writeBrowserStorage } from "#web/lib/browser-storage.ts";

import type { WithdrawResult } from "./withdraw-flow.ts";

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

// The page can reload while the browser's storage is disabled or full. A host-only
// session cookie keeps the receipt reachable, also after going back to the original wallet.
const recoveryPrefix = "__Host-blast_withdraw_";
/** A key names the account, the amount and the recipient, which are nobody else's to read in this browser. */
const hidden = (key: string) => bytesToHex(sha256(utf8ToBytes(key)));
const recoveryName = (key: string) => recoveryPrefix + hidden(key);
const storageName = (key: string) => prefix + hidden(key);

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
  if (writeBrowserStorage("session", storageName(key), receiptText(receipt))) unsaved.delete(key);
  else {
    unsaved.add(key);
    // A refresh of the page must not lose it either.
    persistReceipts();
  }
  flushPendingReload();
}

/** What this page knows stays known until the withdrawal ends, also when the trader clears the browser's storage. */
export function readWithdrawReceipt(key: string): Receipt | null {
  const known = receipts.get(key) ?? savedReceipt(key);
  if (known) receipts.set(key, known);
  return known;
}

function savedReceipt(key: string): Receipt | null {
  // A page from before the names were hidden kept it under the key itself. A forced wallet change may have kept a recovery cookie instead.
  let saved = readBrowserStorage("session", storageName(key)) ?? readBrowserStorage("session", prefix + key);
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
/** One that has been sent, so it can be asked after. */
export type SentWithdrawal = WithdrawAttempt & { digest: string };

/**
 * The attempt this press continues, as its own copy: a refusal gives the first press's attempt another request
 * while a later one may still ask after the old one. The receipt comes first, which any window of this page may have
 * written since. Without one, a digest that this window still remembers is asked after, unless it was sent for certain.
 */
export function withdrawAttempt(key: string, last: WithdrawAttempt | null): WithdrawAttempt {
  const receipt = readWithdrawReceipt(key);
  if (receipt) return { key, ...receipt };
  return last?.key === key && endOf(last) === null ? { ...last } : { key, requestId: crypto.randomUUID(), digest: null };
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

/** Keeps the digest this attempt is sending, or with `null` forgets it: nothing was sent, and the next press is another request. */
export function rememberWithdrawDigest(attempt: WithdrawAttempt, digest: string | null, reservation = attempt.reservation): void {
  if (digest !== null && digest === attempt.digest) {
    // Known since before it was sent, and kept again, also when the trader cleared the storage or an earlier answer let it go:
    // the next press then asks once more. Not one that was sent for certain, nor over the receipt of an equal one sent since.
    const known = readWithdrawReceipt(attempt.key);
    if (known ? isSameSend(known, attempt) : endOf(attempt) === null) saveWithdrawReceipt(attempt.key, known ?? { requestId: attempt.requestId, digest, reservation });
    return;
  }
  if (digest === null) {
    dropReceipt(attempt);
    Object.assign(attempt, { requestId: crypto.randomUUID(), digest, reservation: undefined });
    return;
  }
  attempt.digest = digest;
  attempt.reservation = reservation;
  saveWithdrawReceipt(attempt.key, { requestId: attempt.requestId, digest, reservation });
}

type Sent = Pick<WithdrawAttempt, "requestId" | "digest">;
/** One send. A request that was refused and sent again is another one. */
export const isSameSend = (one: Sent | null, other: Sent): boolean => one?.requestId === other.requestId && one.digest === other.digest;

/** An equal withdrawal sent since keeps its own receipt. */
function dropReceipt(attempt: WithdrawAttempt): void {
  if (isSameSend(readWithdrawReceipt(attempt.key), attempt)) clearWithdrawReceipt(attempt.key);
}

/** `rememberWithdrawDigest` for a window that keeps its `last` attempt: after a refusal that is the new request, also where it held a later look at the refused one. */
export function recordDigest(last: { current: WithdrawAttempt | null }, attempt: WithdrawAttempt, digest: string | null, reservation?: SendReservation): void {
  const isLast = isSameSend(last.current, attempt);
  rememberWithdrawDigest(attempt, digest, reservation);
  if (isLast && digest === null) last.current = attempt;
}

/** The sends that this page heard were sent. */
const ends = new Map<string, WithdrawResult>();

/** Lets go of a withdrawal that has ended. One that was sent is over for good: `knownEnd` tells whoever still waits for it. */
export function endWithdrawal(attempt: WithdrawAttempt, result: WithdrawResult): void {
  if (result.status === "sent") ends.set(`${attempt.requestId}:${attempt.digest}`, result);
  dropReceipt(attempt);
}

/** That this send was sent, when this page heard so. */
export const endOf = ({ requestId, digest }: Sent): WithdrawResult | null => ends.get(`${requestId}:${digest}`) ?? null;

/** The same, when an answer that comes late says that nobody knows yet. */
export const knownEnd = ({ requestId }: WithdrawAttempt, result: WithdrawResult): WithdrawResult | null => result.status === "pending" ? endOf({ requestId, digest: result.digest }) : null;

export function clearWithdrawReceipt(key: string): void {
  receipts.delete(key);
  unsaved.delete(key);
  removeBrowserStorage("session", storageName(key));
  removeBrowserStorage("session", prefix + key);
  try {
    if (recoveryValue(key)) document.cookie = `${recoveryName(key)}=; Max-Age=0; Path=/; Secure; SameSite=Strict`;
  } catch {
    // The usual session-storage path has no recovery cookie to clear.
  }
  flushPendingReload();
}

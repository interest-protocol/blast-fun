import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { isValidTransactionDigest } from "@mysten/sui/utils";

import { readBrowserStorage, removeBrowserStorage, writeBrowserStorage } from "#web/lib/browser-storage.ts";

import type { WithdrawResult } from "./withdraw-flow.ts";

/** The gas reserved for one send. Blast's server starts that send before `sendByMs` (its own time), or never. */
export type SendReservation = Readonly<{ id: string; sendByMs: number }>;
type Receipt = Readonly<{ requestId: string; digest: string; reservation?: SendReservation; sentAt?: number }>;
/** In local storage, so every tab of the browser knows what was sent. */
const prefix = "blast:pending-withdrawal:";
/** Signed bytes run in the epoch they were made for or the next one, and an epoch is a day. */
const KEPT_MS = 3 * 24 * 60 * 60_000;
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
function recoveryName(key: string): string {
  return recoveryPrefix + bytesToHex(sha256(utf8ToBytes(key)));
}

function recoveryValue(key: string): string | undefined {
  if (typeof document === "undefined" || !document.cookie.includes(recoveryPrefix)) return undefined;
  const name = recoveryName(key) + "=";
  return document.cookie.split("; ").find((cookie) => cookie.startsWith(name))?.slice(name.length);
}

function receiptText({ requestId, digest, reservation, sentAt }: Receipt): string {
  return [requestId, digest, ...(reservation || sentAt ? [reservation?.sendByMs, reservation?.id] : []), ...(sentAt ? [sentAt] : [])].join(":");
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
  const text = receiptText(receipt);
  // A tab that cannot tell the others still keeps it through its own reload.
  if (writeBrowserStorage("local", prefix + key, text) || writeBrowserStorage("session", prefix + key, text)) unsaved.delete(key);
  else {
    unsaved.add(key);
    // A refresh of the page must not lose it either.
    persistReceipts();
  }
  flushPendingReload();
}

export function readWithdrawReceipt(key: string): Receipt | null {
  // Another tab may have ended it, or sent an equal one, since this one did: only a receipt that could not be saved is read from here.
  const receipt = (unsaved.has(key) && receipts.get(key)) || savedReceipt(key);
  if (!receipt?.sentAt || Date.now() - receipt.sentAt < KEPT_MS) return receipt;
  clearWithdrawReceipt(key);
  return null;
}

function savedReceipt(key: string): Receipt | null {
  // A page from before receipts were shared kept its own in the tab. A forced wallet change may have kept a recovery cookie instead.
  let saved = readBrowserStorage("local", prefix + key) ?? readBrowserStorage("session", prefix + key);
  try {
    saved = recoveryValue(key) ?? saved;
  } catch {
    // The usual session-storage path still works when cookies cannot be read.
  }
  const [requestId, digest, sendBy, id, sentAt] = saved?.split(":") ?? [];
  if (!requestId || !digest || !isValidTransactionDigest(digest)) return null;
  const sendByMs = Number(sendBy);
  return { requestId, digest, ...(id && sendByMs > 0 && { reservation: { id, sendByMs } }), ...(Number(sentAt) > 0 && { sentAt: Number(sentAt) }) };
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

/** Runs `send` as the only one of `key` in the browser, or answers null while another tab holds it. */
async function alone<Result>(key: string, send: () => Promise<Result>): Promise<Result | null> {
  let begun = false;
  const begin = () => {
    begun = true;
    return send();
  };
  try {
    return await navigator.locks.request(prefix + key, { ifAvailable: true }, (lock) => lock ? begin() : null);
  } catch (error) {
    if (begun) throw error;
    // This browser has no locks: the withdrawal goes ahead, as it did before tabs asked each other.
    return begin();
  }
}

/**
 * Runs `send`, or answers null without running it while the same withdrawal is still on its way: a closed window forgets
 * that one, and it would go out twice. An attempt with a digest sends nothing new, so it always runs.
 */
export async function sendOnce<Result>(attempt: WithdrawAttempt, send: () => Promise<Result>): Promise<Result | null> {
  const { key } = attempt;
  if (attempt.digest !== null) return send();
  if (sending.has(key)) return null;
  sending.add(key);
  try {
    return await alone(key, () => {
      // Another tab may have sent it since the press: then this only asks after that one.
      const sent = readWithdrawReceipt(key);
      if (sent) Object.assign(attempt, sent);
      return send();
    });
  } finally {
    sending.delete(key);
  }
}

/** Keeps the digest this attempt is sending, or with `null` forgets it: nothing was sent, and the next press is another request. */
export function rememberWithdrawDigest(attempt: WithdrawAttempt, digest: string | null, reservation = attempt.reservation): void {
  // Known since before it was sent. A receipt that is gone by now went with its end, so it is not written again.
  if (digest !== null && digest === attempt.digest) return;
  if (digest === null) {
    dropReceipt(attempt);
    Object.assign(attempt, { requestId: crypto.randomUUID(), digest, reservation: undefined });
    return;
  }
  attempt.digest = digest;
  attempt.reservation = reservation;
  saveWithdrawReceipt(attempt.key, { requestId: attempt.requestId, digest, reservation, sentAt: Date.now() });
}

type Sent = Pick<WithdrawAttempt, "requestId" | "digest">;
/** One send. A request that was refused and sent again is another one. */
export const isSameSend = (one: Sent | null, other: Sent): boolean => one?.requestId === other.requestId && one.digest === other.digest;

/** An equal withdrawal sent since keeps its own receipt. */
function dropReceipt(attempt: WithdrawAttempt): void {
  if (isSameSend(readWithdrawReceipt(attempt.key), attempt)) clearWithdrawReceipt(attempt.key);
}

/** How each send ended that this page heard the end of. */
const ends = new Map<string, WithdrawResult>();

/** Lets go of a withdrawal that has ended, for good: `knownEnd` tells whoever still waits for it. */
export function endWithdrawal(attempt: WithdrawAttempt, result: WithdrawResult): void {
  ends.set(`${attempt.requestId}:${attempt.digest}`, result);
  dropReceipt(attempt);
}

/** How this send ended already, when an answer that comes late says that nobody knows yet. */
export const knownEnd = ({ requestId }: WithdrawAttempt, result: WithdrawResult): WithdrawResult | null => result.status === "pending" ? ends.get(`${requestId}:${result.digest}`) ?? null : null;

export function clearWithdrawReceipt(key: string): void {
  receipts.delete(key);
  unsaved.delete(key);
  removeBrowserStorage("local", prefix + key);
  removeBrowserStorage("session", prefix + key);
  try {
    if (recoveryValue(key)) document.cookie = `${recoveryName(key)}=; Max-Age=0; Path=/; Secure; SameSite=Strict`;
  } catch {
    // The usual session-storage path has no recovery cookie to clear.
  }
  flushPendingReload();
}

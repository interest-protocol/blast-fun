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

/** When it was first kept goes last, where an older page does not look. */
function receiptText(key: string, { requestId, digest, reservation }: Receipt): string {
  const [savedRequest, savedDigest, , , savedAt] = savedText(key)?.split(":") ?? [];
  const since = savedRequest === requestId && savedDigest === digest && savedAt ? savedAt : Date.now();
  return [requestId, digest, reservation?.sendByMs ?? "", reservation?.id ?? "", since].join(":");
}

function persistReceipts(): boolean {
  try {
    for (const key of unsaved) {
      const value = receiptText(key, receipts.get(key)!);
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
  // Every tab has to see it: another one would send the same withdrawal beside this one.
  if (writeBrowserStorage("local", storageName(key), receiptText(key, receipt))) unsaved.delete(key);
  else {
    unsaved.add(key);
    // A refresh of the page must not lose it either.
    persistReceipts();
  }
  flushPendingReload();
}

/**
 * The browser's receipt comes first, because another tab may have ended the one this page knows and sent a newer one.
 * What this page knows stays known until the withdrawal ends, also when the trader clears the browser's storage.
 */
export function readWithdrawReceipt(key: string): Receipt | null {
  const saved = unsaved.has(key) ? null : savedReceipt(key);
  if (saved) receipts.set(key, saved);
  return saved ?? receipts.get(key) ?? null;
}

/** A forced wallet change may have kept a recovery cookie. Pages from before every tab shared a receipt kept it in their tab, the oldest under the key itself. */
function savedText(key: string): string | undefined {
  let recovered: string | undefined;
  try {
    recovered = recoveryValue(key);
  } catch {
    // The usual storage still works when cookies cannot be read.
  }
  return recovered ?? readBrowserStorage("local", storageName(key)) ?? readBrowserStorage("session", storageName(key)) ?? readBrowserStorage("session", prefix + key) ?? undefined;
}

/** A signed withdrawal can run for two of Sui's days at most. A receipt outlives its tab, and must not hold back an equal withdrawal for ever. */
const KEPT_MS = 3 * 24 * 60 * 60 * 1000;

function savedReceipt(key: string): Receipt | null {
  const [requestId, digest, sendBy, id, savedAt] = savedText(key)?.split(":") ?? [];
  if (!requestId || !digest || !isValidTransactionDigest(digest)) return null;
  if (savedAt && Date.now() - Number(savedAt) > KEPT_MS) return null;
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

export const STILL_SENDING = "Your earlier withdrawal is still being sent, so nothing new was sent. If this stays, close other Blast tabs and reload this page.";
/** The withdrawals on their way from this tab without a digest yet, whichever window sent them. */
const sending = new Set<string>();

/**
 * Runs `send`, or answers null without running it while the same withdrawal is still on its way, from this tab or another:
 * a closed window forgets that one, another tab never knew it, and it would go out twice. An attempt with a digest sends
 * nothing new, so it always runs.
 */
export async function sendOnce<Result>(attempt: WithdrawAttempt, send: () => Promise<Result>): Promise<Result | null> {
  const { key } = attempt;
  if (attempt.digest !== null) return send();
  if (sending.has(key)) return null;
  sending.add(key);
  try {
    return await inOneTab(storageName(key), () => {
      // Another tab may have sent it since this press looked: then this one only asks after that.
      Object.assign(attempt, readWithdrawReceipt(key));
      return send();
    });
  } finally {
    sending.delete(key);
  }
}

/** Null while another tab holds `name`. The browser lets go of it when that tab closes or crashes. */
async function inOneTab<Result>(name: string, run: () => Promise<Result>): Promise<Result | null> {
  let begun = false;
  const begin = () => {
    begun = true;
    return run();
  };
  try {
    return await navigator.locks.request(name, { ifAvailable: true }, (lock) => lock ? begin() : null);
  } catch (error) {
    if (begun) throw error;
    // This browser has no locks: the withdrawal goes ahead, as it did before.
    return begin();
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
  removeBrowserStorage("local", storageName(key));
  removeBrowserStorage("session", storageName(key));
  removeBrowserStorage("session", prefix + key);
  try {
    if (recoveryValue(key)) document.cookie = `${recoveryName(key)}=; Max-Age=0; Path=/; Secure; SameSite=Strict`;
  } catch {
    // The usual storage has no recovery cookie to clear.
  }
  flushPendingReload();
}

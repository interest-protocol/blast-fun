import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { isValidTransactionDigest } from "@mysten/sui/utils";

import { browserStorage, readBrowserStorage, removeBrowserStorage, writeBrowserStorage } from "#web/lib/browser-storage.ts";

import type { WithdrawResult } from "./withdraw-flow.ts";

/** The gas reserved for one send. Blast's server starts that send before `sendByMs` (its own time), or never. */
export type SendReservation = Readonly<{ id: string; sendByMs: number }>;
type Receipt = Readonly<{ requestId: string; digest: string; reservation?: SendReservation }>;
const prefix = "blast:pending-withdrawal:";
const receipts = new Map<string, Receipt>();
/** When this browser first kept each send. */
const since = new Map<string, number>();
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

/** Where a receipt can be: in the recovery cookie, for every tab, or in the tab of a page from before every tab shared it. */
type Place = "cookie" | "local" | "session";
type Copy = Readonly<{ place: Place; name: string; receipt: Receipt | null; stamped: boolean }>;

function recoveryCookies(): string[][] {
  try {
    return typeof document === "undefined" ? [] : document.cookie.split("; ").filter((cookie) => cookie.startsWith(recoveryPrefix)).map((cookie) => cookie.split("="));
  } catch {
    // The usual storage still works when cookies cannot be read.
    return [];
  }
}

function readCopy(place: Place, name: string): Copy | null {
  const text = place === "cookie" ? recoveryCookies().find(([kept]) => kept === name)?.[1] : readBrowserStorage(place, name);
  if (!text) return null;
  const [requestId, digest, sendBy, id, savedAt] = text.split(":");
  if (!requestId || !digest || !isValidTransactionDigest(digest)) return { place, name, receipt: null, stamped: false };
  const sendByMs = Number(sendBy);
  const receipt = id && sendByMs > 0 ? { requestId, digest, reservation: { id, sendByMs } } : { requestId, digest };
  since.set(sendId(receipt), Math.min(keptSince(receipt), Number(savedAt) || Infinity));
  return { place, name, receipt, stamped: Number(savedAt) > 0 };
}

function removeCopy({ place, name }: Copy): void {
  if (place !== "cookie") return removeBrowserStorage(place, name);
  document.cookie = `${name}=; Max-Age=0; Path=/; Secure; SameSite=Strict`;
}

/** The browser's copies for `key`. The oldest pages kept one under the key itself. */
const copiesOf = (key: string): Copy[] =>
  ([["cookie", recoveryName(key)], ["local", storageName(key)], ["session", storageName(key)], ["session", prefix + key]] as const)
    .flatMap(([place, name]) => readCopy(place, name) ?? []);

/** When it was first kept goes last, where an older page does not look. */
const receiptText = (receipt: Receipt): string =>
  [receipt.requestId, receipt.digest, receipt.reservation?.sendByMs ?? "", receipt.reservation?.id ?? "", keptSince(receipt)].join(":");

function persistReceipts(): boolean {
  try {
    for (const key of unsaved) {
      const name = recoveryName(key);
      const value = receiptText(receipts.get(key)!);
      document.cookie = `${name}=${value}; Path=/; Secure; SameSite=Strict`;
      if (!recoveryCookies().some(([kept, text]) => kept === name && text === value)) return false;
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
  since.set(sendId(receipt), keptSince(receipt));
  // Every tab has to see it: another one would send the same withdrawal beside this one.
  if (writeBrowserStorage("local", storageName(key), receiptText(receipt))) unsaved.delete(key);
  else {
    unsaved.add(key);
    // A refresh of the page must not lose it either.
    persistReceipts();
  }
  flushPendingReload();
}

/** A signed withdrawal can run for two of Sui's days at most. A receipt outlives its tab, and must not hold back an equal withdrawal for ever. */
const KEPT_MS = 3 * 24 * 60 * 60 * 1000;
const sendId = ({ requestId, digest }: Sent) => `${requestId}:${digest}`;
const keptSince = (sent: Sent) => since.get(sendId(sent)) ?? Date.now();
/** The same for every copy, this page's own included: an open tab and a new one agree. */
const isOver = (sent: Sent) => Date.now() - keptSince(sent) > KEPT_MS;

/**
 * The newest receipt that still holds, because another tab may have ended the one this page knows and sent another.
 * What this page knows stays known until the withdrawal ends or is over, also when the trader clears the browser's storage.
 */
export function readWithdrawReceipt(key: string): Receipt | null {
  // One without a time is from an older page.
  const kept = copiesOf(key).sort((one, other) => Number(other.stamped) - Number(one.stamped)).flatMap(({ receipt }) => receipt ?? []);
  const own = receipts.get(key);
  const known = own ? unsaved.has(key) ? [own, ...kept] : [...kept, own] : kept;
  for (const receipt of known) if (isOver(receipt)) clearWithdrawReceipt(key, receipt);
  const newest = known.filter((receipt) => !isOver(receipt)).sort((one, other) => keptSince(other) - keptSince(one))[0] ?? null;
  if (newest) receipts.set(key, newest);
  return newest;
}

/** When a viewer leaves: takes away the receipts that are over, and hides whose the others are. Those may still go through, and that wallet must not send them again. */
export function forgetOldReceipts(): void {
  const names = (place: "local" | "session") => {
    try {
      return Object.keys(browserStorage(place) ?? {}).filter((name) => name.startsWith(prefix));
    } catch {
      return [];
    }
  };
  const copies = ([["cookie", recoveryCookies().map(([name]) => name!)], ["local", names("local")], ["session", names("session")]] as const)
    .flatMap(([place, kept]) => kept.flatMap((name) => readCopy(place, name) ?? []));
  for (const copy of copies) {
    if (!copy.receipt || isOver(copy.receipt)) removeCopy(copy);
    else if (copy.place === "session" && !copy.stamped) {
      const own = copy.name.slice(prefix.length);
      const isHidden = /^[0-9a-f]{64}$/.test(own);
      if (writeBrowserStorage("session", isHidden ? copy.name : storageName(own), receiptText(copy.receipt)) && !isHidden) removeCopy(copy);
    }
  }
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
  return last?.key === key && endOf(last) === null && !isOver(last) ? { ...last } : { key, requestId: crypto.randomUUID(), digest: null };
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
    if (known ? isSameSend(known, attempt) : endOf(attempt) === null && !isOver(attempt)) saveWithdrawReceipt(attempt.key, known ?? { requestId: attempt.requestId, digest, reservation });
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

/** An equal withdrawal sent since keeps its own receipt, wherever that is. */
const dropReceipt = (attempt: WithdrawAttempt): void => clearWithdrawReceipt(attempt.key, attempt);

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
  if (result.status === "sent") ends.set(sendId(attempt), result);
  dropReceipt(attempt);
}

/** That this send was sent, when this page heard so. */
export const endOf = (sent: Sent): WithdrawResult | null => ends.get(sendId(sent)) ?? null;

/** The same, when an answer that comes late says that nobody knows yet. */
export const knownEnd = ({ requestId }: WithdrawAttempt, result: WithdrawResult): WithdrawResult | null => result.status === "pending" ? endOf({ requestId, digest: result.digest }) : null;

/** Takes away every copy for `key`, or of this one send alone. */
export function clearWithdrawReceipt(key: string, sent?: Sent): void {
  const isIts = (receipt: Receipt | null) => !sent || isSameSend(receipt, sent);
  for (const copy of copiesOf(key)) if (isIts(copy.receipt)) removeCopy(copy);
  if (isIts(receipts.get(key) ?? null)) {
    receipts.delete(key);
    unsaved.delete(key);
  }
  flushPendingReload();
}

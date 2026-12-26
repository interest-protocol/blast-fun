import { browserStorage, writeBrowserStorage } from "#web/lib/browser-storage.ts";

/**
 * The browser record of a send whose outcome is not known yet, shared by the EVM
 * and Solana guards: it outlives the card and the tab, and one lock per wallet
 * keeps two cards from asking that wallet at once.
 */
const CHANGE = "blast:bridge-send-record";

export const SEND_RECORD_UNAVAILABLE = "bridge_send_unsecured";

export function sendRecordUnavailable() {
  return Object.assign(new Error("Cannot safely track the transfer"), { code: SEND_RECORD_UNAVAILABLE });
}

/** Whether a send stopped because it could not be recorded. ethers rebuilds a wallet provider's error and keeps ours under `error`. */
export function isSendRecordUnavailable(error: unknown): boolean {
  const { code, error: inner } = (error ?? {}) as { code?: unknown; error?: { code?: unknown } };
  return code === SEND_RECORD_UNAVAILABLE || inner?.code === SEND_RECORD_UNAVAILABLE;
}

export function subscribeSendRecords(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(CHANGE, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(CHANGE, onChange);
  };
}

export async function withSendLock<T>(key: string, work: () => Promise<T>, waitSignal?: AbortSignal): Promise<T> {
  // Closing the bridge or opening another tab must not start a second wallet prompt.
  if (!navigator.locks || !browserStorage("local")) throw sendRecordUnavailable();
  // Only terminal cleanup waits for a lock. User actions fail fast if another tab owns it.
  return navigator.locks.request(key, waitSignal ? { signal: waitSignal } : { ifAvailable: true }, (lock) => {
    if (!lock) throw sendRecordUnavailable();
    return work();
  });
}

/** Tell every card to read the records again: a press found one the card had not drawn yet. */
export function announceSendRecords() {
  window.dispatchEvent(new Event(CHANGE));
}

export function saveSendRecord(key: string, value: string) {
  if (!writeBrowserStorage("local", key, value)) throw sendRecordUnavailable();
  window.dispatchEvent(new Event(CHANGE));
}

export function dropSendRecord(key: string) {
  const storage = browserStorage("local");
  if (!storage) throw sendRecordUnavailable();
  storage.removeItem(key);
  window.dispatchEvent(new Event(CHANGE));
}

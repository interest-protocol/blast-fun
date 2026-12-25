import type { SocialSettingsResponse } from "@blast/core/web/contracts/settings.ts";

export const TRANSACTION_DELAY_SECONDS = 3;

// The original withdrawal switch is the existing private, default-false wire field.
// One preference covers every transaction, including the wallet's inline Undo.
export function transactionDelayEnabled(settings: Pick<SocialSettingsResponse, "withdrawal_undo">) {
  return settings.withdrawal_undo === true;
}

type Check = (action: string, signal?: AbortSignal) => boolean | Promise<boolean>;
let check: Check | undefined;

/** A press whose transaction is not at its countdown yet. Aborted: the trader stopped it. */
export type TransactionPress = AbortController;
/** The presses Escape still stops. */
const building = new Set<TransactionPress>();

/**
 * Runs a transaction from its press on. With the countdown switched on, Escape while the transaction is still being
 * built stops it as it does during the countdown: `run` hands `press` to `beforeTransaction`, which then says no.
 */
export async function fromPress<Result>(run: (press: TransactionPress) => Promise<Result>): Promise<Result> {
  const press = new AbortController();
  building.add(press);
  try {
    return await run(press);
  } finally {
    building.delete(press);
  }
}

/** Nothing is left to stop: a fee is being asked, or the trade had gone out before. Escape is the form's again. */
export function pastStopping(press: TransactionPress | undefined): void {
  if (press) building.delete(press);
}

/** The press goes on to build another transaction, so Escape stops it again. One that was stopped stays stopped. */
export function stoppable(press: TransactionPress | undefined): void {
  if (press && !press.signal.aborted) building.add(press);
}

/** Non-React transaction runners share the current document's account. Public wallet-only pages have no account. */
export function beforeTransaction(action: string, signal?: AbortSignal, ...presses: readonly (TransactionPress | undefined)[]) {
  presses.forEach(pastStopping);
  if (signal?.aborted || presses.some((press) => press?.signal.aborted)) return false;
  return check?.(action, signal) ?? true;
}

export type DelayedTransaction = Readonly<{
  action: string;
  cancel: () => void;
  proceed: () => void;
}>;

/** One visible request at a time. Never queue a second press behind the first. */
export function installTransactionDelay(
  enabled: boolean | undefined,
  show: (request: DelayedTransaction | null) => void,
  unavailable: () => void,
  account: AbortSignal,
) {
  let pending: DelayedTransaction | null = null;
  const ask: Check = (action, signal) => {
    if (pending || account.aborted) return false;
    if (enabled === false) return true;
    if (enabled === undefined) {
      unavailable();
      return false;
    }
    if (document.hidden) return false;
    const page = window.location.href;
    return new Promise<boolean>((resolve) => {
      const finish = (send: boolean) => {
        if (pending !== request) return;
        pending = null;
        account.removeEventListener("abort", cancel);
        signal?.removeEventListener("abort", cancel);
        window.removeEventListener("pagehide", cancel);
        document.removeEventListener("visibilitychange", cancel);
        show(null);
        resolve(send && !signal?.aborted && !account.aborted && !document.hidden && window.location.href === page);
      };
      const cancel = () => finish(false);
      const request = { action, cancel, proceed: () => finish(true) };
      pending = request;
      account.addEventListener("abort", cancel);
      signal?.addEventListener("abort", cancel);
      window.addEventListener("pagehide", cancel);
      document.addEventListener("visibilitychange", cancel);
      show(request);
    });
  };
  // Escape stops the countdown first, also before its window has the focus or is drawn: the form behind would close
  // and the trade still go out. Held down, the key repeats: that press has done its work and is not the form's.
  let stopping = false;
  const stopOnEscape = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    const repeats = stopping && event.repeat;
    stopping = repeats || pending !== null || building.size > 0;
    if (!stopping) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (repeats) return;
    if (pending) pending.cancel();
    else {
      for (const press of building) press.abort();
      building.clear();
    }
  };
  if (enabled) window.addEventListener("keydown", stopOnEscape, true);
  check = ask;
  return () => {
    window.removeEventListener("keydown", stopOnEscape, true);
    pending?.cancel();
    if (check === ask) check = undefined;
  };
}

import type { SocialSettingsResponse } from "@blast/core/web/contracts/settings.ts";

export const TRANSACTION_DELAY_SECONDS = 3;

// The original withdrawal switch is the existing private, default-false wire field.
// One preference covers every transaction, including the wallet's inline Undo.
export function transactionDelayEnabled(settings: Pick<SocialSettingsResponse, "withdrawal_undo">) {
  return settings.withdrawal_undo === true;
}

type Check = (action: string, signal?: AbortSignal) => boolean | Promise<boolean>;
let check: Check | undefined;

/** Non-React transaction runners share the current document's account. Public wallet-only pages have no account. */
export function beforeTransaction(action: string, signal?: AbortSignal) {
  if (signal?.aborted) return false;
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
        window.removeEventListener("keydown", stopOnEscape, true);
        document.removeEventListener("visibilitychange", cancel);
        show(null);
        resolve(send && !signal?.aborted && !account.aborted && !document.hidden && window.location.href === page);
      };
      const cancel = () => finish(false);
      // Escape stops the countdown first, also before its window has the focus: the form behind would close and the trade still go out.
      const stopOnEscape = (event: KeyboardEvent) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopImmediatePropagation();
        cancel();
      };
      const request = { action, cancel, proceed: () => finish(true) };
      pending = request;
      account.addEventListener("abort", cancel);
      signal?.addEventListener("abort", cancel);
      window.addEventListener("pagehide", cancel);
      window.addEventListener("keydown", stopOnEscape, true);
      document.addEventListener("visibilitychange", cancel);
      show(request);
    });
  };
  check = ask;
  return () => {
    pending?.cancel();
    if (check === ask) check = undefined;
  };
}

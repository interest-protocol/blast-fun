import { toast as sonner } from "sonner";

import { ToastBody, type ToastOptions } from "./ToastBody.tsx";
import styles from "./Toasts.module.css";
import { currentTransactionUrl } from "./use-wallet-explorer.ts";

export type ShowToast = (title: string, options?: ToastOptions) => void;

const PLAIN_MS = 3_600;
const LINK_MS = 7_000;
/** Long enough to read what happened and reach the explorer link. */
const TRANSACTION_MS = 10_000;

function toastLife({ life, tone, action, transaction, href }: ToastOptions): number {
  if (life !== undefined) return life;
  if (tone === "error" || tone === "pending" || action) return Infinity;
  if (transaction) return TRANSACTION_MS;
  return href ? LINK_MS : PLAIN_MS;
}

function toastClass({ tone, sub, href, action, transaction }: ToastOptions): string | undefined {
  // A transaction keeps one layout however it ended: only the icon and the words change.
  if (tone === "error" && !transaction) return styles.error;
  return sub || href || action || transaction ? styles.rich : undefined;
}

/**
 * Shows one toast in the shell's region, from an event handler or code outside React; a component
 * calls `useToast()`, which a `ToastRoute` can redirect. `dismissible: false` turns off sonner's
 * swipe to dismiss; the dismiss button and the timer still close it.
 */
export const showToast: ShowToast = (title, given = {}) => {
  const options = given.transaction ? { ...given, href: given.href ?? currentTransactionUrl(given.transaction.digest) } : given;
  const returnFocus = typeof document !== "undefined" && document.activeElement instanceof HTMLElement ? document.activeElement : null;
  sonner.custom((id) => <ToastBody id={id} options={options} returnFocus={returnFocus} title={title} />, {
    className: toastClass(options),
    dismissible: false,
    duration: toastLife(options),
    id: options.id,
  });
};

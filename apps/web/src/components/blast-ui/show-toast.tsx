import { toast as sonner } from "sonner";

import { playFeel } from "#web/components/blast-feel/feel-play.ts";
import styles from "./Toasts.module.css";
import { ToastBody, type ShowToast, type ToastOptions } from "./Toasts.tsx";
import { currentTransactionUrl } from "./use-wallet-explorer.ts";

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

/** A toast that is never drawn still answers `onShown`, so no control waits on it for good. */
const SHOWN_AT_LATEST_MS = 1_000;

function reportOnce(onShown: () => void): () => void {
  let reported = false;
  const report = () => {
    if (reported) return;
    reported = true;
    clearTimeout(latest);
    onShown();
  };
  const latest = setTimeout(report, SHOWN_AT_LATEST_MS);
  return report;
}

/** The viewer's own trade sounds with the toast that says how it ended, once for each transaction. */
function soundResult({ tone, transaction }: ToastOptions): void {
  if (transaction?.status !== "confirmed" || tone === "neutral") return;
  const kind = tone === "error" ? "error" : transaction.side;
  if (kind) playFeel({ kind }, transaction.digest ? { id: transaction.digest } : undefined);
}

/**
 * Shows one toast in the shell's region, from an event handler or code outside React; a component
 * calls `useToast()`, which a `ToastRoute` can redirect. A swipe closes it (sonner's `dismissible`),
 * as the dismiss button and the timer do. Work in progress has neither: its toast stays until it settles.
 */
export const showToast: ShowToast = (title, given = {}) => {
  const options = {
    ...given,
    href: given.href ?? currentTransactionUrl(given.transaction?.digest),
    onShown: given.onShown && reportOnce(given.onShown),
  };
  const returnFocus = typeof document !== "undefined" && document.activeElement instanceof HTMLElement ? document.activeElement : null;
  sonner.custom((id) => <ToastBody id={id} options={options} returnFocus={returnFocus} title={title} />, {
    className: toastClass(options),
    dismissible: options.tone !== "pending",
    duration: toastLife(options),
    id: options.id,
  });
  soundResult(options);
};

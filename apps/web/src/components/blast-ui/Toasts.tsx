"use client";

import { createContext, useContext, type FocusEvent, type ReactNode } from "react";
import clsx from "clsx";
import Link from "next/link";
import { toast as sonner, Toaster, type ToastClassnames } from "sonner";

import { AlertCircleIcon, CheckIcon, CloseIcon, ExternalIcon, InfoIcon } from "./Icons";
import { LoadingIndicator, Spinner } from "./LoadingIndicator";
import styles from "./Toasts.module.css";
import { toastCopy } from "./toast-copy.ts";
import { currentTransactionUrl } from "./use-wallet-explorer.ts";

/**
 * Every toast on the site (FEATURE-MAP §18), on sonner (OA-28): one region, bottom right above the
 * dock (centred above the tab bar on phones), one look and one motion, in a polite live region. The
 * live tape in the header shows everybody's trades and is not a toast.
 *
 * A transaction of the viewer's own passes `transaction`: a green check, what happened, and "View
 * transaction" on the explorer they chose. It stays 10 s, so there is time to open it.
 * A plain toast lives 3.6 s; errors, actions and work in progress stay until used, dismissed or settled.
 * The pointer over the stack pauses the timers. sonner keeps the list, the timers and the exit;
 * `Toasts.module.css` draws the toast and its motion.
 */
export type ToastOptions = Readonly<{
  sub?: string;
  titleContent?: ReactNode;
  /** The viewer's own transaction. `pending`: sent, and Sui does not show it yet. */
  transaction?: Readonly<{ digest: string | null; status: "confirmed" | "pending" }>;
  /** A link that is not the transaction on the viewer's explorer, which `transaction` already gives. */
  href?: string;
  link?: string;
  id?: string;
  /** `neutral`: a cancel, nothing happened and nothing failed; a muted info glyph, and it closes on its timer. */
  tone?: "error" | "pending" | "neutral";
  action?: Readonly<{ label: string; onClick: () => void }>;
  /** Milliseconds before it closes on its own, for an offer that must expire (an Undo); otherwise the tone decides. */
  life?: number;
}>;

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

const noop: ShowToast = () => undefined;
const ToastContext = createContext<ShowToast>(noop);

/** Shows a toast in the shell's live region (does nothing outside a shell). */
export function useToast(): ShowToast {
  return useContext(ToastContext);
}

/**
 * Sends the toasts of everything inside to `show` instead of the shell's region: a surface that
 * says the outcome in its own words (Home's one-tap buy) keeps a shared trade path from saying it twice.
 */
export function ToastRoute({ show, children }: Readonly<{ show: ShowToast; children: ReactNode }>) {
  return <ToastContext value={show}>{children}</ToastContext>;
}

/** sonner's two wrappers around a custom toast's markup take no box, so the gate's children lay out in the toast. */
const TOAST_CLASSES: ToastClassnames = { content: styles.contents, title: styles.contents };
/** No hotkey: sonner's Alt+T would take focus from a field where macOS types "†". */
const NO_HOTKEY: string[] = [];

/** Custom actions restore their trigger; Sonner would otherwise refocus the removed toast. */
function stopToasterFocusTracking(event: FocusEvent<HTMLElement>) {
  event.stopPropagation();
}

/** Hosts the toast region; the app shell mounts it once. */
export function ToastProvider({ children }: Readonly<{ children: ReactNode }>) {
  const outer = useContext(ToastContext);
  if (outer !== noop) return children;
  return (
    <ToastContext value={showToast}>
      {children}
      <Toaster
        className={styles.toasts}
        customAriaLabel="Notifications"
        expand
        gap={8}
        hotkey={NO_HOTKEY}
        position="bottom-right"
        toastOptions={{ unstyled: true, className: styles.toast, classNames: TOAST_CLASSES }}
        visibleToasts={3}
      />
    </ToastContext>
  );
}

function ToastLink({ href, label = "View transaction" }: Readonly<{ href: string; label?: string }>) {
  if (href.startsWith("/") && !href.startsWith("//")) {
    return <Link className={styles.link} href={href} prefetch={false}>{label}</Link>;
  }
  return (
    <a className={styles.link} href={href} rel="noopener noreferrer" target="_blank">
      {label}
      <ExternalIcon />
    </a>
  );
}

function ToastGlyph({ tone, transaction }: ToastOptions) {
  if (tone === "error") return <span className={clsx(styles.tick, styles.errorIcon)}><AlertCircleIcon /></span>;
  if (tone === "neutral") return <span className={clsx(styles.tick, styles.neutralIcon)}><InfoIcon /></span>;
  if (transaction?.status === "pending") return <span className={clsx(styles.tick, styles.neutralIcon)} data-toast-pending=""><Spinner /></span>;
  return <span className={styles.tick}><CheckIcon /></span>;
}

/** Shared feedback with an error icon and recovery action when requested. */
export function ToastBody({
  id,
  title,
  options,
  returnFocus,
}: Readonly<{ id: number | string; title: string; options: ToastOptions; returnFocus?: HTMLElement | null }>) {
  const dismiss = () => {
    sonner.dismiss(id);
    if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
  };
  if (options.tone === "pending") {
    return <>
      <LoadingIndicator label={title} />
      <span aria-hidden="true" className={styles.text}><b>{title}</b></span>
    </>;
  }
  return (
    <>
      <ToastGlyph {...options} />
      <span className={styles.text}>
        <b>{toastCopy(options.titleContent ?? title)}</b>
        {options.sub ? <span>{toastCopy(options.sub)}</span> : null}
        {options.href ? <ToastLink href={options.href} label={options.link} /> : null}
      </span>
      {options.action ? (
        <button className={styles.retry} onBlur={stopToasterFocusTracking} onClick={() => { dismiss(); options.action?.onClick(); }} onFocus={stopToasterFocusTracking} type="button">
          {options.action.label}
        </button>
      ) : null}
      {options.href || options.transaction || options.action || options.tone === "error" ? (
        <button aria-label="Dismiss" className={styles.close} onBlur={stopToasterFocusTracking} onClick={dismiss} onFocus={stopToasterFocusTracking} type="button">
          <CloseIcon />
        </button>
      ) : null}
    </>
  );
}

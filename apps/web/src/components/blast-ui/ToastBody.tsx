import type { FocusEvent, ReactNode } from "react";
import clsx from "clsx";
import Link from "next/link";
import { toast as sonner } from "sonner";

import { AlertCircleIcon, CheckIcon, CloseIcon, ExternalIcon, InfoIcon } from "./Icons";
import { LoadingIndicator, Spinner } from "./LoadingIndicator";
import styles from "./Toasts.module.css";
import { toastCopy } from "./toast-copy.ts";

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

/** Custom actions restore their trigger; Sonner would otherwise refocus the removed toast. */
function stopToasterFocusTracking(event: FocusEvent<HTMLElement>) {
  event.stopPropagation();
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

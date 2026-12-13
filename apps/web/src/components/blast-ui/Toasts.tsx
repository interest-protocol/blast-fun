"use client";

import clsx from "clsx";
import { createContext, useCallback, useContext, useLayoutEffect, useSyncExternalStore, type FocusEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { toast as sonner, Toaster, type ToastClassnames } from "sonner";

import { AlertCircleIcon, CheckIcon, CloseIcon, ExternalIcon, InfoIcon } from "./Icons";
import { LoadingIndicator } from "./LoadingIndicator";
import styles from "./Toasts.module.css";
import { serveShellToast } from "./kit/kit-toast-config.ts";
import { DiagnosticText } from "./DiagnosticText";

/**
 * Toasts (FEATURE-MAP §18), on sonner (OA-28): bottom right (centred above
 * the tab bar on phones), in a polite live region. A plain toast lives 3.6 s;
 * one with a subtitle or link is "rich", and one with a link lives 7 s with a
 * dismiss button. Pending toasts remain until the operation settles.
 * Errors and recovery actions remain until used or dismissed.
 * The pointer over the stack pauses the timers.
 * sonner keeps the list, the timers and the exit;
 * `Toasts.module.css` draws the gate's toast and its motion.
 */
export type ToastOptions = Readonly<{
  sub?: string;
  titleContent?: ReactNode;
  transaction?: Readonly<{ digest: string; side: "buy" | "sell"; status: "confirmed" | "pending" }>;
  href?: string;
  link?: string;
  id?: string;
  /** `neutral`: a cancel, nothing happened and nothing failed; a muted info glyph, and it closes on its timer. */
  tone?: "error" | "pending" | "neutral";
  action?: Readonly<{ label: string; onClick: () => void }>;
  /** Milliseconds before it closes on its own, for an offer that must expire (an Undo); otherwise the tone decides. */
  life?: number;
  /** Mobile claim feedback occupies space beside its result instead of floating over it. */
  mobileTargetId?: string;
}>;

export type ShowToast = (title: string, options?: ToastOptions) => void;

/**
 * Hands one toast to the shell's `<Toaster>`. `dismissible: false` turns off
 * sonner's swipe to dismiss, which the gate does not have; the dismiss button
 * and the timer still close it.
 */
const showToast: ShowToast = (title, options = {}) => {
  const life = toastDuration(options);
  const returnFocus = typeof document !== "undefined" && document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const inline = options.mobileTargetId && mobileTarget(options.mobileTargetId);
  sonner.custom((id) => options.mobileTargetId
    ? <PlacedToastBody id={id} options={options} returnFocus={returnFocus} title={title} />
    : <ToastBody id={id} options={options} returnFocus={returnFocus} title={title} />, {
    className: [options.tone === "error" ? styles.error : options.sub || options.href || options.action ? styles.rich : undefined, options.mobileTargetId ? styles.anchored : undefined].filter(Boolean).join(" ") || undefined,
    dismissible: false,
    // A placed row stays until it unmounts, except a neutral note, which closes on its timer as it does anywhere.
    duration: inline && options.tone !== "neutral" ? Infinity : life,
    position: options.mobileTargetId ? inline ? "top-center" : "bottom-right" : undefined,
    id: options.id,
    // Explicitly the shell's toaster: a create inside the frame a dismissed kit toast with this id still holds
    // merges into it and would keep its `toasterId`, so the toast would wait for the kit dock.
    toasterId: undefined,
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
 * says the outcome in its own words (Home's one-tap buy, through the kit toast) keeps a shared
 * trade path from saying it twice.
 */
export function ToastRoute({ show, children }: Readonly<{ show: ShowToast; children: ReactNode }>) {
  return <ToastContext value={show}>{children}</ToastContext>;
}

/** sonner's two wrappers around a custom toast's markup take no box, so the gate's children lay out in the toast. */
const TOAST_CLASSES: ToastClassnames = { content: styles.contents, title: styles.contents };
/** No hotkey: sonner's Alt+T would take focus from a field where macOS types "†". */
const NO_HOTKEY: string[] = [];

const toastDuration = (options: ToastOptions) => options.life ?? (options.tone === "error" || options.tone === "pending" || options.action ? Infinity : options.href ? 7000 : 3600);

const MOBILE_QUERY = "(max-width: 760px)";
const mobileTargets = new Map<string, HTMLElement>();
const targetListeners = new Set<() => void>();
function subscribeMobile(listener: () => void) {
  const media = window.matchMedia(MOBILE_QUERY);
  targetListeners.add(listener);
  media.addEventListener("change", listener);
  return () => { targetListeners.delete(listener); media.removeEventListener("change", listener); };
}
const isMobile = () => window.matchMedia(MOBILE_QUERY).matches;
const serverTarget = () => null;

/** Register the row's feedback slot and notify active results when it mounts or leaves. */
export function MobileToastTarget({ id, className }: Readonly<{ id: string; className?: string }>) {
  const register = useCallback((node: HTMLDivElement | null) => {
    if (node) mobileTargets.set(id, node);
    else mobileTargets.delete(id);
    targetListeners.forEach(listener => listener());
  }, [id]);
  return <div className={className} id={id} ref={register} />;
}

function mobileTarget(id: string): HTMLElement | null {
  return typeof document !== "undefined" && isMobile() ? mobileTargets.get(id) ?? null : null;
}

/** Retain Sonner's lifecycle while placing the one visible result in its mobile row. */
function PlacedToastBody(props: Parameters<typeof ToastBody>[0]) {
  const snapshot = useCallback(() => props.options.mobileTargetId ? mobileTarget(props.options.mobileTargetId) : null, [props.options.mobileTargetId]);
  const target = useSyncExternalStore(subscribeMobile, snapshot, serverTarget);
  useLayoutEffect(() => {
    const entry = sonner.getToasts().find(toast => toast.id === props.id);
    if (!entry || !("jsx" in entry) || !entry.jsx) return;
    const duration = target && props.options.tone !== "neutral" ? Infinity : toastDuration(props.options);
    // Separate the empty shells from floating messages so they add no stack gaps.
    const position = target ? "top-center" : "bottom-right";
    if (entry.duration !== duration || entry.position !== position) {
      const jsx = entry.jsx;
      sonner.custom(() => <>{jsx}</>, { id: props.id, duration, position });
    }
  }, [props.id, props.options, target]);
  if (!target) return <ToastBody {...props} />;
  return <>
    <span aria-hidden="true" data-inline-toast-placeholder />
    {createPortal(
      <ol className={clsx(styles.toasts, styles.inline)} data-sonner-toaster onBlur={stopToasterFocusTracking} onFocus={stopToasterFocusTracking}>
        <li aria-atomic="true" aria-live="polite" className={clsx(styles.toast, props.options.tone === "error" ? styles.error : styles.rich)} data-mounted="true" data-sonner-toast role="status">
          <ToastBody {...props} />
        </li>
      </ol>, target,
    )}
  </>;
}

/** Custom actions restore their trigger; Sonner would otherwise refocus the removed toast. */
function stopToasterFocusTracking(event: FocusEvent<HTMLElement>) {
  event.stopPropagation();
}

/** Hosts the toast region; the app shell mounts it once. */
export function ToastProvider({ children }: Readonly<{ children: ReactNode }>) {
  const outer = useContext(ToastContext);
  // Home's kit toast falls back to this region once Home's own dock has gone.
  useLayoutEffect(() => (outer === noop ? serveShellToast(showToast) : undefined), [outer]);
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
        visibleToasts={Infinity}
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
      <span className={options.tone === "error" ? `${styles.tick} ${styles.errorIcon}` : options.tone === "neutral" ? `${styles.tick} ${styles.neutralIcon}` : styles.tick}>
        {options.tone === "error" ? <AlertCircleIcon /> : options.tone === "neutral" ? <InfoIcon /> : <CheckIcon />}
      </span>
      <span className={styles.text}>
        <b>{options.titleContent ?? title}</b>
        {options.sub ? <span>{options.tone === "error" ? <DiagnosticText message={options.sub} /> : options.sub}</span> : null}
        {options.href ? <ToastLink href={options.href} label={options.link} /> : null}
      </span>
      {options.action ? (
        <button className={styles.retry} onBlur={stopToasterFocusTracking} onClick={() => { dismiss(); options.action?.onClick(); }} onFocus={stopToasterFocusTracking} type="button">
          {options.action.label}
        </button>
      ) : null}
      {options.href || options.action || options.tone === "error" ? (
        <button aria-label="Dismiss" className={styles.close} onBlur={stopToasterFocusTracking} onClick={dismiss} onFocus={stopToasterFocusTracking} type="button">
          <CloseIcon />
        </button>
      ) : null}
    </>
  );
}

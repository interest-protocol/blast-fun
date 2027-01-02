"use client";

import { createContext, useContext, useEffect, useLayoutEffect, useRef, type ComponentProps, type ComponentPropsWithRef, type FocusEvent, type ReactNode } from "react";
import clsx from "clsx";
import { toast as sonner, Toaster, type ToastClassnames } from "sonner";

import { AlertCircleIcon, CheckIcon, CloseIcon, ExternalIcon, InfoIcon } from "./Icons";
import { BoardAction } from "./kit/BoardAction.tsx";
import { LoadingIndicator, Spinner } from "./LoadingIndicator";
import { RouteLink as Link } from "./NavigationLink.tsx";
import { showToast } from "./show-toast.tsx";
import styles from "./Toasts.module.css";
import { toastCopy } from "./toast-copy.ts";
import { toastRegion } from "./toast-region.ts";

export type ToastCoin = Readonly<{ coinType: string; symbol: string; iconUrl?: string | null }>;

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
  /** The viewer's own transaction. `pending`: sent, and Sui does not show it yet. `side`: a trade, which sounds once confirmed. `coin`: what it traded. */
  transaction?: Readonly<{ digest: string | null; status: "confirmed" | "pending"; side?: "buy" | "sell"; coin?: ToastCoin }>;
  /** A link that is not the transaction on the viewer's explorer, which `transaction` already gives. */
  href?: string;
  link?: string;
  id?: string;
  /** `neutral`: a cancel, nothing happened and nothing failed; a muted info glyph, and it closes on its timer. */
  tone?: "error" | "pending" | "neutral";
  action?: Readonly<{ label: string; onClick: () => void }>;
  /** Something to do with what is confirmed, beside its link: "Copy link" for a coin's new name. The message stays, and keeps its time. */
  also?: Readonly<{ label: string; onClick: () => void }>;
  /** Milliseconds before it closes on its own, for an offer that must expire (an Undo); otherwise the tone decides. */
  life?: number;
  /**
   * Called once when this toast is on the page, and within a second when it never gets there (replaced, closed,
   * no region). A control that is busy until its result shows lets go here.
   */
  onShown?: () => void;
}>;

/** The id of every message about a copy: a second try replaces the first, also when the first one failed. */
export const COPY_TOAST = "copy-value";

export type ShowToast = (title: string, options?: ToastOptions) => void;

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

/** What the message of the viewer's own buy offers them beside its link: `confirmed` once Sui shows the trade, `dismiss` closes the message. */
export type AfterBuyProps = Readonly<{ coin: ToastCoin; confirmed: boolean; dismiss: () => void }>;
type RenderAfterBuy = (props: AfterBuyProps) => ReactNode;
const AfterBuyContext = createContext<RenderAfterBuy | null>(null);

/** sonner's two wrappers around a custom toast's markup take no box, so the gate's children lay out in the toast. */
const TOAST_CLASSES: ToastClassnames = { content: styles.contents, title: styles.contents };
/** No hotkey: sonner's Alt+T would take focus from a field where macOS types "†". */
const NO_HOTKEY: string[] = [];

/** Down, towards the edge it came from, or off either side: on a phone it stands in the middle. */
const SWIPE_AWAY: ComponentProps<typeof Toaster>["swipeDirections"] = ["bottom", "left", "right"];

/** Hosts the toast region; the app shell mounts it once. `renderAfterBuy` stands beside the link of the viewer's own buys. */
export function ToastProvider({ children, renderAfterBuy = null }: Readonly<{ children: ReactNode; renderAfterBuy?: RenderAfterBuy | null }>) {
  const outer = useContext(ToastContext);
  useEffect(() => toastRegion.isUp(), []);
  if (outer !== noop) return children;
  return (
    <ToastContext value={showToast}>
      {children}
      <AfterBuyContext value={renderAfterBuy}>
        <Toaster
          className={styles.toasts}
          customAriaLabel="Notifications"
          expand
          gap={GAP}
          hotkey={NO_HOTKEY}
          position="bottom-right"
          swipeDirections={SWIPE_AWAY}
          toastOptions={{ unstyled: true, className: styles.toast, classNames: TOAST_CLASSES }}
          visibleToasts={3}
        />
      </AfterBuyContext>
    </ToastContext>
  );
}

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

/** An action that reads as the message's link, beside it. */
export function ToastLinkButton(props: Omit<ComponentPropsWithRef<"button">, "className" | "onBlur" | "onFocus" | "style">) {
  return <BoardAction {...props} className={styles.link} onBlur={stopToasterFocusTracking} onFocus={stopToasterFocusTracking} surface="plain" />;
}

function ToastGlyph({ tone, transaction }: ToastOptions) {
  if (tone === "error") return <span className={clsx(styles.tick, styles.errorIcon)}><AlertCircleIcon /></span>;
  if (tone === "neutral") return <span className={clsx(styles.tick, styles.neutralIcon)}><InfoIcon /></span>;
  if (transaction?.status === "pending") return <span className={clsx(styles.tick, styles.neutralIcon)} data-toast-pending=""><Spinner /></span>;
  return <span className={styles.tick}><CheckIcon /></span>;
}

/** What is under a message's words: its link and what goes beside it. In the message of the viewer's own buy that is what comes after one. */
function ToastFoot({ href, link, transaction, tone, also, dismiss }: ToastOptions & Readonly<{ dismiss: () => void }>) {
  const renderAfterBuy = useContext(AfterBuyContext);
  const own = href ? <ToastLink href={href} label={link} /> : null;
  if (also) return <div className={styles.links}>{own}<ToastLinkButton onClick={also.onClick}>{also.label}</ToastLinkButton></div>;
  if (!own || !renderAfterBuy || transaction?.side !== "buy" || !transaction.coin || tone === "error") return own;
  return <div className={styles.links}>{own}{renderAfterBuy({ coin: transaction.coin, confirmed: transaction.status === "confirmed", dismiss })}</div>;
}

/** Reports that the toast is on the page; one that takes the place of another has its own `onShown`, so it reports too. */
function ReportShown({ onShown }: Readonly<{ onShown: () => void }>) {
  useEffect(onShown, [onShown]);
  return null;
}

/** Between two toasts, and between the lowest one and the button it clears. */
const GAP = 8;

/** What a message never covers: the coin page's Buy or Sell, what a form in a drawer or sheet pays with its button, and a phone's open menu. */
const CLEARED = [["--over-button", "#coin-trade [data-trade]"], ["--over-foot", "[data-toast-clear]"]] as const;
/** The boxes whose size says that one of those moved. */
const CLEARED_BOXES = "#coin-trade, [data-toast-clear]";

/** What can stand where the messages do, by the name `Toasts.module.css` reads. */
const AT_FOOT = [
  ["dock", "[data-shell-dock]"], ["trade", "[data-coin-trade-dock]"], ["launch", "[data-launch-page]"], ["bar", "[data-second-bar]"],
  ["tabs", "[data-coin-table-tabs]"], ["table", "[data-coin-table][data-up]"], ["news", "[data-held-news]"],
  ["dialog", '.k-dialog[role="dialog"]:not([aria-hidden="true"])'], ["sheet", "[data-trade-sheet]"],
] as const;

/** Says on the messages' list what the page has at its foot, for the room they leave. */
function markFoot(list: HTMLElement): void {
  const over = AT_FOOT.filter(([, what]) => document.querySelector(what)).map(([name]) => name).join(" ");
  if (list.dataset.over !== over) list.dataset.over = over;
}

/**
 * The messages keep their corner on a coin page, where Buy or Sell can stand in it: while they would cover that
 * button they stand right over it. Measured, since the card's height and the window's decide where the button is.
 */
function clearTradeButton(list: HTMLElement): void {
  markFoot(list);
  for (const [over] of CLEARED) list.style.removeProperty(over);
  const toasts = [...list.querySelectorAll<HTMLElement>('[data-sonner-toast]:not([data-removed="true"], [data-visible="false"])')];
  const stack = list.getBoundingClientRect();
  const height = toasts.reduce((sum, toast) => sum + toast.offsetHeight + GAP, 0);
  const top = stack.bottom - height;
  for (const [over, what] of CLEARED) {
    let foot = 0;
    for (const button of document.querySelectorAll(what)) {
      const { width, left, right, top: above, bottom } = button.getBoundingClientRect();
      if (width > 0 && right > stack.left && left < stack.right && bottom > top && above < stack.bottom) foot = Math.max(foot, Math.ceil(window.innerHeight - above) + GAP);
    }
    // Over a menu as tall as the screen it still has to be on it.
    if (foot) list.style.setProperty(over, `${Math.min(foot, Math.max(0, window.innerHeight - height))}px`);
  }
}

/**
 * While a message shows, the button can come under it: the page scrolls, the window or the card changes size, a form
 * slides in, or the trader opens another page. A bar or a dialog can come and go too. Looked at once a frame. Returns how to stop.
 */
function keepClear(list: HTMLElement): () => void {
  let frame = 0;
  let marking = 0;
  let boxes: ReadonlySet<Element> = new Set();
  const look = () => {
    clearTradeButton(list);
    const now = new Set(document.querySelectorAll(CLEARED_BOXES));
    for (const box of boxes) if (!now.has(box)) sizes.unobserve(box);
    for (const box of now) if (!boxes.has(box)) sizes.observe(box);
    boxes = now;
  };
  const moved = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(look);
  };
  const bars = new MutationObserver(() => {
    cancelAnimationFrame(marking);
    marking = requestAnimationFrame(() => markFoot(list));
  });
  bars.observe(document.body, { subtree: true, childList: true, attributeFilter: ["data-up", "aria-hidden"] });
  // A card that leaves with its page is a new size too, and the page says when the next one has its own.
  const sizes = new ResizeObserver(moved);
  sizes.observe(document.body);
  window.addEventListener("scroll", moved, { capture: true, passive: true });
  window.addEventListener("resize", moved);
  window.addEventListener("transitionend", moved);
  return () => {
    cancelAnimationFrame(frame);
    cancelAnimationFrame(marking);
    bars.disconnect();
    sizes.disconnect();
    window.removeEventListener("scroll", moved, { capture: true });
    window.removeEventListener("resize", moved);
    window.removeEventListener("transitionend", moved);
  };
}

const listOf = (words: HTMLElement | null) => words?.closest<HTMLElement>("[data-sonner-toaster]") ?? null;

/** A message's words. On every render of them: a message that grows, or a second one, can reach the trade button too. */
function ToastWords(props: ComponentPropsWithRef<"span">) {
  const words = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const list = listOf(words.current);
    if (list) clearTradeButton(list);
  });
  useEffect(() => {
    const list = listOf(words.current);
    return list ? keepClear(list) : undefined;
  }, []);
  return <span {...props} className={styles.text} ref={words} />;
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
  const report = options.onShown ? <ReportShown onShown={options.onShown} /> : null;
  if (options.tone === "pending") {
    return <>
      {report}
      <LoadingIndicator label={title} />
      <ToastWords aria-hidden="true"><b>{title}</b></ToastWords>
    </>;
  }
  return (
    <>
      {report}
      <ToastGlyph {...options} />
      <ToastWords>
        <b>{toastCopy(options.titleContent ?? title)}</b>
        {options.sub ? <span>{toastCopy(options.sub)}</span> : null}
        <ToastFoot {...options} dismiss={dismiss} />
      </ToastWords>
      {options.action ? (
        <BoardAction className={styles.retry} onBlur={stopToasterFocusTracking} onClick={() => { dismiss(); options.action?.onClick(); }} onFocus={stopToasterFocusTracking} surface="plain">
          {options.action.label}
        </BoardAction>
      ) : null}
      {options.href || options.transaction || options.action || options.tone === "error" ? (
        <BoardAction aria-label="Dismiss" className={styles.close} onBlur={stopToasterFocusTracking} onClick={dismiss} onFocus={stopToasterFocusTracking} surface="plain">
          <CloseIcon />
        </BoardAction>
      ) : null}
    </>
  );
}

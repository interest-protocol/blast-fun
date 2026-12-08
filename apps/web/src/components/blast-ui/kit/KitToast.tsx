"use client";

import clsx from "clsx";
import Link from "next/link";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { toast, Toaster, type ToastClassnames } from "sonner";

import { InfoIcon } from "../Icons.tsx";
import { AlertIcon, CheckIcon } from "./icons-overlay.tsx";
import styles from "./KitToast.module.css";

/**
 * The kit's own sonner toaster. Toasts fired with this `toasterId` render
 * only there, and the app's existing `<Toaster>` (no id) keeps rendering only
 * untargeted toasts, so the two never mix.
 */
export const KIT_TOASTER_ID = "kit";

/** kit.css's phone breakpoint, where the toast is the full-width `.lg`. */
const PHONE = "(max-width: 760px)";

/** The board's toast lives 3.6 s; the pointer over it pauses the timer (sonner's own hover pause). */
const LIFE_MS = 3600;

export type KitToastAction = Readonly<{ label: string; href: string; target?: "_blank"; ariaLabel?: string } | { label: string; onClick: () => void }>;

export type KitToastContent = Readonly<{
  /** The glyph's colour: `ok` green (the default), `err` red, `neutral` muted (a cancel: nothing happened, nothing failed). */
  tone?: "ok" | "err" | "neutral";
  /** The glyph: a check for `ok`, an alert for `err` and an info circle for `neutral` by default. Give your own its tone class: `<BellIcon className="ok" />`. */
  icon?: ReactNode;
  /** One line: "Bought <KitToastStrong>MOON</KitToastStrong> for 10 SUI". Ellipsised when long. */
  text: ReactNode;
  /** Tabular figures, for a line with amounts. */
  num?: boolean;
  /** Keep a longer message readable at phone widths. */
  wrapText?: boolean;
  /** The pill on the right (`.k-toast-act`): a link ("View") or an action. Either closes the toast. */
  action?: KitToastAction;
}>;

type ViewProps = KitToastContent &
  Readonly<{
    /** `.lg`: the phone toast, full width and 56 px tall. */
    lg?: boolean;
    /** Closes the toast when its action is used. */
    onAction?: () => void;
  }>;

/** The ticker or coin in a toast line, weighted as the board's (600). */
export function KitToastStrong({ children }: Readonly<{ children: ReactNode }>) {
  return <span className={styles.strong}>{children}</span>;
}

/**
 * The board's toast (`.k-glass-thick.k-toast`). Inside sonner it plays
 * kit.css's exit: sonner marks its row `data-removed` and waits 200 ms before
 * unmounting, and the toast answers with `aria-hidden`, which runs
 * `k-toast-out` (0.16 s). Outside sonner (a static example) it just renders.
 */
export function KitToastView({ tone = "ok", icon, text, num = false, wrapText = false, action, lg = false, onAction }: ViewProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    const row = ref.current?.closest("[data-sonner-toast]");
    if (!row) return;
    const sync = () => setLeaving(row.getAttribute("data-removed") === "true");
    const observer = new MutationObserver(sync);
    observer.observe(row, { attributes: true, attributeFilter: ["data-removed"] });
    return () => observer.disconnect();
  }, []);

  const glyph = icon ?? (tone === "err" ? <AlertIcon className="err" /> : tone === "neutral" ? <InfoIcon className={styles.neutral} /> : <CheckIcon className="ok" />);
  return (
    <div aria-hidden={leaving ? true : undefined} className={clsx("k-glass-thick k-toast", lg && "lg")} ref={ref}>
      {glyph}
      <span className={clsx("k-toast-text", wrapText && styles.wrapped, num && "num")}>{text}</span>
      {action === undefined ? null : "href" in action ? (
        <Link aria-label={action.ariaLabel} className="k-toast-act" href={action.href} onClick={onAction} rel={action.target && "noopener noreferrer"} target={action.target}>
          {action.label}
        </Link>
      ) : (
        <button
          className="k-toast-act"
          onClick={() => {
            onAction?.();
            action.onClick();
          }}
          type="button"
        >
          {action.label}
        </button>
      )}
    </div>
  );
}

type KitToastOptions = Readonly<{
  /** Reuse an id to replace a toast in place (a second buy updates the first). */
  id?: string;
  /** Milliseconds; `Infinity` keeps it until its action or `toast.dismiss(id)`. Default 3.6 s. */
  duration?: number;
  /** The phone toast. Defaults to whether the viewport is phone-wide when it fires. */
  lg?: boolean;
  position?: "top-center";
}>;

/**
 * Fires one kit toast into {@link KitToaster}. Returns sonner's id, for
 * `toast.dismiss(id)` from `sonner`.
 */
export function kitToast(content: KitToastContent, { id, duration = LIFE_MS, lg = window.matchMedia(PHONE).matches, position }: KitToastOptions = {}) {
  return toast.custom((toastId) => <KitToastView {...content} lg={lg} onAction={() => toast.dismiss(toastId)} />, {
    toasterId: KIT_TOASTER_ID,
    id,
    duration,
    position,
    // The board's toast has no swipe; its timer, its action and `toast.dismiss` close it.
    dismissible: false,
  });
}

/** sonner's two wrappers around a custom toast take no box, so the toast lays out in the dock. */
const PARTS: ToastClassnames = { content: styles.contents, title: styles.contents };
/** No hotkey: sonner's Alt+T would take focus from a field where macOS types "†". */
const NO_HOTKEY: string[] = [];

type KitToasterProps = Readonly<{
  /** Px from the viewport's bottom to the toast on desktop: above the bottom bar. Default 24. */
  offset?: number;
  /** The same on phones: above the tab bar. Default 84. */
  phoneOffset?: number;
}>;

/**
 * The board's toast dock (`.k-toast-dock`): one toast at a time, centred near
 * the bottom; full width on phones. Mount once inside the Blast UI root; sonner
 * keeps the queue, timers and hover pause. sonner sets the dock's style only
 * on the client, once a toast exists.
 */
export function KitToaster({ offset = 24, phoneOffset = 84 }: KitToasterProps) {
  const style = { "--k-dock-b": `${offset}px`, "--k-dock-b-lg": `${phoneOffset}px` } as CSSProperties;
  return (
    <div data-kit="">
      <Toaster
        className={clsx("k-toast-dock", styles.dock)}
        containerAriaLabel="Notifications"
        duration={LIFE_MS}
        hotkey={NO_HOTKEY}
        id={KIT_TOASTER_ID}
        position="bottom-center"
        style={style}
        toastOptions={{ unstyled: true, className: styles.row, classNames: PARTS }}
        visibleToasts={1}
      />
    </div>
  );
}

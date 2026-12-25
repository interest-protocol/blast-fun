"use client";
import clsx from "clsx";
import { hoverExcerpt } from "#web/lib/hover-text.ts";
import { KitButton } from "./kit/KitButton.tsx";
import { IconButton } from "./kit/IconButton.tsx";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { CheckIcon, CopyIcon } from "./Icons";
import { HoverTip } from "./kit/HoverTip.tsx";
import { COPY_TOAST, useToast } from "./Toasts";
import styles from "./CopyButton.module.css";

/** The success word; the label also reserves its width through `data-copied-label`, so the two never drift. */
const COPIED = "Copied";
/** How long every copy sign holds its check. */
const COPIED_MS = 1800;
/** Only an acknowledged clipboard write may show success. */
type CopyAction = () => boolean | void | Promise<boolean | void>;

/**
 * The copied state: success shows only for an acknowledged write, and a throw becomes the
 * failure toast (`notifyFailure`, default the shell's toast).
 */
export function useCopy(onCopy: CopyAction, failureMessage: string, notifyFailure?: (message: string) => void, holdMs = COPIED_MS) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef(false);
  const mounted = useRef(false);
  const shellToast = useToast();
  const toast = notifyFailure ?? shellToast;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (timer.current !== null) clearTimeout(timer.current);
    };
  }, []);
  async function copy() {
    if (pending.current) return;
    pending.current = true;
    if (timer.current !== null) clearTimeout(timer.current);
    setCopied(false);
    let success = false;
    try {
      success = await onCopy() === true;
    } catch {
      if (mounted.current) toast(failureMessage, { id: COPY_TOAST, tone: "error", life: 7000 });
    }
    pending.current = false;
    if (!success || !mounted.current) return;
    setCopied(true);
    timer.current = setTimeout(() => setCopied(false), holdMs);
  }
  return { copied, copy };
}

/**
 * The visible label: a text label turns to the success word (`done`, default "Copied") in place, its width held by the
 * longer of the two.
 */
export function CopyLabel({ copied, children, done = COPIED, center = false }: Readonly<{
  copied: boolean; children: ReactNode; done?: string;
  /** Centre the shorter word in the reserved width, for a success word much longer than the label ("Share", "Link copied"). */
  center?: boolean;
}>) {
  const text = typeof children === "string" ? children : undefined;
  return <span className={clsx(styles.label, center && styles.center)} data-label={text} data-copied-label={text === undefined ? undefined : done}>{copied && text !== undefined ? done : children}</span>;
}

/**
 * `variant`: `text` (default) is the quiet glyph with an optional label; `default` is
 * the filled chip that reads "Copy" with no glyph, keeping the glyph only
 * when it has no label; `primary` is the context's one action with its glyph (Invite).
 * With no words it is the copy sign, or an icon button when `icon` says what is copied.
 * `size`: xs 32 (default), sm 36, md 40, as the kit's buttons.
 */
export function CopyButton({ onCopy, label, title = label, children, className, disabled = false, variant = "text", size = "xs", failureMessage = "Copying is blocked here. Select the address instead.", icon, tip }: Readonly<{
  onCopy: CopyAction;
  /** What is copied, when the copy glyph would not say it: a link icon for a page's address. Turns into the check the same way. */
  icon?: ReactNode;
  /** A styled hover note in place of the browser's slow title: what the button copies, "Copy link: blast.fun/c/7Qm2xK". */
  tip?: string;
  label: string;
  title?: string;
  children?: ReactNode;
  className?: string;
  disabled?: boolean;
  failureMessage?: string;
  variant?: "text" | "default" | "primary";
  size?: "xs" | "sm" | "md";
}>) {
  const { copied, copy } = useCopy(onCopy, failureMessage);
  const glyph = <CopyGlyph copied={copied} icon={icon} />;
  const props = {
    size, className, disabled,
    "aria-label": copied ? COPIED : label,
    "data-copied": copied || undefined,
    title: tip ? undefined : copied ? COPIED : hoverExcerpt(title),
    onClick: () => { void copy(); },
  };
  const control = children === undefined
    ? icon ? <IconButton {...props} tone={variant === "text" ? "muted" : "raised"}>{glyph}</IconButton>
      : <CopySign className={className} copied={copied} disabled={disabled} label={props["aria-label"]} onCopy={props.onClick} title={props.title} />
    : <KitButton {...props} icon={variant === "default" ? undefined : glyph} variant={variant}><CopyLabel copied={copied}>{children}</CopyLabel></KitButton>;
  return (
    <>
      {tip ? <HoverTip say={tip}>{control}</HoverTip> : control}
      <CopyStatus copied={copied} />
    </>
  );
}

/**
 * The one copy sign: a small quiet glyph after a name or address, with a finger-sized press on touch.
 * `inline` is the 22 px slot of a coin row on Home; `avatar` and `tile` cover the picture beside them.
 */
export function CopySign({ copied, label, title, size = "row", className, onCopy, disabled, tabIndex }: Readonly<{
  copied: boolean;
  label: string;
  title?: string;
  size?: CopySignSize;
  className?: string;
  onCopy: () => void;
  disabled?: boolean;
  /** -1 inside a composite widget (a listbox option) whose own keyboard model owns focus. */
  tabIndex?: number;
}>) {
  return <button
    aria-label={label}
    className={clsx("lr2-cp", styles.sign, size !== "inline" && styles[size], className)}
    data-copied={copied || undefined}
    disabled={disabled}
    onClick={(event) => {
      // It never triggers the link or the row around it.
      event.preventDefault();
      event.stopPropagation();
      onCopy();
    }}
    // On iOS a listbox option picks on mouseup.
    onMouseUp={(event) => event.stopPropagation()}
    tabIndex={tabIndex}
    title={title}
    type="button"
  ><CopyGlyph copied={copied} /></button>;
}
export type CopySignSize = "inline" | "row" | "avatar" | "tile";

/** The copy glyph that turns into a check in place (Reduce Motion: an instant swap). */
export function CopyGlyph({ copied, icon }: Readonly<{ copied: boolean; icon?: ReactNode }>) {
  return (
    <span aria-hidden="true" className={styles.icon}>
      <span data-visible={!copied}>{icon ?? <CopyIcon />}</span>
      <span data-visible={copied}><CheckIcon strokeWidth={2.6} /></span>
    </span>
  );
}

/** Announces a copy to screen readers, since no toast does. */
export function CopyStatus({ copied }: Readonly<{ copied: boolean }>) {
  return <span className={styles.status} role="status">{copied ? "Copied to clipboard" : ""}</span>;
}

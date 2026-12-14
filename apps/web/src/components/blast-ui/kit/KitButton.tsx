"use client";

import { LoadingIndicator } from "../LoadingIndicator.tsx";
import { ActionButton } from "./ActionButton.tsx";
import clsx from "clsx";
import { RouteLink as Link } from "../NavigationLink.tsx";
import type { ComponentPropsWithRef, ReactNode } from "react";

import { CheckIcon } from "./icons.tsx";
import { KeyChip } from "./KeyChip.tsx";
import { Spinner } from "./Spinner.tsx";
import styles from "./KitButton.module.css";

type KitButtonLook = {
  /**
   * `default`: the raised grey pill. `primary`: pink (`.pri`). `line`:
   * outlined (`.line`). `text`: no fill (`.txt`).
   */
  variant?: "default" | "primary" | "line" | "text";
  /** Red text (`.danger`) for a destructive action. */
  danger?: boolean;
  /** `xs` 32, `sm` 36, `md` 40 (the default), `lg` 44, `xl` 48 px tall. */
  size?: "xs" | "sm" | "md" | "lg" | "xl";
  /** `.block`: full width. */
  block?: boolean;
  /** Grow to keep a long action label or asset name readable. */
  wrap?: boolean;
  /** `.start`: content to the left, for a wide row-like button. */
  start?: boolean;
  /** A leading icon from `kit/icons.tsx`. Give it `className="k-ico"` when the button can be busy or done, so the ring or check replaces it. */
  icon?: ReactNode;
  /** The desktop hotkey chip after the label; the shortcut itself goes in `aria-keyshortcuts`. */
  hotkey?: string;
  children?: ReactNode;
};

function classes(
  {
    variant = "default",
    danger = false,
    size = "md",
    block = false,
    wrap = false,
    start = false,
  }: KitButtonLook,
  done: boolean,
  className?: string,
) {
  return clsx(
    "k-btn",
    variant === "primary" && "pri",
    variant === "line" && "line",
    variant === "text" && "txt",
    danger && "danger",
    size !== "md" && size,
    block && "block",
    wrap && styles.wrap,
    start && "start",
    done && "is-ok",
    className,
  );
}

export type KitButtonProps = Omit<
  ComponentPropsWithRef<"button">,
  "style" | "children"
> &
  KitButtonLook & {
    /** Optional explanation, e.g. focus the first incomplete field. Never submits. */
    onUnavailablePress?: () => void;
  } & (
    /** Show a ring while busy and a check on completion. Both block additional presses. */
    | { status?: "idle" | "busy" | "done"; loading?: never; loadingLabel?: never }
    /** Label the pending state when it needs a spoken explanation. */
    | { status?: never; loading: boolean; loadingLabel: string }
  );

/**
 * The board's labelled action (`.k-btn`). A native button; an unavailable
 * action that must stay focusable takes `aria-disabled`, which the kit
 * greys and this component keeps from firing.
 */
export function KitButton({
  variant,
  danger,
  size,
  block,
  wrap,
  start,
  icon,
  hotkey,
  status,
  loading,
  loadingLabel,
  onUnavailablePress,
  className,
  children,
  type = "button",
  ...props
}: KitButtonProps) {
  return (
    <ActionButton
      {...props}
      onUnavailablePress={onUnavailablePress}
      focusableDisabled={!props.disabled && !loading}
      aria-busy={loading || (status === undefined ? props["aria-busy"] : status === "busy")}
      aria-disabled={status === "done" || props["aria-disabled"] || undefined}
      className={classes(
        { variant, danger, size, block, wrap, start },
        status === "done",
        className,
      )}
      type={type}
    >
      {status === "busy" ? <Spinner weight="thin" /> : null}
      {status === "done" ? <CheckIcon className={clsx("k-ok", styles.success)} weight="thin" /> : null}
      {icon}
      {loading ? <LoadingIndicator label={loadingLabel}>{children}</LoadingIndicator> : children}
      {hotkey ? <KeyChip>{hotkey}</KeyChip> : null}
    </ActionButton>
  );
}

export type KitButtonLinkProps = Omit<
  ComponentPropsWithRef<typeof Link>,
  "style" | "children"
> &
  KitButtonLook & { compactOnPhone?: boolean };

/** A place that looks like an action (Launch, Portfolio): the same look, link semantics. */
export function KitButtonLink({
  compactOnPhone,
  variant,
  danger,
  size,
  block,
  wrap,
  start,
  icon,
  hotkey,
  className,
  children,
  ...props
}: KitButtonLinkProps) {
  return (
    <Link
      {...props}
      className={classes(
        { variant, danger, size, block, wrap, start },
        false,
        clsx(className, compactOnPhone && styles.compactOnPhone),
      )}
    >
      {icon}
      {children}
      {hotkey ? <KeyChip>{hotkey}</KeyChip> : null}
    </Link>
  );
}

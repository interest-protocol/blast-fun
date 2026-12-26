"use client";

import { ActionButton, type ActionButtonPresses } from "./ActionButton.tsx";
import clsx from "clsx";
import { IntentLink, RouteLink } from "../NavigationLink.tsx";
import type { ComponentPropsWithRef, ReactNode } from "react";

import { CheckIcon } from "../Icons.tsx";
import { KeyChip } from "./KeyChip.tsx";
import { Spinner } from "./Spinner.tsx";
import styles from "./KitButton.module.css";

type KitButtonLook = {
  /**
   * `default`: grey, for every action that is not the main one. `primary`: pink (`.pri`), one on a screen.
   * `text`: no fill (`.txt`), for a small action inside a line. `line` is the default until the trade and
   * presale pages stop passing it.
   */
  variant?: "default" | "primary" | "text" | "line";
  /** Red text (`.danger`) for a destructive action. */
  danger?: boolean;
  /** Two heights: 36 px, and `lg` 48 for the action that ends a form or a sheet. The other names draw one of the two. */
  size?: "xs" | "sm" | "md" | "lg" | "xl";
  /** `.block`: full width. */
  block?: boolean;
  /** Grow to keep a long action label or asset name readable. */
  wrap?: boolean;
  /** `.start`: content to the left, for a wide row-like button. */
  start?: boolean;
  /** A leading icon from `Icons.tsx`. Give it `className="k-ico"` when the button can be done, so the check replaces it. */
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
    variant === "text" && "txt",
    danger && "danger",
    (size === "lg" || size === "xl") && "lg",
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
  KitButtonLook & ActionButtonPresses & {
    /** Working: a ring takes the words' place and the button keeps its size. Presses wait. */
    loading?: boolean;
    /** What it is doing, read out and named while it works ("Claiming"). */
    loadingLabel?: string;
    /** Leaves with the trade page's files, which still pass it: `busy` is `loading`. */
    status?: "idle" | "busy";
    /** It worked: a check before the words. Presses do nothing. */
    done?: boolean;
  };

/**
 * The board's labelled action (`.k-btn`). A native button; an unavailable
 * action that must stay focusable takes `aria-disabled`, which the kit
 * greys and this component keeps from firing. A loading button keeps the focus
 * the same way, so a keyboard does not lose its place.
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
  loading: asked,
  loadingLabel,
  done = false,
  className,
  children,
  type = "button",
  ...props
}: KitButtonProps) {
  const loading = asked ?? status === "busy";
  return (
    <ActionButton
      {...props}
      focusableDisabled={!props.disabled}
      aria-busy={loading || props["aria-busy"] || undefined}
      aria-disabled={done || props["aria-disabled"] || undefined}
      aria-label={loading && loadingLabel ? loadingLabel : props["aria-label"]}
      className={classes(
        { variant, danger, size, block, wrap, start },
        done,
        clsx(loading && styles.loading, className),
      )}
      type={type}
    >
      {loading ? <span className={styles.ring}><Spinner /></span> : null}
      {done ? <CheckIcon className={clsx("k-ok", styles.success)} /> : null}
      {icon}
      {children}
      {loading && loadingLabel ? <span aria-label={loadingLabel} className="vh" role="status">{loadingLabel}</span> : null}
      {hotkey ? <KeyChip>{hotkey}</KeyChip> : null}
    </ActionButton>
  );
}

export type KitButtonLinkProps = Omit<
  ComponentPropsWithRef<typeof RouteLink>,
  "style" | "children"
> &
  KitButtonLook & {
    /** A phone shows the icon alone, so the title beside it keeps its room. Give the link an `aria-label`. */
    iconOnPhone?: boolean;
    /** Load the page ahead only once the trader points at the link or focuses it, for a link in a long list. */
    intent?: boolean;
  };

/** A place that looks like an action (Launch, Portfolio): the same look, link semantics. */
export function KitButtonLink({
  iconOnPhone,
  intent = false,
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
  const Link = intent ? IntentLink : RouteLink;
  return (
    <Link
      {...props}
      className={classes(
        { variant, danger, size, block, wrap, start },
        false,
        clsx(className, iconOnPhone && styles.iconOnPhone),
      )}
    >
      {icon}
      {iconOnPhone ? <span className={styles.words}>{children}</span> : children}
      {hotkey ? <KeyChip>{hotkey}</KeyChip> : null}
    </Link>
  );
}

/** "Try again" on a page the server could not read. It loads the whole page again, so it works before any script does. */
export function KitReloadLink({ children, href, size }: Readonly<{ children: string; href: string; size?: KitButtonLook["size"] }>) {
  return <a className={classes({ size }, false)} href={href}>{children}</a>;
}

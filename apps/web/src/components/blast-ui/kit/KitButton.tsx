"use client";

import clsx from "clsx";
import { RouteLink as Link } from "../NavigationLink.tsx";
import type { ComponentPropsWithRef, MouseEvent, ReactNode } from "react";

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
    /**
     * An action with a pending life: `busy` shows the thin ring and blocks
     * presses (`aria-busy`), `done` swaps the face for a green check
     * (`.is-ok`). Leave it out for an instant action.
     */
    status?: "idle" | "busy" | "done";
  };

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
  start,
  icon,
  hotkey,
  status,
  className,
  children,
  type = "button",
  onClick,
  ...props
}: KitButtonProps) {
  const blocked =
    status === "busy" ||
    status === "done" ||
    props["aria-disabled"] === true ||
    props["aria-disabled"] === "true";
  return (
    <button
      {...props}
      aria-busy={status === undefined ? undefined : status === "busy"}
      className={classes(
        { variant, danger, size, block, start },
        status === "done",
        className,
      )}
      onClick={(event: MouseEvent<HTMLButtonElement>) => {
        if (blocked) {
          event.preventDefault();
          return;
        }
        onClick?.(event);
      }}
      type={type}
    >
      {status === "busy" ? <Spinner weight="thin" /> : null}
      {status === "done" ? <CheckIcon className={clsx("k-ok", styles.success)} weight="thin" /> : null}
      {icon}
      {children}
      {hotkey ? <KeyChip>{hotkey}</KeyChip> : null}
    </button>
  );
}

export type KitButtonLinkProps = Omit<
  ComponentPropsWithRef<typeof Link>,
  "style" | "children"
> &
  KitButtonLook;

/** A place that looks like an action (Launch, Portfolio): the same look, link semantics. */
export function KitButtonLink({
  variant,
  danger,
  size,
  block,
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
        { variant, danger, size, block, start },
        false,
        className,
      )}
    >
      {icon}
      {children}
      {hotkey ? <KeyChip>{hotkey}</KeyChip> : null}
    </Link>
  );
}

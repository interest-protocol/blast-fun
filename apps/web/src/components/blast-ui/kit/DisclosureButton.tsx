"use client";

import clsx from "clsx";
import type { ComponentPropsWithRef, ReactNode } from "react";

import { ControlChevron } from "../ControlChevron.tsx";
import styles from "../Controls.module.css";
import { ActionButton } from "./ActionButton.tsx";
import { BoardAction } from "./BoardAction.tsx";
import own from "./DisclosureButton.module.css";

type AccessibleName = { "aria-label": string; "aria-labelledby"?: string } | { "aria-labelledby": string; "aria-label"?: string };

type DisclosureButtonProps = Omit<ComponentPropsWithRef<"button">, "style" | "children"> & {
  /** `ghost`: no fill until it is pointed at. `picker`: a pill around the coin or token it names. `field`: a form's field that opens a picker, full width, 44 px tall or 56 at `lg` for a coin with its name. */
  variant?: "secondary" | "ghost" | "picker" | "field";
  /** sm 32, chip 36, md 40 (the default), lg 52 px tall; 44 or more under a finger. */
  size?: "sm" | "chip" | "md" | "lg";
  /** Keeps the focus while it is off, for a control that comes back in place. */
  focusableDisabled?: boolean;
} & (
  | (AccessibleName & { iconOnly: true; children?: never; leadingIcon?: never; chevron?: true })
  /** `chevron={false}`: a plain chip that still discloses (Home's Filters). */
  | { iconOnly?: false; children: ReactNode; leadingIcon?: ReactNode; chevron?: boolean }
);

type RateDisclosureProps = Pick<ComponentPropsWithRef<"button">, "ref" | "onClick"> & {
  rate: ReactNode;
  "aria-controls": string;
  "aria-expanded": boolean;
  children: ReactNode;
};

/** Popup/collapsible adapters supply aria-expanded; the shared control owns its chevron. */
export function DisclosureButton(input: DisclosureButtonProps | RateDisclosureProps) {
  if ("rate" in input) {
    const { rate, children, ...button } = input;
    return <BoardAction {...button} surface="walletDetails" data-ui-disclosure="">
      <span className="num">{rate}</span>
      <span className="ws-dtl">{children}<ControlChevron /></span>
    </BoardAction>;
  }
  const { iconOnly = false, children, leadingIcon, chevron = true, className, size = "md", variant = iconOnly ? "ghost" : "secondary", ...props } = input;
  return <ActionButton {...props} className={clsx(styles.button, iconOnly && styles.iconButton, className)} data-ui-button="" data-ui-size={size} data-ui-variant={variant} data-ui-icon={iconOnly ? "" : undefined} data-ui-disclosure={chevron ? "" : "plain"}>
    {!iconOnly && leadingIcon ? <span aria-hidden="true" data-ui-leading="" className={styles.leadingIcon}>{leadingIcon}</span> : null}
    {iconOnly ? null : <span className={styles.disclosureLabel} data-ui-label="">{children}</span>}
    {chevron ? <ControlChevron /> : null}
  </ActionButton>;
}

/**
 * Native details keeps its keyboard/toggle semantics; the shared control owns the indicator, never the browser's ▶.
 * A full-width row with the chevron at its end; `inline` is a quiet line of text with the chevron right after it.
 * `card` is the first row of a card with a 1rem inset, 52 px tall and edge to edge.
 */
export function DisclosureSummary({ children, className, inline = false, card = false, ...props }: Omit<ComponentPropsWithRef<"summary">, "style"> & { inline?: boolean; card?: boolean }) {
  return <summary {...props} data-ui-button="" data-ui-size={card ? "lg" : inline ? "sm" : "md"} data-ui-variant="ghost" data-ui-disclosure={inline ? "inline" : ""} className={clsx(styles.button, styles.summary, card && own.card, className)}>
    <span className={styles.disclosureLabel} data-ui-label="">{children}</span>
    <ControlChevron />
  </summary>;
}

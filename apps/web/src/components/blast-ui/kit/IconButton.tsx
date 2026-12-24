"use client";

import { kitSlots } from "./board-slots.ts";
import { ActionButton, type ActionButtonPresses } from "./ActionButton.tsx";
import clsx from "clsx";
import Link from "next/link";
import type { ComponentPropsWithRef, MouseEventHandler, ReactNode, Ref } from "react";

import { ArrowDownIcon } from "../Icons.tsx";
import { KeyChip } from "./KeyChip.tsx";
import styles from "./FlipButton.module.css";
import toolbar from "./Toolbar.module.css";
import { Spinner } from "./Spinner.tsx";

type AccessibleName = { "aria-label": string } | { "aria-labelledby": string };

type IconButtonLook = {
  /** `xs` 32, `sm` 36, `md` 40 (the default), `lg` 44 px. */
  size?: "xs" | "sm" | "md" | "lg";
  /** `matte`: toolbar face with a 16px glyph, `raised`: lifted action, `muted`: grey glyph (desktop bottom bar); `plain`: glyph only, `overlay`: circular feedback on dark artwork. */
  tone?: "plain" | "raised" | "muted" | "matte" | "overlay";
  /** `.sq`: explicit rounded square for toolbar controls. */
  square?: boolean;
  /** `.hit`: a phone control under 44 px grows its tap area to 44 px tall. */
  hit?: boolean;
  /** The pink dot of an active setting (Home's filters while any filter is on). */
  dot?: boolean;
  /** A hotkey chip shown on hover or keyboard focus, above the button or (`below`) under it. */
  hotkey?: Readonly<{ key: string; placement?: "above" | "below" }>;
  /** The icon, from `Icons.tsx`. */
  children: ReactNode;
};

function classes(
  { size = "md", tone = "plain", square = false, hit = false }: IconButtonLook,
  className?: string,
) {
  return clsx(
    "k-ib",
    size !== "md" && size,
    tone === "matte" ? toolbar.action : tone !== "plain" && tone,
    square && "sq",
    hit && "hit",
    className,
  );
}

function Inside({
  dot,
  hotkey,
  busy,
  children,
}: Pick<IconButtonLook, "dot" | "hotkey" | "children"> & { busy?: boolean }) {
  return (
    <>
      {hotkey ? (
        <KeyChip placement={hotkey.placement ?? "above"}>{hotkey.key}</KeyChip>
      ) : null}
      {children}
      {busy ? <Spinner weight="thin" /> : null}
      {dot ? <span aria-hidden="true" className="hm-flt-dot" /> : null}
    </>
  );
}

export type IconButtonProps = Omit<
  ComponentPropsWithRef<"button">,
  "style" | "children"
> &
  IconButtonLook &
  Pick<ActionButtonPresses, "steps"> &
  AccessibleName & {
    /** Pending: the icon gives way to the thin ring (`aria-busy`); the icon must carry `k-ico`. */
    busy?: boolean;
  };

/** The board's icon-only action (`.k-ib`). A name is required: the icon is decorative. */
export function IconButton({
  size,
  tone,
  square,
  hit,
  dot,
  hotkey,
  busy = false,
  className,
  children,
  type = "button",
  ...props
}: IconButtonProps) {
  return (
    <ActionButton
      {...props}
      focusableDisabled={!props.disabled}
      aria-busy={busy || props["aria-busy"] || undefined}
      data-kit=""
      className={classes({ size, tone, square, hit, children }, className)}
      type={type}
    >
      <Inside busy={busy} dot={dot} hotkey={hotkey}>
        {children}
      </Inside>
    </ActionButton>
  );
}

export type IconButtonLinkProps = Omit<
  ComponentPropsWithRef<typeof Link>,
  "style" | "children"
> &
  IconButtonLook &
  AccessibleName;

/** A place reached by an icon (the phone header's bell): the same look, link semantics. */
export function IconButtonLink({
  size,
  tone,
  square,
  hit,
  dot,
  hotkey,
  className,
  children,
  ...props
}: IconButtonLinkProps) {
  return (
    <Link
      {...props}
      data-kit=""
      className={classes({ size, tone, square, hit, children }, className)}
    >
      <Inside dot={dot} hotkey={hotkey}>
        {children}
      </Inside>
    </Link>
  );
}

/** The arrow in the space between two amounts. It keeps focus while a quote is temporarily unavailable. */
export function FlipButton({ label, off, onFlip, ref }: Readonly<{ label: string; off: boolean; onFlip: MouseEventHandler<HTMLButtonElement>; ref?: Ref<HTMLButtonElement> }>) {
  return <div className={clsx("sw-flipw", styles.row)}>
    <ActionButton disabled={off} focusableDisabled aria-label={label} className={clsx(kitSlots.flip, styles.flip)} onClick={onFlip} ref={ref}>
      <ArrowDownIcon size={18} strokeWidth={2} />
    </ActionButton>
  </div>;
}

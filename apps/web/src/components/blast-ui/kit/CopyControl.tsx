"use client";

import { CheckIcon, CopyIcon } from "../Icons.tsx";
import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import clsx from "clsx";
import { useEffect, useState } from "react";

import styles from "./CopyControl.module.css";
import { KitButton } from "./KitButton.tsx";
import { showToast } from "../show-toast.tsx";

/** How long the button face reads "Copied", as the board holds its check. */
const HOLD_MS = 1400;

export type CopyControlProps = Readonly<{
  /** The exact text copied: a coin's whole type or a wallet address. */
  value: string;
  /** Its accessible name, e.g. "Copy Radial address". */
  "aria-label": string;
  /** Accessible confirmation after a copy. */
  done?: string;
  /** Layout only. */
  className?: string;
  /** With `button`: the value is still being read, so the button holds its place and is off. */
  disabled?: boolean;
  /**
   * `icon` (default): the 22 px inline control. `button`: the board's deposit copy (`k-btn sm ws-cp`),
   * a small button reading "Copy", then "Copied" with the check and `data-on` for 1.4 s; no toast.
   */
  variant?: "icon" | "button";
  /** `inline` belongs to the desktop board. `row` is drawn on every screen, with a finger-sized press on touch. */
  size?: "inline" | "row" | "avatar" | "tile";
  /** -1 inside a composite widget (a listbox option) whose own keyboard model owns focus. */
  tabIndex?: number;
  /** After a copy that worked, for a list that says what was copied. */
  onCopied?: () => void;
}>;

/**
 * The board's small inline copy control (`button.lr2-cp`, 22 px, a 34 px hit area): copies
 * `value`, turns into a green check for 1.4 s and announces success. Only an
 * acknowledged clipboard write shows success; a blocked one says so. It never triggers the
 * link around it (the desktop rich row's link covers the row). On hover it says the whole value,
 * so a short address or a ticker can be checked before it is copied.
 *
 * The check's hold is a CSS animation, not a timer: each copy bumps `copies`, which remounts
 * the icon and replays it, so there is nothing to clear on unmount.
 */
export function CopyControl({ value, "aria-label": label, done = "Address copied", className, disabled, size = "inline", variant = "icon", tabIndex, onCopied }: CopyControlProps) {
  const [copies, setCopies] = useState(0);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      showToast("Couldn’t copy the address.", { tone: "error" });
      return;
    }

    setCopies((n) => n + 1);
    onCopied?.();
  }
  if (variant === "button") return <CopyButton className={className} disabled={disabled} done={done} held={copies} label={label} onCopy={() => void copy()} onRest={setCopies} />;
  return (
    <button
      aria-label={copies ? done : label}
      className={clsx("lr2-cp", size !== "inline" && styles[size], className)}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        void copy();
      }}
      // On iOS a listbox option picks on mouseup.
      onMouseUp={(event) => event.stopPropagation()}
      tabIndex={tabIndex}
      title={copies ? done : value}
      type="button"
    >
      <span onAnimationEnd={event => { if (event.target === event.currentTarget.lastElementChild) setCopies(0); }} className={styles.icon} data-copied={copies > 0 || undefined} key={copies}>
        <CopyIcon className={styles.glyph} />
        <CheckIcon className={styles.ok} strokeWidth={2.4} />
      </span>
    </button>
  );
}

/**
 * The button face: its words change, so "Copied" holds on a timer. `held` counts copies since the face last
 * rested (0 = "Copy"); each copy restarts the hold, and the next copy or unmount clears the timer.
 */
function CopyButton({ held, label, done, className, disabled, onCopy, onRest }: Readonly<{ held: number; label: string; done: string; className?: string; disabled?: boolean; onCopy: () => void; onRest: (held: 0) => void }>) {
  const on = held > 0;
  useEffect(() => {
    if (held === 0) return;
    const timer = window.setTimeout(() => onRest(0), HOLD_MS);
    return () => window.clearTimeout(timer);
  }, [held, onRest]);
  return (
    <KitButton aria-label={on ? done : label} className={clsx(kitSlots.walletCopy, className)} data-on={on ? "true" : "false"} disabled={disabled} onClick={onCopy} size="sm">
      {on ? (
        <CheckIcon className="ok-in" size={16} strokeWidth={2.4} />
      ) : (
        <CopyIcon size={16} />
      )}
      <span>{on ? "Copied" : "Copy"}</span>
    </KitButton>
  );
}

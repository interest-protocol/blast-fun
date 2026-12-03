"use client";

import clsx from "clsx";
import { useState } from "react";

import styles from "./CopyControl.module.css";
import { kitToast } from "./KitToast.tsx";

export type CopyControlProps = Readonly<{
  /** The exact text copied: a coin's whole type or a wallet address. */
  value: string;
  /** Its accessible name, e.g. "Copy Radial address". */
  "aria-label": string;
  /** The toast after a copy. */
  done?: string;
  /** Layout only. */
  className?: string;
}>;

/**
 * The board's small inline copy control (`button.lr2-cp`, 22 px, a 34 px hit area): copies
 * `value`, turns into a green check for 1.4 s and shows the "Address copied" toast. Only an
 * acknowledged clipboard write shows success; a blocked one says so. It never triggers the
 * link around it (the desktop rich row's link covers the row).
 *
 * The check's hold is a CSS animation, not a timer: each copy bumps `copies`, which remounts
 * the icon and replays it, so there is nothing to clear on unmount.
 */
export function CopyControl({ value, "aria-label": label, done = "Address copied", className }: CopyControlProps) {
  const [copies, setCopies] = useState(0);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      kitToast({ tone: "err", text: "Couldn’t copy the address." });
      return;
    }
    kitToast({ text: done });
    setCopies((n) => n + 1);
  }
  return (
    <button
      aria-label={label}
      className={clsx("lr2-cp", className)}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        void copy();
      }}
      title="Copy address"
      type="button"
    >
      <span className={styles.icon} data-copied={copies > 0 || undefined} key={copies}>
        <svg aria-hidden="true" className={styles.glyph} fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24">
          <rect height="11" rx="2.5" width="11" x="9" y="9" />
          <path d="M15 9V6.5A2.5 2.5 0 0 0 12.5 4h-6A2.5 2.5 0 0 0 4 6.5v6A2.5 2.5 0 0 0 6.5 15H9" />
        </svg>
        <svg aria-hidden="true" className={styles.ok} fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.4" viewBox="0 0 24 24">
          <path d="m5 12.5 4.5 4.5L19 7.5" />
        </svg>
      </span>
    </button>
  );
}

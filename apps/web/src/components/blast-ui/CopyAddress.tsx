"use client";

import clsx from "clsx";
import { Fragment, type ReactNode } from "react";

import { shortCoinType } from "@blast/core/web/format.ts";

import { CopyButton } from "./CopyButton";
import styles from "./CopyAddress.module.css";

/** A coin type that has to wrap prefers to break before a `::`, so the address usually stays on one line. */
function breakable(preview: string): ReactNode {
  const [head = preview, ...rest] = preview.split("::");
  let path = head;
  return [head, ...rest.map((part) => {
    path = `${path}::${part}`;
    return <Fragment key={path}><wbr />::{part}</Fragment>;
  })];
}

export function CopyAddress({ value, label, copyLabel, name, className, inline, tabIndex, stopPropagation }: Readonly<{
  value: string;
  label?: string;
  copyLabel: string;
  name?: string | null;
  className?: string;
  /**
   * Reads as a plain line of words that happens to copy, not a chip: no surface, no padding, and the
   * height of one line so the row it sits in does not grow. A finger still gets the kit's 44px floor,
   * so a layout that places this inside a fixed row reserves that height for it.
   */
  inline?: boolean;
  tabIndex?: number;
  stopPropagation?: boolean;
}>) {
  // A wallet reads as its short address; a coin type adds the part that tells it from other coins in its package.
  const preview = shortCoinType(value);
  const prefix = label ? `${label} ` : "";

  return (
    <CopyButton
      className={clsx(styles.control, inline && styles.inline, className)}
      failureMessage="Couldn’t copy the address."
      label={`${prefix}${name ?? preview}. ${copyLabel}`}
      tabIndex={tabIndex}
      stopPropagation={stopPropagation}
      title={copyLabel}
      onCopy={async () => {
        await navigator.clipboard.writeText(value);
        return true;
      }}
    >
      <span>{prefix}{name ?? <code className={styles.value}>{breakable(preview)}</code>}</span>
    </CopyButton>
  );
}

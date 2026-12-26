"use client";

import clsx from "clsx";
import { Fragment, type ReactNode } from "react";

import { shortAddress, shortCoinType } from "@blast/core/web/format.ts";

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

export function CopyAddress({ value, label, copyLabel, name, className, inline, title, asName, fullValueTip }: Readonly<{
  value: string;
  label?: string;
  copyLabel: string;
  name?: string | null;
  className?: string;
  /** A padded, transparent address with a 32px mouse or 44px touch target. */
  inline?: boolean;
  /** With `inline`: the address is what its card is about, so it reads in ink at the size around it. */
  title?: boolean;
  /** With `inline`: it stands where a person's name would, so it keeps the font, the edge and the height of a name. */
  asName?: boolean;
  /** Reveal the exact clipboard value on hover and keyboard focus without expanding the label. */
  fullValueTip?: boolean;
}>) {
  // A wallet reads as its short address; a coin type adds the part that tells it from other coins in its package.
  const preview = shortCoinType(value);
  // In tight rows drop the leading digits before clipping the wallet's distinguishing suffix.
  const text = name === shortAddress(value) && value.startsWith("0x")
    ? <><span className={styles.addressStart}>{value.slice(0, 6)}</span>…{value.slice(-4)}</>
    : name ?? <code className={styles.value}>{breakable(preview)}</code>;
  const prefix = label ? `${label} ` : "";

  return (
    <CopyButton
      className={clsx(styles.control, inline && styles.inline, inline && title && styles.title, inline && asName && styles.asName, className)}
      failureMessage="Couldn’t copy the address."
      label={`${prefix}${name ?? preview}. ${copyLabel}`}
      title={inline ? value : copyLabel}
      tip={fullValueTip ? value : undefined}
      onCopy={async () => {
        await navigator.clipboard.writeText(value);
        return true;
      }}
    >
      <span>{prefix}<span className={styles.preview}>{text}</span></span>
    </CopyButton>
  );
}

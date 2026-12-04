"use client";

import { shortCoinType } from "@blast/core/web/format.ts";

import { CopyButton } from "./CopyButton";
import styles from "./CopyAddress.module.css";

export function CopyAddress({ value, label, copyLabel, name, tabIndex, stopPropagation }: Readonly<{
  value: string;
  label?: string;
  copyLabel: string;
  name?: string | null;
  tabIndex?: number;
  stopPropagation?: boolean;
}>) {
  // A wallet reads as its short address; a coin type adds the part that tells it from other coins in its package.
  const preview = shortCoinType(value);
  const prefix = label ? `${label} ` : "";

  return (
    <CopyButton
      className={styles.control}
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
      <span>{prefix}{name ?? <code className={styles.value}>{preview}</code>}</span>
    </CopyButton>
  );
}

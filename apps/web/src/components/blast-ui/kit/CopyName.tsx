"use client";

import { CopyGlyph, CopyStatus, useCopy } from "../CopyButton.tsx";
import { ActionButton } from "./ActionButton.tsx";
import styles from "./CopyName.module.css";

/**
 * A name that is a wallet (a thesis author with no profile): the short address reads in the name's own
 * font and on its edge, a small glyph after it says a tap copies, and one tap copies the whole address,
 * the glyph turning to a check. On a phone the hit area grows to 44px out of flow, so the line keeps
 * the height of a plain name.
 */
export function CopyName({ value, name, label = "Copy wallet address" }: Readonly<{
  /** The exact text copied. */
  value: string;
  /** What reads as the name, e.g. the short address. */
  name: string;
  label?: string;
}>) {
  const { copied, copy } = useCopy(async () => {
    await navigator.clipboard.writeText(value);
    return true;
  }, "Couldn’t copy the address.");
  return (
    <>
      <ActionButton aria-label={copied ? "Copied" : `${name}. ${label}`} className={styles.name} data-copied={copied || undefined}
        onClick={() => void copy()} title={copied ? "Copied" : value}>
        {name}<CopyGlyph copied={copied} />
      </ActionButton>
      <CopyStatus copied={copied} />
    </>
  );
}

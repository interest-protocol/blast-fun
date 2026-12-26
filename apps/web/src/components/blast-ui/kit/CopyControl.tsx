"use client";

import { CopyStatus, useCopy } from "../CopyButton.tsx";
import { CopySign, type CopySignSize } from "./CopySign.tsx";

export type CopyControlProps = Readonly<{
  /** The exact text copied: a coin's whole type or a wallet address. */
  value: string;
  /** Its accessible name, e.g. "Copy Radial address". */
  "aria-label": string;
  /** Its name while the check shows. */
  done?: string;
  /** Layout only. */
  className?: string;
  size?: CopySignSize;
  /** -1 inside a composite widget (a listbox option) whose own keyboard model owns focus. */
  tabIndex?: number;
  /** After a copy that worked, for a list that says what was copied. */
  onCopied?: () => void;
}>;

/**
 * Copies `value`. Only an acknowledged clipboard write shows the check; a blocked one says so. On hover it
 * says the whole value, so a short address or a ticker can be checked before it is copied. A copy with
 * words on it is `CopyButton`; an address that is itself pressed is `CopyAddress`.
 */
export function CopyControl({ value, "aria-label": label, done = "Address copied", className, size = "inline", tabIndex, onCopied }: CopyControlProps) {
  const { copied, copy } = useCopy(async () => {
    await navigator.clipboard.writeText(value);
    onCopied?.();
    return true;
  }, "Couldn’t copy the address.");
  return (
    <>
      <CopySign className={className} copied={copied} label={copied ? done : label} onCopy={() => void copy()} size={size} tabIndex={tabIndex} title={copied ? done : value} />
      <CopyStatus copied={copied} />
    </>
  );
}

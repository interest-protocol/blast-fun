"use client";

import type { ReactNode } from "react";
import { HoverTip } from "./HoverTip.tsx";
import { useToast } from "../Toasts";
import styles from "./CopyValue.module.css";

/** One copy toast at a time: a second copy replaces the first. */
const COPY_TOAST = "copy-value";

/** A short figure that shows its full value on hover and copies it in one press; the toast repeats the full value. */
export function CopyValue({
  value,
  label,
  triggerLabel,
  description,
  children,
  copyValue,
}: Readonly<{
  value: string;
  label: string;
  triggerLabel?: string;
  description?: string;
  children: ReactNode;
  copyValue?: string;
}>) {
  const toast = useToast();
  function copy() {
    const failed = () => toast("Couldn’t copy. Select the text instead.", { id: COPY_TOAST, tone: "error", life: 5000, sub: value });
    try {
      navigator.clipboard.writeText(copyValue ?? value).then(() => toast(`Copied ${label}`, { id: COPY_TOAST, sub: [value, description].filter(Boolean).join(" · ") }), failed);
    } catch {
      failed();
    }
  }
  return (
    <HoverTip say={value} hint={description}>
      <button
        type="button"
        className={styles.trigger}
        data-copy-value=""
        aria-label={triggerLabel ?? `Copy full ${label}: ${value}${description ? `. ${description}` : ""}`}
        onClick={copy}
      >
        {children}
      </button>
    </HoverTip>
  );
}

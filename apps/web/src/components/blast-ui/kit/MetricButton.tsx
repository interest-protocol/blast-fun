"use client";

import type { ComponentProps } from "react";
import { ActionButton } from "./ActionButton.tsx";
import styles from "./MetricButton.module.css";

/**
 * A selectable figure with a short label above it, for equal-width dashboard columns. `compact` is the slim row under a
 * chart: two tight lines in a narrow row, one line ("1H +4.2%") once the row has room, a 44px hit area on touch.
 */
export function MetricButton({ label, children, size = "md", ...props }: Omit<ComponentProps<typeof ActionButton>, "className"> & {
  label: string;
  "aria-pressed": boolean;
  size?: "md" | "compact";
}) {
  return <ActionButton {...props} className={styles.metric} data-size={size === "compact" ? "compact" : undefined}>
    <span className={styles.label}>{label}</span>
    {children}
  </ActionButton>;
}

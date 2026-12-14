"use client";

import type { ComponentProps } from "react";
import { ActionButton } from "./ActionButton.tsx";
import styles from "./MetricButton.module.css";

/** A selectable figure with a short label above it, for equal-width dashboard columns. */
export function MetricButton({ label, children, ...props }: Omit<ComponentProps<typeof ActionButton>, "className"> & {
  label: string;
  "aria-pressed": boolean;
}) {
  return <ActionButton {...props} className={styles.metric}>
    <span className={styles.label}>{label}</span>
    {children}
  </ActionButton>;
}

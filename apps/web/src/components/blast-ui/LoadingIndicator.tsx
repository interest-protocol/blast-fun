import clsx from "clsx";
import type { ReactNode } from "react";

import { Spinner } from "./kit/Spinner.tsx";
import styles from "./LoadingIndicator.module.css";

/** The ring with its status for assistive tech. In a button, use `KitButton loading`. */
export function LoadingIndicator({ label, children, className, loading = true }: Readonly<{
  label: string;
  loading?: boolean;
  children?: ReactNode;
  className?: string;
}>) {
  if (!loading) return children;
  return (
    <span aria-label={label} className={clsx(styles.indicator, children && styles.action, className)} role="status">
      <span className={styles.spinner}><Spinner /></span>
      {children ? <span aria-hidden="true" className={styles.actionLabel}>{children}</span> : null}
      <span className={styles.srOnly}>{label}</span>
    </span>
  );
}

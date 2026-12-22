import type { ReactNode } from "react";
import styles from "./PaymentLines.module.css";

/** What creating a coin or a presale costs, one line each, above its button. */
export function PaymentLines({ children, ...rest }: Readonly<{ "aria-label"?: string; "data-routed"?: ""; children: ReactNode }>) {
  return <dl className={styles.lines} {...rest}>{children}</dl>;
}

/** One amount. `total` is the line the button asks for. */
export function PaymentLine({ label, total, children }: Readonly<{ label: ReactNode; total?: boolean; children: ReactNode }>) {
  return <div className={styles.line} data-total={total || undefined}><dt>{label}</dt><dd>{children}</dd></div>;
}

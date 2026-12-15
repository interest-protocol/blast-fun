import type { ReactNode } from "react";
import styles from "./Chart.module.css";

/** Keep an opening refresh out of the plot layout. Real failures still get the visible notice. */
export function ChartPriceStatus({ state, children }: Readonly<{
  state: "refreshing" | "delayed" | "ready";
  children?: ReactNode;
}>) {
  const updating = state === "refreshing";
  return <div className={styles.alertSlot} data-plot-status="" role="status"
    aria-busy={updating || undefined} aria-label={updating ? "Updating price" : undefined}>
    {state === "delayed" ? <p className={styles.reconnecting}>Prices delayed · Reconnecting…</p> : children}
  </div>;
}

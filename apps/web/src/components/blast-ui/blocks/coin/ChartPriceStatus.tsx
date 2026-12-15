import type { ReactNode } from "react";
import styles from "./bonding-coin.module.css";

/** Keep an opening refresh out of the plot layout. Real failures still get the visible notice. */
export function ChartPriceStatus({ state, children, className }: Readonly<{
  state: "refreshing" | "delayed" | "ready";
  children?: ReactNode;
  className?: string;
}>) {
  const updating = state === "refreshing";
  return <div className={className} data-plot-status="" role="status"
    aria-busy={updating || undefined} aria-label={updating ? "Updating price" : undefined}>
    {state === "delayed" ? <p className={styles.reconnecting}>Prices delayed · Reconnecting…</p> : children}
  </div>;
}

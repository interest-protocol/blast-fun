import type { ReactNode } from "react";
import { Spinner } from "../../kit/Spinner.tsx";
import styles from "./bonding-coin.module.css";

/** Keep an opening refresh out of the plot layout. Real failures still get the visible notice. */
export function ChartPriceStatus({ state, children, className, switching }: Readonly<{
  switching?: { from: string; to: string };
  state: "refreshing" | "delayed" | "ready";
  children?: ReactNode;
  className?: string;
}>) {
  // The candles of the last interval stay up, so a ring over them is enough. The words are for a screen reader.
  if (switching) return <div className={className} role="status" data-interval-pending="">
    <Spinner /><span className="sr-only">Showing {switching.from}. Loading {switching.to}.</span>
  </div>;
  const updating = state === "refreshing";
  return <div className={className} data-plot-status="" role="status"
    aria-busy={updating || undefined} aria-label={updating ? "Updating price" : undefined}>
    {state === "delayed" ? <p className={styles.reconnecting}>Prices delayed · Reconnecting…</p> : children}
  </div>;
}

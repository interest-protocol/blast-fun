"use client";

import type { ComponentProps, CSSProperties } from "react";
import { useHydrated } from "#web/components/ui-libraries/use-hydrated.tsx";
import { KitButton } from "../../kit/KitButton.tsx";
import { DevSignals } from "./DevSignals.tsx";
import styles from "./ChartLegend.module.css";

/**
 * The chart's legend: the dev's vesting and transfers, and how many small trades the size filter left off. It lies
 * over the plot's lower left and takes no height of its own, so the plot keeps every px; only its chips take a touch.
 * A narrow chart folds the count into its button.
 */
export function ChartLegend({ signals, hidden, onShowAll, foot, axis }: Readonly<{
  signals: ComponentProps<typeof DevSignals>["events"];
  hidden: Readonly<{ text: string; count: number }> | null;
  onShowAll: () => void;
  /** Px from the plot's top to the legend's foot. */
  foot: number;
  axis: number;
}>) {
  // Placed from the measured chart, after mount (the CSSOM): never a style attribute in server HTML, which the CSP drops.
  const hydrated = useHydrated();
  if (!hidden && signals.length === 0) return null;
  return <div className={styles.legend} data-chart-legend="" style={hydrated ? { "--legend-foot": `${foot}px`, "--legend-axis": `${axis + 8}px` } as CSSProperties : undefined}>
    {signals.length > 0 && <DevSignals events={signals} />}
    {hidden && <p className={styles.hiddenTrades} role="status">
      <span className={styles.hiddenWide}>{hidden.text}</span>
      <KitButton size="xs" variant="text" onClick={onShowAll}>
        <span className={styles.hiddenWide}>Show all</span><span className={styles.hiddenNarrow}>Show {hidden.count.toLocaleString("en-US")} hidden</span>
      </KitButton>
    </p>}
  </div>;
}

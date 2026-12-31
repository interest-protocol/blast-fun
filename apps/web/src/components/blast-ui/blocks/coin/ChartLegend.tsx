"use client";

import type { ComponentProps, CSSProperties } from "react";
import { useHydrated } from "#web/components/ui-libraries/use-hydrated.tsx";
import { KitButton } from "../../kit/KitButton.tsx";
import { DevSignals } from "./DevSignals.tsx";
import styles from "./ChartLegend.module.css";

/** Which trades the chart's marks leave out. `short` is what a narrow chart keeps of it; `under` the size filter's dollars, null without one. */
export type LegendNote = Readonly<{ text: string; short: string | null; under: number | null }>;

/**
 * The chart's legend: the dev's vesting and transfers, and which trades the marks leave out. It lies
 * over the plot's lower left and takes no height of its own, so the plot keeps every px; only its chips take a touch.
 * A narrow chart keeps the note's short form and names the hidden size on its button.
 */
export function ChartLegend({ signals, note, onShowAll, foot, axis, held = false }: Readonly<{
  signals: ComponentProps<typeof DevSignals>["events"];
  note: LegendNote | null;
  onShowAll: () => void;
  /** Px from the plot's top to the legend's foot. */
  foot: number;
  axis: number;
  /** The marks it tells about are not shown yet: it keeps its place, unseen. */
  held?: boolean;
}>) {
  // Placed from the measured chart, after mount (the CSSOM): never a style attribute in server HTML, which the CSP drops.
  const hydrated = useHydrated();
  if (!note && signals.length === 0) return null;
  return <div className={styles.legend} data-chart-legend="" data-held={held || undefined} style={hydrated ? { "--legend-foot": `${foot}px`, "--legend-axis": `${axis + 8}px` } as CSSProperties : undefined}>
    {signals.length > 0 && <DevSignals events={signals} />}
    {note && <p className={styles.note} role="status">
      <span className={styles.wide}>{note.text}</span>
      {note.short && <span className={styles.narrow}>{note.short}</span>}
      {note.under !== null && <KitButton size="xs" variant="text" aria-label={`Show all markers, including trades under $${note.under}`} onClick={onShowAll}>
        <span className={styles.wide}>Show all</span><span className={styles.narrow}>Mark &lt;${note.under}</span>
      </KitButton>}
    </p>}
  </div>;
}

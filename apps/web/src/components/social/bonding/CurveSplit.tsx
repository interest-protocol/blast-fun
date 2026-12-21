"use client";

import { createContext, use, useState, type ReactNode } from "react";
import { DisclosureSummary } from "#web/components/blast-ui/kit/DisclosureButton.tsx";
import styles from "#web/components/blast-ui/blocks/coin/bonding-coin.module.css";
import type { CurveRisk } from "./curve-risk.ts";
import { saveListContent, useListContent, useListVisit, type ListVisit } from "#web/components/blast-ui/list-restoration.ts";

const Visit = createContext<ListVisit<boolean> | undefined>(undefined);

/** The phone and desktop cards mount in different places. The page owns their shared visit. */
export function CurveSplitVisit({ children }: Readonly<{ children: ReactNode }>) {
  const visit = useListVisit<boolean>();
  return <Visit value={visit}>{children}</Visit>;
}

export function CurveSplit({ coinType, curve, children }: Readonly<{ coinType?: string; curve: CurveRisk; children: ReactNode }>) {
  const { gap, warning, caps } = curve;
  // A flagged price drop stays visible even when the supply also changes.
  const change = gap?.state ? gap : caps?.change ?? gap;
  const visit = use(Visit);
  const identity = coinType ? "coin-curve-split:" + coinType : null;
  const [open, setOpen] = useState(false);
  useListContent(identity, open, setOpen, { visit, restoreOnMount: true });

  return <details open={open} onToggle={event => {
    const next = event.currentTarget.open;
    if (next === open) return;
    if (identity) saveListContent(identity, next);
    setOpen(next);
  }}>
    <DisclosureSummary>
      <span className={styles.curveTitle}>At graduation</span>
      {warning && warning !== gap && <span className={styles.curveGap} data-state={warning.state}>
        {warning.label} <strong>{warning.value}</strong>
      </span>}
      {change && <span className={styles.curveGap} data-cap-estimate={change === caps?.change || undefined} data-state={change.state} data-decrease={change.decrease || undefined}>
        {change.label} <strong>{change.value}</strong>
      </span>}
    </DisclosureSummary>
    {children}
  </details>;
}

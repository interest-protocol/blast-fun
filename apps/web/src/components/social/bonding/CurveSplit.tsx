"use client";

import { createContext, use, useState, type ReactNode } from "react";
import { saveListContent, useListContent, useListVisit, type ListVisit } from "#web/components/blast-ui/list-restoration.ts";

const Visit = createContext<ListVisit<boolean> | undefined>(undefined);

/** The phone and desktop cards mount in different places. The page owns their shared visit. */
export function CurveSplitVisit({ children }: Readonly<{ children: ReactNode }>) {
  const visit = useListVisit<boolean>();
  return <Visit value={visit}>{children}</Visit>;
}

export function CurveSplit({ coinType, children }: Readonly<{ coinType?: string; children: ReactNode }>) {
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
    <summary>Curve &amp; graduation split</summary>
    {children}
  </details>;
}

"use client";

import { useMemo } from "react";
import { ClientOnly } from "#web/components/ui-libraries/use-hydrated.tsx";
import type { SocialPresaleDetail } from "@blast/core/web/contracts/presales.ts";

import { raiseGeometry, raiseLabels } from "./raise-geometry";
import styles from "./RaiseChart.module.css";
import RaiseChartPlot from "./RaiseChartPlot";

/** What a launched coin's presale raised over its time, against its target, in the sale's own coin (R3-40). */
export function RaiseChart({ detail }: Readonly<{ detail: SocialPresaleDetail }>) {
  const geometry = useMemo(() => raiseGeometry(detail), [detail]);
  const words = raiseLabels(detail);
  return (
    <div className={styles.box}>
      <ClientOnly>
        <RaiseChartPlot geometry={geometry} label={words.label} targetLabel={words.target} />
      </ClientOnly>
    </div>
  );
}

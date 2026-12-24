"use client";

import type { ComponentProps } from "react";
import { ChartLegend } from "./ChartLegend.tsx";
import styles from "./ChartLegend.module.css";

/** The legend lies over a plot; here a 160 px stand-in, so its foot and the price axis' gap show. */
export function LegendExample({ signals, hidden }: Readonly<Pick<ComponentProps<typeof ChartLegend>, "signals" | "hidden">>) {
  return <div className={styles.examplePlot}><ChartLegend signals={signals} hidden={hidden} onShowAll={() => {}} foot={152} axis={64} /></div>;
}

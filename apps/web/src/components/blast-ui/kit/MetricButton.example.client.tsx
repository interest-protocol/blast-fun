"use client";

import { useState } from "react";
import { MetricButton } from "./MetricButton.tsx";
import styles from "./MetricButton.example.module.css";

export function MetricExample() {
  const [day, selectDay] = useState(true);
  return <div role="group" aria-label="Range">
    <MetricButton size="md" label="1D" aria-pressed={day} onClick={() => selectDay(true)}>+3.8%</MetricButton>
    <MetricButton size="md" label="1W" aria-pressed={!day} onClick={() => selectDay(false)}>−12%</MetricButton>
  </div>;
}

const WINDOWS = [["1h", "+0.4%"], ["6h", "−2.1%"], ["1D", "+3.8%"], ["1W", "−12%"], ["1M", "+48%"], ["Launch", "+1.2K%"]] as const;

/** The slim row under a coin chart: two lines at phone width, one line when the row is wider. */
export function CompactMetricExample() {
  const [active, select] = useState("1D");
  return <div role="group" aria-label="Price returns" className={styles.row}>
    {WINDOWS.map(([label, move]) => <MetricButton key={label} size="compact" label={label} aria-pressed={active === label} onClick={() => select(label)}>{move}</MetricButton>)}
  </div>;
}

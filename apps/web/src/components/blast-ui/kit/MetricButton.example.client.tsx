"use client";

import { useState } from "react";
import { MetricButton } from "./MetricButton.tsx";

export function MetricExample() {
  const [day, selectDay] = useState(true);
  return <div role="group" aria-label="Range">
    <MetricButton label="1D" aria-pressed={day} onClick={() => selectDay(true)}>+3.8%</MetricButton>
    <MetricButton label="1W" aria-pressed={!day} onClick={() => selectDay(false)}>−12%</MetricButton>
  </div>;
}

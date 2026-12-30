"use client";

import { useState } from "react";
import type { ChartPeriod } from "./chart-periods.ts";
import { CoinPageRanges } from "./coin-returns.ts";
import { CoinReturnStrip } from "./CoinReturnStrip.tsx";

export function RangeExample({ young = false }: Readonly<{ young?: boolean }>) {
  const [active, select] = useState<ChartPeriod>("all");
  return <CoinPageRanges value={young ? { "1h": 0, "6h": null, all: -16, before: ["24h", "7d", "30d"] } : { "1h": 127, "6h": -852, "24h": 0, "7d": 5418, "30d": 312, all: 1620000 }}>
    <CoinReturnStrip active={active} onRange={select} />
  </CoinPageRanges>;
}

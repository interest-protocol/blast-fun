"use client";

import { useState } from "react";
import { CoinPageRanges } from "#web/components/charts/kline/chart-coin.ts";
import type { ChartControls } from "#web/components/launchpad/chart/chart-model.ts";
import { CoinReturnStrip } from "./CoinReturnStrip.tsx";

export function RangeExample({ sparse = false }: Readonly<{ sparse?: boolean }>) {
  const [controls, select] = useState<ChartControls>({ range: "all", interval: "4h" });
  return <CoinPageRanges value={sparse ? { "1h": 0, all: -16 } : { "1h": 127, "6h": -852, "24h": 0, "7d": 5418, all: 1620000 }}>
    <CoinReturnStrip controls={controls} onControls={select} />
  </CoinPageRanges>;
}

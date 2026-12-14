"use client";

import { useState } from "react";
import { CoinPageRanges, type ReturnWindow } from "./coin-returns.ts";
import { CoinReturnStrip } from "./CoinReturnStrip.tsx";

export function RangeExample({ sparse = false }: Readonly<{ sparse?: boolean }>) {
  const [active, select] = useState<ReturnWindow>("all");
  return <CoinPageRanges value={sparse ? { "1h": 0, all: -16 } : { "1h": 127, "6h": -852, "24h": 0, "7d": 5418, all: 1620000 }}>
    <CoinReturnStrip active={active} onRange={select} />
  </CoinPageRanges>;
}

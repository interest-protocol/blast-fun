"use client";

import { useState } from "react";
import { CoinPageRanges } from "./coin-returns.ts";
import { PhoneChangesRow, type PhoneRange } from "./PhoneChangesRow.tsx";

export function PhoneChangesExample({ young = false }: Readonly<{ young?: boolean }>) {
  const [active, select] = useState<PhoneRange>("24h");
  return <CoinPageRanges value={young ? { "5m": 0, "1h": 0, "6h": null, all: -16, before: ["24h", "7d", "30d"] } : { "5m": 12, "1h": 127, "6h": -852, "24h": 0, "7d": 5418, "30d": 312, all: 1620000 }}>
    <PhoneChangesRow active={active} onRange={select} />
  </CoinPageRanges>;
}

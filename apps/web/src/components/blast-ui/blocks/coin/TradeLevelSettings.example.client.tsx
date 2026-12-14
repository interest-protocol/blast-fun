"use client";

import { useState } from "react";
import { TradeLevelSettings } from "./TradeLevelSettings.tsx";

export function LevelsExample({ sparse = false }: Readonly<{ sparse?: boolean }>) {
  const [on, toggle] = useState(true);
  const levels = [{ side: "buy", count: 6, label: "$18.2K" }, { side: "sell", count: 4, label: "$24.9K" }] as const;
  const result = sparse ? { sample: 57, levels: levels.slice(0, 1) } : { sample: 100, levels };
  return <TradeLevelSettings on={on} toggle={toggle} pending={false} result={result} />;
}

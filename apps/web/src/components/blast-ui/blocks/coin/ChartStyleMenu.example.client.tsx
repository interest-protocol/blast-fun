"use client";

import { useState } from "react";
import { ChartStyleMenu } from "./ChartStyleMenu.tsx";
import type { ChartStyleId } from "./chart-styles.ts";

export function StyleExample({ initial = "candles" }: Readonly<{ initial?: ChartStyleId }>) {
  const [value, set] = useState<ChartStyleId>(initial);
  return <ChartStyleMenu choice={{ value, set }} />;
}

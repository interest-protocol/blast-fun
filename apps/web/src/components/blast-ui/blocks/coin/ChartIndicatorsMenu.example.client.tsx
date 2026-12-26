"use client";

import { useState } from "react";
import { ChartIndicatorsMenu } from "./ChartIndicatorsMenu.tsx";
import { toggleIndicator, type ChartIndicatorId } from "./chart-indicators.ts";

export function IndicatorsExample({ initial = [] }: Readonly<{ initial?: readonly ChartIndicatorId[] }>) {
  const [on, setOn] = useState<readonly ChartIndicatorId[]>(initial);
  return <ChartIndicatorsMenu choice={{ on, toggle: (id, shown) => setOn(current => toggleIndicator(current, id, shown)), clear: () => setOn([]) }} />;
}

"use client";

import { useState } from "react";
import { ChartIndicatorsMenu, type IndicatorChoice } from "./ChartIndicatorsMenu.tsx";
import { toggleIndicator, withIndicatorParams, type ChartIndicatorId, type IndicatorSettings } from "./chart-indicators.ts";

export function IndicatorsExample({ initial = [], numbers = {}, missing }: Readonly<{ initial?: readonly ChartIndicatorId[]; numbers?: IndicatorSettings; missing?: IndicatorChoice["missing"] }>) {
  const [on, setOn] = useState<readonly ChartIndicatorId[]>(initial);
  const [settings, setSettings] = useState(numbers);
  return <ChartIndicatorsMenu choice={{ on, settings, missing, toggle: (id, shown) => setOn(current => toggleIndicator(current, id, shown)),
    adjust: (id, params) => setSettings(current => withIndicatorParams(current, id, params)), clear: () => setOn([]) }} />;
}

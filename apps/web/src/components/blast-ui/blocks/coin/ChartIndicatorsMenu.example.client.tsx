"use client";

import { useState } from "react";
import { ChartIndicatorsMenu, IndicatorRows, type IndicatorChoice } from "./ChartIndicatorsMenu.tsx";
import { toggleIndicator, withIndicatorParams, type ChartIndicatorId, type IndicatorSettings } from "./chart-indicators.ts";

export function IndicatorsExample({ initial = [], numbers = {}, missing, touch }: Readonly<{ touch?: boolean; initial?: readonly ChartIndicatorId[]; numbers?: IndicatorSettings; missing?: IndicatorChoice["missing"] }>) {
  const [on, setOn] = useState<readonly ChartIndicatorId[]>(initial);
  const [settings, setSettings] = useState(numbers);
  const choice: IndicatorChoice = { on, settings, missing, toggle: (id, shown) => setOn(current => toggleIndicator(current, id, shown)),
    adjust: (id, params) => setSettings(current => withIndicatorParams(current, id, params)), clear: () => setOn([]) };
  return touch ? <div><IndicatorRows kind="price" choice={choice} touch /></div> : <ChartIndicatorsMenu choice={choice} />;
}

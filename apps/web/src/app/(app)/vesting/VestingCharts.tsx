"use client";

import type { ReactNode } from "react";
import { VestingRenderer, type ChartProps } from "#web/components/blast-ui/blocks/vesting/VestingChart.tsx";
import { DetailChart } from "#web/components/vesting/DetailChart.tsx";
import { ReleasePlot } from "#web/components/vesting/SchedulePlot.tsx";

function renderChart(props: ChartProps) {
  return "preview" in props
    ? <ReleasePlot preview data={props.preview} stepped={props.stepped} />
    : <DetailChart {...props} />;
}

export function VestingCharts({ children }: Readonly<{ children: ReactNode }>) {
  return <VestingRenderer value={renderChart}>{children}</VestingRenderer>;
}

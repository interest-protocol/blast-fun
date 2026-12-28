"use client";

import dynamic from "next/dynamic";
import type { ComponentProps } from "react";

import { latePart, partFailed } from "#web/components/blast-ui/late-code.ts";
import klineStyles from "#web/components/charts/kline/KLineCoinChart.module.css";
import { CompactChartLoading } from "#web/components/launchpad/chart/ChartView.tsx";

const PlotFailed = partFailed("The chart", klineStyles.sized);

/** In the frame the chart was waited for in, so nothing under it moves. */
function PoolChartFailed({ initialControls, live, frame }: ComponentProps<typeof import("./PoolChart.tsx").PoolChart>) {
  const chart = <CompactChartLoading controls={initialControls} external={!live} failed={<PlotFailed />} />;
  return frame ? frame(chart) : chart;
}

// Only legacy and external pools use this chart on the coin route.
export const PoolChart = dynamic(() => latePart(() => import("./PoolChart.tsx").then(module => module.PoolChart), PoolChartFailed));

"use client";

import { useMemo, useState } from "react";
import {
  TradingViewChart,
  type ChartSeries,
  type ChartHandle,
} from "#web/components/charts/TradingViewChart.tsx";
import {
  chartData,
  elapsedTimeScale,
} from "#web/components/charts/tradingview-model.ts";
import { DateStamp } from "#web/components/blast-ui/DateStamp.tsx";
import { dyn } from "#web/components/blast-ui/csp-style.ts";
import type { RaiseGeometry } from "./raise-geometry";
import styles from "./RaiseChart.module.css";

export default function RaiseChartPlot({ geometry, label, targetLabel }: Readonly<{
  geometry: RaiseGeometry;
  label: string;
  targetLabel: string;
}>) {
  const [targetTop, setTargetTop] = useState<number | null>(null);
  const time = useMemo(
    () => elapsedTimeScale(geometry.line.map((point) => point.t)),
    [geometry],
  );
  const series = useMemo<readonly ChartSeries[]>(
    () => [
      {
        type: "Area",
        data: chartData(
          geometry.line.map((point) => ({
            time: time.timestamp(point.t),
            value: point.v,
          })),
        ),
        options: {
          lineColor: "var(--pink)",
          lastValueVisible: false,
          priceLineVisible: false,
          autoscaleInfoProvider: () => ({
            priceRange: { minValue: 0, maxValue: geometry.maxV },
          }),
        },
      },
    ],
    [geometry, time],
  );
  return (
    <div className={styles.plot}>
      <TradingViewChart
        series={series}
        timeline={time.timeline}
        compact
        label={label}
        onProject={({ series: [line] }: ChartHandle) => setTargetTop(Number(line!.priceToCoordinate(geometry.target)))}
        onReady={({ series, host }) => {
          const line = series[0]!.createPriceLine({
            price: geometry.target,
            color:
              getComputedStyle(host).getPropertyValue("--muted").trim() ||
              "#777777",
            lineStyle: 2,
            axisLabelVisible: false,
          });
          return () => series[0]!.removePriceLine(line);
        }}
      />
      {targetTop === null ? null : <span className={styles.target} {...dyn({ top: `${targetTop}px` })}>{targetLabel}</span>}
      <div className={styles.dates} aria-hidden="true">
        <DateStamp at={geometry.t0} plain />
        <DateStamp at={geometry.t1} plain />
      </div>
    </div>
  );
}

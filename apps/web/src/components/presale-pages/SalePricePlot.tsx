"use client";
import { useMemo, useRef } from "react";
import type { PricePoint } from "@blast/core/web/contracts/prices.ts";
import {
  TradingViewChart,
  type ChartSeries,
} from "#web/components/charts/TradingViewChart.tsx";
import {
  chartData,
  elapsedTimeScale,
} from "#web/components/charts/tradingview-model.ts";
import { desktopChartInput } from "#web/components/charts/use-mobile-chart-layout.ts";
import { exactChartScale } from "#web/components/charts/exact-chart-scale.ts";

type Domain = ReturnType<typeof exactChartScale>["domain"];

/** A new extreme changes what 0 and 100 mean. The same prices stay at both ends. */
function samePrices(range: Readonly<{ from: number; to: number }>, before: Domain, next: Domain) {
  const precision = Math.max(before.scale, next.scale);
  const oldUnit = 10n ** BigInt(precision - before.scale);
  const newUnit = 10n ** BigInt(precision - next.scale);
  const offset = before.low * oldUnit - next.low * newUnit;
  const rebase = (y: number) => (100 * Number(offset) + y * Number(before.span * oldUnit)) / Number(next.span * newUnit);
  return { from: rebase(range.from), to: rebase(range.to) };
}

export default function SalePricePlot({
  points,
  quoteSymbol,
}: Readonly<{ points: readonly PricePoint[]; quoteSymbol?: string }>) {
  const scale = useMemo(
    () => exactChartScale(points.map(([, value]) => value)),
    [points],
  );
  const previous = useRef(scale.domain);
  const time = useMemo(
    () => elapsedTimeScale(points.map(([at]) => at)),
    [points],
  );
  const series = useMemo<readonly ChartSeries[]>(
    () => [
      {
        type: "Area",
        data: chartData(
          points.map(([at, value]) => ({
            time: time.timestamp(at),
            value: scale.coordinate(value),
          })),
        ),
        // No colour of its own: the line follows the price move (green up, red down), as the Coin board draws it.
        options: {
          autoscaleInfoProvider: () => ({
            priceRange: { minValue: 0, maxValue: 100 },
          }),
        },
      },
    ],
    [points, scale, time],
  );
  return (
    <TradingViewChart
      liveViewport
      series={series}
      timeline={time.timeline}
      priceFormatter={scale.format}
      projectionKey={scale}
      onProject={({ chart }) => {
        const before = previous.current;
        const next = scale.domain;
        if (before === next) return;
        previous.current = next;
        const prices = chart.priceScale("right");
        if (!desktopChartInput() || prices.options().autoScale) return;
        const range = prices.getVisibleRange();
        if (!range) return;
        prices.setVisibleRange(samePrices(range, before, next));
      }}
      label={`Observed pool price in ${quoteSymbol ?? "USD"}`}
    />
  );
}
